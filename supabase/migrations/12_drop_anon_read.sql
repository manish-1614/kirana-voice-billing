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
