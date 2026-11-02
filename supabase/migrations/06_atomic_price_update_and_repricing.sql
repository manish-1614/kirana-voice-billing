-- =============================================================================
-- Kirana Voice Billing — Additive Migration 06: Atomic Catalog Price Update & Active Bill Repricing
-- =============================================================================
-- Audit Finding F4 & Feature Request #4:
-- 1. Updates catalog price and appends to price_history in a single atomic transaction.
-- 2. Reprices all matching non-override line items in the active session to the new rate,
--    recomputes line totals, and lets trg_session_items_subtotal update sessions.subtotal.
-- 3. Explicit per-line overrides (is_price_override = true), closed bills, and other
--    sessions remain unchanged.
-- =============================================================================

create or replace function update_item_catalog_price(
  p_item_id uuid,
  p_new_price numeric,
  p_session_id uuid default null
)
returns table (
  item_id uuid,
  canonical_name text,
  old_price numeric,
  new_price numeric,
  re_priced_rows_count int
) language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_old_price numeric;
  v_canonical_name text;
  v_count int := 0;
begin
  if p_new_price is null or p_new_price < 0 then
    raise exception 'Price must be non-negative. Received: %', p_new_price;
  end if;

  select current_price, canonical_name into v_old_price, v_canonical_name
  from items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Item not found with id: %', p_item_id;
  end if;

  -- 1. Update catalog rate
  update items
  set current_price = p_new_price
  where id = p_item_id;

  -- 2. Record audit history
  insert into price_history (item_id, old_price, new_price)
  values (p_item_id, v_old_price, p_new_price);

  -- 3. Reprice matching non-override items in the currently active session
  if p_session_id is not null then
    update session_items
    set 
      unit_price_used = p_new_price,
      line_total = round(quantity * p_new_price, 2)
    where session_id = p_session_id
      and item_id = p_item_id
      and is_price_override = false;

    get diagnostics v_count = row_count;
  end if;

  return query select p_item_id, v_canonical_name, v_old_price, p_new_price, v_count;
end;
$$;

revoke execute on function update_item_catalog_price(uuid, numeric, uuid) from public, anon, authenticated;
grant execute on function update_item_catalog_price(uuid, numeric, uuid) to service_role;
