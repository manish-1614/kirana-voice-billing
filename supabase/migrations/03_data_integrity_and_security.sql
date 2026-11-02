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
