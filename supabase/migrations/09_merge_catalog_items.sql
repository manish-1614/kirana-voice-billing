-- =============================================================================
-- Kirana Voice Billing — Additive Migration 09: Transactional Catalog Merge RPC
-- =============================================================================
-- Task 6: Merges duplicate catalog products with safety guarantees:
-- 1. Rejects self-merge, missing products, and incompatible selling modes.
-- 2. Archives source (is_active = false, archived_at = now(), replaced_by_item_id = target).
-- 3. Reassigns aliases to survivor without violating uniqueness.
-- 4. Preserves all historical bill lines in finalized bills intact.
-- 5. Updates line items in the active 'open' bill only if explicitly requested.
-- =============================================================================

create or replace function merge_catalog_items(
  p_source_id uuid,
  p_target_id uuid,
  p_active_session_id uuid default null
)
returns table (
  survivor_id uuid,
  survivor_name text,
  archived_id uuid,
  archived_name text,
  reassigned_aliases_count int,
  updated_session_rows_count int
) language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_source_name text;
  v_source_mode text;
  v_source_unit text;
  v_target_name text;
  v_target_mode text;
  v_target_unit text;
  v_aliases_count int := 0;
  v_rows_count int := 0;
  v_session_status text;
begin
  -- 1. Self-merge check
  if p_source_id = p_target_id then
    raise exception 'Cannot merge an item into itself (source_id = target_id: %)', p_source_id;
  end if;

  -- 2. Fetch and validate source item
  select canonical_name, selling_mode, unit_type
  into v_source_name, v_source_mode, v_source_unit
  from items
  where id = p_source_id
  for update;

  if not found then
    raise exception 'Source item not found with id: %', p_source_id;
  end if;

  -- 3. Fetch and validate target (survivor) item
  select canonical_name, selling_mode, unit_type
  into v_target_name, v_target_mode, v_target_unit
  from items
  where id = p_target_id and is_active = true
  for update;

  if not found then
    raise exception 'Target survivor item not found or is already archived: %', p_target_id;
  end if;

  -- 4. Check compatibility (must share selling mode)
  if v_source_mode is distinct from v_target_mode then
    raise exception 'Incompatible selling modes cannot be merged: source "%" (%) vs survivor "%" (%)',
      v_source_name, v_source_mode, v_target_name, v_target_mode;
  end if;

  -- 5. Archive source item
  update items
  set
    is_active = false,
    archived_at = now(),
    replaced_by_item_id = p_target_id
  where id = p_source_id;

  -- 6. Safely reassign aliases from source to target
  delete from item_aliases
  where item_id = p_source_id
    and alias_text in (
      select alias_text from item_aliases where item_id = p_target_id
    );

  update item_aliases
  set item_id = p_target_id
  where item_id = p_source_id;

  get diagnostics v_aliases_count = row_count;

  -- Add source canonical name as an alias for survivor if not existing
  insert into item_aliases (item_id, alias_text)
  values (p_target_id, lower(trim(v_source_name)))
  on conflict (alias_text) do nothing;

  -- 7. If active session is specified, update bill lines ONLY if status is 'open'
  if p_active_session_id is not null then
    select status into v_session_status
    from sessions
    where id = p_active_session_id;

    if v_session_status in ('finalized', 'closed') then
      raise exception 'Cannot modify items in a finalized bill (session_id: %, status: %)', p_active_session_id, v_session_status;
    end if;

    if v_session_status = 'open' then
      update session_items
      set item_id = p_target_id
      where session_id = p_active_session_id
        and item_id = p_source_id;

      get diagnostics v_rows_count = row_count;
    end if;
  end if;

  return query select
    p_target_id,
    v_target_name,
    p_source_id,
    v_source_name,
    v_aliases_count,
    v_rows_count;
end;
$$;
