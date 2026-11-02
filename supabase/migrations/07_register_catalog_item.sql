-- =============================================================================
-- Kirana Voice Billing — Additive Migration 07: Register Catalog Item RPC
-- =============================================================================
-- Stage 10: Validated voice command to register new catalog items by speech.
-- Atomically inserts item and spoken alias into items and item_aliases in a single
-- transaction, while rejecting duplicate canonical names, duplicate aliases,
-- near-matches, non-positive prices, and invalid units.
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
  v_existing_id uuid;
  v_existing_name text;
begin
  -- 1. Input sanitization
  v_clean_name := trim(p_canonical_name);
  v_clean_alias := lower(trim(p_alias_text));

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

  -- 4. Check for canonical name conflict (case-insensitive)
  select id, canonical_name into v_existing_id, v_existing_name
  from items
  where lower(canonical_name) = lower(v_clean_name);

  if found then
    raise exception 'ITEM_ALREADY_EXISTS: An item with name "%" already exists (id: %)', v_existing_name, v_existing_id;
  end if;

  -- 5. Check for exact alias conflict (case-insensitive)
  select a.item_id, i.canonical_name into v_existing_id, v_existing_name
  from item_aliases a
  join items i on i.id = a.item_id
  where lower(a.alias_text) = v_clean_alias;

  if found then
    raise exception 'ALIAS_ALREADY_EXISTS: Alias "%" is already mapped to "%" (id: %)', v_clean_alias, v_existing_name, v_existing_id;
  end if;

  -- 6. Check for near-match similarity (similarity >= 0.85) to prevent accidental typos/duplicates
  select a.item_id, i.canonical_name into v_existing_id, v_existing_name
  from item_aliases a
  join items i on i.id = a.item_id
  where similarity(lower(a.alias_text), v_clean_alias) >= 0.85
  order by similarity(lower(a.alias_text), v_clean_alias) desc
  limit 1;

  if found then
    raise exception 'NEAR_MATCH_EXISTS: Spoken alias "%" is too similar to existing alias for "%"', v_clean_alias, v_existing_name;
  end if;

  -- 7. Insert into items
  insert into items (canonical_name, unit_type, current_price, category)
  values (v_clean_name, p_unit_type, p_price, coalesce(p_category, 'General'))
  returning id into v_item_id;

  -- 8. Insert into item_aliases
  insert into item_aliases (item_id, alias_text)
  values (v_item_id, v_clean_alias);

  -- 9. Insert initial price_history audit row
  insert into price_history (item_id, old_price, new_price)
  values (v_item_id, p_price, p_price);

  return query select v_item_id, v_clean_name, p_unit_type, p_price, v_clean_alias;
end;
$$;

revoke execute on function register_catalog_item(text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function register_catalog_item(text, text, text, numeric, text) to service_role;
