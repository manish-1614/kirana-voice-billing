# Quality, verification and release plan (stage Q)

**Audience:** the coding agent (Antigravity CLI) and the owner.
**Written:** 2026-12-21, after an independent audit of branch `android/p0` at commit `d8775c5`.
**Goal:** make the Android app bug-free, verified, smooth in real use, and installed on the owner's physical phone, with the server running on Google Cloud Run.

This file adds a new stage, **Q**, to the existing plan. It does not replace [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md). Everything in that file's §4 (execution protocol), §5.4 (protocol compatibility) and §7 (one-way doors) still applies. Where this file and `IMPLEMENTATION_PLAN.md` disagree about **order**, this file wins: stage Q runs before P5.

---

## 0. How to use this file

### Session prompt (paste into `agy`, from the repo root)

```text
You are a senior Android (Kotlin/Jetpack Compose) and TypeScript/Node engineer.
You are EXECUTING an approved plan, not redesigning it.

READ, IN THIS ORDER, BEFORE DOING ANYTHING:
1. GEMINI.md (mandatory repo rules)
2. docs/handoff/QUALITY_AND_RELEASE_PLAN.md: §0 to §4 in full, then the section of your task
3. docs/handoff/IMPLEMENTATION_PLAN.md §4 (execution protocol) and §7 (one-way doors)
4. docs/handoff/PROGRESS.md (task board and session log)
Then run: git status ; git log --oneline -5

Pick the first task in the "Stage Q" table of PROGRESS.md that is not done and whose
dependencies are done. Do ONE task per session unless the task says "batchable".
Follow the rules in QUALITY_AND_RELEASE_PLAN.md §2 exactly, especially:
- run every "Done when" command yourself and paste the real output into PROGRESS.md
- never mark a task done because something compiled; only because it ran and passed
- stop at every [H] checkpoint and print the CHECKPOINT block
At the end, update PROGRESS.md and report: task IDs and statuses, files changed,
commands and their real results, checkpoints or blockers, the next task.
```

### After the owner finishes a checkpoint

```text
Checkpoint <TaskID> is done: <what you did / the value chosen>.
Record it in docs/handoff/PROGRESS.md (owner decisions log and the Stage Q table),
then continue with the session prompt.
```

---

## 1. Where the project stands (audit facts, 2026-12-21)

### 1.1 What works

- `.\gradlew.bat test` from `android\`: 227 unit tests, 0 failures (cached results from the previous run).
- Unit-tested and passing: the domain ports with golden parity (143 tests), the protocol contract fixtures, `ConnectionManager`, `VoiceSocket`, `RestApi`, the repositories, `PinCipher`, and the audio state machines.
- The app installs and runs on the `Virtual-Phone API 37.1` emulator. Logcat has no crash entries.
- The architecture is sound: the app talks **only** to the Node server (`/ws/live` + `/api/*`). It holds no Gemini or Supabase keys.

### 1.2 What has never been verified

| Item | Status |
|---|---|
| Voice end to end on Android (mic → server → Gemini → bill row) | **Never run.** P1.6 is still `todo`. |
| Most of the billing screen against a live server | Not exercised. When the emulator screenshot was taken, no server was listening on port 3000 and `adb reverse` was not set, so the app sat in "Retry" / "No bill" with most controls disabled. |
| `androidTest` UI tests (`TalkButtonGestureTest`, `AmbiguityBannerTest`) | **Compiled only, never run.** |
| Release build on any device | Never installed. There is no keystore (P1.7), and `KIRANA_BASE_URL` is unset, so release builds point at a placeholder host. |
| Server Docker image | Never built or run. |
| Physical phone | Never. |

### 1.3 Process problems the agent must not repeat

- `PROGRESS.md` is out of date. P2.1 and P2.2 are marked `todo`, but `PttStateMachine.kt`, `EarconSynth.kt` and their tests exist. Commits are listed as `*(this commit)*`. The Stage 3 log says "see commit follow-up output" instead of recording the real output.
- Commit `925b71f` bundles about ten tasks, which breaks the one-commit-per-task rule and makes review hard.
- "`androidTest` compiled" was reported as progress. Compiling is not testing.

### 1.4 Bugs found in the code (to be fixed in Q2)

| ID | Bug | Evidence |
|---|---|---|
| B1 | On phones, the soft keyboard probably covers the "Add item", "Qty" and "Type voice command" fields. | `MainActivity.kt:56` calls `enableEdgeToEdge()`. No composable applies `imePadding()` or consumes IME insets. The phone layout puts these fields at the bottom (`BillingUi.kt:422-470`). |
| B2 | A malformed server address crashes the app when **History** is tapped. | `MainViewModel.loadRecentBills` catches only `ApiException`. `RestApi` calls `baseUrl.toHttpUrl()`, which throws `IllegalArgumentException` for input such as `kirana.example.com` with no scheme. History is enabled even without a session. Other ViewModel actions have the same narrow `catch`. |
| B3 | Once the PIN and server address are saved, there is no way to change them. The only reset is a 401 from the server. With a bad address, the user is stuck on "Invalid server address" forever. | `SettingsStore.clearPin()` is called only on `failureCode == 401` (`MainViewModel.kt:115`). `DebugSheet` has no sign-out or server option. |
| B4 | If microphone permission is permanently denied, pressing HOLD does nothing and shows nothing. | `MainActivity.kt:107-110` launches the permission request and returns `false`. Once the user picks "Don't ask again", Android returns denied immediately with no dialog, and no notice is shown. |
| B5 | While the app is retrying, the status pill reads "Retry" (it looks like a button but isn't one) and the real **Reconnect** button is hidden. | `BillingUi.kt:346` shows Reconnect only for `Failed`/`Disconnected`. `ConnectionManager` retries forever through `Backoff`, which the UI maps to `Reconnecting` → pill text "Retry" (`BillingUi.kt:553`). First-time `Connecting` is labelled "Syncing", which is misleading. |
| B6 | The header row can overflow on narrow phones (360 dp and below) once "Bill #NN", the date, the status pill, the voice-status chip, "Diag" and "Mic ▾" are all visible. | `Header` in `BillingUi.kt:494-625`: no `weight`, `maxLines` or ellipsis on the title. |
| B7 | The Diag sheet's mic level meter does not move. | `MicCapture.level` is a plain `var Float` (`MicCapture.kt:58`). `MainActivity.kt:151` passes `viewModel.voice.micLevel` once, as a value, so Compose never observes changes. |
| B8 | Suggestions can show results for an older query. Every keystroke launches a new coroutine with no cancellation, so a slow earlier search can overwrite a newer one. | `MainViewModel.onSuggestionQuery` (`MainViewModel.kt:200-204`). |
| B9 | When there is no bill (offline), the manual-entry area is greyed out with no explanation, and **New Bill** stays enabled but only produces the error "Reconnect to start a new bill". | `BillingUi.kt:449` (`enabled = … && state.session != null`), `ControlsBar.kt` (New Bill always enabled). |

### 1.5 Server and deploy findings (to be handled in Q5)

| ID | Finding | Evidence |
|---|---|---|
| D1 | The Docker runner stage does not copy `next.config.mjs`, so production loses `poweredByHeader: false` and `reactStrictMode`. | `Dockerfile` runner `COPY` lines. |
| D2 | The Docker runner stage does not copy `tsconfig.json`. The server runs through `tsx`, which needs it to resolve `@/…` imports. Today no module loaded directly by `server.ts` uses `@/`, but `lib/billing/line-mutations.ts` does. One new import would break production. | `Dockerfile`; `lib/billing/line-mutations.ts:8-10`. |
| D3 | `corepack prepare pnpm@latest` is unpinned, so builds aren't reproducible. | `Dockerfile` line 4. `package.json` has no `packageManager` field. |
| D4 | `--min-instances=1` means the server is billed around the clock. This is an owner cost decision (see Q5.2). | `docs/cloud-run-release-checklist.md:54`. |

---

## 2. Rules for stage Q (in addition to IMPLEMENTATION_PLAN.md §4)

1. **Branch.** Create `android/quality` from the current tip of `android/p0`. Never merge into `main` without the owner. Never force-push.
2. **One task, one commit.** Message: `<type>(android|server|docs): <TaskID> <summary>`, for example `fix(android): Q2.1 keep bottom fields above the soft keyboard`. Put the real commit hash in PROGRESS.md in a follow-up `docs` commit or the next task's commit. Never write `*(this commit)*`.
3. **Evidence or it didn't happen.** For every gate, paste the last 5–15 lines of the real output into the PROGRESS.md session log. Run test gates with `--rerun-tasks` at the end of each task, so cached results can't hide a failure:
   - `.\gradlew.bat test --rerun-tasks`
4. **Words that may only be used when true:**
   - "passed" means it ran and passed.
   - "verified on emulator" means you ran it on the emulator and saw the result: logcat, a screenshot, or test output.
   - "compiled" is never progress for a test task.
5. **Every bug fix ships with a test that fails before the fix and passes after it.** Run the test before the fix and record that it failed. If a bug can't be tested automatically (for example, the keyboard covering a field), add an emulator screenshot check (see §3.3) and record the before and after screenshot file names.
6. **Emulator evidence goes in `docs/evidences/android/<TaskID>/`.** Use PNG screenshots and short logcat excerpts. Never include the PIN, keys, or `.env.local` contents. Shrink images if they're over 500 KB.
7. **No live services without a checkpoint.** The real Gemini key, live Supabase, migrations, deploys, the keystore and physical devices are all [H] (IMPLEMENTATION_PLAN.md §4.5). A local server started with blanked keys (§3.2) is allowed.
8. **No scope creep.** Don't restyle the UI. Don't change the theme, colours or fonts. Don't change the protocol. Don't add libraries unless the task says so; when it does, verify the version as IMPLEMENTATION_PLAN.md §4.6 requires.
9. **Never weaken a test, a guard or a lint rule.** If a test is wrong, explain why in the session log and fix it in its own commit.

### Gate shorthands for stage Q

| Name | Command (PowerShell) | Run from |
|---|---|---|
| **AND** | `.\gradlew.bat test assembleDebug --rerun-tasks` | `android\` |
| **UI** | `.\gradlew.bat connectedDebugAndroidTest` (needs a running emulator; check with `adb devices`) | `android\` |
| **REL** | `.\gradlew.bat assembleRelease` | `android\` |
| **WEB** | `pnpm test:all`, after the safety check in IMPLEMENTATION_PLAN.md §4.7, with the Supabase, Gemini and disposable-DB variables blanked as in the 2026-12-20 session log | repo root |

---

## 3. Local test setup (used by many tasks)

`adb` is at `$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe`. Call it `$adb` below:

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
```

### 3.1 Two ways to run the server locally

| Mode | When | How | Needs [H]? |
|---|---|---|---|
| **A: offline mode** (blank keys) | UI tests, manual entry, reconnect behaviour | Start the server with the Supabase and Gemini variables set to empty strings in the same PowerShell session, so `dotenv` cannot fill them from `.env.local`. Set `SHOP_PIN` to a test value such as `4821`. The server then runs in its in-memory mode (as in the 2026-12-20 smoke test). Voice reports "No voice". | No |
| **B: real keys** | Voice (Q1.2) and real data | `pnpm dev` with `.env.local` as is | **Yes.** The owner must approve Gemini and live Supabase use. |

Mode A, from the repo root, in its own terminal:

```powershell
$env:GEMINI_API_KEY = ""; $env:SUPABASE_URL = ""; $env:NEXT_PUBLIC_SUPABASE_URL = ""; $env:NEXT_PUBLIC_SUPABASE_ANON_KEY = ""; $env:SUPABASE_SERVICE_ROLE_KEY = ""; $env:SHOP_PIN = "4821"; pnpm dev
```

Then forward the port to the emulator:

```powershell
& $adb reverse tcp:3000 tcp:3000
```

Check: `curl.exe -s http://127.0.0.1:3000/api/health` returns JSON with `"status":"healthy"`.

**Warning about the stored PIN.** The emulator app has a PIN saved from earlier sessions. If it differs from the server's `SHOP_PIN`, the server returns 401 and the app clears the PIN and shows the PIN screen. That is expected. Type the test PIN. After Q2.3, use **Sign out** instead.

### 3.2 Start, stop and reinstall the app

```powershell
.\gradlew.bat installDebug                       # from android\
& $adb shell am start -n com.example.kiranavoicebilling.debug/com.example.kiranavoicebilling.MainActivity
& $adb shell am force-stop com.example.kiranavoicebilling.debug
& $adb shell pm clear com.example.kiranavoicebilling.debug   # wipes PIN, Room DB and settings
```

### 3.3 Screenshot and log evidence

```powershell
& $adb exec-out screencap -p > docs\evidences\android\<TaskID>\<name>.png
& $adb logcat -c                                  # clear before a test
& $adb logcat -d -b crash                         # crashes since the last clear
& $adb logcat -d -s AndroidRuntime:E              # fatal exceptions
```

To tap a field, find its coordinates in a screenshot, then:

```powershell
& $adb shell input tap <x> <y>
& $adb shell input text "chini"
& $adb shell input keyevent KEYCODE_BACK          # closes the keyboard
```

Note: PowerShell's `>` can rewrite binary output. If the PNG won't open, use `cmd /c "$adb exec-out screencap -p > file.png"` instead.

---

## 4. Stage Q task board (copy into PROGRESS.md)

| ID | Task | Deps | Batchable |
|---|---|---|---|
| Q0.1 | Bring PROGRESS.md in line with the code | — | — |
| Q0.2 | Fresh baseline: all gates, and run the existing UI tests | Q0.1 | — |
| Q1.1 | `scripts/android-dev.ps1` helper for local bring-up | Q0.2 | — |
| Q1.2 | [H] Voice tracer on emulator (old P1.6) | Q1.1 | — |
| Q2.1 | B1: keyboard covers the bottom fields | Q0.2 | — |
| Q2.2 | B2 + B8: safe error handling in the ViewModel, cancel stale suggestions | Q0.2 | yes, with Q2.3 |
| Q2.3 | B3: Sign out / change server, and validate the server address | Q0.2 | yes, with Q2.2 |
| Q2.4 | B4: denied mic permission UX | Q0.2 | — |
| Q2.5 | B5 + B9: connection status, Reconnect button, offline explanations | Q0.2 | — |
| Q2.6 | B6: header fits narrow phones | Q0.2 | yes, with Q2.7 |
| Q2.7 | B7: live mic meter in Diag | Q0.2 | yes, with Q2.6 |
| Q3.1 | Compose UI tests for every control on BillingScreen | Q2.1–Q2.7 | — |
| Q3.2 | [H] Owner runs the manual test script (Appendix A) on the emulator | Q3.1, Q1.2 | — |
| Q4.1 | `staging` build type: optimized like release, debug-signed | Q3.1 | — |
| Q4.2 | Smoothness audit: recompositions, frame timing, list performance | Q4.1 | — |
| Q4.3 | Baseline Profile (optional; only if Q4.2 shows slow start or jank) | Q4.2 | — |
| Q5.1 | Docker image fixes (D1–D3) and a local image build | Q0.2 | — |
| Q5.2 | [H] Owner decisions: min-instances, region, Supabase plan | Q5.1 | — |
| Q5.3 | [H] Apply migration 10 to live Supabase | Q5.2 | — |
| Q5.4 | [H] Deploy to Cloud Run | Q5.3 | — |
| Q5.5 | Point the emulator at Cloud Run and smoke test | Q5.4 | — |
| Q6.1 | Release signing config read from user-level Gradle properties | Q4.1 | — |
| Q6.2 | [H] Create and back up the release keystore (old P1.7) | Q6.1 | — |
| Q6.3 | Signed release APK built and verified | Q6.2, Q5.4 | — |
| Q6.4 | [H] Install on the physical phone: voice check and counter script (old P2.6, P3.6) | Q6.3 | — |
| Q7 | Go/no-go for offline sync (P5.0) | Q6.4 | — |

When a Q task replaces an old P task, mark the P task `done` in PROGRESS.md with the note "via Q1.2" (or "via Q6.2", "via Q6.4").

---

## 5. Task details

### Q0.1: Bring PROGRESS.md in line with the code

- **Do:**
  - Add the Stage Q table from §4 to PROGRESS.md, every task set to `todo`.
  - Fix the P table:
    - P2.1 and P2.2: their code and tests exist (`PttStateMachine.kt`, `PttStateMachineTest.kt`, `EarconSynth.kt`, `EarconSynthTest.kt`, `Earcons.kt`). Check with `git log --oneline -- <file>` which commit added each one, then set the status to `done` with that hash. If the gesture test for P2.1 was never run, write "androidTest not run; see Q0.2" in Notes.
    - P4.1–P4.3: replace `*(this commit)*` with `788bf25`.
  - Add a session-log entry that says plainly what was **not** verified (copy §1.2 as a list).
- **Don't:** change any code.
- **Done when:** `git diff --stat` shows only `docs/handoff/PROGRESS.md`, and every `done` row has a real hash.
- **Commit:** `docs: Q0.1 reconcile PROGRESS with the code`

### Q0.2: Fresh baseline

- **Do:**
  1. From `android\`, run `.\gradlew.bat test assembleDebug assembleRelease --rerun-tasks`. Record the test count and failures. To count tests, add up the `tests="…"` values in `*/build/test-results/**/TEST-*.xml`.
  2. Start the emulator if it isn't running (`adb devices` must list `emulator-5554`). Run **UI** (`connectedDebugAndroidTest`). This is the first real run of `TalkButtonGestureTest` and `AmbiguityBannerTest`. Record pass/fail per test.
  3. If any UI test fails, **don't fix it in this task.** Record the failure in Blockers with the stack trace, add a task `Q0.3 fix failing androidTest <name>`, and stop.
  4. Run **WEB** with the safety check.
- **Done when:** all three gates have recorded real output in the session log.
- **Commit:** `docs: Q0.2 baseline gate results` (PROGRESS.md only).

### Q1.1: `scripts/android-dev.ps1`

- **Goal:** a single command for local bring-up, so the owner and the agent stop forgetting `adb reverse`.
- **Do:** write `scripts/android-dev.ps1` with these switches:
  - `-Mode Offline|Real` (default `Offline`).
    - `Offline` blanks the five Supabase/Gemini variables for the child process only and sets `SHOP_PIN` from `-Pin` (default `4821`).
    - `Real` prints a warning ("uses the real Gemini key and live Supabase") and asks for `y` before starting.
  - Finds `adb` at `$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe`. Fails with a clear message if it's missing or `adb devices` lists no device.
  - Runs `adb reverse tcp:3000 tcp:3000`.
  - Starts `pnpm dev` in the current window, after starting a background job that polls `http://127.0.0.1:3000/api/health` for up to 60 s and prints "Server healthy — open the app" or a failure.
  - Never prints any environment variable values.
- **Don't:** read or print `.env.local`. The script must not touch `.env.local`.
- **Done when:** running `.\scripts\android-dev.ps1 -Mode Offline` with the emulator up shows the health message. After you type the test PIN in the app, a screenshot in `docs/evidences/android/Q1.1/` shows a bill ("Bill #1") and the status pill reads "No voice". Stop the server afterwards.
- **Commit:** `feat(scripts): Q1.1 android-dev.ps1 local bring-up helper`

### Q1.2 [H]: Voice tracer on the emulator (replaces P1.6)

- **Checkpoint first.** Print the CHECKPOINT block. Ask the owner to:
  1. Approve using the real Gemini key and live Supabase for local testing.
  2. In the emulator, open Extended controls (`…`) → Microphone → turn on **"Virtual microphone uses host audio input"**.
  3. Run `.\scripts\android-dev.ps1 -Mode Real`.
- **After "done":**
  - The owner holds HOLD and says "do kilo chini".
  - The agent captures a screenshot and the Diag latency line (`gemini=…ms db=…ms total=…ms`).
  - Repeat for "ek packet maggi", "sarson tel 1 litre", and one deliberately ambiguous name, which should show the ambiguity banner.
- **Record:** for each phrase, whether the right row appeared, the total latency, and any error. If voice fails, collect logcat and the server console output (with secrets redacted) and add a blocker.
- **Done when:** at least 3 of the 4 phrases produce the correct row and the evidence is saved. Mark P1.6 `done (via Q1.2)`.

### Q2.1: Keyboard covers the bottom fields (B1)

- **Files:** `android/app/src/main/java/com/example/kiranavoicebilling/MainActivity.kt`, `ui/BillingUi.kt`.
- **Do:**
  1. In `MainActivity`, keep `enableEdgeToEdge()`. Pass `Modifier.padding(innerPadding).consumeWindowInsets(innerPadding)` to `BillingScreen` and `PinScreen`.
  2. In `BillingScreen`, add `.imePadding()` to the outer `Column` (after `padding(horizontal = 16.dp)`), so the layout shrinks when the keyboard opens.
  3. On the **phone** layout, the ledger has `weight(1f)` and is the part that shrinks. Give it `heightIn(min = 0.dp)` so it can collapse fully, and make the lower controls `Surface` scroll vertically (`verticalScroll(rememberScrollState())`) as a fallback for very short screens.
  4. In `PinScreen`, add `.imePadding()` and `verticalScroll` to the column, so "Connect to Counter" stays reachable with the keyboard open.
- **Test:** this can't be fully automated. Do an emulator check before and after the fix, in server mode A:
  1. Tap "Add item" and type `ch`.
  2. Take a screenshot. "Add item", "Qty" and "Add" must be fully visible above the keyboard, and the suggestions list must be visible.
  3. Close the keyboard, tap "Type voice command", and take a screenshot. That field and "Send" must be visible.
  4. On the PIN screen (after `pm clear`), tap Shop PIN and take a screenshot. "Connect to Counter" must be visible, or reachable by scrolling.
  5. Repeat steps 1–4 in landscape (`adb shell settings put system user_rotation 1` with auto-rotate off; set it back to `0` after).
- **Done when:** the "before" screenshots show the problem (or note that they don't), the "after" screenshots show every field visible, and **AND** passes.
- **Commit:** `fix(android): Q2.1 keep bottom fields above the soft keyboard`

### Q2.2: Safe error handling and stale suggestions (B2, B8)

- **File:** `MainViewModel.kt`.
- **Do:**
  1. Add a private helper:
     ```kotlin
     private fun launchApi(onError: (String) -> Unit = { _loadError.value = it }, block: suspend (RestApi) -> Unit) =
         viewModelScope.launch {
             val api = try { buildApi() } catch (e: IllegalArgumentException) { onError("Invalid server address"); null } ?: return@launch
             try { block(api) }
             catch (e: CancellationException) { throw e }
             catch (e: ApiException) { onError(friendly(e)) }
             catch (e: IllegalArgumentException) { onError("Invalid server address") }
             catch (e: Exception) { onError("Something went wrong: ${e.javaClass.simpleName}") }
         }
     ```
     `friendly(e)` maps codes to short bilingual text in the same style as the existing notices:
     - `null` (network) → "No connection to server / सर्वर से कनेक्शन नहीं"
     - `401` → "Wrong PIN"
     - `429` → "Too many attempts, wait a minute"
     - anything else → the server message.
  2. Move every REST action to `launchApi`: `addManualItem`, `updateLineItem`, `deleteLineItem`, `undoLastItem`, `registerAndAddItem`, `updateCustomerName`, the REST fallbacks in `finalizeBill` and `reopenBill`, `loadRecentBills` (which must also reset `loading = false` on any error), and `refreshLines`. `refreshCatalog` may keep failing silently, but must use the same catch list.
  3. **Suggestions:** keep `private var suggestionJob: Job?`. In `onSuggestionQuery`, cancel the previous job, `delay(120)`, then query. An empty query clears the suggestions immediately.
- **Tests (new file `android/app/src/test/.../MainViewModelErrorTest.kt`, using Robolectric):** Robolectric and MockWebServer are already in `libs.versions.toml` for `:core:data`. Add them to `:app` as `testImplementation` from the same catalog entries, at the same versions. That isn't a new library, so no version check is needed.
  - With the server URL set to `"not a url"` and a stored PIN, calling `loadRecentBills()` doesn't throw, and `loadError` becomes "Invalid server address".
  - With MockWebServer returning 500 for `/api/sessions`, `loadRecentBills()` sets `loading = false` and fills `loadError`.
  - Suggestions: call `onSuggestionQuery("c")`, then `onSuggestionQuery("ch")` immediately. The final `suggestions` value matches `"ch"`. Use a fake `CatalogRepository` with a slower response for `"c"`.

  If `AppContainer` is hard to fake, add a small constructor seam (an interface or a factory parameter). Don't add a DI library.
- **Done when:** the new tests fail before the change and pass after, and **AND** passes.
- **Commit:** `fix(android): Q2.2 catch all REST failures in the ViewModel and cancel stale suggestion queries`

### Q2.3: Sign out / change server, and validate the address (B3)

- **Files:** `ui/BillingUi.kt` (`PinScreen`), `ui/DebugSheet.kt`, `MainViewModel.kt`, `core/data/.../prefs/SettingsStore.kt`.
- **Do:**
  1. `SettingsStore.signOut()`: clear the PIN and the last session id. **Keep** the server URL so the PIN screen shows it pre-filled.
  2. `MainViewModel.signOut()`: `voice.disconnect()`, then `settings.signOut()`.
  3. In `DebugSheet`, add a "Counter connection" section:
     - It shows the current server address. Show the host only, never the PIN.
     - It has a **Sign out / change server** button with a confirm dialog: "Sign out of this counter? Bills already saved on the server are not affected."
  4. `PinScreen` address handling:
     - Trim the input and drop a trailing `/`.
     - If there's no scheme, add `https://`.
     - Allow `http://` only for `127.0.0.1` and `localhost`, which matches `network_security_config.xml`.
     - Keep **Connect** disabled while the address doesn't parse (`toHttpUrlOrNull() == null`), with the hint "Enter a full address, e.g. https://kirana-xyz.a.run.app".
     - Put the normalising function in `:core:data` (`net/ServerAddress.kt`) as a pure, unit-tested function.
- **Tests:**
  - `ServerAddressTest`:
    - `"kirana.example.com"` → `"https://kirana.example.com"`
    - `"https://x.run.app/"` → `"https://x.run.app"`
    - `"http://127.0.0.1:3000"` → unchanged
    - `"http://evil.com"` → rejected
    - `""` → rejected
    - `"ht!tp://"` → rejected
  - A Compose UI test in `androidTest`: on `PinScreen`, with PIN `4821` and address `"not a url"`, the Connect button is disabled.
- **Done when:** the tests pass. An emulator check is done: sign out from Diag → the PIN screen appears with the address pre-filled → sign back in → the bill returns. Screenshots are saved. **AND** and **UI** pass.
- **Commit:** `feat(android): Q2.3 sign out / change server and validate the server address`

### Q2.4: Denied mic permission (B4)

- **Files:** `MainActivity.kt`, `MainViewModel.kt`, `ui/BillingUi.kt`, `core/audio/.../PttStateMachine.kt` (only if a new notice value is needed).
- **Do:**
  1. Track the permission state in the ViewModel: `Granted`, `NotAsked`, `Denied` (can ask again), or `PermanentlyDenied`. Work out `PermanentlyDenied` after a denial result, when `shouldShowRequestPermissionRationale(RECORD_AUDIO)` is `false`.
  2. On HOLD press:
     - `NotAsked` / `Denied`: launch the request, as today.
     - `PermanentlyDenied`: don't launch anything. Show a persistent `NoticeStrip` that reads "Microphone blocked. Allow it in Settings / माइक की अनुमति दें", with an **Open settings** text button that starts `Settings.ACTION_APPLICATION_DETAILS_SETTINGS` for the package.
  3. After returning from Settings, `ON_START` → `onForeground(hasMicPermission())` already re-checks. Make sure the strip disappears when the permission is now granted.
- **Test:** emulator check.
  1. `adb shell pm revoke com.example.kiranavoicebilling.debug android.permission.RECORD_AUDIO`.
  2. Press HOLD, choose "Don't allow" twice, then press HOLD again → screenshot of the strip.
  3. Tap Open settings → screenshot of the app-info screen.
  4. Grant the permission (`adb shell pm grant …`), return to the app → the strip is gone.
- **Done when:** the screenshots are saved and **AND** passes.
- **Commit:** `fix(android): Q2.4 explain a blocked microphone and link to Settings`

### Q2.5: Connection status, Reconnect button, offline explanations (B5, B9)

- **Files:** `ui/BillingUi.kt`, `ui/billing/ControlsBar.kt`, `voice/VoiceController.kt` (only to expose the backoff delay, if needed).
- **Do:**
  1. Change the status pill text to:

     | State | Text |
     |---|---|
     | `Connecting` | "Connecting" |
     | `Reconnecting` | "Reconnecting" |
     | `Connected` | "Online" (or "No voice" if Gemini isn't configured on the server) |
     | `Failed` | "Offline" |
     | `Disconnected` | "Offline" |

     The pill is not clickable.
  2. Show the **Reconnect** text button in the talk dock whenever `connection` is `Reconnecting`, `Failed` or `Disconnected`.
  3. Make Reconnect cut a running backoff short instead of starting a second connection loop.
     - Check `ConnectionManager.start()` and `voice.connect()`: calling them while a loop is in `Backoff` must not leave two loops running.
     - If it would, use `link.onNetworkAvailable()` (which already cancels the backoff wait) for the Reconnect action when the link is in `Backoff`, and only call `connect(force = true)` when it is `Failed`, `AuthFailed`, `BadAddress` or `Stopped`.
  4. When `state.session == null`, show one hint line above the manual-entry area: "Waiting for the server — bills start when connected / सर्वर से जुड़ने का इंतज़ार".
  5. In `ControlsBar`, add `canStartBill: Boolean` and disable **New Bill** when it's false (`connection != Connected`). Leave **History** enabled: it uses REST, which may still work.
- **Tests:**
  - `ConnectionManagerTest`: a new test where, during `Backoff`, `onNetworkAvailable()` triggers the next dial at once, and exactly one `VoiceSocket` is open afterwards.
  - Compose UI test: render `BillingScreen` with `connection = Reconnecting` and assert that "Reconnect" is displayed and "New Bill" is disabled.
- **Done when:** the tests pass, and an emulator check is done in mode A: stop the server → the pill shows "Reconnecting" and the Reconnect button appears → start the server → tap Reconnect → "Online" or "No voice" within 2 s. Screenshots are saved. **AND** and **UI** pass.
- **Commit:** `fix(android): Q2.5 clear connection status, reachable Reconnect, offline hints`

### Q2.6: Header fits narrow phones (B6)

- **File:** `ui/BillingUi.kt` (`Header`).
- **Do:**
  - Give the left title column `Modifier.weight(1f, fill = false)`, with `maxLines = 1` and `overflow = TextOverflow.Ellipsis` on both texts.
  - When the window width is Compact, hide the voice-status chip text and show only a coloured dot. The status is still in Diag.
  - Keep "Diag" and "Mic ▾" in their current places. The owner asked for the Mic dropdown at the top right.
- **Test:** Compose UI test that sets content inside `Modifier.width(320.dp)` with a session `customerNumber = 128`, `voiceStatus = "thinking"` and `connection = Connected`. Assert that `mic_picker_button` and the "Diag" node are displayed and fully inside the 320 dp bounds (compare `getBoundsInRoot()`).
- **Done when:** the test fails before the change and passes after, and **UI** passes.
- **Commit:** `fix(android): Q2.6 header no longer overflows on narrow phones`

### Q2.7: Live mic meter in Diag (B7)

- **Files:** `core/audio/.../MicCapture.kt`, `voice/VoiceController.kt`, `MainActivity.kt`, `ui/DebugSheet.kt`.
- **Do:**
  - Mark `MicCapture.level` `@Volatile`.
  - In `DebugSheet`, change the parameter to `micLevel: () -> Float`. Read it with `produceState` on a 66 ms loop that runs only while the sheet is shown.
  - Don't turn it into a `StateFlow` that updates on every audio frame. That would recompose the whole screen about ten times a second.
- **Test:** emulator check. Open Diag with host audio input on, speak, and take two screenshots a second apart. The percentage must differ. If host audio isn't available without [H], add this check to Appendix A for the owner instead.
- **Done when:** **AND** passes and the evidence (or the owner note) is recorded.
- **Commit:** `fix(android): Q2.7 live mic level meter in the Diag sheet`

### Q3.1: Compose UI tests for every control

- **Goal:** prove that each control is enabled, disabled and wired correctly in every connection and bill state, without a server.
- **Do:** create `android/app/src/androidTest/.../BillingScreenTest.kt`. Render `BillingScreen` directly with a hand-built `VoiceUiState` and fake callbacks that record calls. Add `testTag`s where needed (`add_item_field`, `qty_field`, `add_button`, `finalize_button`, `undo_button`, `new_bill_button`, `history_button`, `user_text_field`, `send_button`, `reconnect_button`). Cover this matrix:

  | State | Expected |
  |---|---|
  | No session, Reconnecting | Add item, Finalize, Undo, Send and New Bill disabled. History enabled. Reconnect visible. Waiting hint visible. |
  | Session, Connected, voice configured, 0 lines | Add item enabled. Finalize and Undo disabled. New Bill and History enabled. Text field enabled, Send disabled until text is typed. |
  | Session, Connected, 2 lines | Finalize and Undo enabled. The subtotal equals the sum of `lineTotal`, formatted by `MoneyFormat.rupees`. "2 items". |
  | Session, Connected, finalized | "Reopen Bill" shown instead of Finalize. Undo, Add item and the text field disabled. "FINALIZED TOTAL" label. Tapping a row does **not** call `onLineClick`. |
  | Session, Connected, no voice | Text field label "Voice offline" and disabled. Manual add still enabled. |
  | Any, with a notice | The notice strip appears, and `onNoticeShown` is called after about 2.5 s (use `mainClock.advanceTimeBy`). |
  | Pending ambiguity | The banner appears. Selecting a candidate does not call `onConfirmPending` until Confirm is tapped. |

  Also test that each enabled button calls the right callback exactly once per tap: Add calls `onManualAdd` with the item text and the quantity text, Send calls `onSendUserText` with trimmed text and clears the field, plus Finalize, Undo, New Bill, History, Mic menu item → `onSelectMic`, and Diag → `onOpenDebug`.

  Test both `twoPane = false` and `twoPane = true` for at least the "2 lines" and "finalized" states.
- **Done when:** **UI** passes with the count of new tests recorded, and **AND** passes.
- **Commit:** `test(android): Q3.1 BillingScreen control matrix UI tests`

### Q3.2 [H]: Owner manual test script

- **Checkpoint.** Ask the owner to run Appendix A on the emulator: mode B for the voice rows, mode A for the rest. Each row gets pass/fail and a note.
- **The agent:** converts every failure into a new task `Q3.3.<n> fix: <summary>`, with the evidence attached, before moving on to Q4.

### Q4.1: `staging` build type

- **Why:** debug builds are much slower than release builds, so smoothness can only be judged on an optimized build. The release keystore doesn't exist yet.
- **Do:** in `android/app/build.gradle.kts`, add:
  ```kotlin
  create("staging") {
      initWith(getByName("release"))
      applicationIdSuffix = ".staging"
      manifestPlaceholders["appLabel"] = "Kirana (staging)"
      signingConfig = signingConfigs.getByName("debug")
      matchingFallbacks += listOf("release")
      buildConfigField("String", "BASE_URL", "\"$stagingBaseUrl\"")
  }
  ```
  - `stagingBaseUrl` comes from the Gradle property `KIRANA_STAGING_BASE_URL`, defaulting to `http://127.0.0.1:3000`.
  - Add `src/staging/res/xml/network_security_config.xml`, a copy of the debug one, so the localhost server works.
  - Keep R8 and `optimization` on, as in release.
  - Check that `src/main/keepRules/rules.keep` keeps the `kotlinx.serialization` classes, so the protocol DTOs survive R8. Check by running the app, not by reading the rules.
- **Done when:**
  - `.\gradlew.bat assembleStaging installStaging` succeeds.
  - The staging app connects in mode A and shows a bill, and a manual add works.
  - Logcat shows no `SerializationException` or `ClassNotFoundException`.
  - Evidence is saved.
- **Commit:** `build(android): Q4.1 optimized staging build type signed with the debug key`

### Q4.2: Smoothness audit

- **Measure on the staging build, emulator, mode A:**
  1. **Cold start:** `adb shell am force-stop …staging`, then `adb shell am start -W -n <pkg>/<activity>`. Record `TotalTime`, best of 5.
  2. **Frame timing:** `adb shell dumpsys gfxinfo <pkg> reset`. Then add 30 lines by hand (script it with `adb shell input`), scroll the bill, open and close the Edit sheet, History and Diag, and hold and release HOLD 10 times. Then `adb shell dumpsys gfxinfo <pkg>`. Record "Janky frames" (%) and the 50th, 90th and 99th percentiles.
  3. **Recompositions:** review the code for state reads that recompose the whole `BillingScreen` too often. Known places to check:
     - `voice.state` is one big `StateFlow` collected in `MainActivity`, so any field change recomposes everything. If gfxinfo shows jank, pass lambdas or split hot fields (ptt state, voiceStatus) so `BillTable` doesn't recompose on PTT changes.
     - `BillTable` already uses `key = { it.id }`. Keep it.
     - `TalkButton` uses `pointerInput(Unit)` with callbacks captured at first composition. Wrap them in `rememberUpdatedState` so a future lambda change can't call a stale callback.
- **Targets** (the owner can change them):
  - cold start under 1.5 s on the emulator
  - janky frames under 5%
  - 90th percentile frame time under 16 ms
  - HOLD press to the pink state within one frame (the animation starts on the same frame)
- **Do:** fix only what the numbers show, one commit per fix, each with before and after numbers.
- **Done when:** the numbers are recorded, and any fixes have before and after evidence.
- **Commit(s):** `perf(android): Q4.2 <specific fix>`, or `docs: Q4.2 smoothness baseline` if nothing needs fixing.

### Q4.3: Baseline Profile (optional)

- Only if Q4.2 shows cold start above the target, or first-interaction jank.
- Needs new libraries (`androidx.baselineprofile` Gradle plugin, `androidx.profileinstaller`, `androidx.benchmark.macro.junit4`). Verify each version on `https://maven.google.com` this session and log the URLs, as IMPLEMENTATION_PLAN.md §4.6 requires.
- Add a `:baselineprofile` module with one journey: start → PIN screen or bill → type in Add item → open History → close it.
- **Done when:** the profile is generated and committed, and Q4.2's cold start is re-measured with before and after numbers.

### Q5.1: Docker image fixes and a local build

- **Files:** `Dockerfile`, `package.json`.
- **Do:**
  1. Copy `next.config.mjs` and `tsconfig.json` into the runner stage (D1, D2).
  2. Pin pnpm (D3):
     - Run `pnpm --version` locally.
     - Add `"packageManager": "pnpm@<that version>"` to `package.json`.
     - Change the Dockerfile to `corepack prepare pnpm@<that version> --activate`.
  3. Check that `.dockerignore` excludes `android/`, `.env*`, `node_modules`, `docs/`, `graphify-out/` and `contracts/` (the server doesn't read `contracts/` at runtime; confirm with `grep -rn "contracts/" server.ts lib --include=*.ts`, ignoring tests and comments).
  4. Build: `docker build -t kirana-server:local .` (Docker is installed at `C:\Program Files\Docker`; Docker Desktop must be running).
  5. Run with **fake** values only, to check that the image starts:
     ```powershell
     docker run --rm -p 8080:8080 -e SHOP_PIN=9137 -e GEMINI_API_KEY=fake-not-real -e SUPABASE_URL=https://example.invalid -e NEXT_PUBLIC_SUPABASE_URL=https://example.invalid -e SUPABASE_SERVICE_ROLE_KEY=fake-not-real -e NEXT_PUBLIC_SUPABASE_ANON_KEY=fake kirana-server:local
     ```
     Expect the server to start and `curl.exe -s http://127.0.0.1:8080/api/health` to answer. Calls that use Supabase will fail, which is fine here. Record the startup log lines (they contain no secrets, because the values are fake).
- **Never** pass real keys to `docker run` in this task.
- **Done when:** the image builds, the health check answers, **WEB** passes, and the image size is recorded.
- **Commit:** `fix(server): Q5.1 complete runner image and pin pnpm`

### Q5.2 [H]: Owner decisions for Cloud Run

Print a CHECKPOINT that asks the owner to decide and reply with:

1. **min-instances:**
   - `1` keeps the server always running. It answers instantly, but it's billed 24/7.
   - `0` means you pay only while it's in use. The first request after an idle period waits a few seconds while the server starts. In-memory state is lost when it scales down; bills are safe in Supabase.

   The agent's recommendation: `1` during shop hours if the cost is acceptable, otherwise `0`. Keep `--max-instances=1` either way (the in-memory session tracker requires it).
2. **Region:** `asia-south1` (Mumbai) unless the owner prefers another.
3. **Supabase plan:** the owner confirms whether the project is on a plan that pauses after inactivity. If it is, plan how to keep it active, or upgrade.
4. **Service name:** for example `kirana-server`. Record it.

Record all four in the owner decisions log.

### Q5.3 [H]: Apply migration 10 to live Supabase

- **The agent prepares, the owner runs.**
  - Print the exact SQL file path (`supabase/migrations/10_security_fixes.sql`) and a one-paragraph summary of what it changes.
  - Tell the owner to take a backup or snapshot first, then apply the migration in the Supabase SQL editor or with the CLI.
- **After "done":** the owner pastes the result. The agent records it.

### Q5.4 [H]: Deploy to Cloud Run

- **The agent prepares, the owner runs.**
  - Update `docs/cloud-run-release-checklist.md` with the decisions from Q5.2 and the exact `gcloud run deploy` command (`--source .` or an Artifact Registry image), keeping `--max-instances=1`, `--timeout=3600` and the Secret Manager mappings.
  - Add a post-deploy check to the checklist:
    ```powershell
    curl.exe -s https://<service-url>/api/health
    ```
- **After "done":** record the service URL (not a secret) in PROGRESS.md and in the owner's user-level `%USERPROFILE%\.gradle\gradle.properties` as `KIRANA_BASE_URL=https://…` and `KIRANA_STAGING_BASE_URL=https://…`. Never in the repo's `gradle.properties`.

### Q5.5: Emulator against Cloud Run

- Build and install staging with `-PKIRANA_STAGING_BASE_URL=https://<service-url>`.
- Sign in with the real PIN. **The owner types it; the agent never sees or types the real PIN.**
- Run rows A1–A12 of Appendix A.
- Measure the voice latency for 10 turns from Diag: record the 50th and 95th percentile of `total`.
- Leave the app connected for 65 minutes to observe the 60-minute Cloud Run cut. The reconnect must be silent and the same bill must still be shown afterwards.
- **Done when:** the results are recorded, any failures are turned into tasks, and the 60-minute reconnect is observed.

### Q6.1: Release signing config

- **File:** `android/app/build.gradle.kts`.
- **Do:** add a `release` signing config that reads `KIRANA_KEYSTORE_PATH`, `KIRANA_KEYSTORE_PASSWORD`, `KIRANA_KEY_ALIAS` and `KIRANA_KEY_PASSWORD` from Gradle properties (the user-level file). When they're missing, leave release unsigned and log a warning; don't fail configuration. Never commit values.
- **Done when:** `.\gradlew.bat assembleRelease` still passes without the properties, and **AND** passes.
- **Commit:** `build(android): Q6.1 release signing from user-level Gradle properties`

### Q6.2 [H]: Create and back up the release keystore (replaces P1.7)

Print a CHECKPOINT with these owner steps:

1. Create the folder `%USERPROFILE%\.android-keystores\`.
2. Run `keytool -genkeypair -v -keystore "$env:USERPROFILE\.android-keystores\kirana-release.jks" -alias kirana -keyalg RSA -keysize 4096 -validity 10000`. `keytool` is in Android Studio's `jbr\bin`.
3. Store the password in a password manager.
4. Copy the `.jks` to **two** offline places, for example a USB drive and an encrypted cloud folder.
5. Add the four `KIRANA_KEY…` properties to `%USERPROFILE%\.gradle\gradle.properties`.

**Warning: if this key is lost, the installed app can never be updated.**

### Q6.3: Signed release APK

- **Do:**
  - Run `.\gradlew.bat assembleRelease`. `KIRANA_BASE_URL` comes from user-level properties; the warning about the placeholder host must **not** appear.
  - Run `apksigner verify --print-certs app\build\outputs\apk\release\app-release.apk` (from `%LOCALAPPDATA%\Android\Sdk\build-tools\<ver>\`). Record the certificate SHA-256 digest; it isn't secret.
  - Install it on the emulator and repeat A1–A5 against Cloud Run.
- **Done when:** the APK verifies, the emulator check passes, and the APK size is recorded.

### Q6.4 [H]: Physical phone (replaces P2.6 and P3.6)

Print a CHECKPOINT with these owner steps:

1. Turn on Developer options and USB debugging on the phone.
2. Connect it and accept the RSA prompt.
3. Run `adb install -r app-release.apk`.
4. Sign in with the real PIN.
5. Run all of Appendix A at the counter, including A13–A20, in real shop noise.

The agent records the device model, Android version and the results, and turns failures into tasks. Mark P2.6 and P3.6 `done (via Q6.4)` only if all rows pass.

### Q7: Go/no-go for offline sync

- The owner decides whether offline billing (P5) is needed, based on real use from Q6.4. For example: how often did the network drop during a day?
- **If go:** continue with P5.0 in IMPLEMENTATION_PLAN.md, unchanged (it starts with an [H] one-way-door decision).
- **If no-go:** go to P6.1 (diagnostics) and P6.3 (field test), skipping the offline drills.

---

## 6. Definition of done for the whole stage

- Every Q task is `done`, with real evidence in PROGRESS.md.
- **AND**, **UI**, **REL** and **WEB** pass on the final commit, all run with `--rerun-tasks` or fresh.
- Appendix A passes on the physical phone against Cloud Run.
- Zero crashes in `adb logcat -b crash` across a full test session.
- The latency, jank and cold-start numbers are recorded and meet the targets in Q4.2, or the owner has accepted the gap in writing in PROGRESS.md.
- The keystore is backed up in two places. The service URL is recorded. Owner decisions Q5.2 are logged.

---

## Appendix A: Manual test script (emulator, then phone)

Run in order. For each row, record pass/fail and a note. "Server" means mode A (local, blank keys), mode B (local, real keys) or Cloud Run.

| # | Area | Steps | Expected |
|---|---|---|---|
| A1 | First run | `pm clear`, open the app | PIN screen. The server field is pre-filled. Connect is disabled until 4 digits are typed. |
| A2 | PIN wrong | Enter a wrong PIN | The error under the field says the PIN is wrong. Still on the PIN screen. No crash. |
| A3 | PIN right | Enter the right PIN | The billing screen shows "Bill #N" and today's date. The pill reads "Online" (or "No voice" in mode A). |
| A4 | Keyboard | Tap Add item, then Type voice command | Each field and its button stays visible above the keyboard. |
| A5 | Manual add | Type `chini`, pick the suggestion, Qty `500 g`, tap Add | A row appears with the right rate and total. The subtotal updates. The item count is right. |
| A6 | Unknown item | Type an item not in the catalogue | The "add new item" path opens the dialog. Saving adds the row and the item appears in later suggestions. |
| A7 | Edit line | Tap a row, change the quantity, save | The row and subtotal update. |
| A8 | Price override | Tap a row, set a price override | The row uses the override. The catalogue price is unchanged (check a new line of the same item). |
| A9 | Delete / Undo | Delete a row from the Edit sheet, then add 2 and tap Undo | Delete removes the row. Undo removes only the last added row. |
| A10 | Finalize / Reopen | Finalize, then Reopen | Finalize: the label changes to "FINALIZED TOTAL", editing is blocked and rows can't be tapped. Reopen: editing works again. |
| A11 | New bill / History | Tap New Bill, then History → search the previous token → switch | The new bill number is the previous one plus 1. History lists both. Switching shows the old bill's rows. |
| A12 | Customer name | Type a name, leave the field | The name is saved, and still there after a force-stop and reopen. |
| A13 | Voice basic | Hold, say "do kilo chini", release | A row appears in ≤ 2.5 s (Diag `total`). Earcon heard. |
| A14 | Voice burst | Hold, say "ek packet maggi aur sarson tel ek litre", release | Two correct rows. |
| A15 | Voice ambiguity | Say an ambiguous item | The banner shows choices. Nothing is added until Confirm. Dismiss clears it. |
| A16 | Voice price update | "chini ka rate 48 kar do" | The catalogue price changes. The server log or web app shows a `price_history` entry. |
| A17 | Voice close | "bill complete" | The bill is finalized. |
| A18 | Short tap | Tap HOLD quickly | The "Keep holding while you speak" hint. No turn is sent. |
| A19 | Two fingers | Hold with one finger, tap with another | The second finger is ignored. Releasing the first ends the turn. |
| A20 | Interruptions | During a hold: a phone call or notification sound, switching apps, locking the screen | The turn is cancelled cleanly. No stuck pink button. On return, the state is correct. |
| A21 | Network loss | Turn on airplane mode for 20 s, then off | The pill shows Reconnecting. The Reconnect button is visible. It recovers by itself when the network returns. Rows are intact. Voice works again. |
| A22 | Server down | Stop the server (or scale to 0 and wait) | The pill shows Reconnecting. Tapping History shows an error message, not a crash. It recovers when the server is back. |
| A23 | Mic permission | Revoke the permission, press HOLD, deny twice, press again | The "Microphone blocked" strip appears with Open settings. After granting, it works. |
| A24 | Mic picker | Plug in or pair a headset (on the phone) and open Mic ▾ | The headset is listed. Selecting it shows ✓. Voice works through it. The choice survives a restart. |
| A25 | Diag | Open Diag and speak | The mic meter moves. Events are listed. The toggles persist. |
| A26 | Sign out | Diag → Sign out → sign in again | The PIN screen has the server pre-filled. After signing in, the same bill is shown. |
| A27 | Rotation / tablet | Rotate, or use a tablet | The two-pane layout on wide screens. Nothing is cut off. State is kept. |
| A28 | Background | Background the app for 1 min and come back | It reconnects. The bill is intact. No duplicate rows. |
| A29 | Long session | Keep the app open for 65 min (Cloud Run) | A silent reconnect at about 60 min. The same bill is shown. |
| A30 | Dark mode | Switch the system to dark mode | All text is readable. The window background matches the theme. |

---

## Appendix B: Server question (decided)

The app needs the server running and reachable over the internet whenever it bills, because the server holds the Gemini and Supabase keys and runs the voice bridge. The owner will host it on Google Cloud Run, so the owner's PC does not need to be on. Without internet, voice cannot work. Manual billing without the server needs P5 (offline sync), which isn't built yet; Q7 decides whether to build it.
