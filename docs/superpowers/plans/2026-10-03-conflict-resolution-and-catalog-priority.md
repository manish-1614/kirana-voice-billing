# Conflict Resolution and Catalog Priority Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax.

**Goal:** Make mixed voice bursts safe and predictable: persist only unambiguous bill items immediately, hold ambiguous items for explicit operator confirmation, and apply catalog registrations/rate changes before resolving and adding any bill lines from that same utterance.

**Architecture:** Treat each Gemini function-call batch as one utterance transaction plan. The bridge executes catalog mutations first in their original relative order. Once those writes finish, resolve each `add_line_item` request against the now-current catalog using a side-effect-free preparation step. Commit prepared, unambiguous additions in their original relative order; only after those outcomes, publish all unresolved ambiguous items as server-scoped pending confirmations in original relative order. The preparation result must carry enough server-validated resolution/quantity/price context to avoid an untrusted client reinterpretation, while the final insert still revalidates the current session and authoritative pricing. The client requires both candidate selection and a deliberate confirmation action, then sends a narrow message carrying an opaque pending ID and selected catalog item ID. No free-form text or client-supplied price becomes a database write instruction.

**Tech Stack:** Next.js App Router, React, TypeScript, custom `ws` gateway, Gemini Live function calling, Supabase/Postgres, existing `tsx` test scripts (mocks only).

**Spec:** User request in this conversation (2026-10-03), plus repository contracts in `GEMINI.md` and the current related decisions in `docs/antigravity-development-plan.md` (Stages 4, 6, 10, 13). This plan narrows the scope to the two requested behaviors; it does not implement the plan.

**Global Constraints:**

- Preserve all existing working-tree changes. Inspect the current diff before each implementation stage.
- Use `pnpm` only. Never print secrets or read `.env.local` values.
- Do not apply migrations, seed data, deploy, or run a check against a configured/live Supabase or Gemini service. Use injected mocks and in-memory fixtures; any disposable database validation is a separate operator gate.
- Keep Supabase authoritative. The client may request confirmation, but the server verifies pending ID, bound session, candidate ID, quantity, and current bill state before writing.
- Keep the existing hold-to-talk protocol guard, serialized tool-response IDs, structured errors, independent successful rows, Realtime refresh behavior, and price snapshot/override semantics.
- A resolved candidate confirmation adds one bill line only. It must not create a catalog item, alias, or price-history entry. Unknown/not-found items remain unresolved and cannot be registered by candidate confirmation.
- Never add an ambiguous item to `session_items` before confirmation. Unambiguous sibling items in the same batch may still be added.
- Preserve ordering within each priority class: catalog actions in model-emitted relative order, clear bill lines in model-emitted relative order, ambiguous confirmations in model-emitted relative order.
- Use short-lived, server-owned pending state scoped to the WebSocket/session, with a documented expiry/cleanup rule and one-time consumption. Do not accept a pending confirmation from another session or replay a consumed/expired confirmation.
- Catalog write failure must not be represented as success. A bill line dependent on a failed registration/rate update must not be added at a stale rate; independent clear lines may proceed and return their own result.

## Review Focus

1. Mixed batches containing multiple clear lines, multiple ambiguous lines, and a rate update in model-emitted order different from required execution order.
2. New catalog registration plus a same-burst bill line for that newly registered name; include registration failure and alias conflict.
3. Same SKU rate update plus a same-burst line, including explicit line-price override and catalog-priced line behavior.
4. Two or more ambiguous lines in one burst; ensure one candidate selection cannot confirm another line and the operator can resolve or dismiss each pending entry independently.
5. Duplicate, stale, replayed, forged, wrong-session, malformed, or out-of-candidate-set confirmation IDs/item IDs; verify no extra line or catalog record is created.

## Current Code Map and Observed Baseline

- `lib/gemini-live-bridge.ts:484` currently executes each tool call sequentially in Gemini's supplied order and emits each `tool_result` immediately. `update_catalog_price` and `register_catalog_item` are already distinct tools. This is the main ordering seam.
- `lib/tool-dispatcher.ts:364` resolves/adds a line; ambiguity returns candidates and spoken quantity without inserting. `dispatchToolCall` is the existing validated write boundary. Catalog price updates and item registration have their own handlers.
- `app/page.tsx:192-253` maps each tool result into client state; `handleCandidateSelect` at about line 531 currently resubmits candidate text to Gemini, so selection is not a deterministic confirmation of the original pending operation.
- `components/AmbiguityBanner.tsx` currently offers candidate buttons and dismissal, but no separate selected-then-confirm step and only one global ambiguity state.
- `server.ts` handles WebSocket control messages. Add a narrow confirmation message here or route it through an explicit bridge method; do not make the UI call a new unconstrained DB endpoint.
- `lib/gemini-live-bridge.test.ts` has injected WebSocket/dispatcher mocks and grouped response tests. `lib/tool-dispatcher.test.ts` covers deterministic DB handler behavior. Extend these rather than contacting external services.
- Existing related test commands are `pnpm test:bridge` and `pnpm test:tools`; add focused scripts only if the new module requires its own suite. Inspect test side effects before execution.

## Implementation Tasks

### Task 1 — Define a typed batch plan and priority contract

**Files:** `lib/gemini-live-bridge.ts`, preferably a new pure module `lib/tool-call-batch.ts` and `lib/tool-call-batch.test.ts` if classification/scheduling is substantial.

- [x] Add typed tool-call, planned-batch, and result contracts. Partition recognized calls into catalog mutations (`register_catalog_item`, `update_catalog_price`), bill additions (`add_line_item`), and other control/correction calls. Preserve original indices and IDs.
- [x] Specify execution for non-catalog control tools in the same utterance. Keep relative order and prevent destructive/session-changing controls from silently leapfrogging bill writes; reject or surface incompatible mixed control batches explicitly if ordering cannot be made safe.
- [x] Add pure tests named `plansCatalogMutationsBeforeBillAdds`, `preservesOrderWithinPriorityGroups`, `preservesEveryCallIdExactlyOnce`, and `reportsUnsupportedMixedControlBatch`. Assert stable ordering, no dropped/duplicated call IDs, and explicit treatment of `edit_last_line_item`, `close_bill`, `start_new_bill`, and `open_session` mixed with adds/catalog writes.
- [x] Wire `executeBatchAndRespond` to consume the plan rather than iterating the raw array. Keep one correlated Gemini `toolResponse` containing exactly one response for each original call ID, even when execution order differs; document which result/event ordering the UI receives.
- [x] Run `pnpm exec tsx lib/tool-call-batch.test.ts` (or the focused test file selected by implementation), then `pnpm test:bridge` after inspecting that suite's fixtures for external access. Commit this task as `feat: prioritize catalog actions in voice batches`.

**Acceptance:** Every function call has one response with its original ID. Catalog calls run before any bill add. Relative order within catalog and add groups remains stable. Existing serial bridge/protocol behavior is preserved.

### Task 2 — Enforce catalog-first execution and dependent-line safety

**Files:** `lib/gemini-live-bridge.ts`, `lib/tool-dispatcher.ts` only if a typed outcome or preflight helper is needed, bridge/dispatcher tests.

- [x] Execute all catalog registration/rate-update operations first and await their authoritative result before resolving any line additions from that utterance.
- [x] Prepare/resolve adds only after catalog operations complete so a just-registered item is available and a just-updated catalog rate is visible to the same-burst line. Keep preparation side-effect-free; do not insert rows in this step.
- [x] Track catalog mutation outcomes by normalized target item/alias as far as dispatcher results permit. If a dependent add refers to a failed registration/update, return a structured blocked/error result for that add rather than adding at a stale or invented rate. Permit independent unambiguous rows to proceed.
- [x] Preserve explicit per-line price overrides; a catalog update in the same burst must not overwrite a spoken one-sale override. Retain catalog mutation and line result distinction in UI logs/earcons.
- [x] Add mocked bridge tests named `registersBeforeAddingSameBurstNewItem`, `updatesRateBeforeSameBurstCatalogPricedAdd`, `preservesExplicitOverrideAfterCatalogUpdate`, `blocksDependentAddWhenRegistrationFails`, and `continuesIndependentAddWhenCatalogActionFails`. Use call-order traces and exact result/line assertions.
- [x] Run focused mocked tests and `pnpm test:tools` after inspecting safety. Commit as `feat: execute catalog changes before bill additions`.

**Acceptance:** For register-then-add in one utterance, catalog registration commits first, then the line is resolved and priced from the new SKU. A rate update affects a same-burst catalog-priced line. A failed catalog action cannot lead to a false success or stale dependent line; unrelated valid rows remain eligible.

### Task 3 — Defer ambiguous lines and create pending confirmation records

**Files:** `lib/gemini-live-bridge.ts`, a focused pending-confirmation module (for example `lib/pending-item-confirmations.ts`), `lib/tool-dispatcher.ts` for validated candidate insertion, bridge/dispatcher tests.

- [x] After catalog mutations complete, run side-effect-free preparation for every addition. Then commit only prepared, unambiguous `ok` lines in the second priority group, preserving their relative order. Hold prepared `ambiguous` outcomes without inserting, and publish their pending prompts only after all clear additions have returned.
- [x] Ensure a preparation/validation result cannot become a stale write: immediately before insert, recheck active session and authoritative item/unit/price state. If the selected SKU or rate changed between preparation and commit, recompute under current server data or return a visible conflict requiring renewed confirmation; never silently use stale pricing.
- [x] Create an opaque pending ID for each ambiguous call and store the original bounded item phrase, parsed/validated quantity (or original phrase plus deterministic parse result), optional price override, candidate catalog IDs, session ID, original call ID, and creation/expiry timestamps in server-owned state. Do not store raw audio or rely on a client-supplied name/price. Bound total pending entries and define cleanup on disconnect/session switch.
- [x] Emit a structured `item_confirmation_required` event for each pending item after clear-line outcomes, including pending ID, uttered query, quantity display, and safe candidate details. A candidate list must contain only server-resolved catalog candidates.
- [x] Keep ordinary `not_found`, unit mismatch, invalid quantity, and database failure distinct from ambiguity. Do not convert them into selectable candidates or create catalog records.
- [x] Add tests `ambiguousLineDoesNotInsertBeforeConfirmation`, `clearRowsCommitBeforeAmbiguousPrompt`, `eachAmbiguityGetsIndependentPendingId`, `pendingStateIsSessionScopedAndExpires`, and `unknownItemDoesNotCreateCatalogRecord`.
- [x] Run focused mocked suites. Commit as `feat: hold ambiguous bill items for confirmation`.

**Acceptance:** A mixed utterance immediately adds valid identified lines, leaves every ambiguous item out of the bill, and queues each unresolved choice for later confirmation. No pending item creates or mutates catalog data.

### Task 4 — Add explicit selection and confirmation UI

**Files:** `app/page.tsx`, `components/AmbiguityBanner.tsx` (or a dedicated pending-confirmation list component), `server.ts`, `lib/gemini-live-bridge.ts`, client/bridge tests.

- [x] Replace the current candidate-text-to-Gemini re-prompt (`handleCandidateSelect`) with a typed confirmation flow. Selecting a candidate only marks it selected; a separate clearly labeled Confirm/Add action is required before sending.
- [x] Support multiple pending ambiguities at once. Show the original uttered phrase and quantity next to the right candidate choices, maintain independent selected state per pending ID, and allow safe dismissal/cancel without insertion. Preserve usable keyboard behavior without allowing numeric selection to act as implicit confirmation.
- [x] Send a WebSocket message containing only the confirmation action, pending ID, and selected candidate ID. Validate message shape and route to bridge/server confirmation logic; never send candidate display name as a new natural-language billing command.
- [x] On the server, atomically claim/consume pending state once, verify session binding, expiry, candidate membership, current bill open status, and original arguments, then call the existing validated add handler with the selected catalog ID (or equivalent server-verified target). Revalidate current catalog/unit/quantity and recompute price on the server. Reject races/replays without writing twice.
- [x] Emit an explicit confirmation result; refresh only after successful insert; keep pending state visible with an actionable error if persistence fails and safe retry is possible. A dismissed/expired item must clearly be absent from the bill.
- [x] Add tests `selectionAloneDoesNotSendWrite`, `confirmAddsExactlySelectedCandidateOnce`, `confirmationRejectsForeignOrStalePendingId`, `confirmationRejectsNonCandidateId`, `confirmationUsesOriginalQuantityAndOverride`, and a component test covering two simultaneous pending items and cancel.
- [x] Run focused mocked tests and existing bridge/tool suites after inspection. Commit as `feat: confirm ambiguous bill items explicitly`.

**Acceptance:** Candidate selection alone never writes. Explicit confirmation inserts exactly one intended bill line with original quantity and any valid per-line override, current authoritative catalog price, and current bill/session checks. Duplicate/stale/forged confirmations create no extra row. Existing keyboard and hold-to-talk flows remain usable.

### Task 5 — Document the contract and run safe end-to-end verification

**Files:** `GEMINI.md`, `docs/kirana-context.md`, `docs/kirana-hld.md`, `docs/antigravity-development-plan.md`, relevant test inventory if present.

- [x] Document batch priority, how pending ambiguities are confirmed, expiry/cancel behavior, same-utterance registration/update dependencies, mixed-failure behavior, and the no-auto-catalog-creation invariant.
- [x] Update the larger plan’s traceability/acceptance entries so it points to this behavior and does not imply that earlier registration/price stages alone implement this workflow.
- [x] Add an operator manual acceptance checklist for: two clear + two ambiguous items; register then add same new item; rate update then same-item add; independent item after catalog failure; candidate selection without confirm; confirm/cancel; retry/replay; two pending items; and a new speech turn while confirmations are pending.
- [x] Run only safe mocked checks: `pnpm test:bridge`, `pnpm test:tools`, any new focused suite, and `pnpm build` if dependencies are installed and build configuration is local-only. Do not run `pnpm test:integration`, contact Gemini, or target configured Supabase. Report unavailable checks instead of substituting a live run.
- [x] Review final diff and status to ensure unrelated in-progress edits remain untouched; commit documentation/checklist as `docs: specify voice batch confirmation workflow`.

**Acceptance:** Architecture/docs and implementation agree; all required mixed-batch paths have mock coverage; verification report clearly distinguishes mocked behavior from live mic/Gemini/database behavior.

## Definition of Done

- Catalog registration and permanent rate updates are awaited before any line additions from the same function-call batch.
- Valid non-ambiguous lines are committed before ambiguity prompts are presented.
- Ambiguous lines are never in the bill before deliberate confirmation; selecting a candidate is not itself confirmation.
- A pending confirmation can only insert its selected server-known candidate once, into its originating open session, using the original validated quantity/override and current catalog data.
- The batch response preserves all original Gemini call IDs and provides truthful per-call outcomes; independent valid rows survive unrelated failures.
- Tests cover success, partial failure, order inversion, concurrency/replay, multiple ambiguities, and catalog dependencies without live service access.
- Documentation and Antigravity instructions specify the stage boundary, safe commands, acceptance criteria, and stop-for-review behavior.

## Antigravity CLI Master Prompt

> Implement only the task number I specify from `docs/superpowers/plans/2026-10-03-conflict-resolution-and-catalog-priority.md`. First inspect `GEMINI.md`, repository instructions, `git status`, the current diff, and the task’s referenced code/tests. Preserve every existing user change, including untracked files. Use pnpm only. Do not read or print secret values. Do not apply migrations, seed, deploy, or run commands that contact Gemini or mutate the configured Supabase project. Before editing, report evidence for the relevant current behavior and list the specific files you intend to change. Implement only that task, run only its safe mocked checks, inspect the final diff for unrelated edits, report exact command results and limitations, and stop for review before starting the next task. If a requirement is ambiguous or the stage finds a security/data-integrity issue outside its scope, explain the evidence and propose a bounded choice instead of silently expanding scope.

## Self-Review

- Both user requirements are addressed: item-level ambiguity holds and explicit confirmation (Tasks 3–4); catalog-first ordering before clear additions with ambiguity last (Tasks 1–3).
- Original call IDs and stable within-priority order are retained; the plan explicitly accounts for register/update dependencies and independent failures.
- Existing code seams and current selection behavior are identified from the repository, with safe mock test locations and pnpm commands.
- The confirmation path binds pending IDs to session and candidate IDs, handles replay/expiry/current bill state, and uses server-authoritative pricing and quantity validation.
- Work is divided into reviewable tasks, each with tests, acceptance criteria, verification, and a commit boundary. No schema migration is presumed necessary; revisit only if inspection proves durable cross-connection pending state is required.
