# Kirana Voice Billing 🛒

A voice-driven, instant billing system for family-run kirana/grocery shops in Ranchi, built on the **Google Gemini Live Multimodal API** and **Supabase (PostgreSQL + Realtime)**.

The shopkeeper speaks an item and colloquial quantity in Hinglish (*"chini aadha kilo"*, *"2 packet maggi"*, *"sarson tel 1 litre"*) — a priced line item appears instantly on the counter tablet. No typing, manual catalog lookups, or mental math required.

---

## 🌟 Key Features

1. **Voice Item Entry**: Say *"chini aadha kilo"* → an instant, snapshot-priced row (item, quantity, unit rate, line total) appears on the running bill.
2. **Deterministic Colloquial Quantity Parser**: Translates regional Hinglish units (*"1 paav"*, *"dhai-sau gram"*, *"dedh kilo"*, *"sawa do kilo"*, *"ek darjan"*) into standardized numeric quantities and validates unit compatibility.
3. **Fuzzy Item Alias Matching**: Spoken variants (*"chini"*, *"cheeni"*, *"sugar"*) resolve to canonical catalog items via PostgreSQL `pg_trgm` similarity search.
4. **Live Voice Activity & Heard Transcript Console**: Real-time interim speech subtitles, live hardware VU volume meter, and decoded command breakdowns anchored at the bottom of the screen.
5. **Per-Transaction Price Override**: Quote a custom rate for one line item (*"chini 70 me lagao"*) without altering the canonical catalog price.
6. **Voice Price Updates**: Commands like *"chini ka rate 75 karo"* permanently update the catalog rate and log an immutable audit trail in `price_history`.
7. **Resumable Daily Sessions**: Bills are tracked by daily customer tokens (`Token #1`, `Token #2`) in `Asia/Kolkata` time and can be resumed at any time from the Recent Bills drawer.
8. **Dual Bill-Close**: Close a bill verbally (*"total batao"* / *"bill complete"*) or via the manual 1-tap button.
9. **Zero-Latency Synthetic Earcons**: Web Audio procedural sound cues (pleasant retail chime on add/close, warning tone on mismatch/ambiguity) for low visual dependency.

---

## 🧠 System Architecture

```
┌────────────────────────────────────────────────────────┐
│         Browser / Tablet Billing UI (Next.js 14)       │
│                                                        │
│  - Realtime Bill Table       - Spacebar / Hold-to-Talk │
│  - Live Audio VU Meter       - Voice Transcript Ticker │
│  - Ambiguity Resolution      - Tap-to-Edit & Drawer    │
└──────────────────────────┬─────────────────────────────┘
                           │ 16kHz Linear PCM Audio (wss://.../ws/live?pin=...)
                           ▼
┌────────────────────────────────────────────────────────┐
│     Custom Node.js Server Gateway (server.ts)          │
│                                                        │
│  - 4-Digit SHOP_PIN Gatekeeper                         │
│  - Server-to-Server WebSocket Bridge                   │
│  - Gemini Live Multimodal Client (v1alpha)             │
│  - Audio Worklet 100ms Chunk Buffering (3.2KB frames)  │
│  - Tool Call Dispatcher & Latency Logger               │
└──────────────┬───────────────────────────┬─────────────┘
               │ Tool Calls (Hinglish)     │ Database Writes
               ▼                           ▼
┌──────────────────────────────┐ ┌───────────────────────┐
│ Gemini Live Multimodal API   │ │ Supabase (PostgreSQL) │
│ - gemini-2.5-flash-native    │ │ - items & item_aliases│
│ - Audio Output Suppressed    │ │ - price_history audit │
│ - 6 Atomic Function Tools    │ │ - sessions & tokens   │
└──────────────────────────────┘ │ - session_items       │
                                 └───────────┬───────────┘
                                             │ Realtime Broadcast
                                             ▼
                                  Single Source of Truth
```

---

## 🔒 Security & Secrets Posture

- **Authentication & PIN Model**: Single-owner counter model authenticated via 4-digit `SHOP_PIN`. In production deployments (e.g. Cloud Run), `SHOP_PIN` must be configured via Google Cloud Secret Manager or runtime environment variable; container builds and production environments must **never** fall back to default credentials (`1234`).
- **Secret Isolation**: Never commit `.env.local` or print secret keys/credentials. Health check endpoints (`/api/health`) operate without credentials, while all billing and catalog business routes remain strictly PIN-gated.
- **Disposable Database Safety Gate**: Tests requiring a live database connection are guarded by `lib/testing/disposable-db-gate.ts`. They will fail closed unless explicitly executed with:
  ```bash
  ALLOW_DISPOSABLE_DB_TESTS=true
  DISPOSABLE_TEST_DB_URL=https://<isolated-disposable-instance>.supabase.co
  DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY=<service-role-key>
  ```
  Tests will strictly abort if `DISPOSABLE_TEST_DB_URL` matches the developer project's `NEXT_PUBLIC_SUPABASE_URL`.

* **Zero Client Secret Exposure**: `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` reside strictly on the Node.js server and are never exposed to the client bundle.
* **Access Gating**: All WebSocket connections and API routes are gated by a configurable 4-digit `SHOP_PIN`.
* **Git Protection**: All `.env*` files, build caches, and sensitive logs are excluded in `.gitignore`.

---

## 🚀 Setup & Local Development

### 1. Prerequisites
* **Node.js** v20+
* **pnpm** v11+ (`npm install -g pnpm`)
* **Supabase** account ([supabase.com](https://supabase.com))
* **Google Gemini API Key** ([aistudio.google.com](https://aistudio.google.com))

### 2. Configure Environment Variables
Create `.env.local` in the project root:

```env
# Supabase Configuration
NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here

# Google Gemini API Key
GEMINI_API_KEY=AIzaSy...

# Access Control
SHOP_PIN=1234

# Server Configuration
PORT=3000
NODE_ENV=development
```

### 3. Initialize the Database
In your Supabase **SQL Editor**, execute migrations in order:
1. [`supabase/migrations/01_init.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/01_init.sql) — Core tables, `pg_trgm` indexes, initial daily token generator, and subtotal consistency trigger.
2. [`supabase/migrations/02_item_variants.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/02_item_variants.sql) — Variant groups, SKU alternatives (e.g. Usna Chawal, Namak), and default item associations.
3. [`supabase/migrations/03_data_integrity_and_security.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/03_data_integrity_and_security.sql) — Positive quantity/pricing constraints, tightened anon RLS policies, atomic concurrency-safe daily token allocator (`daily_token_counters`), and atomic catalog repricing RPC (`update_item_catalog_price`).
4. [`supabase/migrations/04_security_hardening.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/04_security_hardening.sql) — Revokes public anon SELECT on billing tables (`sessions`, `session_items`, `price_history`, `daily_token_counters`), sets fixed `search_path = public, pg_temp` on RPCs, and restricts execution to `service_role`.
5. [`supabase/migrations/05_data_integrity_and_tokens.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/05_data_integrity_and_tokens.sql) — Check constraints on `session_items` (`quantity > 0`, `unit_price_used >= 0`, `line_total >= 0`) and concurrency-safe token counter upsert.
6. [`supabase/migrations/06_atomic_price_update_and_repricing.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/06_atomic_price_update_and_repricing.sql) — Single-transaction atomic catalog rate update with active-session repricing and subtotal sync.
7. [`supabase/migrations/07_register_catalog_item.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/migrations/07_register_catalog_item.sql) — Atomic operator item addition RPC (`register_catalog_item`) with duplicate detection and Hinglish alias mapping.
8. [`supabase/seed.sql`](file:///C:/Luminary/Projects/kirana-voice-billing/supabase/seed.sql) — Initial Ranchi kirana catalog items and authentic Hinglish aliases.

### 4. Install & Run
```bash
# Install dependencies (strictly with pnpm)
pnpm install

# Run custom server + Next.js App Router in development (default port 3000, or auto-fallback if busy)
pnpm dev

# Run on a custom port (e.g. 3001)
pnpm dev --port 3001

# Build and start in production
pnpm build
pnpm start --port 3001
```

Open **[http://localhost:3000](http://localhost:3000)** (or your configured/auto-assigned port) on your computer, or **`http://<YOUR_LOCAL_IP>:<PORT>`** on a tablet connected to the same Wi-Fi. (Note: Chrome requires HTTPS or `localhost` for microphone permissions; on local network tablet access, enable Chrome's `unsafely-treat-insecure-origin-as-secure` flag for your server IP or deploy to Cloud Run with native HTTPS). If port 3000 is already in use by another service on your machine, the server will automatically fall back to the next available port (e.g. 3001).

### 5. Safe Configuration Presence Verification
Verify that required environment variables are set without printing or leaking sensitive secret values:
```bash
# On Windows PowerShell:
$vars = @('NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'GEMINI_API_KEY', 'SHOP_PIN')
foreach ($v in $vars) {
  $val = [Environment]::GetEnvironmentVariable($v, 'Process')
  $status = if ($val) { "PRESENT ($($val.Length) chars)" } else { "MISSING" }
  Write-Host "$v : $status"
}
```

---

## 🧪 Test Suites

All core test suites run **100% offline and in-memory with zero network or database mutations (135 passing tests)**:

```bash
# Run all isolated unit test suites (135 tests)
pnpm test:all

# Run individual test suites
pnpm test:parser      # Deterministic colloquial quantity parser (43 tests)
pnpm test:price       # Hindi/English price phrase parser (21 tests)
pnpm test:resolver    # pg_trgm item and variant group resolver (10 tests)
pnpm test:tools       # In-memory tool dispatcher & catalog addition (28 tests)
pnpm test:recorder    # Hold-to-talk recorder, pre-roll, tail flush, and cancel (7 tests)
pnpm test:bridge      # Gemini Live manual activity bridge & queueing (10 tests)
pnpm test:gate        # Disposable database safety gate tests (4 tests)
pnpm test:mic         # Clean microphone hardware labelling & mapping (7 tests)
pnpm test:suggestions # Autocomplete search & PIN protection (5 tests)
```

*Note:* Integration scripts (`scripts/test-server-integration.ts` and `scripts/gemini-live-spike.ts`) require explicit opt-in flags (`ALLOW_SERVER_INTEGRATION_TESTS=true` or `ALLOW_GEMINI_LIVE_SPIKE=true`) and dedicated disposable databases to prevent accidental mutations of configured project data.

---

## 🗣️ Common Voice Commands (Hinglish)

| Command | Action |
|---|---|
| *"chini aadha kilo"* | Adds 0.5 kg Sugar at current catalog rate |
| *"aata 2 kilo"* | Adds 2.0 kg Aashirvaad Atta |
| *"sarson tel 1 litre"* | Adds 1.0 L Mustard Oil |
| *"2 packet maggi"* | Adds 2 packets of Maggi |
| *"chini aadha kilo, atta ek kilo"* | Multi-item burst: adds both lines in a single hold-to-talk turn |
| *"namak half kg"* | Mismatch detection prompts variant chips (*Khula Namak* vs *Tata Salt*) |
| *"chini 70 me lagao 1 kilo"* | Adds 1 kg Sugar with negotiated price override |
| *"chini ka rate 75 karo"* | Permanently updates catalog rate and logs atomic audit record |
| *"naya item Suji 60 rupaye kilo jodo"* | Registers new catalog SKU with unit price and aliases |
| *"total batao"* / *"bill complete"* | Computes total and marks bill closed |
| *"naya bill"* | Atomically allocates next daily customer token |
| *"token 3 kholo"* | Reopens/resumes customer Token #3 |

---

## 🚢 Production Deployment (Cloud Run Single-Instance)

For deployment to Google Cloud Run, follow the full operator checklist in [docs/cloud-run-release-checklist.md](docs/cloud-run-release-checklist.md).

Key requirements:
1. Bind all production secrets via **Google Secret Manager** (`SHOP_PIN`, `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_URL`).
2. Run with `--max-instances=1` to preserve counter sequence consistency.
3. Use `/api/health` as the unauthenticated container health check.
4. Ensure `SHOP_PIN` is set to a secure custom PIN (production fails fast if set to `1234`).

---

## 🛠️ Redacted Troubleshooting Event Checklist

When diagnosing counter behavior, isolate the specific layer using this structured checklist:

1. **Audio Capture Layer (Browser Media & Worklet)**:
   - *Symptom:* Mic button does not turn red; warning earcon immediately upon pressing hold-to-talk.
   - *Cause:* Microphone permission denied by browser, mic disconnected, or audio device contention.
   - *Diagnostic:* Check browser URL lock icon for microphone permissions; verify host is `localhost` or served over HTTPS/WSS.
2. **Transport & Authentication Layer (WebSocket Gateway)**:
   - *Symptom:* Yellow/Red "Reconnecting..." or "Offline" banner; WebSocket connection rejected with HTTP 401.
   - *Cause:* `SHOP_PIN` in browser `localStorage` differs from server environment `SHOP_PIN`.
   - *Diagnostic:* Tap the lock icon in the top header, re-enter the 4-digit PIN, and observe WebSocket handshake reconnect.
3. **Gemini Live Multimodal Layer (Model Speech Turn)**:
   - *Symptom:* Turn completes (`status: idle`), but no line item is added; transcript console shows `ai_thought` without tool calls (`no_tool_call`).
   - *Cause:* Spoken utterance was unintelligible, too quiet, or background noise drowned out the item name.
   - *Diagnostic:* Observe interim transcript ticker; hold mic until entire item name and quantity phrase are finished.
4. **Invalid Arguments Layer (Quantity & Price Parsing)**:
   - *Symptom:* Warning earcon; status bar displays "Invalid quantity" or "Non-positive quantity".
   - *Cause:* Spoken non-positive number (*"0 kilo"*, *"shunya packet"*), unrecognized fraction, or negative price.
   - *Diagnostic:* Verify quantity parser rejection in console logs; speak standard units (`kilo`, `paav`, `gram`, `packet`).
5. **Resolution & Ambiguity Layer (Postgres / Trigram Matching)**:
   - *Symptom:* Two-tone warning earcon; `AmbiguityBanner` surfaces candidate chips (e.g. *Khula Namak* vs *Tata Salt*).
   - *Cause:* Spoken unit does not match catalog item unit basis (e.g. asking for "half kg" of an item sold by the packet).
   - *Diagnostic:* Tap the appropriate candidate chip to resolve immediately, or speak the exact variant name.
6. **Database Persistence Layer (Supabase Transactions)**:
   - *Symptom:* Chime plays, but error notification appears; row does not persist in the session.
   - *Cause:* Migration constraints violated (`CHECK quantity > 0`), database unreachable, or missing RPC permissions.
   - *Diagnostic:* Inspect server console for structured error code; verify migrations 01 through 06 are applied.
7. **UI Refresh & Realtime Layer (Server Broadcast)**:
   - *Symptom:* Server logs show successful insert (`line_item_added`), but bill table does not update automatically.
   - *Cause:* WebSocket connection dropped during response or client fetch failed.
   - *Diagnostic:* Tap the "Refresh Bill" button or reopen recent bills drawer to trigger immediate client refetch.

---

## 📋 Manual Acceptance Checklist (Controlled Test Bill)

Before using at the live shop counter, verify on a disposable or staging setup:
- [ ] **Start Clean Bill**: Tap "New Bill" — verify a new sequential daily token is assigned (e.g. `Token #1`).
- [ ] **Standard Item Entry**: Hold mic and say *"chini aadha kilo"* — verify Sugar appears with 0.500 kg, correct catalog rate, and matching line total.
- [ ] **Multi-Item Burst**: Hold mic and say *"atta 2 kilo, 2 packet maggi"* — verify both lines append in sequential order.
- [ ] **Price Override**: Hold mic and say *"chini 70 me lagao 1 kilo"* — verify ₹70.00 override unit price is applied without modifying catalog rate.
- [ ] **Unit Mismatch**: Say *"namak half kg"* — verify candidate chips appear and no invalid row is silently created.
- [ ] **Reprice Ongoing Bill**: Say *"chini ka rate 75 karo"* — verify current catalog rate updates to ₹75, previous non-override sugar rows in active session reprice to ₹75, and negotiated ₹70 override row remains locked at ₹70.
- [ ] **Bill Close & Subtotal**: Say *"total batao"* or tap "Close Bill" — verify bill marks closed and subtotal matches the sum of line totals.
- [ ] **Resume Bill**: Tap "Recent Bills" drawer, select the closed bill — verify it reopens for subsequent additions.
