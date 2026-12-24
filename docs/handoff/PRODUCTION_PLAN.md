# Production plan: one shop, online first

**Written:** 2026-12-24, at commit `6e37d49` on `android/quality`.
**For:** Antigravity CLI (implements) and the owner (approves the [H] steps).

This file sets the order of all remaining work and adds the tasks needed for daily production use. It replaces the wave order in [`STAGE_Q_EXECUTION_PLAN.md`](STAGE_Q_EXECUTION_PLAN.md). Task details for `Q…` IDs stay in [`QUALITY_AND_RELEASE_PLAN.md`](QUALITY_AND_RELEASE_PLAN.md) §5, and its rules (§2) and local setup (§3) still apply. **Where documents disagree, this file wins.**

## 1. Owner decisions (2026-12-24)

- **One shop, one operator, one shared PIN.** No accounts, no multi-shop.
- **Online first.** Offline sync (P5, Q7) is decided after real use.
- Budget concern: keep hosting cost low. Gemini and Supabase costs are tracked separately (R4.6).

## 2. Definition of production ready

1. The owner can add an item and change a price by voice, including pack prices ("25 ka 250 gram"), and always sees what was saved.
2. A wrong price never reaches the catalogue without the owner seeing it first.
3. Catalogue and bills are backed up, and a restore has been tried once.
4. The server runs without the owner's PC, and only the PIN holder can read or write data.
5. A signed release APK runs on the owner's phone for one full week with no lost or duplicated line and no crash.

## 3. Session prompt

Paste from the repo root. Replace `<R>` with the phase.

```text
You are EXECUTING an approved plan, not redesigning it.
Read first, in this order:
1. GEMINI.md
2. docs/handoff/PRODUCTION_PLAN.md (all of it)
3. docs/handoff/QUALITY_AND_RELEASE_PLAN.md §2, §3, and §5 for Q tasks
4. docs/handoff/IMPLEMENTATION_PLAN.md §4, §5.4 and §7
5. docs/handoff/PROGRESS.md
Then run: git status ; git log --oneline -5

SCOPE: Phase <R> only, tasks in the listed order, on branch android/quality.
- One commit per task. Finish and verify a task before starting the next.
- Each bug fix needs a test that fails on an ASSERTION before the fix.
- Never write to live Supabase, call real Gemini, apply a migration or
  deploy without an approved [H] checkpoint.
- Paste real gate output into PROGRESS.md.
- If a task is blocked or the code contradicts the plan, log the evidence
  and stop.
End with: task IDs and statuses, files changed, commands and real results,
checkpoints or blockers, next task.
```

Gates: **WEB** `pnpm test:all` with placeholder keys. **AND** `.\gradlew.bat test assembleDebug`. **UI** `.\gradlew.bat connectedDebugAndroidTest`. **REL** `.\gradlew.bat assembleRelease`.

## 4. Phases

| Phase | Goal | Leave only when |
|---|---|---|
| **R1** | Voice catalogue works and is safe | R1 tests pass; the owner's phrase run passes (R1.7) |
| **R2** | Manage the catalogue on the phone | Add, price change and archive work on the phone |
| **R3** | Finish and test the UI | AND, UI pass; the owner's manual run is clean |
| **R4** | Protect data | Migrations applied; restore tried once |
| **R5** | Server online | Health check passes on Cloud Run; wrong PIN refused |
| **R6** | Release APK on the phone | Acceptance script passes |
| **R7** | One week of real use | Definition in §2 met |

---

## R1: voice catalogue

### What is wrong today

The owner said "gota sarso ko database me add karo, Rs. 25 ka 250g" and nothing was saved.

- `register_catalog_item` (`lib/tool-dispatcher.ts`, declaration near line 202) takes `price_text` and `unit_type`. It has **no way to say "per 250 g"**.
- The prompt (`lib/gemini-live-bridge.ts`, rule 9) triggers it only on a unit rate such as "120 rupya kilo".
- `parsePricePhrase` pulls the first number out of a phrase. If the model sends price "25" with `unit_type: 'g'`, the item is saved at **₹25 per gram**.
- Migration 07 does not set `selling_mode`, and migration 08 defaults it to `fixed_unit`. So an item registered by voice in kg is stored as fixed-unit, not loose.

Which branch the model took in the owner's attempt is **not yet known**. R1.0 finds out.

### R1.0 [H]: capture the failing turn
The owner repeats the phrase and shares the server console lines starting `[Gemini Bridge]` (tool name and args, or none). Record them in PROGRESS.md. Also mark Q1.2 with the results of the owner's voice testing so far. Use the real phrase as a test fixture in R1.2.

### R1.1: deterministic pack price
New pure function in `lib/billing/catalog-rate.ts`: input price phrase, per-quantity phrase (optional), unit; output `{ rate, unit, sellingMode, packLabel }` or a clear error.

- Weight ("250g", "paav", "aadha kilo", "100 gram") → unit `kg`, `loose_weight`, rate per kg. Reuse `parseSpokenQuantity`; do not write a second quantity grammar.
- Volume ("500 ml", "litre") → `litre`, `fixed_unit`.
- Packet or piece → `packet` / `piece`, `fixed_unit`. "5 ka 2 piece" gives 2.5.
- No per-quantity → the price is already per unit (today's behaviour).
- **Round the rate DOWN to 2 decimals.** Loose lines are `ceil(qty × rate)`, so rounding up overcharges: ₹10 per 150 g as 66.67 bills 150 g as ₹11.
- New catalogue rows never use unit `g`; convert to `kg`.
- Reject: zero, missing unit, or a rate outside 1–100000.

Tests: table-driven, including 25/250g → 100; 10/150g → 66.66, and 150 g bills ₹10; 25/300g bills 300 g as ₹25; 30/paav → 120; no per-quantity; each rejection. If offline entry in Kotlin needs the same rule, add golden fixtures.

### R1.2: tool, prompt and handler
- Add optional `per_quantity_text` to `register_catalog_item`, `update_catalog_price` and `register_catalog_item_and_add_line` paths. Pass it as spoken; the model never calculates.
- Extend prompt rule 9 and the tool descriptions with pack-price examples, including the owner's phrase, "database me add karo", "daal do", "jod do", and "sarso ka rate 30 rupaye paav karo".
- State that "X ka Y gram" **with** an add/register verb is a catalogue command, and **without** one is a bill line.
- Handlers call R1.1. Update the call description at `gemini-live-bridge.ts` (near line 881) to show the computed rate.
- Duplicate item: answer "Gota Sarso already exists at ₹100/kg. Say 'rate … karo' to change it."

Tests: dispatcher tests with the in-memory store for register, update and duplicate; bridge test that the new argument is passed through.

### R1.3: confirm before saving
A voice catalogue write is parked first, like an ambiguous item (`lib/pending-item-confirmations.ts`), and shown as a card: **"Gota Sarso — ₹100/kg (₹25 per 250 g). Save / Cancel"**. Only Save writes. Applies to new items and price changes, in Android and web.

- Protocol changes stay **additive** (`IMPLEMENTATION_PLAN.md` §5.4). Update `docs/protocol.md`, `contracts/ws/v1` and the Kotlin DTOs together.
- An older app that cannot show the card must get an error message, never a silent write. Use the client's `X-Client` protocol version.
- Keep the existing rule: a same-burst bill line that depends on an unsaved item is blocked, with a message.

Tests: nothing is written before confirm; confirm writes once; expiry and cancel write nothing; reconnect clears the card.

### R1.4: selling mode migration
`supabase/migrations/11_catalog_selling_mode.sql`: `register_catalog_item` sets `selling_mode = 'loose_weight'` for `kg` (except category `Oils`). Include a **read-only** query listing suspect rows (`kg` + `fixed_unit`, or unit `g`). The owner reviews them before any fix. The offline-sync migration in the old plan is renumbered accordingly. Do not apply (R4.2).

### R1.5: never fail silently
If a released HOLD produces no tool call within the timeout, or the call fails, the phone shows a plain message with what was heard when available. Check what exists first; add only what is missing. Tests for both cases.

### R1.6: pin the Gemini model
`GEMINI_MODEL` defaults to a `-latest` alias, which can change behaviour without warning. Look up the current fixed model ID in Google's official docs, set it as the default, and record the source.

### R1.7 [H]: phrase run
Create `docs/voice-phrases.md`: 30 real shop phrases with expected tool and result (bill lines, pack prices, rate changes, overrides, corrections, unknown items, noise). The owner speaks them against a test item name. Record pass or fail per phrase. Target: at least 27 of 30, and **zero wrong prices saved**.

---

## R2: catalogue on the phone

Today the phone can register an item only while billing it; there is no screen to find or fix a price.

- **R2.1 Server:** PIN-protected endpoints to create, change price, rename, add alias and archive (never hard-delete). Reuse R1.1 and the existing price-history RPCs. Tests include wrong PIN and duplicates.
- **R2.2 Android Catalogue screen:** search, list with price and unit, add, edit, archive, confirm price changes. Unit and UI tests.
- **R2.3 [H] Owner choice, build only if wanted:** (a) share a bill as text through the Android share sheet; (b) today's bill count and total. Both are small. Khata and accounting stay out of scope (GEMINI.md).

## R3: finish the UI

1. Q2.6 header on narrow phones, Q2.7 live mic meter.
2. **R3.1:** with the keyboard open in landscape, suggestions and the bill are hidden. Fix, or lock phones to portrait (owner choice).
3. **R3.2:** a History load error appears behind the sheet. Show it inside the sheet.
4. **R3.3:** `scripts/android-dev.ps1` fails when a phone and an emulator are both connected. Add a device choice.
5. Q3.1 UI tests for every control, then Q3.2 **[H]** manual run.
6. Q4.1 staging build, Q4.2 smoothness; Q4.3 only if targets are missed.

## R4: protect data

- **R4.1 [H] Backup first.** Export the live database. Check what backups the current Supabase plan includes. Add `scripts/backup.ps1` (dump to a folder the owner chooses, never into the repo) and write the restore steps. Try one restore into a disposable database.
- **R4.2 [H] Apply migrations 10 and 11** to live Supabase. The owner runs the SQL.
- **R4.3 Anon access.** Migrations 01–03 let the anon key **read** catalogue, bills and price history. Check whether any client still uses the anon key. If none does, add `12_drop_anon_read.sql` and apply it as an [H] step.
- **R4.4 PIN.** Production refuses to start with a PIN shorter than 6 digits. Test it.
- **R4.5 Health.** Add a PIN-protected check that confirms the database answers and Gemini is configured. `/api/health` stays public and minimal.
- **R4.6 [H] Cost.** Record Gemini usage for one day of testing from the owner's Google console, set a budget alert, and decide on the Supabase plan. The free plan pauses a project after a week without activity.

## R5: server online

- Q5.2 **[H]**. Recommended: `asia-south1`, request-based billing, 1 vCPU, 512 MiB, `--min-instances=0`, `--max-instances=1` (pending confirmations and broadcasts live in memory), `--timeout=3600`.
- **R5.1:** `scripts/deploy.ps1` and `docs/cloud-run-release-checklist.md`: secrets from Secret Manager, never on the command line; image cleanup; rollback to the previous revision. The image was 807 MB: try Next.js standalone output or a production-only install, and keep it only if `docker run` still passes the health check.
- Q5.4 **[H]** deploy (after R4.2). Q5.5 **[H]** smoke test. Confirm repeated wrong PINs return 429 and that a session survives the reconnect after 60 minutes.
- Until then, testing uses ngrok to the owner's PC.

## R6: release APK

- **R6.1:** local crash log viewable in Diag, with no audio and no PIN.
- Q6.1 signing config. Q6.2 **[H]** keystore with two offline backups. Q6.3 signed APK with `KIRANA_BASE_URL` set to the Cloud Run URL. Raise `KIRANA_VERSION_CODE` for every release.
- Q6.4 **[H]** install and run Appendix A plus the R1.7 phrases on the phone, in shop noise.

## R7: one week of real use

The owner notes every wrong row, missed phrase and disconnect. The agent fixes them one per commit. Then decide on offline billing (Q7) from how often the network actually failed.

## 5. What the owner has to do

| Phase | Action |
|---|---|
| R1 | Share the failing turn's log; run the phrase list |
| R2 | Choose share and day-total features |
| R3 | Choose portrait lock or landscape fix; run the manual script |
| R4 | Back up, run SQL, check costs |
| R5 | Choose Cloud Run settings, deploy, type the PIN |
| R6 | Create and back up the key; test on the phone |
| R7 | Use it for a week and note problems |

After each phase, get an independent review of the diff before starting the next.
