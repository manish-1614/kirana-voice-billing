-- =============================================================================
-- Kirana Voice Billing — Additive Migration 14: fix ambiguous column references
-- =============================================================================
-- These three functions return columns named like table columns (canonical_name,
-- current_price, selling_mode), so PostgreSQL rejected every call with
-- "column reference is ambiguous": adding an item and changing a price failed.
-- The bodies are those of migrations 08 and 11 plus `#variable_conflict use_column`.
-- Safe to re-run. Grants are kept by `create or replace`. No data is changed.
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
#variable_conflict use_column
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

create or replace function register_catalog_item_and_add_line(
  p_canonical_name text,
  p_alias_text text,
  p_selling_mode text,
  p_unit_type text,
  p_price numeric,
  p_session_id uuid,
  p_quantity numeric,
  p_spoken_quantity_label text default null,
  p_category text default null
)
returns table (
  item_id uuid,
  canonical_name text,
  line_item_id uuid,
  unit_price numeric,
  quantity numeric,
  line_total numeric
) language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_item_id uuid;
  v_clean_name text;
  v_clean_alias text;
  v_session_status text;
  v_line_total numeric;
  v_line_item_id uuid;
begin
  -- 1. Session verification
  select status into v_session_status
  from sessions
  where id = p_session_id;

  if not found then
    raise exception 'Session not found with id: %', p_session_id;
  end if;

  if v_session_status in ('finalized', 'closed') then
    raise exception 'Cannot add items to a finalized bill (session_id: %, status: %)', p_session_id, v_session_status;
  end if;

  -- 2. Input sanitization & validation
  v_clean_name := trim(p_canonical_name);
  v_clean_alias := lower(trim(p_alias_text));

  if v_clean_name is null or length(v_clean_name) = 0 then
    raise exception 'Canonical name cannot be blank';
  end if;

  if v_clean_alias is null or length(v_clean_alias) = 0 then
    v_clean_alias := lower(v_clean_name);
  end if;

  if p_selling_mode not in ('loose_weight', 'fixed_unit') then
    raise exception 'Invalid selling mode: %. Must be loose_weight or fixed_unit', p_selling_mode;
  end if;

  if p_unit_type not in ('kg', 'g', 'litre', 'piece', 'packet') then
    raise exception 'Invalid unit type: %', p_unit_type;
  end if;

  if p_selling_mode = 'loose_weight' and p_unit_type != 'kg' then
    raise exception 'Loose weight selling mode requires kg unit';
  end if;

  if p_price is null or p_price <= 0 then
    raise exception 'Price must be greater than zero. Received: %', p_price;
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Quantity must be greater than zero. Received: %', p_quantity;
  end if;

  -- 3. Check for existing item by canonical name
  select id into v_item_id
  from items
  where lower(canonical_name) = lower(v_clean_name);

  if not found then
    -- Insert new item
    insert into items (
      canonical_name,
      unit_type,
      current_price,
      category,
      selling_mode,
      is_active
    ) values (
      v_clean_name,
      p_unit_type,
      p_price,
      p_category,
      p_selling_mode,
      true
    ) returning id into v_item_id;

    -- Insert primary alias
    insert into item_aliases (item_id, alias_text)
    values (v_item_id, v_clean_alias);
  end if;

  -- 4. Calculate line total (ceil for loose_weight)
  if p_selling_mode = 'loose_weight' then
    v_line_total := ceil(p_quantity * p_price);
  else
    v_line_total := round(p_quantity * p_price, 2);
  end if;

  -- 5. Insert line item
  insert into session_items (
    session_id,
    item_id,
    quantity,
    unit,
    spoken_quantity_label,
    unit_price_used,
    is_price_override,
    line_total
  ) values (
    p_session_id,
    v_item_id,
    p_quantity,
    p_unit_type,
    p_spoken_quantity_label,
    p_price,
    false,
    v_line_total
  ) returning id into v_line_item_id;

  return query select
    v_item_id,
    v_clean_name,
    v_line_item_id,
    p_price,
    p_quantity,
    v_line_total;
end;
$$;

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
#variable_conflict use_column
declare
  v_old_price numeric;
  v_canonical_name text;
  v_count int := 0;
  v_session_status text;
  v_selling_mode text;
begin
  if p_new_price is null or p_new_price < 0 then
    raise exception 'Price must be non-negative. Received: %', p_new_price;
  end if;

  select current_price, canonical_name, selling_mode
  into v_old_price, v_canonical_name, v_selling_mode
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

  -- 3. Reprice matching non-override items ONLY if session status is 'open' (NOT resumed or finalized/closed)
  if p_session_id is not null then
    select status into v_session_status
    from sessions
    where id = p_session_id;

    if v_session_status = 'open' then
      update session_items
      set 
        unit_price_used = p_new_price,
        line_total = case 
          when v_selling_mode = 'loose_weight' then ceil(quantity * p_new_price)
          else round(quantity * p_new_price, 2)
        end
      where session_id = p_session_id
        and item_id = p_item_id
        and is_price_override = false;

      get diagnostics v_count = row_count;
    end if;
  end if;

  return query select p_item_id, v_canonical_name, v_old_price, p_new_price, v_count;
end;
$$;
