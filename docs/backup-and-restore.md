# Backup and Restore Guide (R4.1)

## 1. Before every migration or release

Run `scripts/backup.ps1` pointing to a folder **outside the repo** (for example a USB drive or encrypted folder):

```powershell
.\scripts\backup.ps1 -OutputDir "D:\KiranaBackups"
```

- Copy each `.dump` file to a **second** offline location.
- Never commit `.dump` or `.sql` exports into this repository.

## 2. Supabase plan check (owner [H])

- Free plan projects pause after 7 days of inactivity and do not include point-in-time recovery.
- Check **Project Settings → Database → Backups** in the Supabase dashboard and record what is included in `docs/handoff/PROGRESS.md`.

## 3. Restore test (disposable database ONLY)

1. Create a fresh disposable Postgres/Supabase project (never restore directly over live data without confirmation).
2. Restore the dump:
   ```powershell
   pg_restore --no-owner --no-acl --clean --if-exists --dbname "<DISPOSABLE_DB_URL>" "D:\KiranaBackups\kirana-backup-<timestamp>.dump"
   ```
3. Verify row counts:
   ```sql
   select 'items' as tbl, count(*) from items
   union all select 'item_aliases', count(*) from item_aliases
   union all select 'sessions', count(*) from sessions
   union all select 'session_items', count(*) from session_items
   union all select 'price_history', count(*) from price_history;
   ```
4. Verify a known item price and today's latest bill subtotal match the live database.
5. Delete the disposable database after verification.
