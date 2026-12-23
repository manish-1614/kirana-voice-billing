# Stage Q: unified execution plan

**Written:** 2026-12-23, after reviewing `android/quality` at `c7ced50`.
**For:** Antigravity CLI (implements) and the owner (approves the [H] steps).

This file sets the **order** of all remaining Stage Q work and corrects some task specs. [`QUALITY_AND_RELEASE_PLAN.md`](QUALITY_AND_RELEASE_PLAN.md) still holds the rules (§2), the local setup (§3), the full task details (§5) and the manual test script (Appendix A). **Where the two disagree, this file wins.**

---

## 1. Session prompts

Paste from the repo root. Replace `<N>` with the current wave.

```text
You are EXECUTING an approved plan, not redesigning it.
Read first, in this order:
1. GEMINI.md
2. docs/handoff/STAGE_Q_EXECUTION_PLAN.md (all of it)
3. docs/handoff/QUALITY_AND_RELEASE_PLAN.md §2, §3, and §5 for your tasks
4. docs/handoff/IMPLEMENTATION_PLAN.md §4 and §7
5. docs/handoff/PROGRESS.md
Then run: git status ; git log --oneline -5

SCOPE: Wave <N> only, tasks in the listed order, on branch android/quality.
- One commit per task. Finish and verify a task before starting the next.
- Each bug fix needs a test that fails on an ASSERTION before the fix.
  A compile error does not count as a failing test.
- Run every gate yourself and paste its real output into PROGRESS.md.
- Stop at every [H] step and print the CHECKPOINT block.
- If a task is blocked, log the evidence and stop. Do not skip ahead.
End with: task IDs and statuses, files changed, commands and real results,
checkpoints or blockers, next task.
```

After an [H] step:

```text
Checkpoint <TaskID> is done: <what was done or chosen>. Record it in
PROGRESS.md, then continue with the same wave.
```

---

## 2. Current state

- **Done (4 of 26):** Q0.1, Q0.2, Q2.4, Q2.5. This closes bugs B4, B5 and B9.
- **Remaining (22):** all listed in §3, plus one follow-up, **Q2.4b**.
- **Re-checked on 2026-12-23:** `.\gradlew.bat test assembleDebug --rerun-tasks` gave 229 tests, 0 failures. The 8 emulator UI tests were not re-run in that review; the agent's log reports 8/8.
- **Biggest unknown:** voice has never run end to end on Android. It is the app's main feature, so it comes right after the blocking bugs and before any polish.

---

## 3. Priority order

| Wave | Order | Task | Why now | Owner needed |
|---|---|---|---|---|
| **1. Safe to test** | 1 | Q1.1 local start-up script | Every later emulator check uses it | — |
| | 2 | Q2.2 error handling | Crash | — |
| | 3 | Q2.3 sign out, change server | User can get stuck on a bad address | — |
| | 4 | Q2.4b mic permission gaps | HOLD can fail silently | — |
| | 5 | Q2.1 keyboard | Manual entry may be hidden | — |
| **2. Prove voice** | 6 | Q1.2 voice test on emulator | Highest risk in the project | **[H]** |
| **3. Finish the UI** | 7 | Q2.6 header on narrow phones | "Reconnecting" is longer than the old "Retry" | — |
| | 8 | Q2.7 live mic meter | Helps diagnose voice | — |
| | 9 | Q3.1 UI tests for every control | Locks in waves 1 to 3 | — |
| | 10 | Q3.2 owner's manual run | Real use finds what tests miss | **[H]** |
| **4. Server online** | 11 | Q5.1 Docker image | Must build before deploy | — |
| | 12 | Q5.2 Cloud Run decisions | Cost and region | **[H]** |
| | 13 | Q5.3 migration 10 on live Supabase | Security fix, before exposure | **[H]** |
| | 14 | Q5.4 deploy | The phone needs a public server | **[H]** |
| **5. Fast and release-ready** | 15 | Q4.1 staging build | Smoothness needs an optimized build | — |
| | 16 | Q5.5 emulator against Cloud Run | Proves the real network path | **[H]** (PIN) |
| | 17 | Q4.2 smoothness audit | Measure, then fix | — |
| | 18 | Q4.3 Baseline Profile | Only if Q4.2 misses its targets | — |
| | 19 | Q6.1 signing config | Prepares the release | — |
| **6. On the phone** | 20 | Q6.2 release keystore | Cannot be undone | **[H]** |
| | 21 | Q6.3 signed APK | What gets installed | — |
| | 22 | Q6.4 physical phone | The real test | **[H]** |
| | 23 | Q7 offline billing: go or no-go | Decide from real use | **[H]** |

### Gate to leave each wave

| Wave | Leave only when |
|---|---|
| 1 | **AND** and **UI** pass. Appendix A rows A1–A12, A22, A23 and A26 pass on the emulator in mode A. |
| 2 | At least 3 of 4 phrases produce the right row. Otherwise fix voice before wave 3. |
| 3 | **AND** and **UI** pass, and every failure from the owner's run is fixed. |
| 4 | `/api/health` answers on the Cloud Run URL, and a wrong PIN is refused. |
| 5 | Q4.2 targets are met or the owner accepts the gap. The 60-minute reconnect was observed. |
| 6 | Appendix A passes on the phone with no crashes. |

Q5.1 touches no Android code, so it may run earlier if wave 2 is waiting for the owner.

---

## 4. Corrected specs for wave 1

These replace the matching text in `QUALITY_AND_RELEASE_PLAN.md` §5. Reading the code again turned up problems the first version missed.

### Q1.1: local start-up script

Follow the original spec. For later waves, `-Mode Offline` must work without any prompt.

### Q2.2: error handling (B2, B8, and new B10)

**B10, new:** in `RestApi.execute`, `onResponse` reads the body with `body.string()`. If the connection drops during that read, it throws inside OkHttp's callback and the coroutine is never resumed, so the call hangs forever. History would stay on "loading".

Do:
1. In `RestApi.execute`, catch `IOException` around the body read and resume with `ApiException(null, …)`.
2. In `MainViewModel`, add one suspend helper that all REST work goes through. Rethrow `CancellationException`. Map `ApiException` to a friendly message, `IllegalArgumentException` to "Invalid server address", and anything else to "Something went wrong".
   - `toHttpUrl()` is called inside each `RestApi` method, **not** in the constructor. Wrapping only `buildApi()` does not fix the crash.
3. Use it for every action listed in the original spec, including `refreshLines`. That one runs inside a `collect`, so an escaped exception also stops all later refreshes.
4. `loadRecentBills` must reset `loading` on every failure.
5. Suggestions: cancel the previous job, wait 120 ms, then query. Clear at once for an empty query.

Tests:
- `RestApiTest`: MockWebServer with `SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY` gives an `ApiException`, not a hang. Wrap it in a timeout.
- `MainViewModelErrorTest` (Robolectric): a malformed stored address, a 500 response, and two quick suggestion queries where the older one is slower.
- Test seam: give `AppContainer` constructor parameters with defaults for the settings store and the catalogue repository. `SettingsStore` already accepts a `PinCipher`, so pass a fake; Robolectric has no Android Keystore. `CatalogDao` is an abstract class, so Kotlin `by` delegation won't work on it.

### Q2.3: sign out and change server (B3, and new B11)

**B11, new:** a custom server address is lost on the next sign-in. `PinScreen` is pre-filled with the saved address and sends `null` when the text is unchanged. `savePinAndServer` treats `null` as "delete the saved address", so the app silently returns to the built-in one. This also happens today after a 401.

Do:
1. `PinScreen` always submits the normalized address. The ViewModel stores `null` only when it equals `BuildConfig.BASE_URL`.
2. Add `net/ServerAddress.kt` in `:core:data`: a pure function that returns a clean `scheme://host[:port]`, or `null` if invalid.
   - No scheme: add `https://`, but use `http://` for `localhost` and `127.0.0.1`.
   - Reject `http://` for every other host. Drop any path, query or trailing slash.
3. **Sign out** in `DebugSheet`, with a confirm dialog. It must:
   - disconnect and stop the microphone, so the mic is not live on the PIN screen
   - clear the PIN, and clear `session`, `failureCode` and `message` in `VoiceUiState`
   - **keep** the server address and the last session id, so the same bill returns after signing in again
4. If the server address **changes** at sign-in, clear the last session id and the in-memory session before connecting. Never send one server's session id to another. (This replaces "clear the last session id on sign-out" in the original spec, which contradicted Appendix A row A26.)
5. After sign-in, restart the microphone if permission is granted and the mode is `ALWAYS_FOREGROUND`. `connect()` alone does not start it.
6. `MainViewModel` remembers the last saved session id in a local variable. Reset it when the session becomes `null`, or the id may not be saved again.
7. Make the `DebugSheet` column scroll, so the new section is reachable on short screens.

Tests:
- `ServerAddressTest`: the original cases, plus `127.0.0.1:3000` → `http://127.0.0.1:3000`, and `https://x.run.app/abc?q=1` → `https://x.run.app`.
- ViewModel: a custom address survives sign out and sign in. The same server keeps the last session id. A different server clears it.
- UI test: Connect is disabled for an invalid address.
- Emulator: sign out, sign in, and the same bill returns.

### Q2.4b: mic permission gaps (follow-up to Q2.4)

Two problems in `MicPermissionTracker`:
- Closing the permission dialog without answering gives "denied, no rationale", the same result as a permanent block. The app then never asks again until it restarts.
- After a restart with the mic already blocked, the first HOLD does nothing visible. The notice only appears on the second.

Android reports the same rationale value in both cases, so use two more signals: the rationale value **before** the request, and how long the request took.

| Before | After | Time to result | Meaning |
|---|---|---|---|
| any | true | any | Denied, can ask again |
| true | false | any | Blocked: show the notice now |
| false | false | under about 800 ms | Blocked, no dialog was shown: show the notice now |
| false | false | longer | Dialog was dismissed: no notice, ask again next time |

Do:
1. Always launch the request on HOLD, even when the state is `PermanentlyDenied`. Android returns at once if it is blocked. If the timing guess was wrong, the next HOLD corrects it. This also covers an owner who changes the setting to "Ask every time".
2. Show the notice from the **result**, not from the next HOLD. Hide it when a later result is not a block, or when permission is granted.
3. Inject the clock, so the tracker is tested without waiting.
4. Measure the real automatic-denial time on the emulator, record it, and adjust 800 ms if needed.

Tests: one per table row, plus "blocked notice clears after a grant". The current `MicPermissionTrackerTest` asserts that the third HOLD does not launch the request. That followed the old spec, so update it and say why in the log.

Emulator: check both problems above, with screenshots.

### Q2.1: keyboard (B1)

`imePadding()` alone is not enough. On a normal phone the controls and the HOLD area nearly fill the space left above the keyboard, so the suggestions list would still be cut off.

Do:
1. In `MainActivity`, use `.padding(innerPadding).consumeWindowInsets(innerPadding)` for both screens. In both screens, add `.imePadding()`.
2. While the keyboard is open, hide the HOLD area (`WindowInsets.isImeVisible`), but never while `state.holding` is true.
3. Phone layout: make the controls card scroll vertically.
4. Two-pane layout: give the controls card `weight(1f, fill = false)` and vertical scroll, so HOLD stays visible on short landscape screens.
5. `PinScreen`: `fillMaxSize()`, then `verticalScroll`, keeping the content centred.

Emulator checks, before and after, with the on-screen keyboard showing. If a hardware keyboard hides it, run `adb shell settings put secure show_ime_with_hard_keyboard 1`.
- Portrait: Customer name, Add item with suggestions visible, Qty, the voice command field, and the PIN screen.
- Landscape: the same fields.
- HOLD returns when the keyboard closes.

If the "before" screenshots show no problem, record that and keep the change small.

---

## 5. Notes for later waves

Task details stay in `QUALITY_AND_RELEASE_PLAN.md` §5. Additions:

- **Q1.2 [H]:** real mode writes to **live Supabase**, so test phrases create real bills. Use a clearly named test customer. Do not test voice price changes here; they alter the real catalogue. If voice fails, find the failing step in this order: microphone level, WebSocket, Gemini reply, tool call, database write, row on screen.
- **Q2.6:** test at 320 dp with "Reconnecting" **and** a voice-status chip, the widest case.
- **Q3.1:** include tests for the keyboard, sign-out and mic changes from wave 1 where they can be automated.
- **Q5.3 [H]:** back up first. The owner runs the SQL.
- **Q5.4 [H]:** the server will be reachable by anyone on the internet. Use a longer PIN than 4 digits; the app accepts up to 8. After deploying, confirm that repeated wrong PINs get HTTP 429.
- **Q5.5:** the owner types the real PIN. The agent never sees it.
- **Q6.2 [H]:** two offline backups of the key before the first install.

## 6. What the owner has to do

| When | What |
|---|---|
| Wave 2 | Approve the Gemini key and live Supabase; speak the test phrases |
| Wave 3 | Run Appendix A on the emulator |
| Wave 4 | Choose min-instances and region; check the Supabase plan; run the migration; deploy |
| Wave 5 | Type the PIN on the staging app |
| Wave 6 | Create and back up the key; test on the phone; decide on offline billing |

After each wave, get an independent review of the diff before starting the next. The agent should not be the only one checking its own work.
