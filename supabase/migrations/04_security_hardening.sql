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
