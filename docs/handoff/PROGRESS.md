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

| ID | Task | Deps | Status | Commit | Notes |
|---|---|---|---|---|---|
| P0.1 | [H-lite] Commit pending PTT fix; add `android/` to `.dockerignore` | — | done | `48fcbfa`, `df2f416` | |
| P0.2 | Broadcast targeting (`broadcastToClients` over `clientSessions`; targeted `start_new_bill`) | P0.1 | done | `edc8ddc` | |
| P0.3 | `switch_session` → `SESSION_NOT_FOUND` for an unknown id | P0.2 | done | `ca08a30` | |
| P0.4 | WS auth: `x-shop-pin` header, constant-time compare, rate limit | P0.2 | todo | | |
| P0.5 | Dispatcher/bridge fixes: `item_id`→`id`, string `price_override`, batch classify | P0.1 | todo | | batchable with P0.4 |
| P0.6 | Migration `10_security_fixes.sql` (disposable DB only) | P0.1 | todo | | live apply in P6.2 |
| P0.7 | `docs/protocol.md` + `contracts/ws/v1` + `connection_ack` version fields | P0.3 | todo | | |
| P1.0 | [H] Android Studio skeleton in `android/`; choose `applicationId` | — | todo | | one-way door |
| P1.1 | Modules, version catalog, build types, network security configs | P1.0 | todo | | |
| P1.2 | Protocol DTOs + fixture decode tests | P1.1, P0.7 | todo | | |
| P1.3 | `VoiceSocket` with a single ordered outgoing channel | P1.2 | todo | | |
| P1.4 | `MicCapture` + `PcmRingBuffer` (300 ms pre-roll, 300 ms tail) | P1.1 | todo | | |
| P1.5 | Minimal UI: PIN, hold button, bill list, one Room entity | P1.3, P1.4 | todo | | |
| P1.6 | [H] Emulator tracer run ("do kilo chini") | P1.5, P0.2 | todo | | needs Gemini key approval |
| P1.7 | [H] Release keystore + signing config | P1.5 | todo | | one-way door |
| P2.1 | `PttStateMachine` + gesture tests | P1.5 | todo | | |
| P2.2 | Earcons (`AudioTrack` static) | P1.5 | todo | | batchable with P2.1 |
| P2.3 | `ConnectionManager` (backoff, rebind, 60-min cut, mic silenced) | P2.1 | todo | | |
| P2.4 | Keystore PIN, header auth, debug sheet, audio-source A/B | P2.3, P0.4 | todo | | |
| P2.5 | Server: Gemini `goAway`, session resumption, `VOICE_RECONNECTING` | P0.5 | todo | | |
| P2.6 | [H] Physical-phone voice check (release APK) | P2.1–P2.5 | todo | | |
| P3.1 | Server: `/api/catalog/export` (ETag), `catalog_changed`, `/api/sync/bills` | P0.7 | todo | | |
| P3.2 | Server: move PATCH logic to `lib/billing/line-mutations.ts` | P0.5 | todo | | |
| P3.3 | Room v1 + `CatalogRepository` + `BillRepository` | P3.1, P1.5 | todo | | |
| P3.4 | `BillingScreen` core (adaptive; deterministic finalize/undo) | P3.3, P2.1 | todo | | |
| P3.5 | Edit sheet, ambiguity banner, unknown item, history, customer name | P3.4 | todo | | merge stays web-only |
| P3.6 | [H] Online counter script on phone + tablet | P3.5 | todo | | |
| P4.1 | Golden fixtures + `scripts/golden/export.ts` + `golden:check` | P0.1 | todo | | can run in parallel with P1–P3 |
| P4.2 | Kotlin `parseSpokenQuantity` / `parsePricePhrase` | P4.1, P1.1 | todo | | |
| P4.3 | Kotlin pricing + resolver; mutation check | P4.2 | todo | | |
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

## Owner decisions log

| Date | Decision | Value |
|---|---|---|
| 2026-12-03 | Voice brain location | Server keeps it (Cloud Run); the APK holds no Gemini or service-role key |
| 2026-12-03 | Web app | Kept as secondary/admin view |
| 2026-12-03 | Offline | Offline-tolerant bills (Room + sync); voice needs internet |
| 2026-12-03 | Distribution | Sideloaded signed release APK |
| 2026-12-03 | Form factor | Phone and tablet (adaptive layout) |
| 2026-12-03 | Offline token display | Provisional `O-n`, then `#N (was O-n)` |
| | `applicationId` | *(P1.0)* |
| | Release keystore created and backed up | *(P1.7)* |
| | Gemini key use approved for local testing | *(P1.6)* |
| | Offline sync pricing exception approved | *(P5.0)* |

## Verified library versions

| Library | Version | Verified at (URL) | Date |
|---|---|---|---|
| | | | |

## Blockers

*(none)*

## Session log

Newest entries go first. Each entry lists:
- date
- task IDs
- what changed
- commands run, with a short summary of the **actual** output
- open checkpoints
- next task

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
