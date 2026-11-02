# Kirana Voice Billing — Antigravity Development Plan

**Purpose:** Turn the source audit into a safe, ordered repair program for Antigravity CLI.  
**Status:** Proposed execution plan; no implementation is authorized by this document.  
**Scope:** Web MVP, single-operator counter workflow. Android remains out of scope.  
**Repository baseline audited:** `main` at `bf2075628f2d4a273ff0faae0fa19278a1ec2fcd`. The working tree also had an untracked `GEMINI.md`; preserve it and any other user changes.

**Current-worktree note (2026-10-03):** Since the original audit, the working tree has accumulated broad uncommitted changes across tests, parser, dispatcher, audio, docs, server, and migration `03_data_integrity_and_security.sql`. These changes are user work: do not reset, overwrite, or assume they are deployed. `pnpm test:all` was inspected and passed against its local/mock seams in this checkout. No migration was applied and no live database, Gemini, or microphone behavior was verified. The new migration currently narrows bill reads to *today’s open/resumed sessions*, which still permits any anon-key client to read active bills. Its `SECURITY DEFINER` price RPC has no visible execute-privilege restriction or fixed `search_path`; review these before applying it. The dispatcher also retains a non-atomic direct-write fallback when that RPC is missing.

## How to use this plan

Treat each stage as a separate, reviewable change. Start Antigravity in planning mode, select one stage, have it inspect the current branch and propose a file-level plan, then review that plan before allowing implementation. After the stage is implemented, review its diff and verification report before moving to the next stage. Do not ask Antigravity to execute the full roadmap in one pass.

The order handles safety and data-integrity risks before optional product expansion. Stages marked **decision gate** require the operator to choose the behavior before implementation. Do not infer that this document approves a live migration, production write, deployment, cleanup, or external service change.

## Product invariants

- Supabase remains authoritative for catalog and bill data.
- Gemini free-form text never writes to the database. All writes pass through typed, validated function-call handlers or explicit authenticated API handlers.
- Each item in a spoken burst is a distinct ordered tool call. A failed call must not hide successful independent calls.
- Do not report success until the database write succeeds. Keep failures visible and actionable.
- Quantity and price parsing stay deterministic and separate. Reject invalid, ambiguous, or incompatible input rather than making up a quantity or price.
- Catalog price changes and per-line negotiated prices remain separate. Preserve price snapshots except for the explicitly approved active-bill repricing behavior in Stage 4; keep negotiated per-line overrides distinct.
- Keep hold-to-talk; do not add always-listening behavior. Preserve the pending-tool protocol guard and stable audio/control ordering.
- Keep the single-operator product model. Do not add accounts, tenancy, payment processing, GST, khata, or offline-first behavior without a separate request.
- Use `pnpm` for package and script commands. Never use npm or npx.
- Never print environment files, credential values, PINs, tokens, customer data, or unredacted model arguments.

## Stage 0 — Establish safe verification boundaries

**Targets:** Unsafe tests and lack of dependable mock seams.  
**Prerequisite:** None.  
**Likely areas:** `lib/tool-dispatcher.test.ts`, `lib/gemini-live-bridge.test.ts`, `lib/item-resolver.test.ts`, test setup and dependency construction.

### Work

1. Map every test/script to its dependencies and possible side effects before changing test code.
2. Add or strengthen dependency injection so dispatcher, resolver, and bridge tests can use deterministic mocks without importing live credentials or creating Supabase clients.
3. Separate pure parser/recorder checks from database integration checks. Give any future database integration suite an explicit disposable-database gate and fail closed when it is absent.
4. Make external-service scripts clearly opt-in and ensure a missing isolated target cannot silently fall back to `.env.local`.

### Acceptance

- Safe unit tests are deterministic and do not read `.env.local`, contact Gemini, or contact Supabase.
- Database tests refuse to run unless explicitly configured for a disposable target; no project credentials are printed.
- The test inventory documents which checks are mocked, isolated, read-only external, or mutating external.

### Verification

- Inspect every test and script setup first. Use `pnpm test:parser`, `pnpm test:price`, and `pnpm test:recorder` for the established local-only suites.
- Run resolver/dispatcher/bridge checks only after inspecting their new test seams and confirming no configured external client can be created.
- Do not run `pnpm test:integration`, `pnpm spike:gemini`, or database-backed checks against the current `.env.local`.

## Stage 1 — Restrict bill and catalog data exposure

**Finding:** Audit F1 (unrestricted anon reads of bills, sessions, and price history).  
**Prerequisite:** Stage 0 test isolation.  
**Decision gate:** Choose a secure way for the single operator’s browser(s) to receive bill updates while preserving the required Realtime behavior. Do not assume the current public anon key plus unrestricted row policies is an acceptable authorization boundary.

### Work

1. Trace all direct browser Supabase reads/subscriptions, server API reads/writes, and PIN checks. Document the data each path needs.
2. Propose the smallest secure access model that supports the operator’s intended devices and Realtime. Include the interaction between authentication, server-side service-role access, browser credentials, RLS, and session scoping.
3. Review the proposal before changing policy or client behavior. Keep the service-role key server-only.
4. Review migration `03_data_integrity_and_security.sql` against the selected model. Today’s open/resumed policy is still anon-readable and is not session authorization. For every `SECURITY DEFINER` function, set a safe fixed `search_path`, restrict execution to the required trusted role, and verify privileges explicitly.
5. Implement the selected model additively where possible. Restrict data to authorized operator/session scope; keep catalog visibility no broader than needed.
6. Add policy-level verification or disposable-database checks. Verify unauthorized users cannot read sessions, line items, or price history and authorized clients can still perform required reads/updates.

### Acceptance

- The public anon key alone cannot read customer bills or price history.
- Required authorized operator workflows and Realtime updates still work for the chosen device model.
- The anon key alone cannot read any active or historical bill. A same-day/status filter is not sufficient authorization.
- Privileged RPCs cannot be called by anon clients and use a controlled search path; no service-role credential reaches the browser bundle.
- Existing migration history is preserved; schema/policy changes use a new ordered migration.

### Verification

- Review migration SQL offline and run policy checks only against a disposable Supabase database.
- Do not apply the migration to the configured or production Supabase project as part of this stage.
- Verify both allowed and denied reads, plus the required Realtime subscription path.

## Stage 2 — Make quantity parsing fail closed

**Finding:** Audit F2 (unknown text can default to one unit; zero quantity can be accepted).  
**Prerequisite:** Stage 0.

### Work

1. Define accepted forms for each unit category and define behavior for missing quantity, unsupported words, zero, negative, malformed numbers, and fractions below supported precision.
2. Update `parseSpokenQuantity` to return invalid for unsupported or nonpositive quantities; keep existing supported Hindi/Hinglish/English forms and unit mismatch behavior.
3. Enforce positive quantity at the dispatcher boundary and in a new additive database constraint if existing rows can satisfy it safely. Inspect data/migration implications before proposing the constraint.
4. Add parser cases for fallback-to-one and zero cases, plus dispatcher tests proving invalid input causes no insert.

### Acceptance

- Supported phrases retain expected quantity, unit, and label.
- Unknown quantity words never become a one-unit sale.
- Zero and negative quantities never reach persistence.
- Unit mismatches remain explicit and do not insert.
- Existing catalog unit conventions (`kg`, `g`, `litre`, `piece`, `packet`) are preserved.

### Verification

- `pnpm test:parser` and safe mocked dispatcher checks.
- No live database test; verify any migration against a disposable database only.

## Stage 3 — Make daily session-token allocation concurrency-safe

**Finding:** Audit F3 (the current `max + 1` RPC is not atomic; RPC errors fall back to token 1).  
**Prerequisite:** Stage 0; Stage 2 is independent but should land first to establish test conventions.

### Work

1. Design an atomic per-day allocation mechanism that is safe under concurrent requests and across Asia/Kolkata midnight boundaries.
2. Add a new ordered migration and update the RPC caller. Remove the unsafe token-1 fallback; propagate allocation failures clearly and safely.
3. Preserve uniqueness of `(session_date, customer_number)` and ensure a collision/error cannot be reported as a successful new bill.
4. Add deterministic failure tests and a disposable-database concurrency check.

### Acceptance

- Concurrent allocations for a date return distinct sequential tokens.
- Token reset is based on the intended IST date.
- RPC failure produces a visible failed bill-start result and no fake token.
- Existing sessions and token uniqueness are preserved.

### Verification

- Mocked tests for RPC error and duplicate/collision paths.
- Parallel allocation test against a disposable database only; no production session creation.

## Stage 4 — Make catalog price changes atomic and apply them to the active bill

**Findings:** Audit F4 (history/catalog writes must be atomic); new request #4 (catalog rate changes should reprice earlier matching lines on the ongoing bill).  
**Prerequisite:** Stage 0.

**Recommended semantics to confirm before implementation:** A permanent catalog rate update changes every non-override row for that SKU in the *currently active open/resumed session* and recalculates its line total. Explicit per-line negotiated overrides remain unchanged. Closed bills and other sessions remain unchanged. This deliberately changes the prior immutable snapshot rule for ordinary catalog-priced rows in the current bill.

### Work

1. Remove the non-atomic fallback to separate `price_history` and `items` writes. A missing/failed RPC must fail closed until the required migration is installed.
2. Validate item existence and price values inside the trusted write path. Keep tool-call schema and deterministic parsing as input validation, not the transaction boundary.
3. After confirming the recommended semantics, pass the current session ID into one transaction that updates the catalog, appends price history, and reprices eligible matching rows in that session. Recompute line totals with the existing rounding rule and keep `sessions.subtotal` consistent.
4. Return success only if every required write commits; return failure with no partial changes if any step fails.
5. Add tests for success, rollback, invalid input, missing RPC, override preservation, closed/other-session preservation, and updated subtotal.

### Acceptance

- Catalog price and audit history cannot disagree due to a partial write.
- Per-line overrides do not modify the catalog or price history.
- Catalog-priced rows for the current active session reflect the new rate and totals immediately after success.
- Negotiated overrides, closed bills, and other sessions preserve their prior line prices.
- Operator receives a visible failure on any failed write.

### Verification

- Mocked transaction contract tests and disposable-database rollback tests.
- No live catalog or bill-row price changes during diagnosis or verification.

## Stage 5 — Close every hold-to-talk turn and recover from transport loss

**Finding:** Audit F5 (recorder failure after `mic_start`, release outside control, touch cancellation, or socket loss can leave an unfinished turn).  
**Prerequisite:** Stage 0.

### Work

1. Define one recording lifecycle state machine for pointer/touch/keyboard start, stop, cancel, recorder initialization failure, and WebSocket close/reconnect.
2. Ensure a server start signal is paired with stop/cancel when capture setup fails or the interaction is cancelled. Do not send audio/control events on an unusable socket.
3. Add explicit pointer/touch cancel and lost-release handling without changing hold-to-talk into toggle or always-listening behavior.
4. Preserve flush acknowledgment and audio-before-`mic_stop` ordering. Bound any queued audio state and define what happens to queued speech on disconnect.
5. Add mocked recorder/bridge tests for permission denial, worklet failure, release outside/cancel, socket loss, and a subsequent successful turn.

### Acceptance

- Every started turn reaches a stop/cancel terminal state or displays a transport error with a recoverable UI state.
- A failed recorder initialization cannot leave server-side speech active.
- The next turn can start after each failure path.
- Existing pre-roll, release-tail, flush, multi-call order, and pending-tool guards remain intact.

### Verification

- Safe recorder and bridge tests using mocks only.
- Browser manual checks for mouse, touch, Spacebar, denied permission, and dropped connection. Do not claim live microphone/Gemini success from unit tests.

## Stage 6 — Make operator-visible failures and refresh state reliable

**Findings:** Audit F7 plus gaps in failure classification/Realtime status reporting.  
**Prerequisite:** Stages 0 and 5.

### Work

1. Preserve structured failure responses through API, dispatcher, WebSocket, and UI; do not turn errors into unchanged-success results.
2. Keep the edit modal open on failed edits and show the specific safe-to-display reason. Show delete, refresh, session-switch, and bill-start errors as well.
3. Distinguish `no_tool_call`, invalid arguments, not found, ambiguity, unit mismatch, database failure, and successful write with failed refresh.
4. Report Realtime channel subscription errors/disconnects and offer a manual refresh/reconnect path.
5. Confirm a success cue is played only after confirmed persistence; do not hide failures to make the UI look responsive.

### Acceptance

- Every failed operator action yields visible feedback and a next step.
- Database success and UI refresh failure are distinguishable.
- Success earcon and success wording correspond to a confirmed write.
- Batch tool failures remain per-item; successful independent lines are retained and shown.

### Verification

- Mocked API/component tests for non-2xx, thrown network errors, partial batch outcomes, and refresh failure.
- Manual browser checks with network failure simulation; no live bill writes required.

## Stage 7 — Decide catalog workflow gaps before implementing them

**Finding:** Audit F8 (HLD claims alias-learning/new-item flow and pack-size conversion absent from current code/schema).  
**Prerequisite:** Stages 0, 1, 2, and 6.

### Decision gate

Confirm which of these remain v1 requirements:

- **Unknown alias correction:** map an unrecognized phrase to an existing SKU, optionally add a SKU, replay the pending line, and support safe conflict/undo behavior.
- **Pack-size conversion:** allow a spoken weight/volume to resolve to a packaged product only when known pack content is an exact permitted multiple within an agreed tolerance.

Do not implement either feature based solely on stale design text. If selected, split them into separate stages and review a design for each before code/schema changes.

### Acceptance if alias correction is selected

- Pending utterance lifecycle is explicit and scoped to the active session; it cannot replay twice.
- Alias conflicts require deliberate operator confirmation; mapping and replay are auditable and recoverable.
- New catalog item validation prevents incomplete unit/price/pack data.

### Acceptance if pack conversion is selected

- Schema stores pack quantity/unit consistently; migration and seed/backfill are reviewed offline first.
- Conversion behavior, tolerance, rounding, count requirements, and missing-pack behavior are explicit and deterministic.
- Ambiguous packaged-vs-loose SKU phrases do not silently select a wrong SKU.

### Verification

- Pure resolver/conversion tests and mocked tool-handler tests.
- Migration/backfill validation only on a disposable database. Do not alter production catalog during diagnosis.

## Stage 8 — Decide and implement bill-retention policy

**Finding:** Audit F9 (two-day retention is documented but no expiry mechanism is present).  
**Prerequisite:** Stage 1 security review; Stage 0 for safe integration checks.  
**Decision gate:** Confirm whether bills should expire after two days, whether closed and open sessions differ, and whether price history/catalog data are excluded from cleanup.

### Work if retention is confirmed

1. Specify exact timezone, cutoff semantics, treatment of open/resumed bills, and foreign-key/cascade behavior.
2. Design an auditable, bounded cleanup job with dry-run/count reporting and operational observability.
3. Test selection and deletion behavior on disposable data; confirm no catalog or price-history data can be removed accidentally.
4. Document schedule, recovery expectations, and operator-visible effects.

### Acceptance

- Only explicitly in-scope bill/session data older than the approved cutoff can be removed.
- Open/resumed bill handling is explicit; cleanup does not race active billing.
- Dry-run and disposable-data checks precede any deployment or production execution.

If retention is not confirmed, update docs to say data is retained indefinitely until policy is decided; do not create a cleanup job.

## Stage 9 — Reconcile docs and operational setup

**Findings:** Audit F6/F10 and deployment/startup/diagnostic coverage gaps.  
**Prerequisite:** Complete the relevant behavior stages first so docs describe reality.

### Work

1. Reconcile `README.md`, `docs/kirana-context.md`, `docs/kirana-hld.md`, and `docs/build-plan.md` with implemented workflows and actual status. Mark proposals as proposals and remove unsupported “done” claims.
2. Document secure configuration presence checks without logging secret values; document TLS/WSS and microphone permission requirements, PIN threat limits, safe startup, and recovery diagnostics.
3. Check package scripts on the supported host OS, especially the production `start` command, and make only the minimal portability correction if required.
4. Provide a redacted troubleshooting event checklist that separates capture, transport, Gemini no-tool-call, invalid args, resolution/parser rejection, database failure, and UI refresh failure.
5. Write a manual acceptance checklist for a controlled test bill and a disposable database.

### Acceptance

- Docs do not claim alias learning, pack conversion, atomic allocation, retention, or second-device behavior unless those are implemented and verified.
- Startup, config, and operational error instructions match the actual supported deployment.
- No secrets, PINs, customer details, or raw model arguments are added to docs/log examples.

## Stage 10 — Add a validated voice command to register catalog items

**New request:** Saying “urad dal ko add karo 120 rupya kilo” should create a catalog SKU/alias at ₹120 per kg; a later “urad dal 2 kilo” should resolve it and add a ₹240 line.  
**Prerequisite:** Stages 0, 1, 2, and 6. Complete the catalog decision in Stage 7 first if variants or pack metadata are in scope.

### Work

1. Define an explicit voice intent/tool for registering an item with canonical name, spoken alias, unit type, and catalog price. Keep it distinct from adding a bill line and from changing an existing rate.
2. Require a clear registration phrase and deterministic parse of price and unit. The registration command creates only the catalog mapping; it must not also add a bill row unless a separate command asks for one.
3. Implement the item plus alias write atomically through a validated server-side handler/RPC. Reject conflicts, existing aliases, ambiguous near-matches, missing unit, invalid price, and duplicate retries safely; never silently remap an alias or overwrite a price.
4. Return a clear tool result that the operator can use to confirm registration. Ensure later item entry resolves the new alias from Supabase and prices by quantity.
5. Add safe mocked tests for successful registration, duplicate/conflict, retry, invalid unit/price, and follow-up line calculation.

### Acceptance

- The first utterance creates the catalog mapping with the stated per-unit rate and does not create a bill row.
- A subsequent “urad dal 2 kilo” creates one row with quantity 2 kg, unit price ₹120/kg, and line total ₹240.
- Existing catalog records and aliases cannot be silently overwritten; conflicts return an actionable failure.
- The new path obeys the same security, audit, and no-fake-success rules as other catalog writes.

### Verification

- Mocked resolver/dispatcher/bridge tests only by default.
- Disposable-database uniqueness/transaction checks only after explicit isolated configuration. Never seed or add `urad dal` to the configured database during diagnosis.

## Stage 11 — Show human-friendly microphone names

**New request:** Replace raw OS/browser microphone labels with names such as “System default,” “System mic,” “Headphone mic,” or “Bluetooth <device name>.”  
**Prerequisite:** Existing device enumeration/switching path; no database dependency.

### Work

1. Add a pure display-label formatter over `MediaDeviceInfo`, selected ID, and browser label. Keep device IDs intact for actual selection.
2. Always identify the browser’s `default` input as “System default.” Use conservative label matching for headset/headphone and Bluetooth terms; retain the readable device name where available.
3. Do not claim hardware category when the browser/OS hides it or supplies an uninformative label. Provide a safe fallback label and expose the original label as optional secondary text/title.
4. Refresh labels on device changes and after mic permission is granted; preserve the current selected device and switching behavior.
5. Add formatter tests for default, headset, Bluetooth, blank labels, duplicate names, and unknown device types.

### Acceptance

- The selected-device summary and switcher use consistent, readable labels.
- A device cannot be mislabeled as Bluetooth/headphones solely from an opaque ID.
- Mic switching still targets the original `deviceId` and reports switch failures.

### Verification

- Pure label tests and existing mocked recorder/device-switch tests.
- Manual browser check with built-in, wired headset, and Bluetooth devices on the intended OS/browser. The browser may not expose enough metadata to identify every hardware type.

## Stage 12 — Add a separate manual item autocomplete and add flow

**New request:** Typing an item name should show at most five substring matches after a 300 ms debounce, separately from the existing free-form Gemini prompt box.  
**Prerequisite:** Stages 0 and 1.

**Recommended interaction:** Keep the existing prompt box unchanged. Add a distinct manual-add control: type/search an item, choose one suggestion, enter quantity, and add it using the selected catalog price. Do not send the search text to Gemini. Confirm whether a per-line price field is wanted before adding one.

### Work

1. Add a PIN-protected server API for catalog suggestions; search canonical names and aliases case-insensitively by substring and return at most five unique SKU results.
2. Debounce requests by exactly 300 ms, cancel or ignore stale responses, and show loading, no-match, and failure states.
3. Build an accessible suggestion list with keyboard navigation, selection, escape/blur handling, and variant disambiguation where needed.
4. Add explicit quantity input and Add action after item selection. Reuse deterministic quantity parsing and the validated billing write path; catalog is authoritative and client-supplied price is not trusted.
5. Keep the full-message-to-Gemini input distinct in copy, layout, handlers, and tests.

### Acceptance

- No request is sent before the 300 ms debounce; rapid typing produces only the latest query.
- Suggestions are substring matches, unique by SKU, capped at five, and work for aliases as well as canonical names.
- Selecting and adding one item creates exactly one row; invalid quantity or failed write creates none and remains visible.
- Search/API respects the selected Stage 1 access model and does not expose bill data.

### Verification

- Mocked API, debounce, keyboard/accessibility, and manual add tests.
- Verify realtime/UI refresh with mocks. Use a disposable database for SQL/API integration; do not create a real bill during diagnosis.

## Stage 13 — Refresh all matching active-bill rows after a rate change

This is the explicit billing behavior in Stage 4, tracked separately here because it changes the product’s pricing invariant and needs a clear user-facing confirmation.

### Decision gate

Confirm the recommended Stage 4 semantics: update all catalog-priced lines for the same SKU in the current active bill; leave explicit price overrides, closed bills, and other sessions untouched. If you intend to reprice override rows or historical/closed bills too, that is a separate materially different policy and must be stated before implementation.

### Acceptance

- One rate-change command updates the catalog price/history and the selected eligible rows in one transaction.
- A row added earlier in the same active bill displays the changed unit rate and recalculated total in Realtime.
- Other SKU rows, negotiated overrides, and closed/historical bills remain unchanged.
- Failure leaves both catalog/history and bill rows at their prior values.

## Live counter acceptance — separate operator-run gate

Only after security, test isolation, and approved deployment configuration are complete, the operator can run a controlled manual check. Use an isolated/test bill and avoid real customer information.

1. Verify mic permission, hold/release, release-tail flush, and visible listening/processing/ready states.
2. Speak one known item, then two known items in one burst; verify each ordered tool result and persisted row.
3. Try one ambiguous name, one unknown item, one incompatible unit, and an unsupported quantity; confirm none silently creates a wrong row.
4. Verify a per-line price override affects only that row; separately verify a catalog update and audit record using test data.
5. Edit, change variant, delete, close, reopen, switch sessions, and start a new bill; verify totals and price snapshots.
6. Register a new SKU and alias with a controlled rate; verify the registration creates no line, then add a quantity and confirm arithmetic.
7. Search for an item manually; verify debounce, five-match cap, keyboard selection, quantity validation, and one inserted row.
8. Change an item’s rate after adding an earlier row; verify current-bill repricing, override handling, audit history, subtotal, and closed-bill isolation.
9. Simulate a recorder failure and network interruption; verify the operator sees the failure and can recover.
10. Confirm the second-device/Realtime path only if it is part of the selected access design.

For troubleshooting, collect redacted timestamps and event types, plus audio duration/pre-roll measurements and result status. Never collect PINs, query strings containing PINs, credentials, raw customer data, or full unredacted tool arguments.

## Antigravity CLI master instruction

Paste this before selecting a stage:

> Work only on the single stage I name from `docs/antigravity-development-plan.md`. First inspect `GEMINI.md`, repository instructions, current branch/status/diff, and the stage’s referenced code. Preserve every user change, especially untracked files. Follow pnpm-only commands. Do not read or print secret values. Inspect scripts before running them. Never run tests or scripts that can contact or mutate the configured Supabase project or call Gemini unless I explicitly provide an isolated disposable target. Do not apply migrations, seed, delete data, deploy, or change external services. Before editing, report the evidence-backed root cause and a small file-level implementation plan. Make only the approved stage’s smallest coherent change. Run only safe mocked/local checks. Review the final diff and report changed files, commands and results, limitations, migration/operator actions, and remaining uncertainty. Stop for my review before taking the next stage.

## Stage-specific Antigravity prompt template

> Execute **Stage [N — name] only** from `docs/antigravity-development-plan.md`. Treat its acceptance criteria and safety boundaries as requirements. Inspect the current code and working diff before proposing changes. Do not start later stages or expand scope. If the stage depends on an unresolved decision, stop and present the concrete options. Before editing, show the root cause evidence and proposed file-level change. After implementation, run only the stage’s safe verification, inspect the diff for unrelated edits, report exact results and uncertainty, and stop for review.

## Audit-to-stage traceability

| Audit item | Planned stage |
|---|---|
| F1 — unrestricted anon reads | Stage 1 |
| F2 — invalid/zero quantity accepted | Stage 2 |
| F3 — token allocation race and unsafe fallback | Stage 3 |
| F4 — non-atomic catalog price/audit write | Stage 4 |
| F5 — recording turn can remain open | Stage 5 |
| F6 — PIN and access-boundary risks | Stages 1 and 9 |
| F7 — silent row-edit failures | Stage 6 |
| F8 — alias-learning and pack-size gaps | Stage 7 decision gate |
| F9 — undocumented/unimplemented retention | Stage 8 decision gate |
| F10 — stale/unsupported docs | Stage 9 |
| Safe test isolation and missing coverage | Stage 0, then stage-specific tests |
| Live mic/Gemini/production uncertainty | Live counter acceptance gate |
| New catalog item + alias from speech | Stage 10 |
| Natural microphone labels | Stage 11 |
| 300 ms item autocomplete/manual add | Stage 12 |
| Repricing previous line in current bill | Stages 4 and 13 |
| Conflict resolution & catalog priority in voice batches | Stage 14 |

---

## Stage 14 — Conflict Resolution, Catalog Priority & Explicit Confirmation

**Goal:** Ensure mixed voice bursts containing both catalog actions (`register_catalog_item`, `update_catalog_price`) and bill additions (`add_line_item`) execute safely and predictably: catalog actions commit first, unambiguous items commit immediately, ambiguous items are held for deliberate operator confirmation, and dependent adds fail closed without creating phantom rows.

### Architecture & Protocol Contracts
1. **Planned Batch Priority (`lib/tool-call-batch.ts`):**
   - Priority 1: Catalog mutations execute first in relative order.
   - Priority 2: Unambiguous line additions resolve against current catalog and insert into `session_items`.
   - Priority 3: Non-catalog controls execute.
   - Priority 4: Ambiguity prompts (`item_confirmation_required`) are published to client after all clear additions commit.
   - Grouped Gemini `toolResponse` maintains exact original call IDs in model-supplied order.
2. **Dependent Line Safety:**
   - If a catalog registration or rate change fails, any same-burst line addition dependent on that SKU is blocked fail-closed (`status: 'error'`).
   - Independent clear lines in the same burst proceed and commit normally.
   - Spoken one-sale price overrides are preserved and never overwritten by catalog rate updates.
3. **Ambiguity Deferral & Server-Scoped Confirmation Store (`lib/pending-item-confirmations.ts`):**
   - Ambiguous items are never inserted into `session_items` automatically.
   - Each ambiguous item is assigned an opaque pending ID (`pend_...`), bound to originating session and server-validated candidates, with a 5-minute TTL.
   - Client selection (tap or 1-9 keyboard shortcut) only marks candidate selected in UI state (selection alone never writes).
   - Deliberate confirmation sends `{ type: 'confirm_pending_item', pendingId, selectedCandidateId }`.
   - Server claims the pending item once, verifies session/candidate whitelist, checks authoritative catalog price, and inserts exactly one line item into `session_items`.
   - Dismissal sends `{ type: 'dismiss_pending_item', pendingId }`, safely removing pending state without writing.
   - Unknown items return `not_found` and never create catalog entries.

### Operator Manual Acceptance Checklist

The following scenarios must be verified during manual counter acceptance:
- [ ] **1. Two Clear + Two Ambiguous Items in One Utterance:**
  - Utter: "chini 1 kilo, aata 2 kilo, namak half kg, chawal 5 kilo".
  - Expected: Chini and Aata commit immediately to the bill. Namak and Chawal appear as two independent pending confirmation cards. No unconfirmed row is added to the bill.
- [ ] **2. Register Then Add Same New Item:**
  - Utter: "masoor dal special ko add karo 90 rupya kilo, masoor dal special 2 kilo".
  - Expected: Registration commits first to catalog at ₹90/kg. Dependent addition resolves against new SKU and adds 2 kg @ ₹90 = ₹180 to bill.
- [ ] **3. Rate Update Then Same-Item Add:**
  - Utter: "chini ka rate 55 karo, chini 2 kilo".
  - Expected: Catalog price updates to ₹55/kg first. Same-burst line item uses new ₹55 rate totaling ₹110 (not stale ₹88).
- [ ] **4. Independent Item After Catalog Failure:**
  - Utter invalid catalog command with valid bill line (e.g. failing registration + maida 1 kilo).
  - Expected: Registration fails, dependent add is blocked, but Maida 1 kilo succeeds and commits to bill.
- [ ] **5. Candidate Selection Without Confirm:**
  - On an ambiguous prompt, tap a candidate or press `1`.
  - Expected: Candidate highlights with checkmark in UI. Table/bill does NOT update. No WebSocket confirmation message is sent.
- [ ] **6. Confirm / Cancel:**
  - Click "Confirm & Add" (or press Enter) -> Row inserts into bill, card dismisses.
  - On another pending item, click "Cancel" (or press Esc) -> Card dismisses, row is never added to bill.
- [ ] **7. Retry / Replay Protection:**
  - Replay a confirmation request or double-click quickly.
  - Expected: Row is inserted exactly once. Second request returns fail-closed error without creating duplicate rows.
- [ ] **8. Two Pending Items Handled Independently:**
  - With two pending items visible, select and confirm the first item.
  - Expected: First item commits to bill. Second item remains active, pending, and uncommitted until handled.
- [ ] **9. New Speech Turn While Confirmations Are Pending:**
  - Hold mic and speak a new line while a confirmation card is pending.
  - Expected: New line commits normally. Previous pending confirmation card remains intact and actionable.
