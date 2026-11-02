-- =============================================================================
-- Kirana Voice Billing — Additive Migration 08: Release Lifecycle & Catalog Primitives
-- =============================================================================
-- Production Release Primitives:
-- 1. Bill Lifecycle: Adds 'finalized' state while preserving backwards compatibility
--    with existing 'closed' records. Reopen transitions finalized/closed -> resumed.
-- 2. Customer Search: Adds optional customer_name to sessions with normalized, indexed search.
-- 3. Selling Modes: Distinguishes 'loose_weight' (per-kg, ceil line totals) from 'fixed_unit'.
-- 4. Catalog Merging: Adds archival and replacement tracking (is_active, archived_at, replaced_by_item_id).
-- 5. Finalized Immutability Trigger: Database-level enforcement rejecting item mutation on finalized/closed bills.
-- 6. Active Bill Repricing Guard: Only 'open' bills auto-reprice; 'resumed' and finalized bills never reprice.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Customer Name and Normalization on sessions
-- -----------------------------------------------------------------------------
alter table sessions add column if not exists customer_name text null;

do $$
begin
  if not exists (
    select 1 from information_schema.columns 
    where table_name = 'sessions' and column_name = 'customer_name_normalized'
  ) then
    alter table sessions 
    add column customer_name_normalized text 
    generated always as (lower(trim(coalesce(customer_name, '')))) stored;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Extended Session Status Check ('open', 'resumed', 'finalized', 'closed')
-- -----------------------------------------------------------------------------
alter table sessions drop constraint if exists sessions_status_check;
alter table sessions add constraint sessions_status_check 
check (status in ('open', 'closed', 'resumed', 'finalized'));

-- -----------------------------------------------------------------------------
-- 3. Catalog Selling Mode & Archival Metadata on items
-- -----------------------------------------------------------------------------
alter table items add column if not exists selling_mode text not null default 'fixed_unit';
alter table items add column if not exists is_active boolean not null default true;
alter table items add column if not exists archived_at timestamptz null;
alter table items add column if not exists replaced_by_item_id uuid references items(id) null;

-- Set default selling_mode for existing items: kg items default to loose_weight
update items 
set selling_mode = 'loose_weight' 
where unit_type = 'kg' and selling_mode = 'fixed_unit';

alter table items drop constraint if exists check_items_selling_mode;
alter table items add constraint check_items_selling_mode 
check (selling_mode in ('loose_weight', 'fixed_unit'));

alter table items drop constraint if exists check_items_selling_mode_unit;
alter table items add constraint check_items_selling_mode_unit check (
  (selling_mode = 'loose_weight' and unit_type = 'kg') or
  (selling_mode = 'fixed_unit')
);

-- -----------------------------------------------------------------------------
-- 4. History and Search Indexes
-- -----------------------------------------------------------------------------
create index if not exists idx_sessions_customer_normalized 
on sessions (customer_name_normalized) 
where customer_name is not null;

create index if not exists idx_sessions_history_lookup 
on sessions (session_date desc, customer_number, status);

create index if not exists idx_sessions_created_at_desc 
on sessions (created_at desc);

create index if not exists idx_items_active 
on items (is_active) 
where is_active = true;

-- -----------------------------------------------------------------------------
-- 5. Database Enforcement: Reject Item Mutation on Finalized/Closed Sessions
-- -----------------------------------------------------------------------------
create or replace function enforce_session_item_lifecycle()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_session_id uuid;
  v_status text;
begin
  v_session_id := coalesce(new.session_id, old.session_id);
  select status into v_status
  from sessions
  where id = v_session_id;

  if v_status in ('finalized', 'closed') then
    raise exception 'Cannot mutate items in a finalized bill (session_id: %, status: %)', v_session_id, v_status;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_enforce_session_item_lifecycle on session_items;
create trigger trg_enforce_session_item_lifecycle
before insert or update or delete on session_items
for each row execute function enforce_session_item_lifecycle();

-- Reject direct modification of customer_name on already finalized bills
create or replace function enforce_session_mutation_lifecycle()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.status in ('finalized', 'closed') and new.status in ('finalized', 'closed') then
    if old.customer_name is distinct from new.customer_name then
      raise exception 'Cannot modify customer name on a finalized bill (session_id: %)', old.id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_session_mutation_lifecycle on sessions;
create trigger trg_enforce_session_mutation_lifecycle
before update on sessions
for each row execute function enforce_session_mutation_lifecycle();

-- -----------------------------------------------------------------------------
-- 6. Atomic Catalog Price Update with 'open'-only Repricing & Ceiled Loose Math
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 7. Atomic Unknown Item Register & Bill Line Insertion RPC
-- -----------------------------------------------------------------------------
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
