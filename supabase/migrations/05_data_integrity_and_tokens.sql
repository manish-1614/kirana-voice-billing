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
