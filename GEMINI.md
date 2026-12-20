# Kirana Voice Billing — Agent Context

## Project purpose

Kirana Voice Billing is a voice-driven billing app for a family-run grocery shop in Ranchi, India. A single operator holds a mic button, speaks item names and colloquial quantities in Hindi/Hinglish, and sees priced rows on the active customer bill. Keep the counter workflow fast, predictable, and understandable. This is not a general-purpose POS, multi-tenant product, or accounting/khata system.

## Mandatory package-manager rule

This repository uses **pnpm**. Use `pnpm` for every package-manager and project-script operation:

- Install dependencies with `pnpm install` (or the repository's documented pnpm install command).
- Run scripts with `pnpm <script>` or `pnpm run <script>`.
- Run package executables with `pnpm exec <command>`.
- Do not run `npm`, `npx`, `npm install`, `npm run`, or `npm exec` in place of pnpm.
- Do not create or update `package-lock.json`; `pnpm-lock.yaml` is the lockfile of record.
- Do not switch package managers or regenerate the lockfile with another tool.

If pnpm is unavailable, explain that limitation and stop before substituting npm. Avoid dependency installation unless the task requires it.

## Architecture and data flow

- **Web app:** Next.js App Router, React, TypeScript, Tailwind CSS.
- **Custom server:** `server.ts` runs Next.js and a `ws` gateway at `/ws/live` on the same server.
- **Voice:** Browser uses `getUserMedia`, a warm `AudioContext`, and `public/audio-worklet.js` to downsample mono microphone audio to 16 kHz 16-bit PCM. `lib/audio/recorder.ts` gates transmission on hold/release, retains a short pre-roll buffer, captures a release tail, and flushes before sending `mic_stop`.
- **Gemini:** `lib/gemini-live-bridge.ts` proxies audio server-to-server to Gemini Live, uses manual activity signaling, registers function tools from `lib/tool-dispatcher.ts`, serializes tool execution, and queues overlapping speech while tool calls are pending. Preserve the pending-call protocol guard and deterministic audio/control ordering.
- **Writes:** Gemini function calls are dispatched by `lib/tool-dispatcher.ts`. Do not write to the database from free-form model text or client-supplied interpretations. Validate tool arguments and parse quantity/price deterministically server-side.
- **Database:** Supabase/Postgres is authoritative for catalog and bill rows. `session_items` changes reach clients through the server's own WebSocket broadcast (`bill_items_changed` / `session_updated` from `server.ts`) followed by a refetch of `GET /api/session-items`; Supabase Realtime is not used for bill tables. Do not treat the client UI as the source of truth.
- **Catalog:** `items` are priced SKUs; `item_aliases` map spoken aliases to SKUs; variant groups and group aliases are defined by the additive variant migration. `lib/item-resolver.ts` handles database resolution and the in-memory fallback in `lib/catalog-data.ts`.
- **Billing:** Each customer bill is a `sessions` row with a daily sequential token. `session_items` stores quantity, selected item, unit-price snapshot, override flag, and line total. Preserve snapshot pricing and subtotal consistency.
- **Operator model:** Single operator, no user accounts. Do not add authentication or multi-tenant concepts unless specifically requested. Existing PIN gating/configuration is separate and must not be casually removed or redesigned.

## Important behavior

- Mic interaction is **hold to talk**, not always listening. Mouse, touch, and Spacebar controls share the same recording path.
- Each recognized item/quantity pair in a burst should be its own `add_line_item` call. Maintain stable call ordering and return the correct response for every call. A failure for one item should not silently erase successful independent rows.
- `add_line_item` resolves the item, parses its quantity, applies an optional per-line price override, computes the total, and inserts the row. `update_catalog_price` is a separate explicit permanent catalog-price operation; never conflate it with a negotiated price for one row.
- Quantity parsing is deterministic in `lib/quantity-parser.ts`; price parsing is deterministic in `lib/price-parser.ts`. Keep the grammars separate so price words do not alter quantity interpretation.
- For a group-level item name, the resolver can choose a configured default SKU and expose alternatives. Exact variant names should resolve to the exact SKU. Do not silently choose an arbitrary alternative when genuinely ambiguous.
- The mic glyph stays static. Listening/processing visualization belongs in separate background/UI elements.
- Surface useful operator-facing errors for no tool call, not found, ambiguity, unit mismatch, and database failure. Do not leave the operator with a silent no-op or make up success.
- **Batch priority contract:** Gemini tool call bursts are scheduled transaction plans via `lib/tool-call-batch.ts`. Catalog mutations (`register_catalog_item`, `update_catalog_price`) execute and commit first; unambiguous bill additions (`add_line_item`) commit second against the updated catalog; non-catalog controls execute third; pending ambiguity prompts (`item_confirmation_required`) publish last. Grouped Gemini `toolResponse` maintains exact original call IDs in model-supplied order.
- **Dependent safety:** If a catalog registration or rate update fails, any same-burst line addition dependent on that SKU is blocked fail-closed with an error rather than adding at a stale or invented rate. Independent valid rows proceed unaffected.
- **Ambiguity deferral and explicit confirmation:** Ambiguous additions are never inserted into `session_items` automatically. They are held in the server-owned pending store (`lib/pending-item-confirmations.ts`) with unique `pend_...` IDs, session scoping, and a 5-minute TTL. Candidate selection (keyboard 1-9 or click) only marks a candidate selected; a deliberate Confirm action ("Confirm & Add" or Enter) sends `{ type: 'confirm_pending_item', pendingId, selectedCandidateId }`. The server atomically claims the pending item, validates candidate membership and active session state, verifies current catalog prices, and inserts exactly one row once without replay risk. Dismissing or canceling removes the pending item without any database write. Unknown items return `not_found` and never create catalog entries.

## Repository map

- `app/page.tsx` — client app state, WebSocket handling, recorder start/stop, session refresh, keyboard shortcuts, and row edits.
- `app/api/` — HTTP routes, including session item fetch/update/delete.
- `components/BillingControls.tsx` — hold-to-talk mic and billing controls.
- `components/BillTable.tsx`, `components/EditItemModal.tsx` — bill rows, row editing, and variant selection.
- `app/globals.css` — shared UI styles and mic/listening animations.
- `server.ts` — custom Next.js and WebSocket server.
- `lib/audio/recorder.ts`, `public/audio-worklet.js` — microphone capture and PCM conversion.
- `lib/gemini-live-bridge.ts` — Gemini Live connection, prompts, tool-call handling, and turn serialization.
- `lib/tool-dispatcher.ts` — tool contracts and server-side billing/database handlers.
- `lib/item-resolver.ts`, `lib/catalog-data.ts` — catalog resolution and seed/fallback catalog.
- `lib/quantity-parser.ts`, `lib/price-parser.ts` — deterministic quantity and price parsing.
- `supabase/migrations/` — ordered SQL migrations. Add new migrations; do not edit migrations already applied to a database.
- `docs/kirana-context.md`, `docs/kirana-hld.md`, `README.md` — product and architecture references. Reconcile stale statements when behavior changes.

## Database and test safety

- **Assume `.env.local` may contain valid credentials. Never print its contents or expose keys.** Only report whether required values are present, absent, or placeholders.
- Some existing dispatcher/integration scripts may use the configured Supabase service-role client and write real rows. Inspect a script before running it. Never run a test that can create or modify production bills/catalog data against `.env.local`.
- Prefer mocks, stubs, and isolated disposable test databases. Never apply migrations to a live database as part of ordinary coding work.
- Be careful with test scripts that create sessions, close/reopen bills, alter catalog prices, or insert line items. A passing test run does not prove real microphone capture, Gemini transcription/tool selection, deployed configuration, or deployed schema are correct.
- Do not delete test-looking rows from a real database without explicit authorization and a reliable way to identify them.

## Migrations and schema changes

- Add a new ordered migration for schema changes. Check the existing migration history and current SQL conventions first.
- Prefer additive, repeatable changes where practical. Include indexes, constraints, RLS policies, and grants consistently with neighboring migrations.
- Avoid destructive changes, silent catalog repricing, or assumptions that local seed data is the production catalog.
- Clearly report which migration must be applied and any required operator configuration. Do not claim it was applied unless you actually verified that safely.

## Engineering workflow

1. Read the relevant code and current git diff before editing. Preserve unrelated user changes.
2. Trace data across component boundaries before diagnosing voice, Gemini, resolver, or database failures. Distinguish “no tool call” from a failed tool call and from a successful insert with a failed UI refresh.
3. Make the smallest coherent change at the source of the issue. Update dependent types, UI/API contracts, fallback data, migrations, and docs when those contracts change.
4. Use established commands from `package.json` through **pnpm only**. First inspect tests for live external side effects; do not run unsafe tests with configured credentials.
5. Verify only what was actually exercised. Do not claim live voice, Gemini, or production database behavior based solely on unit tests.
6. Inspect the final diff and report files changed, checks actually run, migration/operator steps, and known limitations.

## Project commands

The current scripts are defined in `package.json`. Common commands include:

- `pnpm dev`
- `pnpm build`
- `pnpm test:parser`
- `pnpm test:price`
- `pnpm test:resolver`
- `pnpm test:tools`
- `pnpm test:recorder`
- `pnpm test:bridge`
- `pnpm test:all`

Before running `test:tools`, `test:all`, or integration scripts, inspect their setup and ensure they cannot write to a real configured Supabase project. Use `pnpm`; never substitute npm commands.

## Android client (`android/`)

A native Kotlin/Jetpack Compose client is being built. It replaces the web client on phones and tablets. The plan, the task board and the agent entry point are in `docs/handoff/` ([START_HERE](docs/handoff/START_HERE.md), [IMPLEMENTATION_PLAN](docs/handoff/IMPLEMENTATION_PLAN.md), [PROGRESS](docs/handoff/PROGRESS.md)). Follow the execution protocol in `IMPLEMENTATION_PLAN.md` §4.

- **Architecture boundary:**
  - The server (`server.ts` on Cloud Run) keeps the Gemini Live bridge, the dispatcher, the Supabase service-role writes and PIN auth.
  - The APK must never contain `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` or any other server secret.
  - Android talks to the server only over `/ws/live` and `/api/*`.
- **Build tools:**
  - `pnpm` stays mandatory for the web/server project. Gradle builds `android/` only.
  - Commands, run from `android\` on Windows PowerShell: `.\gradlew.bat test assembleDebug` and `.\gradlew.bat assembleRelease`.
  - `gradle` is not on PATH. Use the wrapper that Android Studio generated. If there is no wrapper, stop and ask the owner to create the project in Android Studio.
- **Library versions:**
  - Keep the versions the Android Studio template generated in `android/gradle/libs.versions.toml`.
  - Add a library only at a version you verified on maven.google.com or central.sonatype.com in the same session, and log the URL in `docs/handoff/PROGRESS.md`.
  - Never downgrade AGP, Kotlin or Gradle to make a build pass.
- **Protocol compatibility:**
  - Sideloaded APKs cannot be force-updated, so WebSocket/REST changes within a protocol version must be additive only.
  - Update `docs/protocol.md` and `contracts/` together with any contract change.
- **Parity with the TS domain logic:**
  - The Kotlin ports of `lib/quantity-parser.ts`, `lib/price-parser.ts`, `lib/billing/pricing.ts` and `lib/item-resolver.ts` must pass the shared golden fixtures in `contracts/golden/`.
  - A TS behaviour change needs `pnpm golden:update` and a reviewed diff.
- **Secrets and files never to commit:** `android/local.properties`, `*.jks` and `*.keystore`.
  - The release keystore lives at `%USERPROFILE%\.android-keystores\`.
  - Its credentials live in `%USERPROFILE%\.gradle\gradle.properties`.
- **Stop and ask the owner before any of these:**
  - using the real Gemini key
  - accessing live Supabase
  - applying a migration to a non-disposable database
  - deploying to Cloud Run
  - choosing the `applicationId`
  - creating or using the release keystore
  - installing on a physical device
  - changing any policy in this file
- **Offline sync:** this is not yet an approved exception to the "Writes" rule above. It becomes one only after the owner approves task P5.0, which then records the exact exception here.
