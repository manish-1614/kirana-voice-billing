# Stabilisation plan (after the R1–R6 audit)

Date: 2026-12-24. Audited: commits up to `1169774` on `android/quality`.
Implementer: Claude (Sonnet 5.6, medium effort), in one session. Owner steps are marked **[H]**.

## Audit result

The R1–R6 code is in place and its automated gates pass. It is **not yet production ready**:
there is one wrong-price path, one database permission hole, and nothing has been tried
with real voice, the live database or Cloud Run.

| Gate (run on a clean copy of `8308655`) | Result |
|---|---|
| `pnpm test:all` | pass |
| `pnpm build` | pass |
| `tsc --noEmit -p .` | **fail**, 14 errors, all in `*.test.ts` |
| `gradlew test` | pass, 244 tests |
| `assembleDebug`, `assembleStaging`, `assembleRelease` | pass (release is unsigned, server URL is a placeholder) |
| `connectedDebugAndroidTest` (Pixel_10_Pro emulator) | pass, 16 of 16 |
| Production server start with placeholder keys | `/api/health` ok, detailed health needs the PIN |

Not verified by anyone: real Gemini voice, live Supabase, Docker image, Cloud Run, physical phone release build.

## Rules

- Start only after Antigravity has stopped and its changes are committed; rerun the gates first.
- One commit per task. Write the failing test first. Record gate output in `PROGRESS.md`.
- Never print or commit secrets. Migrations are additive; only the owner applies them.

## C1. Connection screen (owner request, do first)

**Status 2026-12-24: done (see `PROGRESS.md`). `ConnectionStatusUiTest` was kept: it covers the billing screen during the 5 s grace.**

**Problem.** While the server is unreachable the billing screen is shown with most controls
disabled. The app retries forever (up to every 15 s) but the screen only says "Reconnecting".

**Behaviour.** The billing screen appears only after the server has answered the connection.
Until then a full-screen connection page is shown, never a blank one.

| Situation | Connection page shows |
|---|---|
| First attempt | "Connecting to the server…" with a progress indicator |
| Still waiting after 10 s | Also says the server is taking longer than usual |
| Server unreachable | "Cannot reach the server" and what to check |
| Phone has no network | "No internet connection" |
| Too many wrong PIN attempts (429/403) | Wait and try again |
| Invalid server address | Says so |

Every state has **Retry**, the server address in use, **Change server or PIN**, and **Diag**.
Automatic retry continues in the background. Messages are in English and Hindi. A wrong PIN
already returns to the PIN screen and stays that way.

**Drop during use.** A short drop (under 5 s, including Cloud Run's routine 60-minute reconnect)
keeps the billing screen so the total does not vanish in front of a customer. After 5 s the
connection page takes over and returns to the same bill once reconnected.

**Connected but voice not configured** opens the billing screen marked "No voice", so manual
billing still works.

| ID | Task | Done when |
|---|---|---|
| C1.1 | One rule deciding billing screen or connection page, including the 5 s grace | unit tests with controlled time |
| C1.2 | Connection page and its messages; Retry and Change server or PIN | screen tests for each row above |
| C1.3 | Open sheets and dialogs do not stay on top of the connection page | screen test |
| C1.4 | Replace `ConnectionStatusUiTest`, which expects the old disabled screen; emulator check with the server off, then on | on-screen tests pass |

Android app only; the web page is unchanged.

## S1. Wrong prices and data safety (before any real use)

**Status 2026-12-24: S1.1–S1.5 implemented (see `PROGRESS.md`). Migration 13 still needs applying.**

| ID | Severity | Problem | Fix | Done when |
|---|---|---|---|---|
| S1.1 | High | Typing `25 ka 250g` in the price box saves **₹25/kg**, not ₹100/kg (reproduced). `30 rupaye paav` saves ₹30/kg. | In `lib/billing/catalog-rate.ts`, accept only an amount in the price (optional ₹, Rs, rupaye). Reject anything with a quantity in it and say to use "Per quantity". Reject money words in "Per quantity". | Tests for both phrases, by screen and by voice tool, save nothing |
| S1.2 | High | `merge_catalog_items` (migration 09) is `security definer` and was never revoked, so a holder of the public anon key can merge catalogue items. | Migration `13_revoke_merge.sql`: revoke from `public, anon, authenticated`, grant `service_role`. Add a read-only query listing functions anon can run. | File committed; **[H]** applies it and runs the query |
| S1.3 | High | A renamed item has no alias for its new name, and the database resolver matches aliases only, so voice cannot find it. | Rename also adds the new name as an alias; reject clashes. | Test: rename, then resolve by new name |
| S1.4 | Medium | Catalogue screen shows the typed text, not the rate that will be saved. The dialog closes before the server answers, so errors lose the typing. | Server preview (dry run) returns the rate; confirm dialog shows e.g. "₹100/kg (₹25 per 250g)". Numeric keyboard. Keep the dialog open on error. | UI test for preview and for rejected input |
| S1.5 | Medium | Archiving cannot be undone, the old name cannot be reused, and an archived item that is a variant-group default still resolves. | Filter `is_active` in the group path; add Restore to the API and screen. | Tests for both |

## S2. Release hygiene

| ID | Task | Done when |
|---|---|---|
| S2.1 | Fix the 14 type errors and add `tsc --noEmit` to `test:all` | gate passes |
| S2.2 | Detailed health returns 503 when degraded, including "database unconfigured" | test |
| S2.3 | Fix the Cloud Run checklist: real migration filenames, one service name, and first-time setup (enable APIs, image repository, secrets, secret access for the service account) | reviewed against `scripts/deploy.ps1` |
| S2.4 | Build the Docker image locally and shrink it from 807 MB (production dependencies only; keep `tsx`, which `start` needs). **[H]** start Docker Desktop first | image runs, health check passes |
| S2.5 | `pnpm build` while the dev server runs overwrites `.next` and the running server then returns errors. Give the two separate output folders | build while running, server still answers |

## S3. Left over from R1–R6

**Status 2026-12-24: S3.1 and S3.2 were completed by Antigravity (`38a4968`); only S3.3 remains.**

| ID | Task | Note |
|---|---|---|
| S3.1 | Landscape keyboard hides suggestions | **[H]** choose: lock phones to portrait (recommended, small) or fix the layout |
| S3.2 | Smoothness audit (old Q4.2) | on the staging build |
| S3.3 | Share bill / day total (R2.3) | **[H]** optional; skip until after the trial week |

## S4. Voice model

The pinned model `gemini-2.5-flash-native-audio-preview-12-2025` shuts down on **31 March 2027**.
Google's recommended replacement is `gemini-live-1` (released 16 December 2026, listed audio price
$3 in / $12 out per million tokens, free tier available).
Sources: <https://ai.google.dev/gemini-api/docs/deprecations>, <https://ai.google.dev/gemini-api/docs/pricing>.

S4.1: try `gemini-live-1` through the `GEMINI_MODEL` setting, adapt the bridge if its protocol
differs, **before** the owner's 30-phrase run so that run only has to be done once.
Keep the old model as the fallback setting.

## Owner steps [H], in order

1. Reinstall the Android app from the new build. The older app refuses voice catalogue changes.
2. Install the PostgreSQL client tools (`pg_dump`) and Google Cloud CLI. Neither is on this PC's PATH.
3. Back up (`scripts/backup.ps1`) and try one restore into a throwaway database.
4. Apply migrations 10, 11 and 13; apply 12 after confirming nothing else uses the anon key.
5. Run the 30 phrases in `docs/voice-phrases.md`. Target 27 of 30 and no wrong price saved.
6. Deploy to Cloud Run, create the release keystore, build the signed APK, install it.
7. One week of real use (R7).
