# Cloud Run Single-Instance Production Release Checklist

This checklist documents the deployment and operational lifecycle for **Kirana Voice Billing** on Google Cloud Run.

---

## 1. First-time setup (once per Google Cloud project)

You need a project with billing enabled and the `gcloud` CLI installed. Run these in PowerShell and replace `YOUR_GCP_PROJECT`.

```powershell
gcloud auth login
```

```powershell
gcloud config set project YOUR_GCP_PROJECT
```

```powershell
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

```powershell
gcloud artifacts repositories create kirana --repository-format=docker --location=asia-south1
```

### Secrets

Create these four in the Cloud Console (**Security → Secret Manager → Create secret**) and paste each value there. Do not pipe values from PowerShell: it adds a line break to the secret.

| Secret Name | Value |
| :--- | :--- |
| `SHOP_PIN` | At least 6 digits and not `1234`. Production refuses to start otherwise. |
| `GEMINI_API_KEY` | Gemini API key |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key |

### Permissions

Cloud Run reads the secrets, and new projects also run builds, as the Compute Engine default service account. Find the project number:

```powershell
gcloud projects describe YOUR_GCP_PROJECT --format="value(projectNumber)"
```

Grant both roles, replacing `PROJECT_NUMBER`:

```powershell
gcloud projects add-iam-policy-binding YOUR_GCP_PROJECT --member="serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
```

```powershell
gcloud projects add-iam-policy-binding YOUR_GCP_PROJECT --member="serviceAccount:PROJECT_NUMBER-compute@developer.gserviceaccount.com" --role="roles/cloudbuild.builds.builder"
```

---

## 2. Build and deploy

`scripts/deploy.ps1` builds the image with Cloud Build and deploys the service `kirana-server`. See the commands first:

```powershell
.\scripts\deploy.ps1 -ProjectId YOUR_GCP_PROJECT -DryRun
```

Then deploy:

```powershell
.\scripts\deploy.ps1 -ProjectId YOUR_GCP_PROJECT
```

`.gcloudignore` controls what is uploaded to Cloud Build and `.dockerignore` what enters the image. Both leave out `.env*` files, the Android project, migrations, scripts and docs.

---

## 3. Cloud Run Service Deployment Specifications

Cloud Run must be configured with **single-instance concurrency** to preserve counter state consistency and eliminate split-brain billing.

### Deployment flags

`scripts/deploy.ps1` sets `--max-instances=1`, `--min-instances=0`, `--concurrency=80`, `--memory=512Mi`, `--cpu=1`, `--timeout=3600`, `--allow-unauthenticated`, `NODE_ENV=production` and the four secrets above.
> Keep `--min-instances=0` for low cost (request-based billing) or set `1` during shop hours if cold-start delay is unwanted. Always keep `--max-instances=1`.

### Key Architectural Constraints:
1. **`--max-instances=1`**: Strictly required. Kirana Voice Billing uses an active in-memory session tracker and atomic sequence locks. Multiple container instances would fragment pending item confirmations and session tokens.
2. **`--timeout=3600`**: Allows long-running WebSocket sessions (`/ws/live`) to remain connected during active counter operations.
3. **Region Selection**: Recommended `asia-south1` (Mumbai) or nearest low-latency region to Ranchi for minimal packet round-trip latency.
4. **Health Probe**:
   - HTTP Path: `/api/health`
   - Port: `$PORT` (`8080` on Cloud Run)
   - The health endpoint is publicly accessible without PIN authentication and returns `{ status: 'healthy', uptime: <seconds>, timestamp: <iso> }`.

---

## 4. Authoritative Database Migrations

Before promoting traffic to the new revision, verify that all ordered SQL migrations have been executed in sequence on the production Supabase database:

1. `01_init.sql` — Baseline sessions & items
2. `02_item_variants.sql` — Variant grouping
3. `03_data_integrity_and_security.sql` — Access control, daily tokens, atomic price updates
4. `04_security_hardening.sql` — Security hardening & privilege isolation
5. `05_data_integrity_and_tokens.sql` — Integrity constraints & token allocator
6. `06_atomic_price_update_and_repricing.sql` — Atomic price update & open-bill repricing
7. `07_register_catalog_item.sql` — Register catalog item RPC
8. `08_release_bill_lifecycle_catalog.sql` — Finalized bill immutability, customer name search, loose-weight ceiling, and `register_catalog_item_and_add_line` RPC
9. `09_merge_catalog_items.sql` — Safe duplicate SKU merge and alias redirection RPC
10. `10_security_fixes.sql` — Revoke public/anon execute on `register_catalog_item_and_add_line`; filter `is_active` in `resolve_item_by_alias`
11. `11_catalog_selling_mode.sql` — Default `kg` items (non-Oils) to `loose_weight` in `register_catalog_item` + read-only suspect audit query
12. `12_drop_anon_read.sql` — Drop unused anon SELECT policies (after verifying no client uses anon key)
13. `13_revoke_merge.sql` — Revoke public/anon execute on `merge_catalog_items`
14. `14_fix_ambiguous_columns.sql` — Fix "column reference is ambiguous" in adding an item and changing a price. Apply before 12.

A database that has only `01_init.sql` can instead run `supabase/upgrade-from-01.sql` once: all of the above in one transaction, without the sample items of 02.

> [!IMPORTANT]
> Take a backup first (`scripts/backup.ps1` → external folder). Never re-apply or modify migrations `01` through `09`. Only apply new additive migrations `10` to `14`.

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
1. Send traffic back to the previous revision:
   ```powershell
   .\scripts\deploy.ps1 -ProjectId YOUR_GCP_PROJECT -RollbackRevision PREVIOUS_REVISION
   ```
2. No database rollback is planned. Migrations `10` to `14` only change functions, defaults and access policies.
