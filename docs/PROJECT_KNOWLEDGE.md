# Kirana Voice Billing: complete project knowledge

Last updated: 2026-12-24. Read this first. It describes what exists, how it works, what was done,
what is broken and what is waiting. It contains no secrets.

Where older documents disagree with this one, this one and the code win. `README.md`,
`docs/kirana-hld.md` and `docs/build-plan.md` describe the original web app and are partly out of
date (for example, bill updates no longer use Supabase Realtime).

## 1. The product

- **User:** one operator at a family-run kirana (grocery) shop in Ranchi, Jharkhand.
- **Problem:** items are called out aloud; the shopkeeper wrote item, quantity and price by hand and added up.
- **Solution:** hold a button, speak in Hindi or Hinglish ("chini aadha kilo"), and a priced row appears.
- **Not in scope:** multiple shops, user accounts, a general POS, payments, accounting.
- **Owner's goal:** a real production-quality app on their own Android phone, "as good as possible".

## 2. Core behaviour (rules that must not break)

- Hold to talk; never always-listening. One utterance may contain several items; each becomes its own row.
- Prices are **snapshotted** when a line is added. A catalogue price change does not rewrite old bills.
- A negotiated rate applies to one line only and never changes the catalogue.
- Permanent catalogue changes are explicit ("chini ka rate 75 karo"), with confirmation on the app.
- Ambiguous items are never added without an explicit confirmation.
- Bills have a daily token number (Asia/Kolkata). Statuses: open, closed, resumed, finalized. A finalized bill is read-only until reopened.
- Loose-weight line totals are rounded **up** to whole rupees (₹115/kg × 500 g = ₹58).
- The model never writes to the database from free text. It only calls tools; the server parses quantity and price deterministically.

## 3. Architecture

```
Android app (Kotlin, Compose) ─┐
                               ├─ /ws/live (audio + JSON) ─┐
Web app (Next.js, secondary) ──┘  /api/* (REST)            │
                                                server.ts (Node, one instance)
                                                   ├─ Gemini Live (voice → tool calls)
                                                   └─ Supabase PostgreSQL (service role)
```

- The server is the only holder of the Gemini key and the Supabase service-role key. The APK has neither.
- A server must always be running for the app to work. Target host: Google Cloud Run, single instance.
- Pending confirmations and the session map live in server memory, hence `--max-instances=1`.
- One shared shop PIN: `x-shop-pin` header. 10 wrong tries in 5 minutes gives HTTP 429. Production refuses `1234` and PINs under 6 digits. (`docs/protocol.md` still says 4 digits.)
- Protocol contract: `docs/protocol.md` and `contracts/` (`ws`, `rest`, `golden`). Changes must be additive: installed APKs cannot be force-updated.
- Audio: 16 kHz, 16-bit mono PCM, 100 ms frames, about 300 ms pre-roll and tail. No audio comes back.

### Voice
- Model pinned: `gemini-2.5-flash-native-audio-preview-12-2025`, override with `GEMINI_MODEL`. It shuts down **2027-03-31**. Candidate successor: `gemini-live-1` ([deprecations](https://ai.google.dev/gemini-api/docs/deprecations)).
- Tools: `add_line_item`, `edit_last_line_item`, `update_catalog_price`, `register_catalog_item`, `close_bill`, `finalize_bill`, `open_session`, `reopen_bill`, `start_new_bill`.
- The system instruction is in `lib/gemini-live-bridge.ts`; tool definitions and handlers in `lib/tool-dispatcher.ts`.

### Item matching (`lib/item-resolver.ts`)
Group alias → database RPC `resolve_item_by_alias` (exact, then trigram) → **in-memory sample catalogue** (see the serious bug in §8).

## 4. Repository

Path: `C:\Luminary\Projects\kirana-voice-billing` (Windows 11).

| Path | What it is |
|---|---|
| `server.ts` | Next.js plus WebSocket gateway, PIN check, startup validation |
| `lib/` | Voice bridge, dispatcher, resolver, parsers, billing, catalogue admin, Supabase client, tests |
| `app/`, `components/` | Web UI and `app/api/` REST routes |
| `android/app` | UI (`ui/`, `ui/billing/`), `MainViewModel`, `voice/` (controller, connection gate, mic) |
| `android/core/domain` | Kotlin ports of parsers, pricing, resolver, models |
| `android/core/data` | REST, WebSocket, Room cache, encrypted settings |
| `android/core/audio` | Mic capture, push-to-talk state machine, earcons |
| `supabase/` | `migrations/01–14`, `upgrade-from-01.sql`, `seed.sql` (sample items) |
| `scripts/` | `android-dev.ps1`, `backup.ps1`, `upgrade-db.ps1`, `deploy.ps1` |
| `docs/handoff/` | Plans and the progress log |
| `GEMINI.md` | Repository rules for any coding agent |

**Stack:** pnpm 11.8 only (never npm), Next.js 14.2, React 18, `ws`, `tsx`, Supabase JS; Android AGP 9.4.1, Kotlin 2.2.10, Compose BOM 2026.02.01, OkHttp 5.3.2, Room 2.8.5, minSdk 26, targetSdk 37.
**Android id:** `com.example.kiranavoicebilling` (cannot change after first release), debug suffix `.debug`, staging `.staging`, version 0.1.0.

## 5. Settings (names only; never write values down)

`SHOP_PIN`, `GEMINI_API_KEY`, `GEMINI_MODEL` (optional), `NEXT_PUBLIC_SUPABASE_URL` or `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PORT`. Local values are in `.env.local` (never commit or print it). Android release address: Gradle property `KIRANA_BASE_URL`.

## 6. Commands (PowerShell)

```powershell
.\scripts\android-dev.ps1              # offline server + emulator or USB phone (test PIN 4821)
.\scripts\android-dev.ps1 -Mode Real   # real Gemini and real database (asks first)
pnpm dev                               # server only, http://localhost:3000
pnpm test:all                          # type check + web/server tests
pnpm build
cd android; .\gradlew.bat test assembleDebug assembleStaging assembleRelease
cd android; .\gradlew.bat connectedDebugAndroidTest
.\scripts\backup.ps1 -OutputDir "$HOME\Documents\kirana-backups"
.\scripts\deploy.ps1 -ProjectId YOUR_GCP_PROJECT -DryRun
```

- Before tests, blank the Gemini and Supabase variables so nothing touches live services.
- A USB phone reaches the PC with `adb reverse tcp:3000 tcp:3000`; `127.0.0.1` on a phone is otherwise the phone itself. ngrok is an alternative for untethered testing.
- `connectedDebugAndroidTest` uninstalls the debug app afterwards.
- The dev server builds into `.next-dev`, so `pnpm build` no longer breaks it.
- `pg_dump`/`psql` 18 are in `C:\Program Files\PostgreSQL\18\bin` (not on PATH). `gcloud` is installed. Docker Desktop is available.

## 7. History

| When | What |
|---|---|
| 2026-09 to 11 | Web MVP, push-to-talk hardening, multi-item bursts, variants, price overrides, bill lifecycle |
| 2026-12-03 | Owner approves an Android-first plan (server keeps the AI and database keys) |
| 2026-12-20 to 23 | Antigravity CLI builds the Android app (phases P0–P4), then quality stage Q |
| 2026-12-24 | R1–R6 production tasks (Antigravity); then in Claude: audit, stabilisation S1 (price and data safety), C1 connection screen, S2 release clean-up, live database upgrade, Phase 3 plan |

Fixed on 2026-12-24 in the Claude session:
- Pack sizes inside a price no longer become wrong rates; rename keeps a spoken alias; archived items are skipped and can be restored; catalogue price changes show the rate before saving.
- The app shows a connection page until the server answers; a drop under 5 s keeps the bill on screen.
- Test type errors fixed; detailed health returns 503 when degraded; `/api/health` was frozen at build time; the server ignored `SUPABASE_URL`.
- Docker image 807 MB → 454 MB; deployment checklist corrected; `.gcloudignore` added.
- **Adding an item and changing a price failed on every real database** (migration 14).

## 8. Current state

### Git
Branch `android/quality`, 80+ commits ahead of `main`. **Nothing from it has been pushed.** `android/p0` is an older branch.

### Live database (Supabase)
- Upgraded on 2026-12-24 with `upgrade-from-01.sql`: before that it had only migration 01 and the seed.
- Checks after the upgrade passed: functions present, no public (anon) access, no items added.
- About 29 mostly sample items and about 48 test bills. "gota sarso" was corrected to ₹100/kg loose.
- The sample rows of migration 02 (rice and salt variants) were deliberately left out.
- A backup from before the upgrade is in `Documents\kirana-backups`. Take a new one once the real catalogue is entered.

### Not done yet
- Not deployed to Cloud Run. No release signing key. No signed release on the phone.
- 30-phrase real speech check not run. Real voice against the upgraded database not verified.
- `gcloud` project setup commands in the checklist have not been run.

### Known bugs and gaps
1. **Serious:** if the database does not know a name, the server can match a built-in **sample** item and price (`sarso` → sample Mustard Oil ₹145; `maggi` → ₹14). Tested with an empty stand-in database. Plan task A1.
2. No tests run the database functions against PostgreSQL (task A3).
3. Bill area is small; rows are not obviously tappable; the price override field has no number keyboard.
4. Android lacks, compared with the web: duplicate merging, history date/status filters, example phrases, loose/fixed choice and line total in the new-item form.
5. "gota"/"khada"/"sabut" (whole) versus "pisa"/"powder" (ground) is not understood.

## 9. What comes next

`docs/handoff/PHASE3_PLAN.md`, **proposed and waiting for the owner's review. Do not implement it until they approve.** Order: A never bill the wrong thing → B bill screen → C web parity → D shop vocabulary → E real catalogue → F release. Its open decisions: ask when a spice form is unclear; special rate for one line or the whole day; phone or tablet too; download a local Supabase stack for testing.

## 10. Working with the owner

- Types in English; sometimes speaks Hindi on voice. Follows the session from another device at times.
- Wants a plan to review before large changes, and step-by-step help (with screenshots) for dashboard and terminal tasks.
- Keeps hosting cost low.
- The owner alone does: live keys and database changes, deploys, signing key, phone installs, pushing.
- Commit when a task's checks pass; one task per commit; no push unless asked.

## 11. Lessons learned (avoid repeating)

- Passing in-memory tests did not mean the database worked. Check SQL against real PostgreSQL.
- Do not assume migrations are applied: query the database first.
- Copying SQL into the Supabase editor failed repeatedly; a script run in the terminal (`upgrade-db.ps1`) worked.
- A Next.js route that reads nothing from the request is frozen at build time unless marked dynamic.
- Screenshots of the live dashboard are fine, but connection strings and keys must never be pasted into a chat.

## 12. Document map

| File | Use |
|---|---|
| `docs/handoff/PHASE3_PLAN.md` | Next work (proposed) |
| `docs/handoff/PROGRESS.md` | Detailed task log |
| `docs/handoff/STABILISATION_PLAN.md`, `PRODUCTION_PLAN.md` | Most recent completed plans |
| `docs/handoff/IMPLEMENTATION_PLAN.md`, `QUALITY_AND_RELEASE_PLAN.md`, `STAGE_Q_EXECUTION_PLAN.md`, `START_HERE.md` | Earlier plans, written for Antigravity CLI |
| `docs/protocol.md` | Client/server contract |
| `docs/cloud-run-release-checklist.md`, `docs/backup-and-restore.md` | Operations |
| `docs/voice-phrases.md` | Spoken phrases to test |
| `docs/kirana-context.md` | Original product background |
