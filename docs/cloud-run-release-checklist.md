# Cloud Run Single-Instance Production Release Checklist

This checklist documents the deployment and operational lifecycle for **Kirana Voice Billing** on Google Cloud Run.

---

## 1. Pre-Deployment Configuration & Secret Manager

Store all sensitive production credentials in **Google Secret Manager**. Never hardcode credentials into environment variables or build artifacts.

### Required Secrets in Secret Manager:
| Secret Name | Description |
| :--- | :--- |
| `SHOP_PIN` | **Must be at least 6 digits (R4.4) and NOT `1234`**. Production refuses to start otherwise. |
| `GEMINI_API_KEY` | Server-side API key for Google Gemini Live Audio bridge. |
| `SUPABASE_URL` | Authoritative PostgreSQL Supabase project endpoint. |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend service key for atomic transactions and RPC execution. |
| `NEXT_PUBLIC_SUPABASE_URL` | Public reference URL for Supabase client initialization. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Anonymous public key. |

> [!CAUTION]
> In production mode (`NODE_ENV=production`), `server.ts` validates configuration at startup and will **fail fast (exit code 1)** if `SHOP_PIN` is missing or set to `1234`, or if any required service key is missing.

---

## 2. Container Build & Packaging

Build the container image using the hardened multi-stage Dockerfile (`node:22-alpine` + pinned Corepack `pnpm@11.8.0`):

```powershell
# Recommended helper (supports -DryRun and -RollbackRevision):
.\scripts\deploy.ps1 -ProjectId YOUR_GCP_PROJECT -DryRun
```

Verify that `.dockerignore` excludes:
- `.env*` files
- `supabase/` migrations and seed data
- Local tests and scripts
- `.git` and documentation directories

---

## 3. Cloud Run Service Deployment Specifications

Cloud Run must be configured with **single-instance concurrency** to preserve counter state consistency and eliminate split-brain billing.

### Recommended Deployment Flags (R5 / Q5.2):
```bash
gcloud run deploy kirana-server \
  --image asia-south1-docker.pkg.dev/YOUR_GCP_PROJECT/kirana/kirana-server:TAG \
  --region asia-south1 \
  --platform managed \
  --allow-unauthenticated \
  --min-instances=0 \
  --max-instances=1 \
  --concurrency=80 \
  --memory=512Mi \
  --cpu=1 \
  --timeout=3600 \
  --set-env-vars="NODE_ENV=production" \
  --set-secrets="SHOP_PIN=SHOP_PIN:latest,GEMINI_API_KEY=GEMINI_API_KEY:latest,SUPABASE_URL=SUPABASE_URL:latest,SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest,NEXT_PUBLIC_SUPABASE_URL=NEXT_PUBLIC_SUPABASE_URL:latest"
```
> Keep `--min-instances=0` for low cost (request-based billing) or set `1` during shop hours if cold-start delay is unwanted. Always keep `--max-instances=1`.

### Key Architectural Constraints:
1. **`--max-instances=1`**: Strictly required. Kirana Voice Billing uses an active in-memory session tracker and atomic sequence locks. Multiple container instances would fragment pending item confirmations and session tokens.
2. **`--timeout=3600`**: Allows long-running WebSocket sessions (`/ws/live`) to remain connected during active counter operations.
3. **Region Selection**: Recommended `asia-south1` (Mumbai) or nearest low-latency region to Ranchi for minimal packet round-trip latency.
4. **Health Probe**:
   - HTTP Path: `/api/health`
   - Port: `3000` (or `$PORT`)
   - The health endpoint is publicly accessible without PIN authentication and returns `{ status: 'healthy', uptime: <seconds>, timestamp: <iso> }`.

---

## 4. Authoritative Database Migrations

Before promoting traffic to the new revision, verify that all ordered SQL migrations have been executed in sequence on the production Supabase database:

1. `01_initial_schema.sql` — Baseline sessions & items
2. `02_add_variant_groups.sql` — Variant grouping
3. `03_security_hardening.sql` — Database functions & RLS
4. `04_search_performance.sql` — Trigram and phonetic indexes
5. `05_prevent_duplicate_aliases.sql` — Alias integrity
6. `06_catalog_price_history.sql` — Price tracking
7. `07_atomic_price_update.sql` — Atomic repricing RPC
8. `08_release_bill_lifecycle_catalog.sql` — Finalized bill immutability, customer name search, loose-weight ceiling, and `register_catalog_item_and_add_line` RPC
9. `09_merge_catalog_items.sql` — Safe duplicate SKU merge and alias redirection RPC
10. `10_security_fixes.sql` — Revoke public/anon execute on `register_catalog_item_and_add_line`; filter `is_active` in `resolve_item_by_alias`
11. `11_catalog_selling_mode.sql` — Default `kg` items (non-Oils) to `loose_weight` in `register_catalog_item` + read-only suspect audit query
12. `12_drop_anon_read.sql` — Drop unused anon SELECT policies (after verifying no client uses anon key)
13. `13_revoke_merge.sql` — Revoke public/anon execute on `merge_catalog_items`

> [!IMPORTANT]
> Take a backup first (`scripts/backup.ps1` → external folder). Never re-apply or modify migrations `01` through `09`. Only apply new additive migrations `10` to `13`.

---

## 5. Post-Deployment Verification (Go / No-Go Gate)

Execute these checks on the live URL from a mobile device (Android Chrome):

- [ ] **Liveness / Health Probe**: `curl.exe -s https://<cloud-run-url>/api/health` returns `200 OK` with `{ "status": "healthy" }`.
- [ ] **Detailed Health (PIN-protected, R4.5)**: `curl.exe -s -H "x-shop-pin: <PIN>" https://<cloud-run-url>/api/health/details` reports `db.status: "ok"` and `geminiConfigured: true`.
- [ ] **PIN Gate & Rate Limit (Q5.5)**: Accessing `/api/sessions` without `x-shop-pin` returns `401 Unauthorized`; repeating wrong PIN 10+ times returns `429`.
- [ ] **60-min WebSocket Reconnect (Q5.5)**: Session stays connected past 65 min and silently reconnects to the same bill.
- [ ] **WebSocket Gateway**: Open the application, enter the production `SHOP_PIN`, and verify `Live Ready` green indicator.
- [ ] **Hold-to-Talk Billing**: Hold mic and speak "chini aadha kilo"; verify that loose-weight ceiling calculates ₹58 for ₹115/kg Sugar.
- [ ] **Finalize Bill**: Tap "Finalize Bill"; verify bill row lock, customer name lock, and status displays `Finalized (Read-only)`.
- [ ] **Reopen Bill**: Tap "Reopen Bill"; verify bill status transitions to `resumed` and allows additions without repricing.
- [ ] **History Search**: Open Bills drawer; verify search by customer name, date range, and token number.

---

## 6. Rollback Guidance

If an unforeseen defect is detected in production:
1. Revert Cloud Run traffic immediately to the previous stable revision:
   ```bash
   gcloud run services update-traffic kirana-voice-billing --to-revisions=PREVIOUS_REVISION=100
   ```
2. Migrations `08` and `09` are strictly additive and backward-compatible with previous application code. No database rollback is required.
