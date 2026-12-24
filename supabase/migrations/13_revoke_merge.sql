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
