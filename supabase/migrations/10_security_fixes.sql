-- =============================================================================
-- Kirana Voice Billing — Additive Migration 10: Security & Resolver Fixes
-- =============================================================================
-- Audit finding A10:
-- 1. register_catalog_item_and_add_line (migration 08) is SECURITY DEFINER but was never
--    revoked from PUBLIC/anon/authenticated, so the anon key could call it and write catalog
--    and bill rows. Restrict it to service_role like the other write RPCs (06, 07, 09).
-- 2. resolve_item_by_alias returned archived (merged) SKUs because it never filtered
--    items.is_active. Merge (migration 09) moves aliases to the survivor, so filtering
--    inactive items keeps archived SKUs out of exact and fuzzy matches.
--
-- Safe to re-run: create or replace + revoke/grant are idempotent. No data is changed.
-- Do NOT apply to the live database as ordinary coding work (see docs/cloud-run-release-checklist.md).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Lock down register_catalog_item_and_add_line (service_role only)
-- -----------------------------------------------------------------------------
revoke execute on function register_catalog_item_and_add_line(
  text, text, text, text, numeric, uuid, numeric, text, text
) from public, anon, authenticated;

grant execute on function register_catalog_item_and_add_line(
  text, text, text, text, numeric, uuid, numeric, text, text
) to service_role;

-- -----------------------------------------------------------------------------
-- 2. resolve_item_by_alias: only active SKUs
--    Same signature and return shape as migration 01 (additive: added is_active filters).
--    search_path matches migration 04 hardening and also includes `extensions`
--    where pg_trgm is installed on Supabase.
-- -----------------------------------------------------------------------------
create or replace function resolve_item_by_alias(
  query_text text,
  similarity_threshold float default 0.45
)
returns table (
  item_id uuid,
  canonical_name text,
  unit_type text,
  current_price numeric,
  matched_alias text,
  similarity float,
  is_exact boolean
) language sql stable
set search_path = public, extensions, pg_temp
as $$
  with exact_match as (
    select
      i.id as item_id,
      i.canonical_name,
      i.unit_type,
      i.current_price,
      a.alias_text as matched_alias,
      1.0::float as similarity,
      true as is_exact
    from item_aliases a
    join items i on a.item_id = i.id
    where lower(trim(a.alias_text)) = lower(trim(query_text))
      and i.is_active
    limit 1
  ),
  fuzzy_matches as (
    select
      i.id as item_id,
      i.canonical_name,
      i.unit_type,
      i.current_price,
      a.alias_text as matched_alias,
      greatest(
        similarity(a.alias_text, query_text),
        word_similarity(query_text, a.alias_text) * 0.75
      )::float as similarity,
      false as is_exact
    from item_aliases a
    join items i on a.item_id = i.id
    where greatest(similarity(a.alias_text, query_text), word_similarity(query_text, a.alias_text) * 0.75) >= similarity_threshold
      and i.is_active
      and not exists (select 1 from exact_match)
    order by similarity desc
    limit 3
  )
  select * from exact_match
  union all
  select * from fuzzy_matches;
$$;

-- Catalog resolution stays callable by the roles that already had it (migration 04).
grant execute on function resolve_item_by_alias(text, float) to anon, authenticated, service_role;
