# Android-first Kirana Voice Billing: implementation change plan

| | |
|---|---|
| **Status** | Approved by the owner, 2026-12-03. Ready for execution. |
| **Executor** | Google Antigravity CLI (`agy`) with a Gemini model, one task per session. |
| **Entry point** | [`START_HERE.md`](START_HERE.md) |
| **Progress tracker** | [`PROGRESS.md`](PROGRESS.md) (update it after every task) |
| **Repo rules** | [`../../GEMINI.md`](../../GEMINI.md). Mandatory. Where it and this plan conflict, GEMINI.md wins, except for exceptions this plan explicitly records there after a HUMAN approval. |
| **Supersedes** | "Phase 2 — Android" in [`../build-plan.md`](../build-plan.md) |

This document is meant to be read on its own. You do not need the conversation that produced it.

---

## 1. Why this change

The Next.js web app works on a desktop browser but behaves badly on Android phones, and fixing it in the browser has not worked. The causes are all on the browser side:

- `getUserMedia` starts slowly, so the finger can be released before recording has begun.
- Android suspends the `AudioContext`.
- Pointer and touch handling is fragile.
- The web speech API competes with recording for the microphone.

The owner has decided to build a **native Kotlin Android app** with Android Studio on this Windows machine. It will be installed by **sideloading a signed release APK**.

**The key architectural fact.** The browser is already a thin client. Everything with business logic runs in the custom Node server (`server.ts`, deployed to Cloud Run):

- the Gemini Live connection (`lib/gemini-live-bridge.ts`)
- the 2,400-line billing engine (`lib/tool-dispatcher.ts`)
- item resolution
- Supabase service-role writes
- PIN auth

The browser only does three things: record 16 kHz PCM, stream it over `/ws/live`, and draw the bill. **This change replaces the client, not the system.**

### Owner decisions (locked; do not revisit)

1. **The server keeps the "voice brain".** The Gemini bridge, dispatcher and Supabase writes stay on Cloud Run. The APK must never contain `GEMINI_API_KEY` or `SUPABASE_SERVICE_ROLE_KEY`.
2. **The Next.js UI stays** as a secondary/admin view, for things like catalog merge. Do not break it.
3. **Bills must work offline.** Room is the local store, typed (manual) billing works without network, and voice needs internet. Changes sync when the device is back online. Supabase stays authoritative after sync.
4. **Distribution is a sideloaded signed release APK.** No Play Store.
5. **One adaptive layout:** a single column on phones and two panes at 600 dp or wider (tablets), in both orientations.
6. **Offline bills show provisional tokens `O-1`, `O-2`, …** After sync they show `#17 (was O-3)`.

---

## 2. Current system: facts the implementation depends on

### 2.1 Server

The server is `server.ts`: Next.js plus a `ws` gateway, run with `tsx`. It is deployed to Cloud Run in `asia-south1` with `--min-instances=1 --max-instances=1`, because pending confirmations and WebSocket maps live in memory, and `--timeout=3600`, which cuts every WebSocket after 60 minutes.

**Auth.** One 4-digit `SHOP_PIN`, checked in two places:
- `?pin=` on the WebSocket upgrade (`server.ts:275-277`)
- the `x-shop-pin` header on `/api/*` (`server.ts:239-247`)

**No Supabase Auth.** The anon key can read only catalog tables, and billing tables are service-role only.

**Without Supabase keys** the dispatcher runs **in memory**, using `SEED_CATALOG` from `lib/catalog-data.ts`. This is safe for local testing because it never touches the live database. **Without a Gemini key**, the bridge isn't created and audio is ignored.

### 2.2 WebSocket protocol v1 — `/ws/live?pin=&sessionId=` (`server.ts:291-580`)

**Client → server:**
- binary PCM frames: 16 kHz, 16-bit little-endian, mono, 100 ms = 3200 bytes each
- JSON messages:
  - `ping`
  - `mic_start`
  - `mic_stop{audioMsSent, prerollMs}`
  - `mic_cancel`
  - `user_text{text}`
  - `start_new_bill`
  - `switch_session{sessionId}`
  - `confirm_pending_item{pendingId, selectedCandidateId}`
  - `dismiss_pending_item{pendingId}`
  - `finalize_bill`
  - `reopen_bill{tokenNumber}`

**Server → client:**
- `connection_ack{session, geminiConfigured}`
- `gemini_ready`
- `status_change{listening|processing|ready|idle}`
- `voice_detected`
- `tool_result{tool, status, earcon, message, data, session, latency, telemetry}`
- `item_confirmation_required`
- `confirmation_result`
- `pending_dismissed`
- `session_updated`
- `bill_items_changed`, after which the client re-fetches `GET /api/session-items`
- `error{code}`
- `pong`

### 2.3 REST endpoints (all need `x-shop-pin` except `/api/health`)

| Endpoint | What it does |
|---|---|
| `GET /api/session-items?sessionId=` | List a bill's lines |
| `POST /api/session-items` | Manual add: `{sessionId, itemName, quantityText}` |
| `PATCH /api/session-items` | Edit a line: `{id, quantityText?, priceOverride?, itemId?}` |
| `DELETE /api/session-items?id=` | Delete a line |
| `GET /api/sessions` | Bill history: `search`, `date`, `startDate`/`endDate`, `token`, `status`, `cursor`, `limit` ≤ 50 |
| `POST /api/sessions` | `action` is one of `create`, `get_active`, `update_customer_name`, `finalize`, `reopen` |
| `GET /api/catalog/suggestions?q=` | Item suggestions |
| `POST /api/catalog/register-and-add` | Register a new item and add it to the bill |
| `POST /api/catalog/merge` | Merge two catalog items |
| `GET /api/health` | Health check |

### 2.4 Browser audio behaviour the app must reproduce natively

Sources: `lib/audio/recorder.ts`, `public/audio-worklet.js`, `app/page.tsx:426-607`, `components/BillingControls.tsx`.

- **Warm mic.** The mic stays open while the app is in the foreground.
- **Pre-roll.** A ring buffer keeps the last **300 ms** of audio and sends it when the button is pressed.
- **Release tail.** After release, keep recording for **300 ms**, then flush and send `mic_stop{audioMsSent, prerollMs}`.
- **Minimum hold of 300 ms.** A shorter tap cancels and shows the hint "Keep holding while you speak / दबाकर रखें". Ignore a second finger. Vibrate briefly (15 ms) on press.
- **Timers.** Show a "slow" indicator after 2 s. A watchdog at 8 s sends `mic_cancel` and plays the warning earcon.
- **Cancel** when the app loses focus or goes to the background.
- **Earcons** (`lib/audio/earcon.ts`). The server picks one through `tool_result.earcon`:

  | Earcon | Sound |
  |---|---|
  | chime | 880→1320 Hz exponential over 120 ms, plus a 1320 Hz triangle from 80 ms; gain 0.18 decaying to 0.001 at 280 ms |
  | warning | 440 Hz, then 330 Hz at 120 ms; 250 ms long |
  | start | 600→900 Hz, 60 ms |
  | stop | 700→400 Hz, 60 ms |

- **No model audio is played.** Gemini's audio output is discarded.

### 2.5 Pure domain logic that will be ported to Kotlin (for offline entry and previews)

**`lib/quantity-parser.ts` — `parseSpokenQuantity(rawText, catalogUnitType)`**
- Units are `kg|g|litre|piece|packet`, grouped into weight, liquid and count.
- Hindi number words, for example `aadha`/`adha`/`half` = 0.5, `paav` = 0.25, `dedh` = 1.5, `dhai` = 2.5, plus `sawa`, `sadhe`, `paune`/`pauna` and `darjan`.
- Error codes: `UNIT_MISMATCH`, `NON_POSITIVE_QUANTITY`, `UNRECOGNIZED_QUANTITY`, `EMPTY_QUANTITY`.

**`lib/price-parser.ts` — `parsePricePhrase`**
- Handles ₹, filler words, digits, Hindi number words 1–100, "X sau Y", and English words.

**`lib/billing/pricing.ts`**
- `inferSellingMode`: `litre` or the Oils category means `fixed_unit`; `kg` means `loose_weight`.
- `calculateLineTotal`: `loose_weight` gives `Math.ceil(qtyKg * rate)`; `fixed_unit` rounds to 2 decimals.

**`lib/item-resolver.ts`**
- `normalizeHinglish`
- trigram Jaccard similarity
- `evaluateCandidates`, with these thresholds:
  - exact match → ok
  - score ≥ 0.65 → ok, unless the runner-up is within 0.08, which makes it ambiguous
  - score 0.45–0.64 → ok, unless the runner-up is within 0.15, which makes it ambiguous
  - score < 0.45 → not found
- `matchVariantGroup`

### 2.6 Billing rules (from `docs/superpowers/specs/2026-11-01-single-owner-production-release-design.md`)

- **Lifecycle:** `open` → finalize → `finalized` (read-only, enforced by a DB trigger) → reopen → `resumed` → finalize.
- **Price changes:** a catalog price change re-prices lines only on `open` bills.
- **Tokens:** each new bill gets the next daily token for the Asia/Kolkata date, via the RPC `get_next_customer_token`.
- **Ambiguous items are never inserted automatically.** They wait in a server-memory pending store with a 5-minute TTL until the operator explicitly confirms.

---

## 3. Audit findings (verified in code) and how this plan handles them

### A. Server bugs and gaps

| # | Finding | Fix (task) |
|---|---|---|
| A1 | `broadcastToClients` (`server.ts:189-198`) loops over `clientBridges`, which only contains clients that have a Gemini bridge (`server.ts:320`). Without a Gemini key, no client receives `bill_items_changed` or `session_updated`. | Loop over `clientSessions` instead (P0.2). |
| A2 | `start_new_bill` broadcasts `session_updated` with no target (`server.ts:396-400`), so every device jumps to the new bill. | Send it to the requesting socket and the clients bound to that session (P0.2). |
| A3 | Connect (`server.ts:299`) and `switch_session` (`server.ts:410`) both call `getOrCreateActiveSession`. An unknown id silently binds to, or creates, a different bill and uses up a token. | `switch_session` returns `error{code:'SESSION_NOT_FOUND'}` (P0.3). Protocol v2 stops connect from creating a bill (P5.3). |
| A4 | The PIN is only read from the query string, compared with `!==`, and never rate-limited (`server.ts:275-277`), so it shows up in Cloud Run request logs. | Also accept the `x-shop-pin` header, compare in constant time, and rate-limit to 10 failures per 5 minutes per IP, then return 429 (P0.4). |
| A5 | Offline sync conflicts with GEMINI.md:26-27 ("no client-supplied interpretations", "client UI is not the source of truth"). | HUMAN-approved narrow exception, written into GEMINI.md before any sync code (P5.0). |
| A6 | Web Finalize sends `user_text 'total batao'` through Gemini (`app/page.tsx:612`), so finalizing depends on voice working. | Android uses the deterministic `finalize_bill` WebSocket message, or `POST /api/sessions {action:'finalize'}`. Undo must mirror `handleUndoLastItem` (`app/page.tsx:866`) exactly (P3.4). |
| A7 | When the resolver RPC returns rows that use `item_id`, the code maps `c.id` (`lib/tool-dispatcher.ts:466`, `lib/gemini-live-bridge.ts:665-671`), so ambiguous candidates have no id. | Normalise `item_id` to `id` at the resolver source (P0.5). |
| A8 | `price_override` is declared as a STRING, but the bridge keeps it only when `typeof === 'number'` (`lib/gemini-live-bridge.ts:681`), so a spoken override is lost when the item is confirmed. | Parse the string with `parsePricePhrase` (P0.5). |
| A9 | `classifyToolCall` (`lib/tool-call-batch.ts:38-56`) puts `finalize_bill` and `reopen_bill` in `unknown`, so the mixed-batch guards skip them. | Classify both as `control_mutation` (P0.5). |
| A10 | Migration 08 `register_catalog_item_and_add_line` is `security definer` and has no revoke from anon. `resolve_item_by_alias` does not filter `items.is_active`. | New migration `10_security_fixes.sql` (P0.6). |
| A11 | Pending ambiguity prompts are cleared when the WebSocket closes (`server.ts:533-538`). | The client clears its `AmbiguityBanner` on every reconnect (P2.3). |
| A12 | `GET /api/session-items` takes variant info from the static `SEED_CATALOG` (`lib/item-resolver.ts:99-129`), not from the database. | Android gets variant groups from its own Room catalog cache (P3.3). |
| A13 | The Gemini bridge reconnects without session resumption or `goAway` handling. | Fixed in P2.5. |

### B. Making the plan executable by a CLI agent

| # | Problem | Fix |
|---|---|---|
| B1 | `gradle` is not on PATH, and an agent cannot run the Android Studio New Project wizard. Without it there is no `gradlew` and no matched AGP/Kotlin versions. | P1.0 is a HUMAN task: the owner creates the skeleton in Android Studio. |
| B2 | Agents tend to invent library versions. | Version rule in §4.6. |
| B3 | The machine runs Windows. | Use PowerShell commands (`.\gradlew.bat`). `JAVA_HOME` is Temurin 17; the Android Studio JBR is at `C:\Program Files\Android\Android Studio\jbr`. adb is at `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`. SDK platforms 34 and 36 and build-tools 34/35/36 are installed. |
| B4 | No physical device is attached. An AVD `My-Phone` exists. | Do early tracer runs on the emulator (Extended controls → Microphone → "Virtual microphone uses host audio input"). Acceptance on a physical device is a HUMAN task. |
| B5 | Phases are too large for one agent session. | Tasks are about one day or less, each with "done when" commands. Do one task per session. |
| B6 | Some actions have real-world side effects. | Every such action is a HUMAN checkpoint (§4.5). |
| B7 | The project now has two build systems. | pnpm stays mandatory for the web project. Gradle is used for `android/` only. `android/` is added to `.dockerignore`. |
| B8 | An Android Chrome PTT fix is uncommitted in `app/page.tsx` and `components/BillingControls.tsx`. | Commit it first, in P0.1. Do not mix it into other commits. |

---

## 4. Agent execution protocol (mandatory)

1. **Start of every session.** Read:
   - [`../../GEMINI.md`](../../GEMINI.md)
   - this file
   - [`PROGRESS.md`](PROGRESS.md)

   Then run `git status` and `git log --oneline -5`.
2. **Pick the work.** Take the first task in `PROGRESS.md` whose status is not `done` and whose dependencies are `done`. Do **one task per session** unless the task is marked *batchable*, or [`START_HERE.md`](START_HERE.md) gives a different session scope.
3. **Branches and commits.**
   - Work on branch `android/p<N>` (for example `android/p0`). Create it from `main` if it does not exist.
   - Make one commit per task with the message `<type>(android|server|web|docs): <TaskID> <summary>`.
   - Never use `--no-verify`.
   - Never commit `local.properties`, `*.jks`, `*.keystore`, `.env*`, or any secret.
   - End commit messages with any attribution line that the owner's tooling requires.
4. **Gates.** Run the task's *Done when* commands. Copy a short version of the **actual** output into the PROGRESS.md session log. Never mark a task `done` based on tests you did not run. Never claim device, voice, Gemini or live-database behaviour you did not observe.
5. **HUMAN checkpoints `[H]`.** Stop and print this block, then end the session. Do not work around a checkpoint.
   ```
   ╔══ CHECKPOINT: <type> ══╗
   Task: <id>  Needed: <what>  Why: <one line>
   Owner steps: <exact commands / clicks>
   Reply "done" (or the requested value) to continue.
   ```
   The following always require a HUMAN checkpoint:
   - using the real Gemini key
   - any access to live Supabase
   - applying any migration to a non-disposable database
   - any Cloud Run deploy
   - choosing the `applicationId`
   - creating or using the release keystore
   - installing on a physical device
   - changing a GEMINI.md policy
   - any decision in §7 (one-way doors)
6. **Library versions.** Keep the versions the Android Studio template generated in `android/gradle/libs.versions.toml`.
   - Add a new library only at a version you verified during this session on Google Maven (`https://maven.google.com`) or Maven Central (`https://central.sonatype.com`). Record the URL in the PROGRESS.md log.
   - Never downgrade AGP, Kotlin or Gradle to make a build pass. Record a blocker instead.
7. **Scope discipline.**
   - Do not edit web UI files unless the task names them.
   - Do not refactor beyond the task.
   - Use `pnpm` only for the web project; never use npm or npx.
   - Before running `pnpm test:all` or any test that touches the database, check that the setup cannot write to the live Supabase configured in `.env.local` (GEMINI.md:61-67, 99). Never print `.env.local`.
8. **When blocked** (a build that keeps failing, or a contradiction between this plan and the code):
   - Add an entry under **Blockers** in PROGRESS.md, with the evidence.
   - Set the task to `blocked` and stop.
   - Never weaken a test, a guard or a lint rule just to get past it.
9. **Report format at the end of a session:** task IDs worked on and their statuses, files changed, commands run with their results, blockers, and the next task.

### Gate shorthands

- **WEB:** `pnpm test:all` passes. Do the safety check in rule 7 first.
- **AND:** from `android\`, `.\gradlew.bat test assembleDebug` passes.
- **REL:** from `android\`, `.\gradlew.bat assembleRelease` passes.

---

## 5. Target architecture

```
Android app (Kotlin, Jetpack Compose)                 Cloud Run: server.ts (role unchanged)
 :core:audio  AudioRecord 16 kHz PCM, 300 ms pre-roll ──WSS /ws/live (PCM + JSON)──▶ Gemini Live bridge
 :core:data   OkHttp WS + Retrofit, Room, outbox      ──HTTPS /api/* (x-shop-pin)──▶ tool-dispatcher ─▶ Supabase
              SyncEngine                              ──POST /api/sync (new)──────▶ sync_apply_op RPC
 :core:domain pure Kotlin: parsers, pricing, resolver (golden-tested against the TS originals)
 :app         Compose UI: PIN gate + BillingScreen (sheets/dialogs), manual DI (AppContainer)
```

### 5.1 Repo layout

```
android/                      Gradle project (created by the owner in Android Studio, P1.0)
  settings.gradle.kts, build.gradle.kts, gradle.properties (no secrets), gradle/libs.versions.toml, gradlew.bat
  app/                        MainActivity, KiranaApp (AppContainer), ui/{billing,pin,history,debug}, theme
  core/domain/                kotlin("jvm"): quantity/, price/, pricing/, resolver/, model/, time/
  core/data/                  net/{RestApi, VoiceSocket, protocol/}, db/, repo/, sync/, prefs/, connectivity/
  core/audio/                 MicCapture, PcmRingBuffer, PttStateMachine (no Android types), Earcons, Haptics
contracts/
  ws/v1/{client,server}/*.json   one sample per message type (P0.7)
  golden/inputs/*.json, golden/*.golden.json   shared TS↔Kotlin parity fixtures (P4)
docs/protocol.md              protocol spec (P0.7)
```

There are no `:feature:*` modules. The billing UI is a single screen in `:app`.

### 5.2 Stack

| Area | Choice |
|---|---|
| Build | AGP, Gradle and Kotlin as generated by the Android Studio template. Kotlin Compose compiler plugin. KSP. `jvmToolchain(17)`. |
| UI | Compose BOM + Material 3, `activity-compose`, `lifecycle-viewmodel-compose`, `lifecycle-runtime-compose`, `material3-window-size-class`. **No Navigation library**: routing is driven by state. |
| JSON | `kotlinx-serialization-json` with `Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }` |
| HTTP / WebSocket | OkHttp 5 (also used for the WebSocket) and Retrofit 3 with the kotlinx-serialization converter. **No Ktor.** |
| Database | Room via KSP, `exportSchema = true`, schemas committed under `android/core/data/schemas/` |
| Preferences | DataStore, plus a small Android Keystore AES-GCM wrapper for the PIN. Do **not** use the deprecated `security-crypto`. |
| DI | Manual: an `AppContainer` in `Application` plus `viewModelFactory { initializer { } }`. **No Hilt.** |
| Background work | None at first, because sync runs while the app is in the foreground. Add WorkManager only if field tests show bills left unsynced. |
| Tests | JUnit 5 + kotlin.test (`:core:domain`), JUnit 4 + Robolectric (Room, Compose), OkHttp MockWebServer, Turbine, kotlinx-coroutines-test |

### 5.3 Platform settings

**SDK levels:**
- `minSdk 26`. Check against the owner's devices with `adb shell getprop ro.build.version.sdk`.
- `compileSdk 36` and `targetSdk 36`. With target 36, edge-to-edge is enforced (use `enableEdgeToEdge()` and handle insets), and orientation locks are ignored at 600 dp and wider.

**Permissions:**
- `RECORD_AUDIO`: request at runtime, on the first press of the talk button.
- `INTERNET`, `ACCESS_NETWORK_STATE`, `VIBRATE`.
- **No foreground service.** Check the merged manifest every phase for permissions that libraries add.

**App settings:**
- `android:allowBackup="false"`.
- `FLAG_KEEP_SCREEN_ON` on the billing screen, with a setting to turn it off.

**Network:**
- Main `network_security_config.xml`: `cleartextTrafficPermitted="false"`, and no certificate pinning (Cloud Run certificates rotate).
- `src/debug/res/xml/`: allow cleartext to `127.0.0.1` and `localhost` only.

**Dev loop:**
1. Run `pnpm dev`. Read the port from the log, because it moves to the next free port if 3000 is busy.
2. Run `adb reverse tcp:3000 tcp:3000`.
3. The debug build points at `http://127.0.0.1:3000`.

**Build types:**
- `debug`: `applicationIdSuffix ".debug"`, label "Kirana (dev)", a debug-only override for the base URL.
- `release`: `BuildConfig.BASE_URL` comes from a Gradle property (the Cloud Run HTTPS URL). `isMinifyEnabled = true`, `isShrinkResources = true`. Strip `Log.d`/`Log.v` with `-assumenosideeffects`.

**Signing:**
- The keystore lives at `%USERPROFILE%\.android-keystores\kirana-release.jks`.
- The credentials go in `%USERPROFILE%\.gradle\gradle.properties`: `KIRANA_STORE_FILE`, `KIRANA_STORE_PASSWORD`, `KIRANA_KEY_ALIAS`, `KIRANA_KEY_PASSWORD`.
- Read them with `providers.gradleProperty`. A release build must fail with a clear error if they are missing.
- Never put secrets in `local.properties`.

**Versioning:**
- `KIRANA_VERSION_CODE` in `android/gradle.properties`. Bump it for every APK handed out.
- `versionName` is `0.<phase>.0`.
- Every request sends the header `X-Client: android/<versionName>(<versionCode>); proto=<n>`.

**Install and rollback:**
- Install with `adb install -r app-release.apk` and verify with `apksigner verify --print-certs`.
- **A release app cannot be downgraded without uninstalling it, and uninstalling deletes the local database.** Before any rollback, confirm the app shows 0 pending sync operations.

### 5.4 Protocol compatibility rules (sideloaded APKs fall behind server deploys)

- Within one protocol version, changes are **additive only**: never remove or rename a field or a message type.
- `ServerMessage` is a sealed class keyed on `type`, with an `Unknown` fallback. `tool_result.data` stays a `JsonObject`.
- `connection_ack` gains `protocolVersion`, `serverVersion` and `minAndroidVersionCode`. If the installed APK is older than the minimum, show an "Update required" banner but keep manual entry working.
- [`../protocol.md`](../protocol.md) is the spec. `contracts/ws/v1/**` holds the fixtures, which both the Kotlin tests and a TS test decode.

---

## 6. Task breakdown

**Legend:**
- **[H]**: HUMAN checkpoint (§4.5)
- **Deps**: tasks that must be done first
- **Done when**: commands that must pass, with their output logged

### P0 — Hygiene and server prep (branch `android/p0`)

**P0.1 [H-lite]: Commit the pending PTT fix and update `.dockerignore`.** No deps.
1. Check the WEB safety rule, then run WEB.
2. Commit only `app/page.tsx` and `components/BillingControls.tsx` as `fix(web): P0.1 PTT start/release race on slow mic start`.
3. Add the line `android/` to `.dockerignore` and commit it separately.
4. If WEB fails, stop and ask the owner (`[H]`). Do not "fix" the owner's change.

Done when: WEB passes and `git status` is clean apart from the hand-off docs.

**P0.2: Broadcast targeting** (A1, A2) in `server.ts`. Deps: P0.1.
1. In `broadcastToClients`, loop over `clientSessions` instead of `clientBridges`.
2. Make `start_new_bill` send `session_updated` to the requesting socket and to the clients bound to that session.
3. Pull the targeting logic into a small exported pure helper so it can be tested.
4. Add `lib/testing/ws-broadcast.test.ts` and register it in the `test:all` script in `package.json`.

Done when: WEB passes.

**P0.3: `switch_session` for an unknown id** (A3). Deps: P0.2.
- If the requested session id does not exist, reply `error{code:'SESSION_NOT_FOUND', sessionId}` and keep the current binding.
- The web client must handle that code: show a toast and stay on the current bill. That is the only web change allowed in this task.

Done when: WEB passes, plus a new test.

**P0.4: WebSocket auth hardening** (A4). Deps: P0.2.
- Accept `x-shop-pin` on the upgrade request and keep `?pin` for the browser.
- Compare with `crypto.timingSafeEqual`.
- Keep an in-memory limit of 10 failures per 5 minutes per IP, then return 429. Apply it to both the WebSocket and `/api/*`.
- Add `lib/testing/ws-auth.test.ts`.

Done when: WEB passes.

**P0.5: Dispatcher and bridge fixes** (A7, A8, A9). Deps: P0.1. *Batchable with P0.4.*
- Normalise RPC rows from `item_id` to `id` at the resolver source.
- Parse a string `price_override` with `parsePricePhrase`.
- Classify `finalize_bill` and `reopen_bill` as `control_mutation`.
- Add cases to `tool-dispatcher.test.ts`, `gemini-live-bridge.test.ts` and `tool-call-batch.test.ts`, including DB-shaped mock rows.

Done when: WEB passes.

**P0.6: Migration `supabase/migrations/10_security_fixes.sql`** (A10). Deps: P0.1.
- `revoke execute on function register_catalog_item_and_add_line(...) from public, anon, authenticated; grant execute ... to service_role;`
- `create or replace function resolve_item_by_alias` with an added filter `i.is_active`.
- Follow the conventions of migrations 06 to 09.
- Test only on a disposable database through `lib/testing/disposable-db-gate.ts`. If none is configured, write the migration and log "not executed". **[H]** Applying it to live is done in P6.2.

Done when: WEB passes, and the disposable-DB run is logged or "not executed" is logged.

**P0.7: Protocol doc and fixtures.** Deps: P0.3.
- Write `docs/protocol.md` describing v1 exactly as implemented.
- Add `contracts/ws/v1/client/*.json` and `contracts/ws/v1/server/*.json`, one file per message type.
- Add `protocolVersion: 1`, `serverVersion`, `minAndroidVersionCode: 0` to `connection_ack`.
- Add a TS test that the server's message builders match the fixtures' shape.

Done when: WEB passes.

### P1 — Tracer APK (v1 protocol only; branch `android/p1`)

Goal: a signed APK connects, holds-to-talk, and a voice-added line appears.

**P1.0 [H]: Android Studio skeleton.** Deps: none (can run alongside P0).
- The owner picks the `applicationId` (one-way door).
- In Android Studio: New Project → Empty Activity (Compose). Location `<repo>\android`, Kotlin DSL build, minSdk 26.
- Sync, then Run once on the `My-Phone` AVD.
- The agent then adds `android/.gitignore` (`.gradle/`, `build/`, `local.properties`, `*.jks`, `*.keystore`, `.idea/`, `.kotlin/`, `captures/`) and commits the skeleton.

Done when: AND passes.

**P1.1: Module setup.** Deps: P1.0.
- Create `:core:domain` (kotlin-jvm), `:core:data`, `:core:audio` and `:app`.
- Add version catalog entries, following rule §4.6.
- Add the build types, `BuildConfig.BASE_URL`, both network security configs, and the permissions.

Done when: AND passes.

**P1.2: Protocol DTOs.** Deps: P1.1, P0.7.
- `ServerMessage` sealed class with an `Unknown` fallback, plus the client message types.
- A test that decodes every file in `contracts/ws/v1/**`. Read the path from a Gradle `systemProperty`.

Done when: AND passes.

**P1.3: `VoiceSocket` (OkHttp).** Deps: P1.2.
- Build the URL `ws(s)://…/ws/live?pin=…&sessionId=…`.
- Set `pingInterval(20s)`.
- **Route all binary and JSON frames through one outgoing `Channel`, drained by a single coroutine**, so pre-roll, audio, `mic_start` and `mic_stop` can never be reordered.
- Add a MockWebServer WebSocket test that checks the order: pre-roll, then audio, then `mic_stop`.

Done when: AND passes.

**P1.4: `MicCapture` and `PcmRingBuffer`.** Deps: P1.1.
- Use `AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, CHANNEL_IN_MONO, ENCODING_PCM_16BIT)` with buffer size `max(minBuf*2, 6400)`, on a dedicated thread at `THREAD_PRIORITY_URGENT_AUDIO`.
- Read 20 ms frames of 640 bytes into a 300 ms ring of 15 frames.
- On press: send the pre-roll, then live audio in 100 ms (3200-byte) chunks.
- On release: record a 300 ms tail, send the final chunk, then send `mic_stop{audioMsSent, prerollMs}`.
- Keep the mic warm from `ON_START` to `ON_STOP`.
- Add JVM tests for ring-buffer wraparound and for exactly 300 ms of pre-roll.

Done when: AND passes.

**P1.5: Minimal UI and wiring.** Deps: P1.3, P1.4.
- PIN screen (stored in DataStore, plaintext for now; P2.4 moves it to the Keystore), token, status pill, a basic hold button, and a plain bill list.
- On `bill_items_changed` or `tool_result` with status ok, re-fetch `GET /api/session-items`.
- Add one Room entity `bill_lines_cache`, so that KSP and R8 problems surface now.

Done when: AND passes, plus REL using debug signing if there is no keystore yet. Log which signing was used.

**P1.6 [H]: Emulator tracer run.** Deps: P1.5, P0.2.
1. The owner approves using the real Gemini key with local `pnpm dev`. Without Supabase keys the database stays in memory.
2. The owner runs `adb reverse tcp:3000 tcp:3000`, installs the debug build on `My-Phone` with host mic input turned on, holds the button and says "do kilo chini".

Pass:
- a "Chini 2 kg ₹…" row appears within 3 s
- the server log shows `Audio sent: ≈hold+300ms (preroll: 300ms)`

**P1.7 [H]: Release keystore.** Deps: P1.5.
- The owner creates the keystore (Android Studio → Generate Signed Bundle/APK, or `keytool`) and backs it up in **two offline places**, with the password kept in a password manager.
- The agent wires `signingConfigs.release` so the build fails loudly when credentials are missing.

Done when: REL passes with the real signing config, and `apksigner verify --print-certs` prints the certificate.

### P2 — Voice-loop parity (branch `android/p2`)

**P2.1: `PttStateMachine`.** Deps: P1.5.
- Pure Kotlin with an injected clock.
- States: `Idle → Pressed → Streaming → Tail → AwaitingResult → Idle`, plus `Cancelled`.
- Behaviour:
  - a hold under 300 ms sends `mic_cancel` and shows the hint
  - ignore pointers after the first
  - haptic feedback on press
  - "slow" indicator at 2 s
  - watchdog at 8 s sends `mic_cancel` and plays the warning earcon
  - `ON_PAUSE` cancels
  - pressing while the WebSocket is closed is refused with "Voice offline — type the item"
  - a socket drop mid-hold cancels with a warning
- Port the cases from `lib/audio/recorder.test.ts` and `lib/testing/counter-ergonomics.test.ts`, using virtual time.
- Add a Compose gesture test using `performTouchInput { down(); advanceEventTime(); up() }`.

Done when: AND passes.

**P2.2: Earcons.** Deps: P1.5. *Batchable with P2.1.*
- Port the §2.4 table exactly.
- Synthesize the sounds once at startup and play them with `AudioTrack` in `MODE_STATIC` with `USAGE_ASSISTANCE_SONIFICATION`.
- Add tests for sample count and peak level.

Done when: AND passes.

**P2.3: `ConnectionManager`.** Deps: P2.1.
- Back off with jitter at 0.5, 1, 2, 4, 8, then 15 s. Reconnect immediately on network-available.
- Rebind `sessionId`. Clear pending ambiguities on reconnect (A11).
- Treat the Cloud Run 60-minute cut as routine.
- Close the socket 30 s after `ON_STOP`.
- If the mic is silenced by another app (`AudioManager.AudioRecordingCallback`, `isClientSilenced` on API 29+), show "Mic in use by another app".

Done when: AND passes, plus a MockWebServer reconnect test.

**P2.4: PIN to Keystore, header auth and debug sheet.** Deps: P2.3, P0.4.
- Use an AES-GCM key with alias `kirana_pin`.
- Send the PIN in the `x-shop-pin` header on the WebSocket upgrade, with the query string as a fallback.
- Add a debug sheet (the `VoiceActivityConsole` equivalent) showing turn id, hold ms, pre-roll ms, latency, the last 50 events and the RMS level.
- Add an A/B toggle for the audio source:
  - default: `VOICE_RECOGNITION`, NS and AGC off
  - alternative: `VOICE_COMMUNICATION` with NS on
- Add a "Keep mic ready" setting: Always (foreground) or Only after touch, with a 60 s cool-down. Note that the Android 12+ privacy indicator stays visible while the mic is warm.

Done when: AND passes.

**P2.5: Server, Gemini robustness.** Deps: P0.5.
- In `lib/gemini-live-bridge.ts`, handle `goAway`.
- Enable `sessionResumption` and context-window compression.
- While reconnecting, send `error{code:'VOICE_RECONNECTING'}` instead of silently dropping the turn.
- Before using any config field, check it against the current Gemini Live API docs, and log the URL.

Done when: WEB passes, plus new bridge tests.

**P2.6 [H]: Physical-phone voice check.** Deps: P2.1–P2.5. Use a release APK. All of the following must pass:
- 20 taps under 300 ms produce no server turn
- 20 holds started mid-word keep the first syllable (check the server transcript)
- locking the screen mid-hold cancels the turn
- 10 s in airplane mode, then the app reconnects on its own
- after 60 minutes or more, the reconnect is silent

### P3 — Online parity, with Room as the UI's source (branch `android/p3`)

**P3.1: Server, read-only endpoints.** Deps: P0.7.
- `GET /api/catalog/export`: items (including inactive ones, plus `replaced_by_item_id`, `selling_mode`, `category`), aliases, variant groups and group aliases. Set `ETag` to the SHA-256 of the body and answer `304` when it matches.
- WebSocket broadcast `catalog_changed{etag}` after a price update, a registration or a merge.
- `GET /api/sync/bills?from=YYYY-MM-DD&to=`: bills together with their lines.
- Update `docs/protocol.md` and the fixtures.

Done when: WEB passes, plus the new tests.

**P3.2: Server refactor.** Deps: P0.5.
- Move the PATCH logic in `app/api/session-items/route.ts` into `lib/billing/line-mutations.ts` without changing behaviour. P5.2 reuses it.

Done when: WEB passes.

**P3.3: Room v1 and repositories.** Deps: P3.1, P1.5.
- Tables: `catalog_items`, `item_aliases`, `variant_groups`, `variant_group_aliases`, `catalog_meta`, `bills`, `bill_lines`.
- `CatalogRepository`: send `If-None-Match` on launch, on foreground and on `catalog_changed`.
- `BillRepository`: the UI reads from Room `Flow`s, and server responses are upserted into Room.
- Variant info comes from Room (A12).
- Add Robolectric and MockWebServer tests.

Done when: AND passes.

**P3.4: `BillingScreen` core.** Deps: P3.3, P2.1.
- `WindowSizeClass`: one column on phones, two panes at 600 dp and wider.
- Header: token, connection and Gemini status, and a sync badge placeholder.
- Controls: PTT, subtotal, Finalize, Reopen, Undo, New Bill, and a text box that sends `user_text` (only when voice is online).
- `BillTable`.
- `ManualItemAdd`: autocomplete over the Room catalog, then `POST /api/session-items`.
- **Finalize and Reopen use deterministic messages, and Undo mirrors `handleUndoLastItem` (`app/page.tsx:866`) (A6).**

Done when: AND passes, plus Compose UI tests.

**P3.5: Remaining sheets.** Deps: P3.4.
- `EditItemSheet`: quantity chips such as "1 paav", price override, variant switch, delete. Uses PATCH and DELETE.
- `AmbiguityBanner`: tap a candidate, then Confirm sends `confirm_pending_item` and Dismiss sends `dismiss_pending_item`. Number keys 1–9 should also work with a hardware keyboard.
- `AddUnknownItemDialog` (`register-and-add`, online only), `RecentBillsSheet` (paged `/api/sessions`, switch or reopen), `CustomerNameField`.
- **Catalog merge stays web-only.**

Done when: AND passes, plus Compose tests for the edit flow and confirm/dismiss.

**P3.6 [H]: Online counter script.** Run on a phone, and on a tablet or a resized emulator:
- voice add
- edit to "dedh kilo"
- variant switch
- price override
- undo
- finalize
- reopen from history
- customer name
- confirm an ambiguous item (this exercises A7 end to end)

Totals must match the web view of the same bill exactly.

### P4 — Domain port with golden fixtures (branch `android/p4`; may start after P0 and run alongside P1–P3)

**P4.1: Golden fixture pipeline (TS side).** Deps: P0.1.
- Create `contracts/golden/inputs/{quantity,price,pricing,resolver}.inputs.json`. Seed them with every input from the existing `*.test.ts` files plus edge cases: aadha, adha, paav, dedh, dhai, sawa, sadhe, paune, darjan, gm/gram/kilo, liquids, unit mismatch, empty, zero, negative and punctuation.
- Write `scripts/golden/export.ts`. It runs the **TS implementations** and writes `contracts/golden/*.golden.json` with the full output: `valid`, the normalised quantity, target unit, spoken label, category, error code and error message. Resolver cases use `contracts/golden/catalog.fixture.json`, generated from `SEED_CATALOG` and `VARIANT_GROUPS`.
- Add `pnpm golden:check` (regenerate in memory and diff) and `pnpm golden:update` to `package.json`, and append `golden:check` to `test:all`.

Done when: WEB passes, including `golden:check`.

**P4.2: Kotlin parsers.** Deps: P4.1, P1.1.
- Port `parseSpokenQuantity` and `parsePricePhrase` into `:core:domain`.
- Porting rules:
  - keep money as `Double`
  - use `Math.round`/`floor(x+0.5)` to get JS semantics, **never** Kotlin's half-even `round`
  - follow the TS order of operations line by line
  - keep the TS function names
- Add JUnit 5 `@ParameterizedTest` cases over the golden files, with the path passed in through `systemProperty("golden.dir", …)` and `inputs.dir(...)`.

Done when: `.\gradlew.bat :core:domain:test` passes.

**P4.3: Kotlin pricing and resolver.** Deps: P4.2.
- Port `inferSellingMode`, `calculateLineTotal`, `normalizeHinglish`, the trigram helpers, `evaluateCandidates` and `matchVariantGroup`.
- **Copy the TS in-memory trigram padding, which pads the whole string. Do not copy `pg_trgm`, which pads per word.**
- Add golden tests.

Done when: `golden:check` and `:core:domain:test` both pass. Then change one TS rule on purpose, show that both checks fail, and revert the change. Log all of it.

### P5 — Offline-tolerant bills (branch `android/p5`; the riskiest phase)

This phase covers offline creating a bill, adding, editing, deleting, undo, customer name, finalize, and reopening a bill cached on the device. Voice, ambiguity confirmation, registering unknown items, merge and price changes stay online-only.

**P5.0 [H]: Policy approval** (A5). Deps: P3.6, P4.3.

The owner approves the following, and the agent then adds it to GEMINI.md as an explicit exception:

> *Android offline sync exception:* `POST /api/sync` accepts operations recorded on the device. The server re-parses `quantityText` with `parseSpokenQuantity` against the server's catalog unit and recomputes `line_total` with `calculateLineTotal`. The only client value accepted is the device's unit-price snapshot, which has the same trust as a PATCH `priceOverride`. Supabase stays authoritative once sync completes, and Room is a local cache plus an outbox. Offline bills show provisional `O-n` tokens until the server assigns the real token.

**P5.1: Migration `supabase/migrations/11_android_sync.sql`.** Deps: P5.0.
- Table `sync_ops(op_id uuid pk, device_id, kind, session_id, status, result jsonb, applied_at)`.
- Function `sync_apply_op(p_op_id, p_device_id, p_kind, p_payload jsonb)`, `security definer`, granted to service_role only. It must:
  1. insert into `sync_ops` with `on conflict do nothing`
  2. replay the stored result if the op already exists
  3. otherwise allocate a token if needed and apply the change, all in one transaction
- Additive columns `sessions.origin`, `provisional_token`, `device_id`, `client_created_at`.
- Test on a disposable DB only, including that two concurrent batches get unique tokens.

Done when: WEB passes, and the disposable-DB run or "not executed" is logged.

**P5.2: Server `POST /api/sync`** (`lib/sync/apply-ops.ts`). Deps: P5.1, P3.2.

Headers: `x-shop-pin`, `X-Client`, `x-device-id`.

Request:
```
{protocolVersion: 2, deviceId, ops: [{opId, seq, kind, sessionId, clientTs, payload}]}
```

Op kinds:
- `session.create{sessionDate, provisionalToken, customerName?}`
- `line.add{lineId, itemId, quantityText, unitPrice, isPriceOverride}`
- `line.update{lineId, quantityText?, priceText?, itemId?}`
- `line.delete{lineId}`
- `session.setCustomerName`
- `session.finalize`
- `session.reopen`

Rules:
- Follow `replaced_by_item_id`.
- Re-parse quantities and recompute totals (reuse `line-mutations`).
- Report `priceDrift`.
- Edits to a bill already finalized on the server are rejected with `SESSION_FINALIZED`.
- Lines are last-writer-wins, and a delete beats an edit.
- Clamp `sessionDate` to between today − 30 days and today (IST).

Response:
```
{results: [{opId, status: applied|duplicate|rejected|skipped, code?, message?}], sessions: [authoritative snapshots], serverTime}
```

Tests: replay of the same batch, one bad op inside a batch, out-of-order ops, past-date token, quantity disagreement, merged item.

Done when: WEB passes.

**P5.3: Protocol v2 on the WebSocket.** Deps: P5.2.
- With `?v=2`, connecting does **not** create a bill (`connection_ack.session` may be null), and the client binds with `switch_session`.
- The web stays on v1.
- Update `docs/protocol.md` and add `contracts/ws/v2/` fixtures.

Done when: WEB passes.

**P5.4: Room v2.** Deps: P3.3, P5.0.
- Add the `outbox` table, `local_token_counters` and `sync_state` columns (`PENDING`, `SYNCED`, `CONFLICT`).
- Write a **real v1→v2 migration**, tested with `MigrationTestHelper`. Never use `fallbackToDestructiveMigration` in release builds.
- Client-generated UUIDs **are** the server primary keys. Every op gets an `op_id`. A `device_id` is created at install.
- A single Room transaction both writes the local tables and appends the outbox row.
- Online and offline writes take the **same path**: when online, the outbox flushes within about 200 ms.

Done when: AND passes, plus migration and outbox tests, including surviving a process kill.

**P5.5: `SyncEngine`.** Deps: P5.4, P5.3.
- Triggers: `ConnectivityManager.NetworkCallback`, app start or return to foreground, and each new write.
- Send ops in `seq` order, at most 50 per batch, with exponential backoff.
- A rejected bill blocks only that bill's later ops.
- Use a trusted IST date: the last server `Date` header plus `elapsedRealtime`, falling back to the device clock.
- Enable PTT only when the current bill has no pending ops and voice is bound to it via `switch_session`.
- MockWebServer tests: retry on 500, timeout after the server has committed (the replay returns `duplicate`), and partial rejection.

Done when: AND passes.

**P5.6: Sync UX.** Deps: P5.5.
- Show the provisional token `O-n` (from a per-day local counter), then `#17 (was O-3)` after sync.
- Sync badge.
- On a CONFLICT bill, offer "Reopen and re-apply" or "Discard local changes".

Done when: AND passes, plus Compose tests.

**P5.7 [H]: Offline drill on the phone.** All of the following must pass:
- In airplane mode, create 3 bills, including an edit, a delete, an undo and a finalize. They show `O-1` to `O-3`.
- Swipe the app away and reopen it: nothing is lost.
- Restore the network: within 10 s the tokens become real, and the totals on the device, the web app and the DB match.
- The debug "Replay last batch" action creates no duplicates.
- A device clock set one day ahead produces a clamped date.

### P6 — Release hardening and field test (branch `android/p6`)

**P6.1: Diagnostics.** Deps: P5.6.
- A sync status screen showing pending count and conflicts.
- A rotating JSONL telemetry log per turn: hold ms, pre-roll, WebSocket state, result, latency. **Never record audio or the PIN.** Export it as CSV through the share sheet.
- A local crash file, viewable in the debug panel.
- Optionally, a Baseline Profile if cold start is slow.

Done when: AND and REL pass.

**P6.2 [H]: Server release.** The owner applies migrations 10 and 11 and deploys the server, following [`../cloud-run-release-checklist.md`](../cloud-run-release-checklist.md). Keep `--max-instances=1`. The agent only prepares the commands and does not run them.

**P6.3 [H]: Field test.**

Before the test:
- Back up the keystore.
- Install with `adb install -r` and check with `apksigner verify --print-certs`.
- Keep the web app on the PC or tablet as a fallback.
- Record the device model, Android version and battery health.

Tests:
1. **A/B, about 30 minutes in shop noise.** Read a 40-line script (golden inputs, best-sellers, a multi-item burst, an ambiguous name, an unknown item, an override, "chini ka rate 48 kar do") through Chrome and through the app on the same phone. Score: correct on the first try, clipped first word, false cancels, and p50/p95 time from release to row. Repeat with the `VOICE_COMMUNICATION`+NS toggle and keep whichever does better.
2. **Offline drills:**
   - 15 minutes in airplane mode
   - the network dropping out during a sync
   - killing the app with ops still pending
   - a reboot
   - a bill that crosses midnight, if possible
3. **A 4–8 hour shift:** measure battery with `adb shell dumpsys batterystats --charged` before and after, and count reconnects.

Proposed pass criteria (the owner sets the final numbers):
- first-try accuracy at least the browser's, within 5 points, and ≥ 90%
- p95 time from release to row ≤ 2.5 s
- zero lost or duplicated lines
- zero crashes

---

## 7. One-way doors (each needs an [H] decision before the task that sets it)

| Decision | Set in | Why it cannot be undone cheaply |
|---|---|---|
| `applicationId` | P1.0 | Changing it makes a different app, and local data is lost. |
| Release signing key | P1.7 | If it is lost, updates become impossible. The app must be uninstalled, which wipes unsynced bills. |
| Client UUIDs as server PKs, plus op replay rules | P5.0–P5.2 | APKs in the field will keep sending these forever. |
| `O-n` provisional token format | P5.0 | Customers see and hear it. |
| Room schema after the first field install | P5.4 | It needs migrations from then on. |
| Protocol stays additive-only | P0.7 | Sideloaded APKs cannot be force-updated. |
| Offline pricing policy | P5.0 | It changes what a bill record means for accounting. |

These are cheap to change later: manual DI vs Hilt, Retrofit vs raw OkHttp, the module split, WorkManager, and the warm-mic mode.

---

## 8. Reference files

| File | Read it when |
|---|---|
| [`../../GEMINI.md`](../../GEMINI.md) | Always, first |
| [`PROGRESS.md`](PROGRESS.md) | Always. Update it after every task. |
| [`../build-plan.md`](../build-plan.md) | For history and the decisions log. Its "Phase 2 — Android" now points here. |
| [`../protocol.md`](../protocol.md) | From P0.7 on, for any WebSocket or REST contract work |
| [`../kirana-hld.md`](../kirana-hld.md), [`../kirana-context.md`](../kirana-context.md) | For product and architecture background, and the counter workflow |
| [`../superpowers/specs/2026-11-01-single-owner-production-release-design.md`](../superpowers/specs/2026-11-01-single-owner-production-release-design.md) | For bill lifecycle, pricing and merge rules |
| [`../cloud-run-release-checklist.md`](../cloud-run-release-checklist.md) | P6.2 |
| [`../test-inventory.md`](../test-inventory.md) | When choosing which TS tests to port or extend |
| `server.ts`, `lib/gemini-live-bridge.ts`, `lib/tool-dispatcher.ts` | Server tasks |
| `lib/audio/recorder.ts`, `public/audio-worklet.js`, `lib/audio/earcon.ts`, `app/page.tsx`, `components/*.tsx` | When mirroring client behaviour |
| `lib/quantity-parser.ts`, `lib/price-parser.ts`, `lib/billing/pricing.ts`, `lib/item-resolver.ts`, `lib/catalog-data.ts` | P4 |
| `supabase/migrations/*.sql` | P0.6, P5.1 |
