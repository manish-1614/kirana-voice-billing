-- Kirana Voice Billing: upgrade a database that has only 01_init.sql.
-- Migrations 02 to 11, 13, 14 and 12, in one transaction: if anything fails, nothing changes.
-- The sample items at the end of 02 are left out. Generated from supabase/migrations/.
-- Take a backup first. Run once, in the Supabase SQL Editor.

begin;

-- >>>>>>>>>> 02_item_variants.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 02: Item Variant Groups
-- =============================================================================
-- Enables support for priced SKU variant groups (e.g. Usna Chawal -> Baskathi,
-- Baba, Minikit, Rashan, Jeerakathi; Namak -> Tata Namak, Khula/Loose Salt).
-- Distinguishes group-level aliases from specific SKU aliases and configures
-- a default SKU per variant group.
-- =============================================================================

-- 1. Variant Groups Table
create table if not exists variant_groups (
  id uuid primary key default gen_random_uuid(),
  group_name text not null unique,
  default_item_id uuid references items(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 2. Associate Items with Variant Groups
alter table items add column if not exists variant_group_id uuid references variant_groups(id) on delete set null;

create index if not exists items_variant_group_idx on items(variant_group_id);

-- 3. Group-Level Spoken Aliases (e.g. "usna chawal", "namak")
create table if not exists variant_group_aliases (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references variant_groups(id) on delete cascade,
  alias_text text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists variant_group_aliases_trgm_idx 
on variant_group_aliases using gin (alias_text gin_trgm_ops);

-- 4. Row Level Security (RLS)
alter table variant_groups enable row level security;
alter table variant_group_aliases enable row level security;

create policy "Allow anon read variant_groups" on variant_groups for select using (true);
create policy "Allow anon read variant_group_aliases" on variant_group_aliases for select using (true);

create policy "Allow service_role full variant_groups" on variant_groups for all using (auth.role() = 'service_role');
create policy "Allow service_role full variant_group_aliases" on variant_group_aliases for all using (auth.role() = 'service_role');

-- >>>>>>>>>> 03_data_integrity_and_security.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 03: Data Integrity, Access Control,
-- Concurrency-Safe Daily Tokens, and Atomic Price Updates
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Data Integrity & Non-Negative Constraints on session_items
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_positive_quantity'
  ) then
    alter table session_items 
    add constraint check_session_items_positive_quantity 
    check (quantity > 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_non_negative_price'
  ) then
    alter table session_items 
    add constraint check_session_items_non_negative_price 
    check (unit_price_used >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_non_negative_line_total'
  ) then
    alter table session_items 
    add constraint check_session_items_non_negative_line_total 
    check (line_total >= 0);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Access Control & Row Level Security Tightening
-- -----------------------------------------------------------------------------
-- Price history must never be publicly readable by anon clients
drop policy if exists "Allow anon read price history" on price_history;

-- Restrict anon read on sessions to today's active sessions (for Realtime display)
drop policy if exists "Allow anon read sessions" on sessions;
drop policy if exists "Allow anon read active sessions" on sessions;
create policy "Allow anon read active sessions" on sessions 
for select using (
  session_date = (now() at time zone 'Asia/Kolkata')::date 
  and status in ('open', 'resumed')
);

-- Restrict anon read on session_items to items of today's active sessions (for Realtime display)
drop policy if exists "Allow anon read session items" on session_items;
drop policy if exists "Allow anon read active session items" on session_items;
create policy "Allow anon read active session items" on session_items 
for select using (
  exists (
    select 1 from sessions s 
    where s.id = session_items.session_id 
      and s.session_date = (now() at time zone 'Asia/Kolkata')::date 
      and s.status in ('open', 'resumed')
  )
);

-- -----------------------------------------------------------------------------
-- 3. Concurrency-Safe Daily Sequential Token Generator
-- -----------------------------------------------------------------------------
create table if not exists daily_token_counters (
  session_date date primary key,
  last_token int not null default 0
);

alter table daily_token_counters enable row level security;
drop policy if exists "Allow service_role full daily_token_counters" on daily_token_counters;
create policy "Allow service_role full daily_token_counters" 
on daily_token_counters for all using (auth.role() = 'service_role');

-- Concurrency-safe atomic token allocator using row-level upsert lock
create or replace function get_next_customer_token(p_date date default (now() at time zone 'Asia/Kolkata')::date)
returns int language plpgsql as $$
declare
  next_token int;
begin
  insert into daily_token_counters (session_date, last_token)
  values (
    p_date,
    coalesce((select max(customer_number) from sessions where session_date = p_date), 0) + 1
  )
  on conflict (session_date) do update
    set last_token = daily_token_counters.last_token + 1
  returning last_token into next_token;

  return next_token;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. Atomic Catalog Price & Audit History Write
-- -----------------------------------------------------------------------------
create or replace function update_item_catalog_price(
  p_item_id uuid,
  p_new_price numeric
)
returns table (
  item_id uuid,
  canonical_name text,
  old_price numeric,
  new_price numeric
) language plpgsql security definer as $$
declare
  v_old_price numeric;
  v_canonical_name text;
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

  update items
  set current_price = p_new_price
  where id = p_item_id;

  insert into price_history (item_id, old_price, new_price)
  values (p_item_id, v_old_price, p_new_price);

  return query select p_item_id, v_canonical_name, v_old_price, p_new_price;
end;
$$;

-- >>>>>>>>>> 04_security_hardening.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 04: Security Hardening & Privilege Isolation
-- =============================================================================
-- Audit Finding F1 & F6 Remediation:
-- 1. Closes public data exposure: Completely revokes anon SELECT access to
--    sessions, session_items, price_history, and daily_token_counters.
--    Billing and customer data are accessible exclusively to service_role.
-- 2. Hardens SECURITY DEFINER and trusted functions against search_path injection.
-- 3. Explicitly restricts RPC execution to service_role, preventing anon execution.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Revoke Anon Read Privileges on Billing & Audit Tables
-- -----------------------------------------------------------------------------

-- Price history: strictly service_role only
drop policy if exists "Allow anon read price history" on price_history;

-- Sessions: strictly service_role only (no anon reads of active or historical bills)
drop policy if exists "Allow anon read sessions" on sessions;
drop policy if exists "Allow anon read active sessions" on sessions;

-- Session items: strictly service_role only
drop policy if exists "Allow anon read session items" on session_items;
drop policy if exists "Allow anon read active session items" on session_items;

-- Daily token counters: strictly service_role only
drop policy if exists "Allow anon read daily_token_counters" on daily_token_counters;

-- Ensure RLS remains enabled on all tables
alter table sessions enable row level security;
alter table session_items enable row level security;
alter table price_history enable row level security;
do $$
begin
  if exists (select 1 from information_schema.tables where table_name = 'daily_token_counters') then
    alter table daily_token_counters enable row level security;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Confirm Catalog Tables Remain Public Read-Only for Anon
-- -----------------------------------------------------------------------------
-- items, item_aliases, variant_groups, and variant_group_aliases must be
-- readable by anon for client catalog queries / suggestions while writes remain service_role.

do $$
begin
  -- items
  if not exists (select 1 from pg_policies where tablename = 'items' and policyname = 'Allow anon read items') then
    create policy "Allow anon read items" on items for select using (true);
  end if;

  -- item_aliases
  if not exists (select 1 from pg_policies where tablename = 'item_aliases' and policyname = 'Allow anon read aliases') then
    create policy "Allow anon read aliases" on item_aliases for select using (true);
  end if;

  -- variant_groups (if migration 02 was applied)
  if exists (select 1 from information_schema.tables where table_name = 'variant_groups') then
    if not exists (select 1 from pg_policies where tablename = 'variant_groups' and policyname = 'Allow anon read variant_groups') then
      create policy "Allow anon read variant_groups" on variant_groups for select using (true);
    end if;
  end if;

  -- variant_group_aliases (if migration 02 was applied)
  if exists (select 1 from information_schema.tables where table_name = 'variant_group_aliases') then
    if not exists (select 1 from pg_policies where tablename = 'variant_group_aliases' and policyname = 'Allow anon read variant_group_aliases') then
      create policy "Allow anon read variant_group_aliases" on variant_group_aliases for select using (true);
    end if;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 3. Secure Function Search Paths & Execution Privileges
-- -----------------------------------------------------------------------------

-- A. update_item_catalog_price (SECURITY DEFINER)
do $$
begin
  if exists (
    select 1 from pg_proc where proname = 'update_item_catalog_price'
  ) then
    alter function update_item_catalog_price(uuid, numeric) 
      set search_path = public, pg_temp;

    revoke execute on function update_item_catalog_price(uuid, numeric) 
      from public, anon, authenticated;

    grant execute on function update_item_catalog_price(uuid, numeric) 
      to service_role;
  end if;
end $$;

-- B. get_next_customer_token
do $$
begin
  if exists (
    select 1 from pg_proc where proname = 'get_next_customer_token'
  ) then
    alter function get_next_customer_token(date) 
      set search_path = public, pg_temp;

    revoke execute on function get_next_customer_token(date) 
      from public, anon, authenticated;

    grant execute on function get_next_customer_token(date) 
      to service_role;
  end if;
end $$;

-- C. sync_session_subtotal (Trigger Function)
do $$
begin
  if exists (
    select 1 from pg_proc where proname = 'sync_session_subtotal'
  ) then
    alter function sync_session_subtotal() 
      set search_path = public, pg_temp;
  end if;
end $$;

-- D. resolve_item_by_alias (Item Resolver Query)
do $$
begin
  if exists (
    select 1 from pg_proc where proname = 'resolve_item_by_alias'
  ) then
    alter function resolve_item_by_alias(text, float) 
      set search_path = public, pg_temp;
    
    -- Grant execute to anon and service_role so catalog resolution can be performed
    grant execute on function resolve_item_by_alias(text, float) 
      to anon, authenticated, service_role;
  end if;
end $$;

-- >>>>>>>>>> 05_data_integrity_and_tokens.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 05: Data Integrity Constraints & Atomic Token Allocator
-- =============================================================================
-- Audit Finding F2 & F3 Remediation:
-- 1. Enforces positive quantity constraint (quantity > 0) on session_items.
-- 2. Enforces non-negative price and line total constraints on session_items.
-- 3. Guarantees atomic sequential token allocation per day (Asia/Kolkata) using
--    row-level upsert locks on daily_token_counters, eliminating race conditions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Data Integrity Constraints on session_items
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_positive_quantity'
  ) then
    alter table session_items 
    add constraint check_session_items_positive_quantity 
    check (quantity > 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_non_negative_price'
  ) then
    alter table session_items 
    add constraint check_session_items_non_negative_price 
    check (unit_price_used >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'check_session_items_non_negative_line_total'
  ) then
    alter table session_items 
    add constraint check_session_items_non_negative_line_total 
    check (line_total >= 0);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 2. Concurrency-Safe Daily Sequential Token Table & Function
-- -----------------------------------------------------------------------------
create table if not exists daily_token_counters (
  session_date date primary key,
  last_token int not null default 0
);

alter table daily_token_counters enable row level security;
drop policy if exists "Allow service_role full daily_token_counters" on daily_token_counters;
create policy "Allow service_role full daily_token_counters" 
on daily_token_counters for all using (auth.role() = 'service_role');

-- Concurrency-safe atomic token allocator using row-level upsert lock
create or replace function get_next_customer_token(p_date date default (now() at time zone 'Asia/Kolkata')::date)
returns int language plpgsql
set search_path = public, pg_temp
as $$
declare
  next_token int;
begin
  insert into daily_token_counters (session_date, last_token)
  values (
    p_date,
    coalesce((select max(customer_number) from sessions where session_date = p_date), 0) + 1
  )
  on conflict (session_date) do update
    set last_token = daily_token_counters.last_token + 1
  returning last_token into next_token;

  return next_token;
end;
$$;

revoke execute on function get_next_customer_token(date) from public, anon, authenticated;
grant execute on function get_next_customer_token(date) to service_role;

-- >>>>>>>>>> 06_atomic_price_update_and_repricing.sql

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

-- >>>>>>>>>> 07_register_catalog_item.sql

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

-- >>>>>>>>>> 08_release_bill_lifecycle_catalog.sql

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

-- >>>>>>>>>> 09_merge_catalog_items.sql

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

-- >>>>>>>>>> 10_security_fixes.sql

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

-- >>>>>>>>>> 11_catalog_selling_mode.sql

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

-- >>>>>>>>>> 13_revoke_merge.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 13: lock down merge_catalog_items
-- =============================================================================
-- Migration 09 created merge_catalog_items as SECURITY DEFINER and never revoked
-- the default EXECUTE grant, so anyone holding the public anon key could merge
-- catalogue items. Only the server (service_role) may call it.
--
-- NOTE: Do NOT apply automatically. Owner applies after backup.
-- =============================================================================

revoke execute on function merge_catalog_items(uuid, uuid, uuid)
  from public, anon, authenticated;

grant execute on function merge_catalog_items(uuid, uuid, uuid) to service_role;

-- Read-only check, run after applying. Lists functions in `public` that anon can
-- run with the owner's rights. Expected result: no rows.
--
-- select p.oid::regprocedure as function
--   from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public'
--    and p.prosecdef
--    and p.prorettype <> 'trigger'::regtype
--    and has_function_privilege('anon', p.oid, 'execute');

-- >>>>>>>>>> 14_fix_ambiguous_columns.sql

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

-- >>>>>>>>>> 12_drop_anon_read.sql

-- =============================================================================
-- Kirana Voice Billing — Additive Migration 12: Drop Anon Read Policies (R4.3)
-- =============================================================================
-- Verified across app/, components/, and lib/ (2026-12-24): NO client uses
-- NEXT_PUBLIC_SUPABASE_ANON_KEY or lib/supabase/client.ts. All reads and writes
-- go through the server's service_role client behind SHOP_PIN auth.
--
-- Drops anon SELECT policies added in migrations 01–03 and revokes SELECT from
-- public/anon/authenticated while preserving service_role full access policies.
--
-- NOTE: Do NOT apply automatically. Owner applies after backup (R4.1/R4.2).
-- =============================================================================

drop policy if exists "Allow anon read items" on items;
drop policy if exists "Allow anon read aliases" on item_aliases;
drop policy if exists "Allow anon read price history" on price_history;
drop policy if exists "Allow anon read sessions" on sessions;
drop policy if exists "Allow anon read active sessions" on sessions;
drop policy if exists "Allow anon read session items" on session_items;
drop policy if exists "Allow anon read active session items" on session_items;
drop policy if exists "Allow anon read variant_groups" on variant_groups;
drop policy if exists "Allow anon read variant_group_aliases" on variant_group_aliases;

revoke select, insert, update, delete on table
  items,
  item_aliases,
  price_history,
  sessions,
  session_items,
  variant_groups,
  variant_group_aliases,
  daily_token_counters
from public, anon, authenticated;

grant all on table
  items,
  item_aliases,
  price_history,
  sessions,
  session_items,
  variant_groups,
  variant_group_aliases,
  daily_token_counters
to service_role;

commit;
