-- =============================================================================
-- Kirana Voice Billing — Additive Migration 11: Catalog Selling Mode Fix (R1.4)
-- =============================================================================
-- Fixes register_catalog_item so new 'kg' items default to 'loose_weight'
-- (except category 'Oils', which stays 'fixed_unit' per inferSellingMode).
--
-- Migration 07 did not set selling_mode, and migration 08 defaulted it to
-- 'fixed_unit', causing voice-registered loose kg items to miss the loose-weight
-- ceiling calculation.
--
-- NOTE: Do NOT apply automatically. Applied by owner in R4.2 after backup.
-- Note: The old planned offline-sync migration (11_android_sync.sql) is
-- renumbered accordingly if approved later in Q7/P5.0.
-- =============================================================================

create or replace function register_catalog_item(
  p_canonical_name text,
  p_alias_text text,
  p_unit_type text,
  p_price numeric,
  p_category text default null
)
returns table (
  item_id uuid,
  canonical_name text,
  unit_type text,
  current_price numeric,
  alias_text text
) language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_item_id uuid;
  v_clean_name text;
  v_clean_alias text;
  v_clean_category text;
  v_selling_mode text;
  v_existing_id uuid;
  v_existing_name text;
begin
  -- 1. Input sanitization
  v_clean_name := trim(p_canonical_name);
  v_clean_alias := lower(trim(p_alias_text));
  v_clean_category := coalesce(nullif(trim(p_category), ''), 'General');

  if v_clean_name is null or length(v_clean_name) = 0 then
    raise exception 'Canonical name cannot be blank';
  end if;

  if v_clean_alias is null or length(v_clean_alias) = 0 then
    v_clean_alias := lower(v_clean_name);
  end if;

  -- 2. Validate unit type
  if p_unit_type not in ('kg', 'g', 'litre', 'piece', 'packet') then
    raise exception 'Invalid unit type: %. Must be kg, g, litre, piece, or packet', p_unit_type;
  end if;

  -- 3. Validate price (must be positive)
  if p_price is null or p_price <= 0 then
    raise exception 'Catalog price must be greater than zero. Received: %', p_price;
  end if;

  -- 4. Determine selling mode (matches lib/billing/pricing.ts inferSellingMode)
  if lower(v_clean_category) = 'oils' or p_unit_type = 'litre' then
    v_selling_mode := 'fixed_unit';
  elsif p_unit_type = 'kg' then
    v_selling_mode := 'loose_weight';
  else
    v_selling_mode := 'fixed_unit';
  end if;

  -- 5. Check for canonical name conflict (case-insensitive)
  select id, canonical_name into v_existing_id, v_existing_name
  from items
  where lower(canonical_name) = lower(v_clean_name);

  if found then
    raise exception 'ITEM_ALREADY_EXISTS: An item with name "%" already exists (id: %)', v_existing_name, v_existing_id;
  end if;

  -- 6. Check for exact alias conflict (case-insensitive)
  select a.item_id, i.canonical_name into v_existing_id, v_existing_name
  from item_aliases a
  join items i on i.id = a.item_id
  where lower(a.alias_text) = v_clean_alias;

  if found then
    raise exception 'ALIAS_ALREADY_EXISTS: Alias "%" is already mapped to "%" (id: %)', v_clean_alias, v_existing_name, v_existing_id;
  end if;

  -- 7. Check for near-match similarity (similarity >= 0.85) to prevent accidental typos/duplicates
  select a.item_id, i.canonical_name into v_existing_id, v_existing_name
  from item_aliases a
  join items i on i.id = a.item_id
  where similarity(lower(a.alias_text), v_clean_alias) >= 0.85
  order by similarity(lower(a.alias_text), v_clean_alias) desc
  limit 1;

  if found then
    raise exception 'NEAR_MATCH_EXISTS: Spoken alias "%" is too similar to existing alias for "%"', v_clean_alias, v_existing_name;
  end if;

  -- 8. Insert into items with computed selling_mode
  insert into items (canonical_name, unit_type, current_price, category, selling_mode)
  values (v_clean_name, p_unit_type, p_price, v_clean_category, v_selling_mode)
  returning id into v_item_id;

  -- 9. Insert into item_aliases
  insert into item_aliases (item_id, alias_text)
  values (v_item_id, v_clean_alias);

  -- 10. Insert initial price_history audit row
  insert into price_history (item_id, old_price, new_price)
  values (v_item_id, p_price, p_price);

  return query select v_item_id, v_clean_name, p_unit_type, p_price, v_clean_alias;
end;
$$;

revoke execute on function register_catalog_item(text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function register_catalog_item(text, text, text, numeric, text) to service_role;

-- =============================================================================
-- READ-ONLY AUDIT QUERY (run separately in SQL Editor — do not auto-fix rows!)
-- Lists suspect rows where:
--   (a) unit_type = 'kg' AND selling_mode = 'fixed_unit' (outside Oils), OR
--   (b) unit_type = 'g' (legacy rows that should be reviewed for kg conversion).
-- =============================================================================
/*
select
  id,
  canonical_name,
  category,
  unit_type,
  selling_mode,
  current_price,
  is_active
from items
where (unit_type = 'kg' and selling_mode = 'fixed_unit' and lower(coalesce(category, '')) <> 'oils')
   or unit_type = 'g'
order by is_active desc, unit_type, canonical_name;
*/
