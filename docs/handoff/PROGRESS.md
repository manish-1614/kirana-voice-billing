# Android-first progress tracker

The agent updates this file at the end of **every** task. Task details and "done when" gates are in [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) §6. Start sessions from [`START_HERE.md`](START_HERE.md).

**Status values:**
- `todo`
- `doing`
- `done`
- `blocked`
- `waiting-human`: an [H] checkpoint is open

Tasks marked **[H]** need the owner. Each commit hash links a task to its commit.

## Task board

> **2026-12-21: Stage Q is the current stage.** Follow [`QUALITY_AND_RELEASE_PLAN.md`](QUALITY_AND_RELEASE_PLAN.md). Its first task, Q0.1, adds the Stage Q table to this file and corrects the stale rows below (P2.1, P2.2, and the P4 commit hashes).

| ID | Task | Deps | Status | Commit | Notes |
|---|---|---|---|---|---|
| P0.1 | [H-lite] Commit pending PTT fix; add `android/` to `.dockerignore` | — | done | `48fcbfa`, `df2f416` | |
| P0.2 | Broadcast targeting (`broadcastToClients` over `clientSessions`; targeted `start_new_bill`) | P0.1 | done | `edc8ddc` | |
| P0.3 | `switch_session` → `SESSION_NOT_FOUND` for an unknown id | P0.2 | done | `ca08a30` | |
| P0.4 | WS auth: `x-shop-pin` header, constant-time compare, rate limit | P0.2 | done | `a002200` | |
| P0.5 | Dispatcher/bridge fixes: `item_id`→`id`, string `price_override`, batch classify | P0.1 | done | `64554b1` | |
| P0.6 | Migration `10_security_fixes.sql` (disposable DB only) | P0.1 | done | `9b57e83` | not executed (no disposable DB configured); live apply in P6.2 |
| P0.7 | `docs/protocol.md` + `contracts/ws/v1` + `connection_ack` version fields | P0.3 | done | `cff25f0` | |
| P1.0 | [H] Android Studio skeleton in `android/`; choose `applicationId` | — | done | `292acc3` | owner kept `com.example.kiranavoicebilling` |
| P1.1 | Modules, version catalog, build types, network security configs | P1.0 | done | `a479bf6` | |
| P1.2 | Protocol DTOs + fixture decode tests | P1.1, P0.7 | done | `67cab83` | |
| P1.3 | `VoiceSocket` with a single ordered outgoing channel | P1.2 | done | `e1e16c3` | |
| P1.4 | `MicCapture` + `PcmRingBuffer` (300 ms pre-roll, 300 ms tail) | P1.1 | done | `b5fd37a` | |
| P1.5 | Minimal UI: PIN, hold button, bill list, one Room entity | P1.3, P1.4 | done | `92e2834` | emulator smoke test passed (no voice); `0fa43d6` documents both session-items shapes |
| P1.6 | [H] Emulator tracer run ("do kilo chini") | P1.5, P0.2 | todo | | needs Gemini key approval |
| P1.7 | [H] Release keystore + signing config | P1.5 | todo | | one-way door |
| P2.1 | `PttStateMachine` + gesture tests | P1.5 | done | `3232c8b` | androidTest not run; see Q0.2 |
| P2.2 | Earcons (`AudioTrack` static) | P1.5 | done | `3232c8b` | batchable with P2.1 |
| P2.3 | `ConnectionManager` (backoff, rebind, 60-min cut, mic silenced) | P2.1 | done | `925b71f` | + API 26–30 `VibratorManager` fix & `ON_PAUSE` PTT cancel |
| P2.4 | Keystore PIN, header auth, debug sheet, audio-source A/B | P2.3, P0.4 | done | `925b71f` | `PinCipher` AES-GCM + `DebugSheet` + `VOICE_COMMUNICATION`+NS + 60s mic cooldown |
| P2.5 | Server: Gemini `goAway`, session resumption, `VOICE_RECONNECTING` | P0.5 | done | `925b71f` | 22/22 bridge tests pass |
| P2.6 | [H] Physical-phone voice check (release APK) | P2.1–P2.5 | todo | | deferred until after emulator testing |
| P3.1 | Server: `/api/catalog/export` (ETag), `catalog_changed`, `/api/sync/bills` | P0.7 | done | `925b71f` | 13 server WS fixtures |
| P3.2 | Server: move PATCH logic to `lib/billing/line-mutations.ts` | P0.5 | done | `925b71f` | 6/6 line-mutation tests pass |
| P3.3 | Room v1 + `CatalogRepository` + `BillRepository` | P3.1, P1.5 | done | `925b71f` | Room `Migration(1, 2)` + schemas `1.json`/`2.json` + Robolectric tests |
| P3.4 | `BillingScreen` core (adaptive; deterministic finalize/undo) | P3.3, P2.1 | done | `925b71f` | `WindowWidthSizeClass` phone/tablet layout |
| P3.5 | Edit sheet, ambiguity banner, unknown item, history, customer name | P3.4 | done | `925b71f` | merge stays web-only; `AmbiguityBannerTest` compiled |
| P3.6 | [H] Online counter script on phone + tablet | P3.5 | todo | | |
| P4.1 | Golden fixtures + `scripts/golden/export.ts` + `golden:check` | P0.1 | done | `788bf25` | 5 golden fixture files; appended to `test:all` |
| P4.2 | Kotlin `parseSpokenQuantity` / `parsePricePhrase` | P4.1, P1.1 | done | `788bf25` | JS `floor(x + 0.5)` + `Number.EPSILON` parity |
| P4.3 | Kotlin pricing + resolver; mutation check | P4.2 | done | `788bf25` | 143/143 domain tests; mutation failed both checks |
| P5.0 | [H] Approve offline sync policy + `O-n` tokens; amend GEMINI.md | P3.6, P4.3 | todo | | one-way door |
| P5.1 | Migration `11_android_sync.sql` (disposable DB only) | P5.0 | todo | | |
| P5.2 | Server `POST /api/sync` (`lib/sync/apply-ops.ts`) | P5.1, P3.2 | todo | | |
| P5.3 | WS protocol v2 (`?v=2`, no bill created on connect) | P5.2 | todo | | |
| P5.4 | Room v2: outbox, token counters, `sync_state`, real migration | P3.3, P5.0 | todo | | |
| P5.5 | `SyncEngine` | P5.4, P5.3 | todo | | |
| P5.6 | Sync UX: `O-n` → `#17 (was O-3)`, badge, conflict actions | P5.5 | todo | | |
| P5.7 | [H] Offline drill on phone | P5.6 | todo | | |
| P6.1 | Diagnostics: sync screen, telemetry CSV, crash file | P5.6 | todo | | |
| P6.2 | [H] Apply migrations 10 + 11; deploy server | P6.1 | todo | | owner runs it |
| P6.3 | [H] Field test (A/B, offline drills, full shift) | P6.2 | todo | | |

## Stage Q task board

> **Order of work:** follow the waves in [`STAGE_Q_EXECUTION_PLAN.md`](STAGE_Q_EXECUTION_PLAN.md), not the row order below.

| ID | Task | Deps | Status | Commit | Notes |
|---|---|---|---|---|---|
| Q0.1 | Bring PROGRESS.md in line with the code | — | done | `460a36b` | |
| Q0.2 | Fresh baseline: all gates, and run the existing UI tests | Q0.1 | done | `3efa454` | 227 unit, 6 androidTest, 24+1 WEB passed |
| Q1.1 | `scripts/android-dev.ps1` helper for local bring-up | Q0.2 | done | `574ac38` | verified Offline mode on Virtual-Phone (`Bill #1`, `No voice`) |
| Q1.2 | [H] Voice tracer on emulator (old P1.6) | Q1.1 | waiting-human | | awaiting owner Gemini/Supabase approval & 4 spoken phrases |
| Q2.1 | B1: keyboard covers the bottom fields | Q0.2 | done | `53c7297` | `imePadding`, hide HOLD when IME open, verticalScroll; 8 screenshots |
| Q2.2 | B2 + B8: safe error handling in the ViewModel, cancel stale suggestions | Q0.2 | done | `a16aa99` | + B10 `RestApi.execute` body `IOException` catch; 233 unit tests |
| Q2.3 | B3: Sign out / change server, and validate the server address | Q0.2 | done | `5b028a0` | + B11 custom server preservation; 237 unit, 9 androidTest, 3 screenshots |
| Q2.4 | B4: denied mic permission UX | Q0.2 | done | `58afb03` | unit + UI tests + 4 emulator screenshots |
| Q2.4b | Mic permission gaps: dismissed dialog, first HOLD after restart | Q2.4 | done | `9b70204` | real auto-deny=4ms vs threshold=800ms; 241 unit, 4 screenshots |
| Q2.5 | B5 + B9: connection status, Reconnect button, offline explanations | Q0.2 | done | `f3f7053` | 229 unit, 8 androidTest, 3 emulator screenshots |
| Q2.6 | B6: header fits narrow phones | Q0.2 | done | `17c3218` | `HeaderNarrowPhoneTest` **passed** on `Pixel_10_Pro(AVD) - 17` |
| Q2.7 | B7: live mic meter in Diag | Q0.2 | done | `17c3218` | `produceState` 66 ms loop on `@Volatile level` |
| Q3.1 | Compose UI tests for every control on BillingScreen | Q2.1–Q2.7 | done | `17c3218` | `BillingScreenTest` **4/4 passed** on `Pixel_10_Pro(AVD) - 17` |
| Q3.2 | [H] Owner runs the manual test script (Appendix A) on the emulator | Q3.1, Q1.2 | waiting-human | | |
| Q4.1 | `staging` build type: optimized like release, debug-signed | Q3.1 | done | `e5e355c` | installed & verified in Mode A on `Pixel_10_Pro` (`docs/evidences/android/Q4.1/`): zero `SerializationException`/`ClassNotFoundException`, `Catalogue (30)` renders |
| Q4.2 | Smoothness audit: recompositions, frame timing, list performance | Q4.1 | done | `38a4968` | cold start best-of-5 = **`521 ms`** (`754/673/521/624/584`); `TalkButton` callbacks wrapped in `rememberUpdatedState`; SwiftShader emulator `gfxinfo`: 256 frames, p50 22ms, p90 38ms, p99 150ms (22.66% janky) — re-measure on real phone in Q6.4 |
| Q4.3 | Baseline Profile (optional; only if Q4.2 shows slow start or jank) | Q4.2 | todo | | |
| Q5.1 | Docker image fixes (D1–D3) and a local image build | Q0.2 | done | `6e37d49` | `node:22-alpine`, `pnpm@11.8.0`, `next.config.mjs`+`tsconfig.json`+`pnpm-workspace.yaml` in runner, `kirana-server:local` `807MB` |
| Q5.2 | [H] Owner decisions: min-instances, region, Supabase plan | Q5.1 | waiting-human | | |
| Q5.3 | [H] Apply migration 10 to live Supabase | Q5.2 | waiting-human | | |
| Q5.4 | [H] Deploy to Cloud Run | Q5.3 | waiting-human | | |
| Q5.5 | Point the emulator at Cloud Run and smoke test | Q5.4 | waiting-human | | |
| Q6.1 | Release signing config read from user-level Gradle properties | Q4.1 | done | `e5e355c` | warns cleanly when absent; `assembleRelease` passes |
| Q6.2 | [H] Create and back up the release keystore (old P1.7) | Q6.1 | waiting-human | | |
| Q6.3 | Signed release APK built and verified | Q6.2, Q5.4 | todo | | waits for Q6.2 + Q5.4 |
| Q6.4 | [H] Install on the physical phone: voice check and counter script (old P2.6, P3.6) | Q6.3 | waiting-human | | |
| Q7 | Go/no-go for offline sync (P5.0) | Q6.4 | todo | | |

## Production plan task board (R1–R7)

| ID | Task | Status | Commit | Notes |
|---|---|---|---|---|
| R1.0 | [H] Capture failing turn `[Gemini Bridge]` logs | waiting-human | | owner repeats phrase and shares server console lines |
| R1.1 | Deterministic pack price (`lib/billing/catalog-rate.ts`) | done | `4065cdb` | 20/20 unit tests pass; floor-rounded to 2 decimals; rejects `g` without pack weight & out-of-range rates |
| R1.2 | Tool, prompt rule 9, pack-price handlers, duplicate message | done | `dfdfd31` | 43/43 dispatcher tests, 27/27 bridge tests |
| R1.3 | Confirm before saving (server pending store + additive protocol + Web/Android cards) | done | `2b9a6c6` | 7/7 pending-catalog tests; 13 client + 15 server contract fixtures; older clients fail closed |
| R1.4 | Migration `11_catalog_selling_mode.sql` + read-only suspect audit query | done | `8edf4b5` | not applied (owner applies in R4.2) |
| R1.5 | Never fail silently (server-side 6s no-tool-call timeout) | done | `2b9a6c6`, `8308655` | fixed to never leak internal `AI Thought` text |
| R1.6 | Pin `GEMINI_MODEL` default to fixed ID | done | `2b9a6c6` | `models/gemini-2.5-flash-native-audio-preview-12-2025` (shutdown 2027-03-31; successor `gemini-live-1`) |
| R1.7 | [H] 30-phrase voice verification run (`docs/voice-phrases.md`) | waiting-human | `f585845` | script committed; owner runs against test item |
| R2.1 | Server PIN-protected catalogue admin API (`/api/catalog/items`) | done | `8ae5bfc` | 9/9 tests pass (auth, pack price, price history, rename, alias, soft-archive, 405 DELETE, legacy `g` guard) |
| R2.2 | Android Catalogue management screen (`CatalogSheet`) | done | `35bc21a`, `8308655` | scrollable dialogs, FlowRow unit chips, confirm price & archive dialogs; UI test compiled |
| R2.3 | [H] Owner choice: share bill as text / today's bill count & total | waiting-human | | |
| R3.1 | Landscape keyboard layout | done | `38a4968` | collapses redundant `Header`/`subtotalBand` when `imeVisible && screenHeightDp < 550`; before/after verified on `Pixel_10_Pro` (`docs/evidences/android/R3.1/`); note Gboard covers ~65% of height so full bill/suggestions need scrolling or portrait |
| R3.2 | History load error inside `RecentBillsSheet` | done | `17c3218` | |
| R3.3 | Device selection in `scripts/android-dev.ps1` | done | `ed6d259` | supports `-Device` and interactive prompt |
| R4.1 | [H] Backup script + restore guide (`scripts/backup.ps1`, `docs/backup-and-restore.md`) | waiting-human | `8ecabeb` | script & doc done; owner runs backup + disposable restore test |
| R4.2 | [H] Apply migrations 10 & 11 to live Supabase | waiting-human | | |
| R4.3 | Anon access check + migration `12_drop_anon_read.sql` | done | `2797bb5` | verified 0 clients use anon key; SQL committed (not applied) |
| R4.4 | Production requires >= 6-digit `SHOP_PIN` | done | `f83acb0`, `d854a26` | 6/6 env-validation tests + updated `health-route.test.ts` |
| R4.5 | PIN-protected `/api/health/details` endpoint | done | `f83acb0` | `/api/health` stays public & minimal |
| R4.6 | [H] Gemini & Supabase cost tracking / plan decision | waiting-human | | |
| R5.1 | `scripts/deploy.ps1` + updated `docs/cloud-run-release-checklist.md` | done | `e49fbff` | Dockerfile slim-down skipped because Docker Desktop was not running |
| R6.1 | Local redacted crash log viewable in Diag (`CrashLog`) | done | `464ac3b`, `8308655` | redacts `pin`, `x-shop-pin`, `token`, `key`, JSON-quoted keys, URL-encoded `%3D`, Bearer |
| R7 | [H] One week of real shop use | waiting-human | | |

## Owner decisions log

| Date | Decision | Value |
|---|---|---|
| 2026-12-03 | Voice brain location | Server keeps it (Cloud Run); the APK holds no Gemini or service-role key |
| 2026-12-03 | Web app | Kept as secondary/admin view |
| 2026-12-03 | Offline | Offline-tolerant bills (Room + sync); voice needs internet |
| 2026-12-03 | Distribution | Sideloaded signed release APK |
| 2026-12-03 | Form factor | Phone and tablet (adaptive layout) |
| 2026-12-03 | Offline token display | Provisional `O-n`, then `#N (was O-n)` |
| 2026-12-20 | `applicationId` | `com.example.kiranavoicebilling` (owner accepted the template value; one-way door acknowledged) |
| | Release keystore created and backed up | *(P1.7)* |
| | Gemini key use approved for local testing | *(P1.6)* |
| | Offline sync pricing exception approved | *(P5.0)* |

## Verified library versions

| Library | Version | Verified at (URL) | Date |
|---|---|---|---|
| kotlinx-serialization-json | 1.9.0 | https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/kotlinx-serialization-json/maven-metadata.xml | 2026-12-20 |
| kotlinx-coroutines | 1.10.2 | https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/kotlinx-coroutines-core/maven-metadata.xml | 2026-12-20 |
| OkHttp | 5.3.2 | https://repo.maven.apache.org/maven2/com/squareup/okhttp3/okhttp/maven-metadata.xml | 2026-12-20 |
| JUnit Jupiter (`:core:domain`) | 6.1.3 | https://repo.maven.apache.org/maven2/org/junit/jupiter/junit-jupiter/maven-metadata.xml | 2026-12-20 |
| KSP | 2.3.16 | https://repo.maven.apache.org/maven2/com/google/devtools/ksp/symbol-processing-api/maven-metadata.xml | 2026-12-20 |
| Room | 2.8.5 | https://dl.google.com/dl/android/maven2/androidx/room/room-runtime/maven-metadata.xml | 2026-12-20 |
| DataStore | 1.3.0 | https://dl.google.com/dl/android/maven2/androidx/datastore/datastore-preferences/maven-metadata.xml | 2026-12-20 |
| Lifecycle | 2.11.1 | https://dl.google.com/dl/android/maven2/androidx/lifecycle/lifecycle-runtime-compose/maven-metadata.xml | 2026-12-20 |
| material3-window-size-class | 1.5.0 | https://dl.google.com/dl/android/maven2/androidx/compose/material3/material3-window-size-class/maven-metadata.xml | 2026-12-21 |
| Robolectric | 4.18.1 | https://repo.maven.apache.org/maven2/org/robolectric/robolectric/maven-metadata.xml | 2026-12-21 |
| OkHttp (CVE check) | 5.3.2 (latest on Maven Central: 5.5.1) | https://repo.maven.apache.org/maven2/com/squareup/okhttp3/okhttp/maven-metadata.xml | 2026-12-21 — CVE-2026-129482 affects `<=5.5.1` (`CertificatePinner` only; unused here) |

## Blockers

*(none)*

### Template vs plan deviations (logged, not blockers)

The Android Studio template differs from IMPLEMENTATION_PLAN §5.3. Per the version rule, template versions are kept; P1.1 aligns the settings that are not versions:

| Setting | Template | Plan | Action |
|---|---|---|---|
| AGP / Kotlin / Gradle / Compose BOM | 9.4.1 / 2.2.10 / 9.6.0 / 2026.02.01 | "as generated" | keep |
| compileSdk / targetSdk | 37 | 36 | keep 37 (SDK 37 is installed; owner can lower) |
| `allowBackup` | true | false | done in P1.1 (`a479bf6`) |
| Java source/target | 11 | 17 (`jvmToolchain(17)`) | done in P1.1 |
| Release `optimization` | disabled | minify + shrink on | done in P1.1; `assembleRelease` (R8) passes |
| HTTP client | Retrofit | Retrofit + OkHttp | OkHttp only; REST surface is one GET, so Retrofit adds nothing |
| Room schema export | not required | exported | `core/data/schemas` committed |
| Gradle daemon toolchain | 25 (`gradle-daemon-jvm.properties`) | JDK 17 | keep; builds pass |

## Session log

Newest entries go first. Each entry lists:
- date
- task IDs
- what changed
- commands run, with a short summary of the **actual** output
- open checkpoints
- next task

### 2026-12-24 — Emulator UI Gate (`connectedDebugAndroidTest`) + Staging Mode A (`Q4.1`/`Q4.2`) + Final Review Fixes
- Additional diff review fixes:
  - `lib/tool-dispatcher.ts`: added `similarity >= 0.85` near-match check to `prepareCatalogConfirmation` (Supabase path) and guarded `registerCatalogItemAndAddLine` against `unitType: 'g'` without `perQuantityText` and rates outside `1–100000`.
  - `app/api/catalog/items/route.ts` & `app/api/health/details/route.ts`: removed `'1234'` fallback in `NODE_ENV=production` (returns 503 if `SHOP_PIN` missing).
  - `scripts/deploy.ps1` & `docs/cloud-run-release-checklist.md`: dropped unused `NEXT_PUBLIC_SUPABASE_ANON_KEY` from required Cloud Run secrets.
- Ran:
  - **WEB** (`pnpm test:all`, blanked external keys): exit `0` (all 29 suites + 5 golden fixtures passed; includes new Test 40b `g` guard).
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest` on `Pixel_10_Pro(AVD) - 17`): `BUILD SUCCESSFUL in 1m 9s` — **`16/16` passed, 0 failures, 0 errors, 0 skipped** (`AmbiguityBannerTest` 2/2, `BillingScreenTest` 4/4, `CatalogConfirmationCardTest` 1/1, `CatalogSheetTest` 1/1, `ConnectionStatusUiTest` 1/1, `HeaderNarrowPhoneTest` 1/1, `MicBlockedNoticeTest` 1/1, `PinScreenAddressTest` 1/1, `TalkButtonGestureTest` 4/4).
  - **Q4.1 / Q4.2 Staging (`app-staging.apk` on `Pixel_10_Pro`, Mode A port 3001 forwarded to emulator 3000)**:
    - Screenshots saved in `docs/evidences/android/Q4.1/` (`staging-pin.png`, `staging-billing.png`, `staging-added-line.png`, `staging-catalogue.png`).
    - Zero `SerializationException`, `ClassNotFoundException`, or app crashes in logcat (only unrelated emulator `android.hardware.uwb-service` HAL abort).
    - Cold start (5 runs): `754 ms`, `673 ms`, `521 ms`, `624 ms`, `584 ms` → **best of 5 = `521 ms`** (target `< 1500 ms`).
    - `gfxinfo` (SwiftShader software GPU, 256 frames across launch + manual search + Catalogue sheet): `58` janky (`22.66%`), p50 `22ms`, p90 `38ms`, p99 `150ms`.
- Open checkpoints: `R1.0`, `R1.7`, `R2.3`, `Q3.2`, `R4.1`, `R4.2`, `R4.6`, `Q5.2`, `Q5.4`, `Q5.5`, `Q6.2`, `Q6.4`, `R7`.
- Next: Owner executes the `[H]` checkpoints starting with **R1.0**, **R4.1**, **R4.2**, **R1.7**, **Q5.2/Q5.4/Q5.5**, and **Q6.2/Q6.4**.

### 2026-12-24 — Production Plan Autonomous Execution (R1–R6 engineering tasks)
- Completed all non-`[H]` engineering tasks across R1–R6 (17 commits on `android/quality`, `4065cdb`..`8308655`) plus an independent read-only diff review (`91a4f4be`) whose blocker/high/medium findings were fixed in `8308655`:
  - Fixed `app/page.tsx` `setCatalogNotification` type mismatch (`{ message, timestamp }`).
  - Rejected pack-price / rate updates on legacy `unit_type = 'g'` items in `lib/tool-dispatcher.ts` and `lib/catalog-admin.ts` to prevent 1000× repricing.
  - Stopped `lib/gemini-live-bridge.ts` from leaking internal `AI Thought` text into `no_tool_call` timeout messages.
  - Added `expected_item_id` verification when confirming a parked `update_catalog_price`.
  - Added open-bill non-override repricing to `lib/catalog-admin.ts` missing-RPC fallback.
  - Added `verticalScroll` + `FlowRow` unit chips to `CatalogSheet.kt` dialogs, accessibility `contentDescription` on compact voice status dot, and expanded `CrashLog.redact()`.
- Ran (all on commit `8308655`):
  - **WEB** (`pnpm test:all` with blanked external keys): exited 0 (all 29 suites + 5 golden fixtures passed; including 20 `catalog-rate`, 43 `tool-dispatcher`, 27 `gemini-live-bridge`, 7 `pending-catalog-confirmations`, 9 `catalog-admin`, 6 `env-validation`, 13 client + 15 server `protocol-contract`).
  - **Next.js Build** (clean `.next`, `pnpm build` with blanked external keys): exited 0 (`Compiled successfully`, `Linting and checking validity of types`, `Generating static pages (14/14)`).
  - **AND + STAGING + REL** (`.\gradlew.bat test assembleDebug assembleStaging assembleRelease`): `BUILD SUCCESSFUL in 38s` (`Suites: 24  Tests: 244  Failures: 0  Errors: 0`; `lintVitalStaging` and `lintVitalRelease` passed).
- Not verified (requires owner `[H]` action or attached device/Docker):
  - `connectedDebugAndroidTest` (no Android device or running emulator attached; `Pixel_10_Pro` AVD is available).
  - `Dockerfile` size optimization (Docker Desktop daemon was not running).
  - Live Gemini voice (`R1.0`, `R1.7`), live Supabase (`R4.1`, `R4.2`), Cloud Run (`Q5.2`–`Q5.5`), release keystore (`Q6.2`), and physical phone (`Q6.4`, `R7`).
- Open checkpoints: `R1.0`, `R1.7`, `R2.3`, `Q3.2`, `R4.1`, `R4.2`, `R4.6`, `Q5.2`, `Q5.4`, `Q5.5`, `Q6.2`, `Q6.4`, `R7`.
- Next: Owner executes **R1.0** (share `[Gemini Bridge]` log lines), **R4.1** (backup + disposable restore), **R4.2** (apply migrations 10 & 11, review suspect query), **R1.7** (30-phrase voice run), then **Q5.2** / **Q5.4** / **Q6.2** / **Q6.4**.

### 2026-12-24 — Q5.1
- Changed:
  - `package.json`: pinned `"packageManager": "pnpm@11.8.0"` (verified `pnpm --version` → `11.8.0`).
  - `Dockerfile`: pinned `corepack prepare pnpm@11.8.0 --activate`; upgraded `base` from `node:20-alpine` to `node:22-alpine` (`pnpm@11.8.0` requires Node.js `>=22.13` for `node:sqlite`); copied `pnpm-workspace.yaml` into both `deps` and `runner` (`esbuild` build allowlist so `pnpm install` and `pnpm start` dependency check succeed); copied `next.config.mjs` and `tsconfig.json` into `runner`.
  - `.dockerignore`: added `contracts/` after confirming `contracts/` is only referenced in JSDoc comments in `lib/protocol.ts`.
  - Extracted `CatalogExport*` interfaces, `computeCatalogEtag`, and `buildCatalogExportPayload` from `app/api/catalog/export/route.ts` into `lib/catalog-export.ts` (and updated `lib/testing/catalog-export.test.ts` import) to fix `next build` route export validation error (`"computeCatalogEtag" is not a valid Route export field`).
- Ran:
  - `docker build -t kirana-server:local .` → succeeded (`IMAGE: kirana-server:local SIZE: 807MB`, Next.js 14.2.35 production build compiled & typechecked cleanly).
  - `docker run` with fake values only (`SHOP_PIN=9137`, `GEMINI_API_KEY=fake-not-real`, `SUPABASE_URL=https://example.invalid`, `NEXT_PUBLIC_SUPABASE_URL=https://example.invalid`, `SUPABASE_SERVICE_ROLE_KEY=fake-not-real`, `NEXT_PUBLIC_SUPABASE_ANON_KEY=fake`) → `tsx server.ts --production` started cleanly and `curl.exe -s http://127.0.0.1:8080/api/health` returned `{"status":"healthy","uptime":2,"timestamp":"2026-12-24T04:23:55.900Z"}` (`[API] GET /api/health -> 200 (193ms)`). Stopped container cleanly afterward.
  - **WEB** (`pnpm test:all` with placeholder external keys): exited 0 in `1m 23s`.
- Open checkpoints: Q1.2 [H] (Wave 2: approve real Gemini key + live Supabase for local testing & speak 4 phrases on emulator), P1.7/Q6.2.
- Next: Owner [H] action on **Q1.2** before proceeding to Wave 3 (`Q2.6`, `Q2.7`, `Q3.1`).

### 2026-12-24 — Wave 1 Gate
- Changed:
  - Fixed Mode A in-memory store split between `tsx` (`server.ts`) and Next.js App Router (`app/api/sessions`, `app/api/catalog`, `app/api/session-items`): anchored `IN_MEMORY_*`, `DYNAMIC_CATALOG_ITEMS`, and `PENDING_STORE` on `globalThis` (`bb4d0dd`), and added Mode A fallback for `PATCH`/`DELETE` `/api/session-items` (`cb398a7`).
  - Verified Wave 1 Appendix A rows on `Virtual-Phone` (`emulator-5554`) in Mode A (`docs/evidences/android/wave1-gate/`):
    - `A1–A3` (`first-run`, wrong PIN `0000` → `"Wrong PIN"`, right PIN `4821` → `Bill #1`, `No voice`).
    - `A4` (keyboard overlaps fixed, verified in Q2.1).
    - `A5` (`chini` `500 g` → `₹22`), `A6` (register `"papad"` at `₹50/kg` → row added & appears in `"papa"` suggestions), `A7` (`1 kilo` edit → `₹44`), `A8` (price override `40` vs catalog `44` → `₹84`), `A9` (delete + Undo), `A12` (`"Ramesh"` persisted across force-stop), `A10` (`Finalize` locks rows → `Reopen Bill` restores edits), `A11` (`New Bill` → `Bill #2`, `History` lists `#2` & `#1 - Ramesh`, switch back to `#1`), `A22` (server down → `Reconnecting` + `Reconnect` + `New Bill` disabled + `History` error without crash → server restart recovers `"No voice"`), `A23` (verified in Q2.4/Q2.4b), `A26` (verified in Q2.3).
- Ran:
  - **AND** (`.\gradlew.bat test assembleDebug --rerun-tasks`): `BUILD SUCCESSFUL in 1m 20s` (`22 suites, 241 tests, 0 failures, 0 skipped`).
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest` on `Virtual-Phone(AVD) - 17`): `BUILD SUCCESSFUL in 56s` (`9/9 tests, 0 failures, 0 skipped`).
  - **WEB** (`pnpm test:all` with placeholder external keys): exited 0 in `1m 25s`.
- Open checkpoints: P1.6/Q1.2 (Wave 2: live Gemini + Supabase voice tracer), P1.7/Q6.2.
- Next: Q5.1 (Docker image fixes & local fake-env build while Wave 2 waits for owner), then Q1.2 [H] checkpoint.

### 2026-12-23 — Q2.1
- Changed:
  - `MainActivity.kt`: added `.consumeWindowInsets(innerPadding)` on both `PinScreen` and `BillingScreen`.
  - `BillingUi.kt`:
    - `PinScreen`: added `.imePadding()` and `.verticalScroll(rememberScrollState())` on the `fillMaxSize()` centered column.
    - `BillingScreen`: added `.imePadding()` on the outer column, hid `talkDock()` when `WindowInsets.isImeVisible && !state.holding`, gave `ledgerCard` `heightIn(min = 0.dp)` so it collapses under IME, added vertical scroll to the phone controls card, and gave the two-pane controls card `Modifier.weight(1f, fill = false)` + vertical scroll.
- Before/after verification (`Virtual-Phone`, `show_ime_with_hard_keyboard=1`):
  - Before (`docs/evidences/android/Q2.1/before-*.png`): PIN screen `"Connect to Counter"` hidden behind keyboard; portrait `Add item` suggestions clipped; landscape `Add item`/`Qty` cut in half.
  - After (`docs/evidences/android/Q2.1/after-*.png`): PIN screen `"Connect to Counter"` visible above keyboard; portrait `Add item` + all 5 suggestions + `Customer name` + controls visible and `HOLD` hidden while IME open, then `HOLD` returns when IME closes; landscape `Customer name` / `Add item` / `Qty` / `Add` visible above IME, and `HOLD` visible when IME closed.
- Ran:
  - **AND** (`.\gradlew.bat test assembleDebug --rerun-tasks`): `23 suites, 241 tests, 0 failures`.
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest`): `9/9` passed (`BUILD SUCCESSFUL in 52s`).
- Open checkpoints: P1.6/Q1.2 (Wave 2), P1.7/Q6.2.
- Next: Wave 1 exit gate (`AND`, `UI`, and Appendix A rows A1–A12, A22, A23, A26 in mode A on emulator).

### 2026-12-23 — Q2.4b
- Changed:
  - `MicPermissionTracker.kt`: injected `clock` + `autoDenyThresholdMs = 800L`, recorded pre-request `shouldShowRationaleBefore` and request start timestamp, always returned `true` from `onHoldWithoutPermission()` so HOLD always launches/probes the OS permission state, and evaluated the 4-row table (`any/true` → `Denied`, `true/false` → `PermanentlyDenied` + notice immediately, `false/false/<800ms` → `PermanentlyDenied` + notice immediately, `false/false/>=800ms` → `NotAsked` + no notice).
  - `MainActivity.kt` & `MainViewModel.kt`: passed `shouldShowRequestPermissionRationale(RECORD_AUDIO)` before launching `micPermission` and logged `KiranaMicPerm` timing/state on result.
  - `MicPermissionTrackerTest.kt`: updated from old 3rd-HOLD refusal assertion (which followed Q2.4 before Q2.4b superseded it) to 5 unit tests covering all 4 table rows, always-launch on HOLD, and clearing notice on grant.
- Before/after verification:
  - Before fix: `MicPermissionTrackerTest` failed on `AssertionError` at line 27 (`blockedNoticeVisible` was `false` after 2nd denial).
  - After fix (`.\gradlew.bat test assembleDebug --rerun-tasks`): `BUILD SUCCESSFUL in 25s`, `23 suites, 241 tests, 0 failures`.
  - Emulator measurements (`Virtual-Phone`): dismissing dialog took `elapsedMs=2253` (`state=NotAsked notice=false`, next HOLD re-opened `GrantPermissionsActivity`); 2nd denial showed notice immediately (`state=PermanentlyDenied notice=true`); after force-stop & cold restart, 1st HOLD auto-denied in **`elapsedMs=4`** (`state=PermanentlyDenied notice=true`, well under `800ms`). Screenshots saved in `docs/evidences/android/Q2.4b/`.
- Open checkpoints: P1.6/Q1.2 (Wave 2), P1.7/Q6.2.
- Next: Q2.1 (Wave 1, task 5: keyboard overlap and hiding HOLD while IME is open).

### 2026-12-23 — Q2.3
- Changed:
  - Added `ServerAddress.kt` (`normalizeServerAddress`, `serverAddressHost`) in `:core:data` and `ServerAddressTest.kt` (2 tests).
  - `SettingsStore.kt`: added `signOut()` (clears PIN, keeps `serverUrl` + `lastSessionId`) and `clearLastSession()`.
  - `VoiceController.kt`: `disconnect()` now stops the mic and clears `session`/`failureCode`/`message`/`geminiConfigured`; added `clearSession()` and `ensureMicIfForeground()`.
  - `MainViewModel.kt`: `submitPin()` normalizes the submitted URL, preserves custom addresses across 401/sign-out (B11), clears `lastSessionId` + in-memory session when the server address changes, restarts mic if granted in `ALWAYS_FOREGROUND`, and resets `lastId = null` when `session` becomes null; added `signOut()`.
  - `DebugSheet.kt` & `MainActivity.kt`: made `DebugSheet` scrollable and added `"Counter connection"` (host only) + `"Sign out / change server"` with confirm dialog.
  - `BillingUi.kt` (`PinScreen`): validates with `normalizeServerAddress`, disables `"Connect to Counter"` on invalid addresses with hint text, and always submits the normalized address.
  - Tests: `ServerAddressTest` (2 tests), `MainViewModelSignOutTest` (2 tests), `PinScreenAddressTest` (1 Compose UI test).
- Before/after verification:
  - Before fix: `MainViewModelSignOutTest` failed on `AssertionError` (`lastSessionId` not cleared on server change) and `PinScreenAddressTest` failed in `connectedDebugAndroidTest` (Connect enabled for `"not a url"`).
  - After fix: `.\gradlew.bat test assembleDebug --rerun-tasks` → `23 suites, 237 tests, 0 failures`; `.\gradlew.bat connectedDebugAndroidTest` → `9/9` passed (`BUILD SUCCESSFUL in 35s`); emulator screenshots in `docs/evidences/android/Q2.3/` (`diag-signout.png`, `pin-prefilled-after-signout.png`, `resumed-same-bill-after-signin.png`).
- Open checkpoints: P1.6/Q1.2 (Wave 2), P1.7/Q6.2.
- Next: Q2.4b (Wave 1, task 4: mic permission gaps).

### 2026-12-23 — Q2.2
- Changed:
  - `RestApi.kt`: caught `IOException` around `it.body?.string()` in `execute` and resumed with `ApiException(null, ...)` (B10).
  - `MainViewModel.kt`: added `friendly(e)` + `runApi`/`launchApi` suspend helper (rethrows `CancellationException`, maps `ApiException`, `IllegalArgumentException` → `"Invalid server address"`, `Exception` → `"Something went wrong"`), moved all REST calls + `refreshLines` + `refreshCatalog` through it, ensured `loadRecentBills` resets `loading = false` on all failures, and debounced/cancelled `onSuggestionQuery` (120 ms, immediate clear on blank) (B2, B8).
  - `KiranaApp.kt` & `CatalogRepository.kt`: added default-arg constructor seam on `AppContainer` and `open` on `CatalogRepository.searchSuggestions` for Robolectric tests.
  - `android/app/build.gradle.kts`: added `robolectric`, `okhttp-mockwebserver`, `kotlinx-coroutines-test`, `androidx-room-testing` (existing catalog versions) for `:app` unit tests.
  - Tests: added `RestApiTest.disconnectDuringResponseBodyBecomesApiExceptionInsteadOfHanging` and `MainViewModelErrorTest` (3 tests).
- Before/after verification:
  - Before fix: `RestApiTest.disconnectDuringResponseBodyBecomesApiExceptionInsteadOfHanging` failed with `TimeoutCancellationException`, `MainViewModelErrorTest.malformed server address...` and `stale slower suggestion query...` failed with `AssertionError`.
  - After fix (`.\gradlew.bat test assembleDebug --rerun-tasks`): `BUILD SUCCESSFUL in 15s (133 actionable tasks: 133 executed)`. XML count: `21 suites, 233 tests, 0 failures`.
- Open checkpoints: P1.6/Q1.2 (Wave 2), P1.7/Q6.2.
- Next: Q2.3 (Wave 1, task 3: sign out, change server, `ServerAddress` validation).

### 2026-12-23 — Q1.1
- Changed: Added `scripts/android-dev.ps1` (`-Mode Offline|Real`, `-Pin` default `4821`; no-prompt Offline mode sets child-only placeholder env vars so `dotenv` cannot inject `.env.local` and restores parent env on exit; verifies `adb` + connected device, runs `adb reverse tcp:3000 tcp:3000`, polls `/api/health` in a background runspace up to 60 s and prints `"Server healthy — open the app"`, then runs `pnpm dev`).
- Ran:
  - `.\scripts\android-dev.ps1 -Mode Offline` with no device attached → exited 1 (`No Android emulator or device attached`).
  - `.\scripts\android-dev.ps1 -Mode Offline` with `Virtual-Phone` (`emulator-5554`) running → `adb reverse tcp:3000 tcp:3000 active.`, `Server healthy — open the app`, signed in with `4821` → `docs/evidences/android/Q1.1/offline-bill1-no-voice.png` (`Bill #1`, `No voice`). Stopped server afterwards.
- Open checkpoints: P1.6/Q1.2 (Wave 2), P1.7/Q6.2.
- Next: Q2.2 (Wave 1, task 2: safe error handling in `RestApi` + `MainViewModel`, cancel stale suggestions).

### 2026-12-23 — Q2.5
- Changed:
  - `BillingUi.kt`: updated status pill text (`Connecting` → `"Connecting"`, `Reconnecting` → `"Reconnecting"`, `Failed`/`Disconnected` → `"Offline"`, `Connected` → `"Online"`/`"No voice"`), kept `Reconnect` visible in `talkDock` for `Reconnecting`/`Failed`/`Disconnected`, added `"Waiting for the server — bills start when connected / सर्वर से जुड़ने का इंतज़ार"` above manual entry when `session == null`, and passed `canStartBill = state.connection == Connection.Connected` to `ControlsBar`.
  - `ControlsBar.kt`: added `canStartBill: Boolean = true` to disable `New Bill` when not connected while keeping `History` enabled.
  - `VoiceController.kt` & `MainViewModel.kt`: added `reconnectNow()` so tapping `Reconnect` during `Backoff`/`Connecting` kicks `link.onNetworkAvailable()` on the existing loop instead of spawning a duplicate loop, falling back to `connectIfReady(force = true)` only when `AuthFailed`/`BadAddress`/`Stopped`.
  - Tests: added `ConnectionManagerTest` backoff-kick single-socket test and `ConnectionStatusUiTest` in `androidTest`.
- Before/after verification:
  - Before fix: `ConnectionStatusUiTest` failed on `emulator-5554` (`BUILD FAILED in 26s`).
  - After fix (Mode A emulator check): `docs/evidences/android/Q2.5/connected-mode-a.png` (`No voice`) → stopped server → `docs/evidences/android/Q2.5/reconnecting-with-button.png` (`Reconnecting` pill, `Reconnect` button visible, `New Bill` disabled, `History` enabled) → restarted server and tapped `Reconnect` → `docs/evidences/android/Q2.5/reconnected-no-voice.png` (`No voice` within 2 s).
- Ran:
  - **AND** (`.\gradlew.bat test assembleDebug --rerun-tasks`): `20 suites, 229 tests, 0 failures`.
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest` on `Virtual-Phone(AVD) - 17`): `BUILD SUCCESSFUL in 35s`, `8/8` tests passed (`AmbiguityBannerTest` 2/2, `MicBlockedNoticeTest` 1/1, `ConnectionStatusUiTest` 1/1, `TalkButtonGestureTest` 4/4).
- Open checkpoints: P1.6/Q1.2 (live Gemini voice test on emulator), P1.7/Q6.2 (release keystore).
- Next: Q1.1 (`scripts/android-dev.ps1`) and Q1.2 (`[H]` voice tracer on emulator), or remaining Q2 UI fixes (`Q2.1`–`Q2.3`, `Q2.6`–`Q2.7`).

### 2026-12-23 — Q2.4
- Changed:
  - Added `MicPermissionTracker` (`MicPermissionState`: `Granted`, `NotAsked`, `Denied`, `PermanentlyDenied`) in `android/app/src/main/java/com/example/kiranavoicebilling/voice/MicPermissionTracker.kt`.
  - Wired `MainViewModel.kt`, `MainActivity.kt`, and `ui/BillingUi.kt` (`NoticeStrip` action button) so pressing `HOLD` when `PermanentlyDenied` does not re-launch the system prompt and shows `"Microphone blocked. Allow it in Settings / माइक की अनुमति दें"` with `"Open settings"` (`ACTION_APPLICATION_DETAILS_SETTINGS`). Returning via `ON_START` clears the strip once granted.
  - Added `MicPermissionTrackerTest.kt` (unit test) and `MicBlockedNoticeTest.kt` (Compose UI test).
- Before/after verification:
  - Before fix: `compileDebugAndroidTestKotlin` failed on `MicBlockedNoticeTest.kt` (`No parameter with name 'micBlocked' found`), and emulator screenshot `docs/evidences/android/Q2.4/before-blocked-no-notice.png` showed no notice after denying twice and pressing `HOLD`.
  - After fix: `docs/evidences/android/Q2.4/after-blocked-strip.png`, `docs/evidences/android/Q2.4/after-open-settings.png`, and `docs/evidences/android/Q2.4/after-granted-strip-gone.png` verified on `Virtual-Phone` (`emulator-5554`).
- Ran:
  - **AND** (`.\gradlew.bat test assembleDebug --rerun-tasks`): `BUILD SUCCESSFUL in 56s (129 actionable tasks: 129 executed)`. XML count: `228 tests, 0 failures, 0 skipped` across 19 suites (includes `MicPermissionTrackerTest`).
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest` in `task-205` on `Virtual-Phone(AVD) - 17`): `> Task :app:connectedDebugAndroidTest`, `BUILD SUCCESSFUL in 51s` (`7/7` tests passed in `TestRunner`: `AmbiguityBannerTest` 2/2, `MicBlockedNoticeTest` 1/1, `TalkButtonGestureTest` 4/4).
- Open checkpoints: P1.6/Q1.2 (live Gemini voice test on emulator), P1.7/Q6.2 (release keystore).
- Next: Q2.5 (B5 + B9: connection status, Reconnect button, offline explanations).

### 2026-12-23 — Q0.2
- Changed: Recorded fresh baseline gate results in `docs/handoff/PROGRESS.md` (`Q0.1` hash `460a36b`).
- Ran:
  - **AND + REL** (`.\gradlew.bat test assembleDebug assembleRelease --rerun-tasks`):
    `> Task :app:packageRelease`, `> Task :app:assembleRelease`, `BUILD SUCCESSFUL in 2m 15s (254 actionable tasks: 254 executed)`. XML count across 19 suites: `227 tests, 0 failures, 0 skipped`.
  - **UI** (`.\gradlew.bat connectedDebugAndroidTest` on `Virtual-Phone(AVD) - 17` / `emulator-5554`):
    `> Task :app:connectedDebugAndroidTest`, `BUILD SUCCESSFUL in 55s`. `6/6` tests passed: `AmbiguityBannerTest` (`2/2`: `selectingCandidateDoesNotAutoSubmitUntilConfirmTapped`, `dismissButtonInvokesCallbackWithoutConfirm`) and `TalkButtonGestureTest` (`4/4`: `holdThenRelease`, `secondFingerIsIgnored`, `refusedPressReportsNothingElse`, `systemCancelEndsTheGestureExactlyOnce`).
  - **WEB** (`pnpm test:all` with blanked `GEMINI_API_KEY`, `SUPABASE_*`, `DISPOSABLE_TEST_DB_*`):
    Exited 0 in 1m 24s (`✅ All 6 line mutation tests passed`, `✅ All catalog export (ETag/304) and sync bills tests passed`, `✅ All 5 golden fixtures match TS implementations`).
- Open checkpoints: P1.6/Q1.2 (live Gemini voice test on emulator), P1.7/Q6.2 (release keystore).
- Next: Q2.4 (B4: denied mic permission UX), then Q2.5 (B5 + B9: connection status, Reconnect button, offline explanations).

### 2026-12-23 — Q0.1
- Changed: Reconciled `docs/handoff/PROGRESS.md` with repo history (`P2.1`/`P2.2` → `3232c8b`, `P4.1`–`P4.3` → `788bf25`) and added the Stage Q task board on branch `android/quality`.
- Not yet verified (per `QUALITY_AND_RELEASE_PLAN.md` §1.2):
  - Voice end to end on Android (mic → server → Gemini → bill row) — never run (P1.6 is `todo`).
  - Most of the billing screen against a live server (previous emulator check had no server listening on port 3000 and no `adb reverse`).
  - `androidTest` UI tests (`TalkButtonGestureTest`, `AmbiguityBannerTest`) — compiled only, never run.
  - Release build on any device — never installed; no keystore (P1.7) and `KIRANA_BASE_URL` unset.
  - Server Docker image — never built or run.
  - Physical phone — never tested.
- Ran: `git log --oneline` on `PttStateMachine.kt` and `EarconSynth.kt` (`3232c8b`).
- Open checkpoints: P1.6/Q1.2 (live Gemini voice test on emulator), P1.7/Q6.2 (release keystore).
- Next: Q0.2 (fresh baseline across AND, UI, and WEB gates).

### 2026-12-21 — Stage 3 (P4.1–P4.3)
- Changed:
  - P4.1: `contracts/golden/inputs/{quantity,price,pricing,resolver}.inputs.json`, `scripts/golden/export.ts`, 5 generated golden files in `contracts/golden/`, `golden:update` & `golden:check` scripts in `package.json` (`golden:check` appended to `test:all`).
  - P4.2/P4.3: pure Kotlin ports in `:core:domain` (`QuantityParser.kt`, `PriceParser.kt`, `Pricing.kt`, `ItemResolver.kt`) with JS `floor(x + 0.5)` rounding, `Number.EPSILON`, and whole-string trigram padding; `GoldenParityTest.kt` (JUnit 5 parameterized, 143 tests); `golden.dir` wired in `android/core/domain/build.gradle.kts`.
- Ran:
  - Mutation check: temporarily changed `Math.ceil` → `Math.floor` in `lib/billing/pricing.ts` → `pnpm golden:check` exited 1 (`drift detected in contracts/golden/pricing.golden.json`) and after regenerating, `:core:domain:test` exited 1 (`143 tests completed, 2 failed`: `loose_weight|0.5|"kg"|115`, `loose_weight|0.25|"kg"|115`). Reverted and restored.
  - Final `pnpm test:all` (blanked env) and `.\gradlew.bat :core:domain:test test assembleDebug`: see commit follow-up output.
- Open checkpoints: P1.6 (live Gemini voice test on emulator), P1.7 (release keystore), P2.6/P3.6 (physical phone/tablet when ready), P5.0 (offline sync policy approval).
- Next: P1.6 emulator voice test, then P5.0 policy decision when ready for offline sync.

### 2026-12-21 — Stage 0–2 (P2.3–P2.5, P3.1–P3.5)
- Changed:
  - Stage 0: stabilized uncommitted P2.3 (`ConnectionManager`, `NetworkWatcher`, `micSilenced`); fixed API 26–30 `VibratorManager` crash in `AndroidFeedback.kt`; added `ON_PAUSE` PTT cancel in `MainActivity.kt`/`MainViewModel.kt`/`VoiceController.kt`; documented OkHttp `CVE-2026-129482` non-reachability (no `CertificatePinner`, Maven Central latest is still 5.5.1).
  - P2.4: `PinCipher` (Android Keystore AES-GCM alias `kirana_pin` + legacy plaintext migration), `SettingsStore` prefs (`keepScreenOn`, `audioSourceMode`, `warmMicMode`, `pinInQueryFallback`), `MicCapture` `NoiseSuppressor` support, `DebugSheet` (RMS bar, turn telemetry, last 50 events, toggles).
  - P2.5: `lib/gemini-live-bridge.ts` (`sessionResumption`, `contextWindowCompression`, `goAway` rotation, `VOICE_RECONNECTING` error) + 2 new tests (22/22 pass).
  - P3.1/P3.2: `GET /api/catalog/export` (SHA-256 ETag / 304), `GET /api/sync/bills`, `catalog_changed` WS event + fixture (`13` server fixtures), extracted `lib/billing/line-mutations.ts` from `app/api/session-items/route.ts` PATCH.
  - P3.3: Room v2 schema (`Migration(1, 2)`, schemas `1.json`/`2.json`), `CatalogRepository` (ETag + Room variant lookup, A12), `BillRepository`, expanded `RestApi`, Robolectric + MockWebServer tests.
  - P3.4/P3.5: adaptive phone/tablet `BillingScreen` (`WindowWidthSizeClass`), `BillTable`, `ManualItemAdd`, `ControlsBar` (deterministic Finalize/Reopen/Undo/New Bill/`user_text`), `EditItemSheet`, `AmbiguityBanner` (no auto-submit, hardware 1–9 + Enter, cleared on reconnect A11), `AddUnknownItemDialog`, `RecentBillsSheet`, `CustomerNameField`, `AmbiguityBannerTest`.
- Ran:
  - `pnpm test:all` (blanked Supabase/Gemini/Disposable env vars): exit code 0 (24 suites passed).
  - `.\gradlew.bat test assembleDebug assembleDebugAndroidTest`: BUILD SUCCESSFUL in 46s (all modules + Robolectric + MockWebServer + contract tests passed; `androidTest` compiled).
  - NOT verified: live voice (P1.6 Gemini key), live Supabase, physical device (P2.6/P3.6), release APK signing (P1.7).
- Open checkpoints: P1.6 (live Gemini voice test on emulator), P1.7 (release keystore), P2.6/P3.6 (physical phone/tablet when ready).
- Next: Stage 3 (P4.1–P4.3 golden fixtures and Kotlin domain port).

### 2026-12-20 — P1.1–P1.5
- Changed:
  - P1.1 (`a479bf6`): modules `:app`, `:core:domain`, `:core:data`, `:core:audio`; version catalog; debug/release build types (debug cleartext only to 127.0.0.1/localhost; release needs `KIRANA_BASE_URL`); `allowBackup=false`; Java 17; R8 on.
  - P1.2 (`67cab83`): protocol DTOs, tolerant decoder with `Unknown` fallback, fixture contract tests shared with the TS side.
  - P1.3 (`e1e16c3`): `VoiceSocket` with one ordered outgoing channel; PIN in `x-shop-pin` header.
  - P1.4 (`b5fd37a`): `MicCapture`, `PcmRingBuffer`, `UtteranceGate` (300 ms pre-roll, 100 ms chunks, 300 ms tail, `mic_stop` after the last frame).
  - P1.5 (`92e2834`): PIN screen, hold-to-talk button, bill list, Room cache, REST `sessionItems`; `0fa43d6` documents both session-items line shapes and adds REST fixtures.
- Ran:
  - `.\gradlew.bat test assembleDebug` and `assembleRelease`: pass.
  - Emulator smoke test (headless `Virtual-Phone`, local server in in-memory mode with blank Gemini/Supabase env, `SHOP_PIN=4821`): PIN header auth, WS connect, `connection_ack` decode, REST refetch, Room, Compose UI and live `bill_items_changed` updates worked (Sugar ₹88 + Atta ₹19 = ₹107, Bill #1).
  - NOT verified: voice (mic → Gemini → row). Needs the real Gemini key.
  - Emulator and local server stopped afterwards.
- Open checkpoints: P1.6 (Gemini key approval + emulator mic = host audio input), P1.7 (keystore)
- Next: non-[H] work — P2.1/P2.2, P3.1/P3.2, P4.1–P4.3

### 2026-12-20 — P1.0 (commit), P0.4, P0.5, P0.7, P0.6
- Changed:
  - P1.0 (`292acc3`): committed the owner's Android Studio skeleton; added `.idea/`, `.kotlin/`, `*.jks`, `*.keystore` to `android/.gitignore`. Docs/handoff + GEMINI.md Android section committed separately (`dafb1e2`).
  - P0.4 (`a002200`): new `lib/ws-auth.ts` (SHA-256 + `timingSafeEqual`, `x-shop-pin` header with `?pin=` fallback, 10 failures / 5 min / client then 429 + `Retry-After`), applied to REST `/api/*` and the WS upgrade in `server.ts`; `lib/testing/ws-auth.test.ts`, `test:ws-auth`. Client key = rightmost `x-forwarded-for` entry (Cloud Run appends it), else socket address. Assumption to confirm on the first deploy.
  - P0.5 (`64554b1`): `normalizeResolverRows` maps RPC `item_id`→`id` at the resolver (A7); `coercePriceOverride` parses a string `price_override` for the pending store (A8); `finalize_bill`/`reopen_bill` classified `control_mutation` and added to the mixed-batch guards (A9). Tests added to item-resolver, price-parser, tool-call-batch, gemini-live-bridge (Test 20). No `tool-dispatcher.test.ts` case: the dispatcher change is covered through the resolver source fix.
  - P0.7 (`cff25f0`): `docs/protocol.md`, `contracts/ws/v1/{client,server}/*.json` (11 + 12 fixtures), `lib/protocol.ts` (version constants, `buildConnectionAck`), `connection_ack` now carries `protocolVersion:1`, `serverVersion`, `minAndroidVersionCode:0`; `lib/testing/protocol-contract.test.ts` runs the real bridge and handlers against the fixtures.
  - P0.6 (`9b57e83`): `supabase/migrations/10_security_fixes.sql` (revoke `register_catalog_item_and_add_line` from public/anon/authenticated; `resolve_item_by_alias` filters `is_active`).
- Ran:
  - Safety: reading `.env.local` was blocked by the permission rules, so it was not read. All test runs used blanked `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `DISPOSABLE_TEST_DB_*` (dotenv does not override variables that are already set). Only grep over the code confirmed Supabase is reached only through those variables.
  - `.\gradlew.bat test assembleDebug` on the skeleton: BUILD SUCCESSFUL in 41s.
  - `pnpm test:all` after P0.4, P0.5, P0.7: exit code 0 each time (22 suites after P0.7, including the new `ws-auth` and `protocol-contract`).
  - `pnpm exec tsc --noEmit`: only the pre-existing strictness errors in older test files (e.g. `item-resolver.test.ts:108`); none in new or modified source files.
  - P0.6: not executed against any database (no `DISPOSABLE_TEST_DB_URL`).
- Open checkpoints: none
- Next: P1.1 (modules, version catalog, build types, network security configs)

### 2026-12-03 — P0.1, P0.2, P0.3
- Changed:
  - P0.1: Created branch `android/p0` from `main`. Committed owner PTT race fix (`app/page.tsx`, `components/BillingControls.tsx` → `48fcbfa`); added `android/` to `.dockerignore` (`df2f416`).
  - P0.2 (`edc8ddc`): Extracted pure `selectBroadcastTargets` in `server.ts`, updated `broadcastToClients` to iterate `clientSessions` instead of `clientBridges` (A1), targeted `start_new_bill` `session_updated` to `newContext.sessionId` and requesting socket `ws` (A2), added `lib/testing/ws-broadcast.test.ts`, and registered `test:ws-broadcast` in `package.json` (`test:all`).
  - P0.3 (`ca08a30`): Added `getSessionById` in `lib/tool-dispatcher.ts` (exact ID lookup, returns `null` on miss), extracted `handleSwitchSession` in `server.ts` so unknown `switch_session` returns `error{code:'SESSION_NOT_FOUND', sessionId}` without altering binding/bridge/pending state or allocating a bill (A3), added `SESSION_NOT_FOUND` toast handling in `app/page.tsx`, added `lib/testing/ws-switch-session.test.ts`, and registered `test:ws-switch` in `package.json` (`test:all`).
- Ran:
  - Safety check (`Select-String` across test files, env var check): `test:all` suites do not touch live Supabase (`ws-switch-session.test.ts` explicitly passes `null`/mock client because importing `server.ts` invokes `dotenv.config`).
  - `pnpm test:all` (after P0.1): 18/18 suites passed (exit code 0).
  - `pnpm test:all` (after P0.2): 19/19 suites passed (exit code 0; includes 4 `ws-broadcast` tests).
  - `pnpm test:ws-switch` and `pnpm test:all` (after P0.3): 20/20 suites passed (exit code 0; includes 4 `ws-switch-session` tests).
  - `pnpm exec tsc --noEmit`: exited 1 on pre-existing strictness errors in older test files (`lifecycle.test.ts`, `catalog-merge.test.ts`, `item-resolver.test.ts`, `counter-ergonomics.test.ts`, `tool-dispatcher.test.ts`); 0 errors in modified/new files.
- Open checkpoints: none
- Next: P0.4 (batchable with P0.5)

<!-- Example:
### 2026-12-04 — P0.2
- Changed: server.ts (broadcastToClients loops clientSessions; start_new_bill targeted), lib/testing/ws-broadcast.test.ts, package.json (test:all)
- Ran: `pnpm test:all` → all 19 suites passed
- Next: P0.3
-->

### 2026-12-24 — Stabilisation plan S1 (wrong prices and data safety)
| ID | Status | Commit |
|---|---|---|
| S1.1 pack size in the price box is refused | done | `14adfb4` |
| S1.2 migration 13 locks `merge_catalog_items` | written, **not applied** ([H]) | `ea1a3ab` |
| S1.3 renamed items findable by the new name | done | `1daaa0c` |
| S1.4 rate preview before saving; dialogs stay open on errors | done | `57a4468` |
| S1.5 archived items never resolve; restore added | done | `04aa036` |

- Gates on a clean copy of `04aa036`: `pnpm test:all` 0, `pnpm build` 0, `gradlew test assembleDebug assembleStaging assembleRelease` successful (246 tests, 0 failures).
- `connectedDebugAndroidTest` on the Pixel_10_Pro emulator, same code: successful.
- Not verified: live Supabase (alias write on rename, archived list, restore), real voice.
- The new app needs the new server: price preview and archived list are new endpoints.

### 2026-12-24 — C1 connection screen
- Billing screen appears only after the server answers. Otherwise a connection page with a message, Retry, server address, Change server or PIN, and Diag.
- A drop shorter than 5 s of foreground time keeps the billing screen.
- Gates: `gradlew test assembleDebug assembleStaging assembleRelease` successful (251 unit tests, 0 failures); `connectedDebugAndroidTest` on Pixel_10_Pro successful.
- Emulator check with an offline test server: server off → "Cannot reach the server"; server started → billing opens by itself, marked "No voice"; server stopped → billing for a few seconds, then the connection page.
- Not checked: a physical phone, the "No internet", wrong-PIN-limit and bad-address pages on a device (screen and unit tests only).

### 2026-12-24 — S2 release clean-up
- S2.1 done: test type errors fixed; `test:all` starts with `tsc --noEmit`.
- S2.2 done: `/api/health/details` returns 503 when degraded, including an unconfigured database.
- S2.3 done: checklist rewritten (real migration names, `kirana-server`, first-time setup), `.gcloudignore` added. Reviewed against `scripts/deploy.ps1` (dry run). The `gcloud` setup commands have not been run.
- S2.4 done: image built and run locally with fake settings; 807 MB → 454 MB. Health live, page 200, detailed health 503 (database unreachable, as expected), no PIN → 401, runs as `node`, no `.env` file inside. Not tried against the real database or voice service.
- S2.5 done: dev server uses `.next-dev`; a `pnpm build` while it ran left it working.
- Found and fixed: production served `/api/health` frozen at build time; the server database client ignored `SUPABASE_URL`.

### 2026-12-24 — Live database upgrade prepared (not yet applied)
- The live database has only `01_init.sql` plus the seed and 48 bills; 02–13 were never applied.
- Added `supabase/upgrade-from-01.sql` (one transaction, no sample items).
- Rehearsed on a throwaway local PostgreSQL 18 with stand-ins for Supabase roles, using 01, the seed and made-up bills.
- Found and fixed: `register_catalog_item`, `register_catalog_item_and_add_line` and `update_item_catalog_price` failed every call with "column reference is ambiguous" (migration 14).
