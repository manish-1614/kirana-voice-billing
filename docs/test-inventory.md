# Kirana Voice Billing — Test Inventory & Safety Boundaries

**Purpose:** Comprehensive map of test suites and verification scripts, their dependencies, execution categories, and safety boundaries.

---

## 1. Test Suite & Script Inventory

| Test / Script File | Category | Dependencies | Possible Side Effects | Safety Boundary / Seam | Execution Command |
|---|---|---|---|---|---|
| [`lib/quantity-parser.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/quantity-parser.test.ts) | **Mocked / Pure Unit** | `lib/quantity-parser.ts` | None | Pure deterministic function logic; no external I/O | `pnpm test:parser` |
| [`lib/price-parser.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/price-parser.test.ts) | **Mocked / Pure Unit** | `lib/price-parser.ts` | None | Pure deterministic function logic; no external I/O | `pnpm test:price` |
| [`lib/audio/recorder.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/audio/recorder.test.ts) | **Mocked Unit** | Mocked `AudioContext`, `AudioWorkletNode`, `navigator.mediaDevices` | None | In-memory synthetic Web Audio mocks | `pnpm test:recorder` |
| [`lib/item-resolver.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/item-resolver.test.ts) | **Isolated / In-Memory Unit** | `lib/item-resolver.ts`, `lib/catalog-data.ts` | None | `ResolveItemOptions { forceFallback: true }` forces in-memory `SEED_CATALOG`. Injected mock Supabase client tests seam safely. | `pnpm test:resolver` |
| [`lib/tool-dispatcher.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/tool-dispatcher.test.ts) | **Isolated / In-Memory Unit** | `lib/tool-dispatcher.ts`, `lib/catalog-data.ts` | None | Pure in-memory fallback store (`IN_MEMORY_SESSIONS`, `IN_MEMORY_SESSION_ITEMS`, `IN_MEMORY_CATALOG_PRICES`). Does not import `dotenv` or read `.env.local`. Injected mock Supabase client tests database write seam safely. | `pnpm test:tools` |
| [`lib/gemini-live-bridge.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/gemini-live-bridge.test.ts) | **Mocked / Isolated Unit** | `lib/gemini-live-bridge.ts`, `lib/tool-dispatcher.ts` | None | Injected `MockWs` for Gemini and client sockets, `supabaseClient: null` forces in-memory tool dispatcher. No Gemini network calls, no database calls. | `pnpm test:bridge` |
| [`lib/testing/disposable-db-gate.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/testing/disposable-db-gate.test.ts) | **Isolated Unit** | `lib/testing/disposable-db-gate.ts` | None | Verifies that database integration tests fail closed unless explicitly authorized via `ALLOW_DISPOSABLE_DB_TESTS=true` and distinct `DISPOSABLE_TEST_DB_URL`. | `pnpm test:gate` |
| [`lib/audio/mic-labels.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/lib/audio/mic-labels.test.ts) | **Mocked / Pure Unit** | `lib/audio/mic-labels.ts` | None | Pure deterministic microphone label formatting and device mapping. | `pnpm test:mic` |
| [`app/api/catalog/suggestions/route.test.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/app/api/catalog/suggestions/route.test.ts) | **Isolated / In-Memory Unit** | `app/api/catalog/suggestions/route.ts` | None | Evaluates PIN authentication, substring querying, and 5-item capping against in-memory fallback catalog without database I/O. | `pnpm test:suggestions` |
| [`scripts/test-server-integration.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/scripts/test-server-integration.ts) | **Mutating External Integration** | Active `server.ts` process, `.env.local` | Creates live sessions and bill rows on running server | Fails closed unless `ALLOW_SERVER_INTEGRATION_TESTS=true` is set. Never run against production. | `ALLOW_SERVER_INTEGRATION_TESTS=true pnpm test:integration` |
| [`scripts/gemini-live-spike.ts`](file:///C:/Luminary/Projects/kirana-voice-billing/scripts/gemini-live-spike.ts) | **External Service Spike** | Gemini Live WebSocket API, `GEMINI_API_KEY` | Consumes Gemini Live API quota | Fails closed unless `ALLOW_GEMINI_LIVE_SPIKE=true` is set. Never run automatically. | `ALLOW_GEMINI_LIVE_SPIKE=true pnpm spike:gemini` |

---

## 2. Dependency Injection & Test Seams

### Item Resolver (`lib/item-resolver.ts`)
- **Seam:** `resolveItem(spokenText: string, options?: ResolveItemOptions)`
- **Options:** `{ supabaseClient?: any; forceFallback?: boolean }`
- **Behavior:**
  - When `options.forceFallback === true`, bypasses Supabase completely and executes against the local in-memory `SEED_CATALOG`.
  - When `options.supabaseClient` is provided, queries the injected client without relying on process environment or `.env.local`.
  - Defaults to `getServerSupabase()` only when running in server mode with no options provided.

### Tool Dispatcher (`lib/tool-dispatcher.ts`)
- **Seam:** `dispatchToolCall(toolName: string, args: any, context: SessionContext, supabaseClient?: any)`
- **Seam:** `createNewSession(supabaseClient?: any, todayIST?: string)`
- **Seam:** `getOrCreateActiveSession(requestedSessionId?: string, supabaseClient?: any)`
- **In-Memory Store:**
  - `IN_MEMORY_SESSIONS`: tracks in-memory sessions, sequential customer numbers, and running subtotals.
  - `IN_MEMORY_SESSION_ITEMS`: stores line items with unit price snapshots, quantity parsing, and line totals.
  - `IN_MEMORY_CATALOG_PRICES`: stores catalog rate changes made in memory.
  - `IN_MEMORY_PRICE_HISTORY`: logs price changes in memory.
  - `resetInMemoryStore()`: clears all in-memory maps and resets token sequence for deterministic test runs.
- **Behavior:**
  - Passing `supabaseClient: null` executes the complete counter lifecycle purely in memory.
  - Passing a mock client exercises the database query/insert paths safely without touching live infrastructure.

### Gemini Live Bridge (`lib/gemini-live-bridge.ts`)
- **Seam:** `GeminiBridgeOptions` supports `geminiWs?: WebSocket`, `dispatcher?: (...) => Promise<ToolExecutionResult>`, and `supabaseClient?: any`.
- **Behavior:**
  - In unit tests, `mockGeminiWs` and `mockClientWs` simulate bidirectional protocol frames.
  - Injected `supabaseClient: null` routes all function calls to the isolated in-memory dispatcher.

---

## 3. Disposable Database Safety Gate (`lib/testing/disposable-db-gate.ts`)

To prevent accidental modification of developer or production Supabase data, any future database integration suite must satisfy:
1. `ALLOW_DISPOSABLE_DB_TESTS === 'true'`
2. `DISPOSABLE_TEST_DB_URL` must be set and must **not** match `NEXT_PUBLIC_SUPABASE_URL` from `.env.local`.
3. `DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY` must be set.

If any check fails, execution immediately halts (fails closed) with an actionable explanation. No secret values, URLs, or tokens are ever logged.

---

## 4. Verification Policy

- **Default CI & Local Run (`pnpm test` / `pnpm test:all`):** Runs all 9 unit test suites (`quantity-parser`, `price-parser`, `item-resolver`, `tool-dispatcher`, `audio/recorder`, `gemini-live-bridge`, `disposable-db-gate`, `mic-labels`, `catalog/suggestions`). 100% deterministic (135 passing tests), 0 network access, 0 database writes.
- **Integration Tests:** Opt-in only via explicit environment flag (`ALLOW_SERVER_INTEGRATION_TESTS=true`).
- **Live Gemini API Spikes:** Opt-in only via explicit environment flag (`ALLOW_GEMINI_LIVE_SPIKE=true`).

---

## 5. Critical Safety Rules for All Future Tests

### null vs undefined — the supabaseClient contract

The dispatcher, resolver, and session functions use the following invariant:

```typescript
// supabaseClient=null → in-memory store (SAFE for tests; no env read)
// supabaseClient=undefined → reads getServerSupabase() from env (UNSAFE in tests)
// supabaseClient=mockClient → exercises DB seam deterministically (SAFE for tests)
const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
```

**Rule:** Every new test must pass `null` or a mock client explicitly. Never omit the `supabaseClient` parameter in a test, as `undefined` triggers a live env credential read.

### No dotenv in unit tests

No unit or mock test file may `import dotenv` or `require('dotenv')`. Only `scripts/` files that are opt-in via explicit env-var guards may load `.env.local`.

### No top-level Supabase client construction

`getServerSupabase()` is called lazily inside function bodies only. It must never be called at module import time. Verify this invariant when adding new server-side modules.

### Gating future DB integration tests

Any new test that requires a real database connection must:
1. Call `assertDisposableDbGate()` from `lib/testing/disposable-db-gate.ts` as the first line.
2. Fail immediately (throw, not log-and-continue) if the gate is closed.
3. Be placed in a file not included in `pnpm test:all`.

---

## 6. Test Count Baseline (Stage 0 Verified)

| Suite | Tests | Network | DB Writes |
|-------|-------|---------|-----------|
| `quantity-parser` | 38 | 0 | 0 |
| `price-parser` | ~20 | 0 | 0 |
| `item-resolver` | 10 | 0 | 0 |
| `tool-dispatcher` | 18 | 0 | 0 |
| `audio/recorder` | 7 | 0 | 0 |
| `gemini-live-bridge` | 9 | 0 | 0 |
| `disposable-db-gate` | 4 | 0 | 0 |
| **Total** | **~106** | **0** | **0** |

**Baseline verified:** `pnpm test:all` exits 0 on 2026-10-03 against working tree at `bf20756` + user changes.
