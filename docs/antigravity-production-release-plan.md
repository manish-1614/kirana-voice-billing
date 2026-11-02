# Kirana Voice Billing — Production Release Plan for Antigravity CLI

> **Execution rule:** Run one task only per Antigravity CLI session. Stop after its verification report and wait for human review before beginning the next task.

**Goal:** Ship a dependable, single-owner, Android-phone-first kirana billing application on Cloud Run while preserving the current fast voice billing flow.

**Architecture:** Keep the Next.js custom server, server-side Gemini Live bridge, and Supabase as the source of truth. Add business rules in server/database paths first, then expose them through mobile UI flows. Deploy one Cloud Run instance initially because bill broadcasts and pending confirmations currently reside in memory.

**Tech stack:** Next.js 14, React 18, TypeScript, Tailwind CSS, custom Node/WebSocket server, Gemini Live, Supabase/Postgres, pnpm, Docker, Google Cloud Run.

**Spec:** `docs/superpowers/specs/2026-11-01-single-owner-production-release-design.md`

## Global constraints

- Use `pnpm` only; never run npm or npx.
- Preserve the existing user worktree changes. Inspect `git status --short` and `GEMINI.md` before every task.
- Do not print `.env.local`, credentials, PINs, customer data, raw WebSocket URLs, or unredacted Gemini tool arguments.
- Do not apply Supabase migrations, seed a database, deploy Cloud Run, call Gemini, or execute an integration test without an explicitly configured disposable/staging target and human approval.
- Keep hold-to-talk; do not add always-listening capture or add latency to the audio critical path.
- Supabase remains authoritative. Do not add Firebase, payment, receipts/printing, inventory, audit-ledger, offline-sync, tenancy, or custom-domain work.
- Normal open bills may be repriced by a catalog update; resumed bills may never be automatically repriced. Finalized bills are read-only until explicitly reopened from the already PIN-authorized app session.
- Loose-weight items use a per-kilogram price and `ceil(quantityKg * rate)` per line. Packet and piece items retain fixed per-unit pricing. Oil is not a loose-weight product.
- No UI may report a bill mutation as saved until the server/database operation succeeds.

## Review focus

- A 250 g loose-weight line at ₹115/kg must be ₹29; an explicit override uses the same ceiling rule.
- A catalog price update must reprice eligible lines in the current `open` bill, but none in a `resumed` or finalized bill.
- PATCH, DELETE, manual add, voice add, confirmation, and catalog merge must reject a finalized bill server-side even if a caller bypasses the UI.
- Catalog merges must not rewrite finalized history or silently merge unrelated/price-different bill rows.
- Health checks must work without the PIN while every bill/catalog business endpoint remains PIN-gated.

---

## Antigravity CLI control prompt

Paste this at the beginning of every Antigravity CLI session, replacing the task number.

```text
You are implementing ONLY Task <N> from docs/antigravity-production-release-plan.md in the kirana-voice-billing repository.

Before editing: read GEMINI.md, the linked design spec, this task, git status/diff, and every referenced source/test file. Preserve all existing user changes and untracked files. Use pnpm only. Do not read or print secret values. Do not run anything that can contact or mutate the configured Supabase project, call Gemini, deploy, or apply a migration.

First return: (1) evidence from current code, (2) exact files to change, (3) tests to add/change, (4) any blocker. Wait for approval if the task contains an unresolved design choice.

After approval: implement only the smallest coherent change for this task. Run only the safe tests named in the task. Then return changed files, test commands/results, migration or operator steps that were NOT performed, latency/security impact, and remaining risk. Stop; do not begin the next task.
```

## Task 0: Establish a reproducible, safe baseline

**Files:**

- Modify: `Dockerfile`, `.dockerignore`, `README.md`, `docs/test-inventory.md`
- Verify: `package.json`, `pnpm-lock.yaml`, `scripts/test-server-integration.ts`, `scripts/gemini-live-spike.ts`, `lib/testing/disposable-db-gate.ts`

**Consumes:** Existing pnpm scripts and disposable-database gate.

**Produces:** A documented safe command boundary and reproducible container build definition.

- [ ] Inspect every test/script invoked by `pnpm test:all`, `test:integration`, and `spike:gemini`; classify each as local/mock, disposable-database, or external.
- [ ] Write/adjust tests for any gate path that could fall back to configured `.env.local` credentials; verify it fails closed.
- [ ] Run the affected gate test and confirm it fails safely without an explicit disposable target.
- [ ] Replace Docker npm/npx usage with Corepack plus `pnpm install --frozen-lockfile`, `pnpm build`, and a pnpm-compatible runtime command. Copy `pnpm-lock.yaml` into the dependency stage.
- [ ] Add a build instruction that never uses a default `SHOP_PIN` in production and documents the commands that require a disposable database.
- [ ] Run `pnpm test:gate` and a local Docker build only if Docker is available and no credentials are passed; otherwise report it as an operator verification step.
- [ ] Commit only after human review: `chore: establish reproducible production baseline`.

## Task 1: Add additive schema support for release rules

**Files:**

- Create: `supabase/migrations/08_release_bill_lifecycle_catalog.sql`
- Modify: `supabase/seed.sql` only if seed fixtures require explicit selling modes
- Test: a new disposable-database migration verification script/test, guarded by `lib/testing/disposable-db-gate.ts`

**Consumes:** Existing migrations `01`–`07` and current `sessions`, `items`, `item_aliases`, and `session_items` schema.

**Produces:** Schema primitives used by later tasks: finalized lifecycle compatibility, optional customer name, catalog selling mode, archival/replacement metadata, and history indexes.

- [ ] Write a guarded migration test that asserts the new columns, constraints, and indexes exist after migration against a disposable database only.
- [ ] Run it without a disposable target and confirm the guard blocks execution.
- [ ] Create one additive migration; do not edit applied migrations. Preserve compatibility with existing `closed` status by mapping it to the new finalized semantics rather than destructively rewriting historical rows.
- [ ] Add `customer_name` to sessions; use a normalized/indexed search representation suitable for case-insensitive history filtering.
- [ ] Add catalog selling-mode metadata that distinguishes `loose_weight` from fixed-unit products; constrain loose products to kilogram pricing and fixed products to packet/piece behavior for this release.
- [ ] Add source archival/replacement metadata needed for catalog merge. Do not delete source products or cascade-delete aliases/history.
- [ ] Add indexes for history date/token/status and normalized customer-name queries.
- [ ] Add a server-side/trigger/RPC enforcement strategy so finalized bill rows cannot be mutated merely by bypassing the UI; document whether the enforcement is database-trigger, RPC-only, or both.
- [ ] Run guarded migration tests only against an approved disposable database; otherwise provide exact SQL review evidence and stop for operator migration review.
- [ ] Commit after review: `feat(db): add release lifecycle and catalog metadata`.

## Task 2: Centralize money calculation and loose-weight ceiling rules

**Files:**

- Create: `lib/billing/pricing.ts`, `lib/billing/pricing.test.ts`
- Modify: `lib/tool-dispatcher.ts`, `app/api/session-items/route.ts`, `supabase/migrations/08_release_bill_lifecycle_catalog.sql` if RPC/trigger math needs the same rule

**Consumes:** Task 1 selling-mode metadata, `parseSpokenQuantity`, `parsePricePhrase`.

**Produces:** `calculateLineTotal(input)` used for every server-side bill line calculation.

- [ ] Write failing unit tests for loose goods: 0.5 kg × ₹115 = ₹58; 0.25 kg × ₹115 = ₹29; 1 kg × ₹115 = ₹115; a loose price override uses ceiling; packet/piece totals do not use loose conversion; oil/fixed items remain fixed.
- [ ] Run `pnpm exec tsx lib/billing/pricing.test.ts` and confirm failure because the calculator does not exist.
- [ ] Implement a pure typed pricing calculator that accepts selling mode, normalized quantity/unit, and effective price, returns an integer rupee line total, and rejects incompatible combinations.
- [ ] Replace every duplicate `Math.round(quantity * price * 100) / 100` bill-line path with the calculator: voice add, manual add, pending confirmation, PATCH edit/variant switch, and catalog-reprice path.
- [ ] Make database-side repricing use equivalent `ceil` semantics for loose lines and fixed-unit semantics otherwise; never introduce floating-point persistence.
- [ ] Run pricing, parser, dispatcher, confirmation, and affected API tests. Verify no existing non-loose behavior changed unintentionally.
- [ ] Commit after review: `feat(billing): ceil loose-weight line totals`.

## Task 3: Enforce bill finalization and reopen lifecycle

**Files:**

- Modify: `lib/tool-dispatcher.ts`, `server.ts`, `app/api/session-items/route.ts`, `app/api/sessions/route.ts`
- Create/modify tests: `lib/billing/lifecycle.test.ts`, `app/api/session-items/route.test.ts`, `app/api/sessions/route.test.ts`

**Consumes:** Task 1 finalized-state schema and Task 2 pricing helper.

**Produces:** Server-enforced `finalize_bill` and `reopen_bill` behavior with read-only finalized bills.

- [ ] Write failing tests that show voice add, manual POST, PATCH, DELETE, pending confirmation, and catalog merge are rejected for a finalized bill.
- [ ] Write failing tests showing an already PIN-authorized session can reopen a finalized bill; reopened bills allow deliberate edits/additions.
- [ ] Write failing tests showing catalog updates reprice only the current active `open` bill and never a `resumed` bill.
- [ ] Add/rename typed dispatcher operations and Gemini declarations/prompts so “finalize bill” is explicit and existing close wording remains backwards compatible.
- [ ] Make all mutation boundaries fetch/enforce actual session state server-side; never trust client-supplied `status: 'open'`.
- [ ] Add explicit authorized-session WebSocket/API handling for finalization/reopen. Retain the existing PIN model; do not add Firebase/auth roles.
- [ ] Update current `closed` code paths and UI contracts to use finalized semantics consistently without breaking older records.
- [ ] Run lifecycle, dispatcher, bridge, and route tests; verify rejected operations perform no write.
- [ ] Commit after review: `feat(billing): enforce finalize and reopen lifecycle`.

## Task 4: Add customer-name capture and all-history search

**Files:**

- Modify: `app/api/sessions/route.ts`, `app/page.tsx`, `components/RecentBillsDrawer.tsx`
- Create: `components/CustomerNameField.tsx` if a focused component improves readability
- Test: `app/api/sessions/route.test.ts`, component tests where project conventions support them

**Consumes:** Task 1 customer-name and history indexes; Task 3 finalized/reopen contracts.

**Produces:** Paginated authenticated bill-history API and phone-usable history search.

- [ ] Write failing route tests for case-insensitive customer-name filter, date/date-range filter, daily token filter, status filter, stable pagination, and authorization failure.
- [ ] Run the route tests and confirm the current today-only query fails the new history cases.
- [ ] Define a bounded response contract such as `{ sessions, nextCursor }`; validate cursor/filter inputs and apply server-side limits.
- [ ] Replace the today-only session query with all-history search while retaining a fast default view.
- [ ] Add optional customer-name editing to the active bill; reject changes once finalized.
- [ ] Rework the recent-bills drawer for narrow phones: filters collapse cleanly, results show token/date/customer/status/total, finalized bills are visually read-only, and reopen is explicit.
- [ ] Run API tests plus relevant existing test suite; use mocked Supabase clients unless an approved disposable database is available.
- [ ] Commit after review: `feat(history): search all bills by customer date and token`.

## Task 5: Add owner-confirmed unknown-item “Add and bill” flow

**Files:**

- Modify: `lib/tool-dispatcher.ts`, `lib/gemini-live-bridge.ts`, `server.ts`, `app/page.tsx`, `components/ManualItemAdd.tsx`
- Create: `components/AddUnknownItemModal.tsx`, `app/api/catalog/register-and-add/route.ts` only if the existing WebSocket tool path cannot safely serve manual use
- Create/modify tests: `lib/tool-dispatcher.test.ts`, `lib/gemini-live-bridge.test.ts`, route/component tests

**Consumes:** Tasks 1–3 and existing `register_catalog_item` RPC.

**Produces:** Owner-confirmed voice/manual unknown-product flow that performs catalog registration and bill insertion atomically.

- [ ] Write failing tests for: no unknown item is billed before confirmation; owner-confirmed loose item registers at ₹/kg then adds a ceiled line; packet/piece item adds at fixed price; invalid price/unit creates neither catalog nor bill row; a finalized bill cannot use this flow.
- [ ] Run the focused tests and confirm current registration-only behavior fails the add-to-bill expectation.
- [ ] Design an atomic RPC/transaction contract for `register_catalog_item_and_add_line`; do not chain existing independent registration and insert operations that can partially succeed.
- [ ] Add server validation for canonical name, alias, selling mode, price, quantity, session lifecycle, duplicate/near-match conflict, and precise error results.
- [ ] Extend Gemini tool declarations/prompts to produce a pending owner-confirmation payload for unknown products rather than silently registering from unconfirmed speech.
- [ ] Build phone-first confirmation UI with prefilled spoken values and required owner review of name, selling type, price, and quantity.
- [ ] Make the manual flow reuse the same trusted server transaction, never trusting client price calculations.
- [ ] Run focused tests and `pnpm test:all`; do not call Gemini or a real Supabase target.
- [ ] Commit after review: `feat(catalog): add confirmed unknown item to bill`.

## Task 6: Add safe manual and voice catalog merge

**Files:**

- Modify: `lib/tool-dispatcher.ts`, `lib/gemini-live-bridge.ts`, `lib/item-resolver.ts`, `app/page.tsx`
- Create: `components/CatalogMergeModal.tsx`, `app/api/catalog/merge/route.ts` if needed for the manual path
- Create migration/RPC follow-up: `supabase/migrations/09_merge_catalog_items.sql` if Task 1 intentionally only added primitives
- Test: `lib/catalog-merge.test.ts`, resolver/dispatcher/bridge/route tests

**Consumes:** Tasks 1–3; catalog archival/replacement fields.

**Produces:** Confirmed `merge_catalog_items(sourceId, targetId, activeSessionId?)` operation.

- [ ] Write failing tests proving a merge rejects self-merge, missing source/target, incompatible selling mode/unit, finalized session changes, and ambiguous unconfirmed voice input.
- [ ] Write failing tests proving a confirmed merge archives the source, moves aliases to the target, preserves finalized historical rows, and changes active open-bill rows only when the explicit merge includes them.
- [ ] Run tests and confirm the current catalog schema/tool declarations do not support the operation.
- [ ] Implement a transactional database RPC that validates compatibility, reassigns aliases safely, records source replacement/archival, and optionally updates the explicitly supplied active open bill. Never hard-delete either historical SKU.
- [ ] Add a manual merge screen with source/target selection, impact preview, and a final confirm action.
- [ ] Add voice grammar that identifies source and survivor but always returns an on-screen confirmation before executing.
- [ ] Ensure resolver behavior redirects archived product names/aliases to the survivor for future bills without changing finalized rows.
- [ ] Run focused tests, `pnpm test:resolver`, `pnpm test:tools`, and `pnpm test:bridge`.
- [ ] Commit after review: `feat(catalog): merge confirmed duplicate products`.

## Task 7: Make the counter phone-first and performance-visible

**Files:**

- Modify: `app/page.tsx`, `components/BillingControls.tsx`, `components/BillTable.tsx`, `components/Header.tsx`, `components/VoiceActivityConsole.tsx`, `app/globals.css`
- Create: focused component tests or browser smoke tests using the repository’s established test tooling

**Consumes:** Tasks 2–6 UI states and existing recorder/bridge event messages.

**Produces:** A responsive phone-first counter layout and redacted voice latency telemetry.

- [ ] Define acceptance screenshots/viewports for a narrow Android phone and a tablet; do not create separate applications.
- [ ] Add tests/smoke coverage that finalized state disables mutation controls, active subtotal/mic/finalize controls remain reachable, and error states are understandable without desktop-only hover affordances.
- [ ] Make the active total, hold-to-talk control, manual add, undo/correction, and finalize/reopen controls easy to reach in portrait orientation.
- [ ] Reduce decorative/debug information on phones; retain actionable microphone, engine, ambiguity, database, and latency status.
- [ ] Record redacted timing boundaries (mic release, Gemini tool result, database completion, UI refresh) and show a non-blocking “taking longer than expected” indicator after the 2-second budget.
- [ ] Do not log full customer input or raw WebSocket URLs; redact events to names/status/duration only.
- [ ] Run recorder/bridge/UI tests and manually inspect at the defined viewports.
- [ ] Commit after review: `feat(ui): optimize phone counter workflow`.

## Task 8: Harden the single-instance Cloud Run release path

**Files:**

- Modify: `server.ts`, `Dockerfile`, `.dockerignore`, `.env.example`, `README.md`
- Create: `app/api/health/route.ts` or custom-server equivalent, `docs/cloud-run-release-checklist.md`
- Test: health-route tests and build smoke check

**Consumes:** Task 0 container baseline and production design constraints.

**Produces:** A deployable one-instance Cloud Run configuration and operator release checklist.

- [ ] Write health tests for unauthenticated liveness/readiness responses that contain no secret, database, or PIN details.
- [ ] Run the tests and confirm the current blanket `/api/*` PIN gate would reject the health endpoint.
- [ ] Exempt only the health route from the custom server PIN gate; keep every other API and WebSocket business operation protected.
- [ ] Fail fast in production if `SHOP_PIN`, Gemini key, or required Supabase server configuration is missing/placeholder. Retain developer-friendly local behavior only outside production.
- [ ] Add structured redacted logging for request/bridge/mutation errors and latency, without logging speech text, tool arguments, PINs, query tokens, or credentials.
- [ ] Document Cloud Run deployment with Secret Manager bindings, HTTPS, WebSocket expectations, `--max-instances=1`, region selection as an operator decision, and rollback guidance. Do not run deployment commands without approval.
- [ ] Run safe unit tests and a container build/smoke check without secrets where possible. Record any Google Cloud command as an operator-only step.
- [ ] Commit after review: `chore(release): prepare single-instance Cloud Run deployment`.

## Task 9: Run the controlled staging acceptance gate

**Files:**

- Modify: `docs/cloud-run-release-checklist.md`, `README.md`

**Consumes:** Tasks 0–8 deployed to an approved staging environment.

**Produces:** An evidence-based go/no-go report; no code changes are required unless a defect is found.

- [ ] Confirm the staging Supabase project is disposable/non-production and Cloud Run secrets are configured without printing their values.
- [ ] Run all safe unit tests: `pnpm test:all`.
- [ ] Run a successful production build and container smoke check with resource limits appropriate to the CI runner.
- [ ] On a physical Android phone, test standard voice add, multi-item burst, ambiguity confirmation, unknown-item confirmation, loose-weight ceiling values, packet/piece pricing, manual edit/delete, finalization, reopen, resumed-bill no-auto-reprice, and all-history search.
- [ ] Confirm the 1–2 second normal voice-to-line-item budget with redacted latency observations; record failures instead of masking them.
- [ ] Restart the Cloud Run revision and verify the browser gets an actionable reconnect state; with one instance, pending confirmations may be lost and must be clearly re-requested, never silently added.
- [ ] Record pass/fail evidence and unresolved defects. Do not promote to the real store until all must-pass checks succeed.

## Required handoff behavior

- Do not ask Antigravity to execute the entire plan in one prompt.
- After each task, review the diff, tests, migration SQL, and operator actions before approving the next task.
- Tasks 1, 5, 6, and 8 involve migrations or external deployment configuration; they require an explicit human approval immediately before any live action.
- If a task reveals that a current migration has already been applied, create a new additive migration. Never rewrite migration history.
