# Single-Owner Production Release Design

## Intent

Ship a dependable, phone-first voice billing application for one kirana-store owner. It must make adding, correcting, pricing, finding, finalizing, and reopening bills quick enough for a live counter, without broadening into a general POS product.

## Goals

- Use the existing Next.js custom server, Gemini Live bridge, Supabase catalog, and Supabase bill/session storage.
- Target Android phones first and Android tablets second.
- Keep normal voice-to-bill feedback within 1–2 seconds where Gemini and the network are healthy.
- Treat an open bill as mutable, and a finalized bill as read-only until the owner explicitly reopens it.
- Price loose weighed products from a per-kilogram rate and round each loose-item line up to the next whole rupee.
- Preserve fixed unit pricing for packet and piece products; exclude oil from loose-item pricing and ceiling logic.
- Allow owner-confirmed voice and manual creation of unknown catalog items, then add them to the active bill.
- Allow owner-confirmed voice and manual catalog-product merges, while retaining finalized-bill history unchanged.
- Provide all-history bill search by optional customer name, date, and daily token number.
- Deploy one Cloud Run service initially, accessed at its default HTTPS URL, with one instance to preserve current in-memory WebSocket state.

## Non-goals

- Firebase Auth, Firebase Storage, multi-user accounts, roles, or multi-instance realtime coordination.
- Payment gateways, payment reconciliation, printer/receipt generation, GST invoicing, inventory, khata, supplier workflows, or offline bill synchronization.
- A correction/audit-event ledger beyond existing catalog price history.
- Product generalization beyond the current kirana workflow.
- A custom domain in the first release.

## Constraints

- Retain the current single-owner four-digit PIN model for this release. It is a deliberate temporary access control choice, not a future authentication architecture.
- Supabase remains authoritative for catalog, sessions, and bill rows. Firebase work is deferred.
- Existing finalized bill rows keep their stored item, quantity, rate, and total when viewed historically or reopened.
- A reopened bill is editable, but catalog-wide price updates must never automatically reprice its existing rows. The owner changes a reopened bill's pricing only through an explicit line edit.
- A catalog price update during a normal ongoing (`open`) bill updates the catalog and matching non-overridden rows in that currently active bill.
- A catalog merge never changes finalized bills. It affects future resolution only after confirmation; open-bill rows are changed only as part of the explicit merge command.
- No bill is reported as saved unless the Supabase write succeeds.
- Do not add material client-side features that increase audio encoding, Gemini turn, or bill-write latency on the critical path.

## Pricing and Rounding Rules

1. Catalog products are either `loose_weight` or fixed-unit products.
2. A `loose_weight` product has a rate in whole/decimal rupees per kilogram and accepts valid gram or kilogram quantities from the scale.
3. The line total for a loose-weight product is `ceil(quantityInKg * ratePerKg)` in whole rupees. Examples: `0.5 kg × ₹115 = ₹58`; `0.25 kg × ₹115 = ₹29`.
4. The same ceiling rule applies to an explicit per-line price override on a loose-weight product.
5. Packet and piece products use their fixed unit price and do not receive loose-weight conversion/ceiling behavior. Oil is treated as a packaged product for this release.
6. The bill subtotal is the arithmetic sum of the stored line totals. It is not rounded again.
7. Any operation that changes a loose line's quantity or effective rate recomputes that line total with the ceiling rule.

## Bill Lifecycle

```text
open bill --Finalize--> finalized (read-only)
finalized --Owner Reopen--> resumed (editable, price snapshots preserved)
resumed --Finalize--> finalized (read-only)
```

- An open bill supports add, manual add, item edit, item deletion, catalog-price repricing, and optional customer-name updates.
- Finalization must require an explicit confirmation and set a finalization timestamp/state. UI and server reject mutations to finalized bills.
- The owner may explicitly reopen a finalized bill from an already PIN-authorized app session; no second PIN prompt is required in this release. Reopening permits additions and deliberate edits but does not trigger catalog repricing of existing rows.
- New rows added after reopening use the catalog price at add time. Later automatic catalog repricing is limited to bills whose state is `open`, never `resumed`.

## Catalog Lifecycle

### Unknown product: Add and bill

1. Voice resolution returns `not_found` without adding a bill row.
2. The app opens a quick owner flow, prefilled from the spoken item where available.
3. The owner confirms the canonical name, price, selling type, and needed alias.
4. The server atomically registers the catalog item and inserts the requested bill line.
5. If registration or insertion fails, show a clear error and do not claim success.

The manual flow provides the same fields and result. New loose products are priced per kg; packet/piece products are priced per unit.

### Catalog merge

1. Owner initiates a merge by voice command or from a manual catalog UI.
2. The UI shows source product, surviving product, aliases, unit/pricing compatibility, and the effect on the active open bill before confirmation.
3. Confirmation archives/inactivates the source for future resolution and maps its aliases to the survivor.
4. Finalized historical bills remain unchanged.
5. Open-bill row changes occur only for the explicit merge operation; entries are never silently merged merely because names look alike.
6. Incompatible selling types or units must block the merge and require owner correction instead of guessing.

## Mobile UX

- Use a single responsive layout, optimized for narrow portrait Android phones and expanded naturally for tablets.
- Keep the active bill subtotal, hold-to-talk control, manual add, undo/correction, and finalize action immediately reachable.
- Use large touch targets, readable rupee totals, compact but clear status, and a visually distinct read-only finalized state.
- Show actionable feedback for microphone permission, voice processing delay, ambiguous item, unknown item, database write failure, and disconnected engine.
- Keep keyboard shortcuts as optional enhancements, never as a requirement.

## Search and History

- Store an optional customer name on each bill.
- Provide server-backed, paginated history search across all stored bills.
- Filters: normalized customer-name text, date or date range, daily token number, and bill status.
- Opening a finalized historical bill begins as read-only; reopening is an explicit owner action.

## Production Operations

- Build and deploy the custom Next.js/WebSocket server as one Cloud Run service.
- Use Cloud Run HTTPS and WebSocket support; keep maximum instances at one for this version.
- Store `GEMINI_API_KEY`, Supabase service-role credentials, and `SHOP_PIN` as Google Cloud Secret Manager-backed Cloud Run secrets. Production must not silently use the default PIN.
- Replace the Dockerfile's npm/npx path with reproducible pnpm/Corepack installation using `pnpm-lock.yaml`.
- Add liveness/readiness health endpoints that verify process readiness without exposing secrets; record structured, redacted operation/latency/error metrics.
- Add a production acceptance checklist covering a physical Android phone/tablet, microphone permissions, Gemini voice flows, Supabase persistence, close/reopen behavior, and Cloud Run restart behavior.

## Approaches Considered

### Chosen: Incremental vertical slices

Implement business-rule and persistence changes first, then phone UI and catalog workflows, then history and deployment hardening. Each slice has focused tests and remains independently usable.

### Rejected: Broad generic-POS refactor

This would try to prepare for future multi-business use now. It delays a real store release and adds concepts the owner does not need.

### Rejected: UI-first patching

Adding screens before lifecycle, rounding, and server enforcement would create a fast-looking but unreliable billing product.

## Open Implementation Decisions for the Plan

- Use an additive migration to model finalization, customer name, product selling mode, catalog archival/merge relationships, and any indexes needed for history queries.
- Keep existing stored price/line total fields as the snapshot representation; do not add a generalized correction ledger.
- Decide exact voice grammar and manual screen copy during implementation, preserving server-side deterministic validation.
- Determine Cloud Run region and CI/CD mechanism during deployment task setup.
