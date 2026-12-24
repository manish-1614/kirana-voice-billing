# START HERE: Android-first hand-off for Antigravity CLI

This is the single entry point for the coding agent. Start Antigravity CLI (`agy`) from the **repo root** (`C:\Luminary\Projects\kirana-voice-billing`) and paste one of the prompts below.

## Helper files

| # | File | What it is | When to read it |
|---|---|---|---|
| 1 | [`../../GEMINI.md`](../../GEMINI.md) | Repo rules: pnpm only, DB and test safety, migrations, billing invariants, Android section | **Every session, first** |
| 2 | [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) | The audited change plan: context, owner decisions, audit findings, execution protocol, architecture, tasks P0.1–P6.3 with "done when" gates | **Every session**: §4 in full, plus the section for your task |
| 3 | [`PROGRESS.md`](PROGRESS.md) | Task board, owner decisions, verified library versions, blockers, session log | **Every session**: pick the task here and update it at the end |
| 4 | [`../build-plan.md`](../build-plan.md) | Original build plan and decisions log. Its "Phase 2 — Android" now points here. | Background, when a past decision matters |
| 5 | [`../protocol.md`](../protocol.md) | WebSocket and REST protocol spec. **Created in task P0.7.** | From P0.7 on, for any client/server contract work |
| 6 | [`../kirana-hld.md`](../kirana-hld.md) and [`../kirana-context.md`](../kirana-context.md) | Product and architecture background, counter workflow | When UI or flow intent is unclear |
| 7 | [`../superpowers/specs/2026-11-01-single-owner-production-release-design.md`](../superpowers/specs/2026-11-01-single-owner-production-release-design.md) | Rules for bill lifecycle, pricing and merges | P3 and P5 |
| 8 | [`../cloud-run-release-checklist.md`](../cloud-run-release-checklist.md) | Deploy checklist (the owner runs it) | P6.2 |
| 9 | [`../test-inventory.md`](../test-inventory.md) | Existing TS test suites | Before porting or extending tests |
| 10 | [`QUALITY_AND_RELEASE_PLAN.md`](QUALITY_AND_RELEASE_PLAN.md) | **Stage Q (current):** audit findings, bug fixes, UI verification, smoothness, Cloud Run deploy, physical-phone release. Runs before P5. | **Every session from 2026-12-21 on.** Its §0 has the session prompt to use instead of Prompt 2 below. |
| 11 | [`STAGE_Q_EXECUTION_PLAN.md`](STAGE_Q_EXECUTION_PLAN.md) | **Start here for Stage Q:** priority order, waves, corrected specs and session prompts. Wins over file 10 where they disagree. | Task details only, from 2026-12-24 |
| 12 | [`PRODUCTION_PLAN.md`](PRODUCTION_PLAN.md) | **Start here:** phases R1–R7 to production, voice catalogue fix first. Replaces the wave order in file 11. | **Every session from 2026-12-24 on** |

---

## Prompt 1: first session (copy everything inside the box)

```text
You are a senior Android (Kotlin/Jetpack Compose) and TypeScript/Node engineer.
You are EXECUTING an approved plan, not redesigning it. The repo is the current
working directory: a Next.js + custom Node WebSocket server app called
"Kirana Voice Billing". We are adding a native Android client in android/ and making
the server changes it needs.

READ, IN THIS ORDER, BEFORE DOING ANYTHING:
1. GEMINI.md: the repo rules. They are mandatory.
2. docs/handoff/IMPLEMENTATION_PLAN.md: read §1 to §5 fully, and §6 for the tasks below.
3. docs/handoff/PROGRESS.md: the task board and the session log.
Then run: git status ; git log --oneline -5

EXECUTION PROTOCOL (full version: IMPLEMENTATION_PLAN.md §4):
- Do only the tasks in scope for this session. Respect each task's dependencies.
- Branch: android/p0. Create it from main if it doesn't exist.
- Commit once per task: "<type>(server|web|docs|android): <TaskID> <summary>".
  Never use --no-verify. Never commit secrets, .env*, local.properties or *.jks.
- A task is done only after its "Done when" commands pass. Copy a short version of
  the REAL output into the PROGRESS.md session log. Never claim results for things
  you did not run or did not observe.
- Use pnpm only for the web project. Never use npm or npx. Before running
  `pnpm test:all`, check that the tests cannot write to the live Supabase
  configured in .env.local (GEMINI.md "Database and test safety").
  Never print .env.local.
- [H] tasks, and any real-world side effect, need the owner: using the real Gemini
  key, live Supabase, applying migrations, deploying, choosing the applicationId,
  creating the keystore, installing on a physical device, or changing GEMINI.md
  policy. For these, STOP, print the CHECKPOINT block from §4.5, and end the
  session.
- Library versions: keep the ones the Android Studio template generated. Add a new
  library only at a version you verified this session on maven.google.com or
  central.sonatype.com, and log the URL in PROGRESS.md. Never downgrade
  AGP/Kotlin/Gradle to make a build pass.
- If you are blocked or find a contradiction between the plan and the code: log it
  under PROGRESS.md "Blockers", set the task to blocked, and stop.
  Never weaken a test or a guard.
- Windows/PowerShell machine. adb is at
  %LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe. Run Gradle as
  .\gradlew.bat from android\.

SCOPE FOR THIS SESSION: P0.1, then P0.2, then P0.3. Then stop.
- P0.1: the uncommitted changes in app/page.tsx and
  components/BillingControls.tsx are the OWNER's Android Chrome
  push-to-talk race fix.
  - Do not modify them.
  - Run the safety check, then `pnpm test:all`.
  - If it passes, commit exactly those two files as
    "fix(web): P0.1 PTT start/release race on slow mic start".
  - Then add `android/` to .dockerignore in a separate commit.
  - If tests fail, STOP with a checkpoint.
- P0.2 and P0.3: as specified in IMPLEMENTATION_PLAN.md §6 (audit findings A1–A3).

END OF SESSION: update PROGRESS.md (statuses, commit hashes, session log), then report:
- task IDs and their statuses
- files changed
- commands run and their results
- open checkpoints or blockers
- the next task
```

---

## Prompt 2: every later session (resume)

```text
Read GEMINI.md, then docs/handoff/IMPLEMENTATION_PLAN.md (§1–§5 in full, §6 for
your task), then docs/handoff/PROGRESS.md. Run git status and git log --oneline -5.
Continue with the first task in PROGRESS.md that is not done and whose
dependencies are done. Follow the execution protocol in IMPLEMENTATION_PLAN.md §4
exactly:
- one task per session (unless the task is marked batchable)
- run the gates and log the real output
- stop at [H] checkpoints
- check library versions and log them
- no live DB, no deploys, pnpm only
At the end, update PROGRESS.md and report: task IDs and statuses, files changed,
commands and results, checkpoints or blockers, the next task.
```

## Prompt 3: after you finish a checkpoint

```text
Checkpoint <TaskID> is done: <what you did / the value you chose, e.g. "applicationId =
in.example.kiranabilling" or "keystore created at %USERPROFILE%\.android-keystores\kirana-release.jks">.
Record it in docs/handoff/PROGRESS.md (owner decisions log and task status), then
continue per the resume prompt.
```

---

## Owner tasks you will be asked to do (preview)

| Task | What you do |
|---|---|
| **P1.0** | In Android Studio: New Project → Empty Activity (Compose). Location `<repo>\android`, Kotlin DSL, minSdk 26. Pick the `applicationId` and keep it; it cannot be changed later. Sync, then Run once on the `My-Phone` AVD. |
| **P1.6** | Approve use of the Gemini key on local `pnpm dev`. Run `adb reverse tcp:3000 tcp:3000`. In the emulator: Extended controls → Microphone → turn on host audio input. Hold the button and say "do kilo chini". |
| **P1.7** | Create the release keystore. Back it up in 2 offline places and keep the password in a password manager. **If the key is lost, the installed app can never be updated.** |
| **P2.6, P3.6, P5.7** | Tests on a physical phone (and on a tablet for P3.6). |
| **P5.0** | Approve the offline-sync pricing exception and the `O-n` token display. |
| **P6.2** | Apply migrations 10 and 11 to live Supabase and deploy to Cloud Run. |
| **P6.3** | Field test at the counter. |
