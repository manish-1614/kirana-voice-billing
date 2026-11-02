# Kirana Voice Billing — High-Level Design (HLD)

## 1. Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│              Web App (Next.js App Router, Phase 1)      │
│                                                         │
│  ┌─────────────────┐   ┌─────────────────────────────┐ │
│  │   Billing UI    │   │      API Routes             │ │
│  │  - Live Table   │   │  /api/items (catalog)       │ │
│  │  - Hold-to-Talk │   │  /api/sessions (token/mgmt) │ │
│  │  - Earcons      │   │  (protected by SHOP_PIN)    │ │
│  └────────┬────────┘   └──────────────┬──────────────┘ │
└───────────┼───────────────────────────┼─────────────────┘
            │                           │
            │ wss://.../ws/live         │
            ▼                           │
┌───────────────────────────────────────┴─────────────────┐
│     Custom Node.js Server (server.ts / Cloud Run)       │
│                                                         │
│  - WebSocket Gateway (ws) with PIN authentication       │
│  - Web Audio PCM (16kHz 16-bit mono) stream pipe        │
│  - Gemini Live WebSocket Client (server-to-server)      │
│  - Tool Call Dispatcher (add_line_item, close_bill...)   │
│  - Deterministic Colloquial Quantity Parser             │
│  - Tiered Postgres Resolver (Exact -> Phonetic -> Trgm) │
└───────────────────────────┬─────────────────────────────┘
                            │ Service Role writes
                            ▼
┌─────────────────────────────────────────────────────────┐
│                   Supabase (Postgres)                   │
│                                                         │
│  - items (catalog, current_price)                       │
│  - item_aliases (pg_trgm index, unique aliases)         │
│  - price_history (audit log)                            │
│  - sessions (IST date, token_number, subtotal trigger)  │
│  - session_items (unit_price snapshot, check constraints)│
│  - Retained indefinitely (no auto-expiry for v1)         │
└───────────────────────────┬─────────────────────────────┘
                            │ Service Role writes & reads
                            ▼
     Server-Broadcast WebSocket Gateway (`/ws/live?pin=...`)
     (Broadcasting bill_items_changed to authenticated tablets)
```

### Key Architectural Principles
1. **Deployment & Microphone Access**: Deployed directly to Google Cloud Run (containerized via Docker). Cloud Run provides native TLS (`https://` and `wss://`), satisfying browser `getUserMedia` security constraints for counter tablets without local certificate hurdles.
2. **Access Gate & Cost Protection**: Because the Cloud Run URL is publicly reachable, access is gated by a 4-digit `SHOP_PIN`. The tablet prompts once and saves it in `localStorage`. The server validates this secret on the WebSocket handshake (`wss://...?pin=...`) and on all API routes (`x-shop-pin` header) before touching the Gemini Live API or database.
3. **State Synchronization (Option A - Server-Broadcast Realtime)**: PostgreSQL is the single source of truth for all bill row changes. To prevent leaking customer billing data over public anon Supabase Realtime channels (Audit F1), billing tables (`sessions`, `session_items`, `price_history`) are restricted to `service_role`. The custom Node.js server broadcasts `bill_items_changed` notifications over the authenticated WebSocket pipe (`/ws/live?pin=...`), prompting connected client tablets to refetch via protected API routes.
4. **Latency & Observability**: Every voice turn logs end-to-end latency breakdowns: `Audio End -> Gemini Tool Call -> DB Resolution -> Postgres Commit -> Client WS Broadcast`.

---

## 2. Enhanced Data Model (PostgreSQL / Supabase)

```sql
-- Enable trigram extension for fuzzy text matching
create extension if not exists pg_trgm;

-- 1. Items Catalog
create table items (
  id uuid primary key default gen_random_uuid(),
  canonical_name text not null unique,
  unit_type text not null check (unit_type in ('kg', 'g', 'litre', 'piece', 'packet')),
  current_price numeric(10,2) not null check (current_price >= 0),
  category text,
  net_content numeric(10,3) null,
  net_content_unit text null check (net_content_unit in ('g', 'ml')),
  created_at timestamptz default now(),
  constraint chk_items_net_content check (
    (net_content is null and net_content_unit is null) or
    (net_content is not null and net_content_unit is not null)
  )
);

-- 2. Item Aliases (Spoken Hinglish variations)
create table item_aliases (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id) on delete cascade,
  alias_text text not null unique,
  created_at timestamptz default now()
);
create index item_aliases_trgm_idx on item_aliases using gin (alias_text gin_trgm_ops);

-- 3. Price History Audit Trail
create table price_history (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id) on delete cascade,
  old_price numeric(10,2) not null,
  new_price numeric(10,2) not null,
  changed_at timestamptz default now()
);

-- 4. Customer Sessions (Daily Sequential Tokens reset at IST Midnight)
create table sessions (
  id uuid primary key default gen_random_uuid(),
  session_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  customer_number int not null,
  status text not null default 'open' check (status in ('open', 'closed', 'resumed')),
  subtotal numeric(10,2) not null default 0.00,
  created_at timestamptz default now(),
  closed_at timestamptz,
  constraint uq_session_date_token unique (session_date, customer_number)
);

-- Atomic daily token generator
create or replace function get_next_customer_token(p_date date default (now() at time zone 'Asia/Kolkata')::date)
returns int language plpgsql as $$
declare
  next_token int;
begin
  select coalesce(max(customer_number), 0) + 1 into next_token
  from sessions
  where session_date = p_date;
  return next_token;
end;
$$;

-- 5. Bill Line Items (Snapshot at Add-Time)
create table session_items (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references sessions(id) on delete cascade,
  item_id uuid not null references items(id),
  quantity numeric(10,3) not null,
  unit text not null,
  spoken_quantity_label text, -- e.g. "1 paav", "dhai-sau gram"
  unit_price_used numeric(10,2) not null, -- immutable snapshot at add-time
  is_price_override boolean default false,
  line_total numeric(10,2) not null,
  created_at timestamptz default now()
);

-- Subtotal trigger: keep sessions.subtotal strictly consistent
create or replace function sync_session_subtotal()
returns trigger language plpgsql as $$
declare
  v_session_id uuid;
begin
  v_session_id := coalesce(new.session_id, old.session_id);
  update sessions
  set subtotal = coalesce((select sum(line_total) from session_items where session_id = v_session_id), 0.00)
  where id = v_session_id;
  return null;
end;
$$;

create trigger trg_session_items_subtotal
after insert or update or delete on session_items
for each row execute function sync_session_subtotal();

-- Enable Supabase Realtime for live UI sync
alter publication supabase_realtime add table sessions, session_items;
```

---

## 3. Tiered Item Matching Resolver

3.1 Runtime topology `[decided]`
Single Node process (`server.ts`, port 3000): Next.js App Router + integrated `ws` server at `/ws/live`.
Browser streams 16 kHz 16-bit mono PCM only while hold-to-talk is held. Server proxies to Gemini Live (WSS, server-to-server). `GEMINI_API_KEY` never leaves the server.
Browser connects with a relative `wss://<host>/ws/live` (never hardcoded `ws://localhost`). Mic capture (`getUserMedia`) requires HTTPS or localhost, so tablet use requires a TLS-terminated deployment (see build-plan Step 6).
Source of truth for bill state = Supabase Realtime. The WS channel carries only audio, status (`listening | processing | ready`) and earcon cues (`ok | miss | ambiguous`). It does not carry row data. Rationale: avoids two overlapping state paths; makes later multi-device sync a no-op.
3.2 Session binding `[decided]`
The server holds the active session per WS connection. Tools do not take `session_id` (removed from the earlier draft; the model never sees or invents IDs).
Active session is set by: connection start (resume latest open session or create new), `open_session`, `start_new_bill`, or UI action.
All tool handlers resolve the session server-side and reject if none is active.
3.3 Function declarations
Changes vs. earlier HLD: `resolve_item` removed (folded into `add_line_item`, one DB transaction); `session_id` removed; `update_price` renamed `update_catalog_price`; `delete_row` added; `open_session` and `start_new_bill` added `[proposed]`.
```json
[
  {
    "name": "add_line_item",
    "description": "Append a priced line item to the active bill when the shopkeeper names an item and a quantity. Call once for each item in a multi-item burst.",
    "parameters": {
      "type": "object",
      "properties": {
        "item_name": { "type": "string", "description": "Spoken item name, romanized (e.g. 'chini', 'taaza chai', 'sarson tel')." },
        "quantity_text": { "type": "string", "description": "Raw spoken quantity phrase, romanized, unmodified (e.g. 'aadha kilo', '1 paav', 'dhai sau gram', '2 packet')." },
        "price_override": { "type": "string", "description": "Optional negotiated unit price phrase spoken specifically for this line item (e.g. '70 rupaye', 'rate 35', 'nabbe rupaye')." }
      },
      "required": ["item_name", "quantity_text"]
    }
  },
  {
    "name": "edit_last_line_item",
    "description": "Correct or delete the most recently added line on the active bill.",
    "parameters": {
      "type": "object",
      "properties": {
        "correction_type": { "type": "string", "enum": ["change_item", "change_quantity", "change_price", "delete_row"] },
        "new_value": { "type": "string", "description": "Spoken new value, romanized. Omit for delete_row." }
      },
      "required": ["correction_type"]
    }
  },
  {
    "name": "update_catalog_price",
    "description": "Permanently update an item's catalog price on an explicit rate-change command.",
    "parameters": {
      "type": "object",
      "properties": {
        "item_name": { "type": "string" },
        "new_price": { "type": "string", "description": "Spoken new price phrase, romanized (e.g. '75', 'pachattar', 'nabbe rupaye')." }
      },
      "required": ["item_name", "new_price"]
    }
  },
  {
    "name": "close_bill",
    "description": "Compute the total and close the active session on 'total batao' / 'bill complete'.",
    "parameters": { "type": "object", "properties": {} }
  },
  {
    "name": "open_session",
    "description": "[proposed] Reopen a session by today's token number, e.g. 'token 12 kholo'.",
    "parameters": {
      "type": "object",
      "properties": { "token_number": { "type": "integer" } },
      "required": ["token_number"]
    }
  },
  {
    "name": "start_new_bill",
    "description": "[proposed] Start a new customer session, e.g. 'naya bill'.",
    "parameters": { "type": "object", "properties": {} }
  }
]
```
3.4 System instruction
```text
You are a silent billing assistant at a kirana shop counter in Ranchi. The shopkeeper speaks Hinglish.
Rules:
1. On item + quantity, call add_line_item immediately. If the shopkeeper speaks multiple items in one utterance (e.g., 'chini aadha kilo, atta ek kilo, chai patti do packet'), emit one separate add_line_item call for each item/quantity pair.
2. Pass price_override only if a specific rate is quoted for this sale ('chini 70 rupaye me lagao', 'atta rate 35'). Attach each override only to the item it describes.
3. Corrections to the last row ("chini nahi, aata", "quantity 1 kilo karo", "wo hata do") -> edit_last_line_item.
4. "total batao" / "bill complete" -> close_bill.
5. "chini ka rate 75 karo" (permanent rate change) -> update_catalog_price. Never reinterpret a one-sale negotiated rate as a catalog update.
6. "token 12 kholo" -> open_session. "naya bill" -> start_new_bill.
7. Output item_name and quantity_text in Roman script (Hinglish), never Devanagari. Pass quantity_text exactly as spoken; do not convert or compute numbers.
8. Never speak; the screen is the response.
```
3.5 Server-side pipeline per `add_line_item` `[decided]`
`quantity_text` → deterministic parser (`lib/quantity-parser.ts`) → `{ quantity, base_unit, spoken_label, category }`. The model's numeric interpretation is never trusted.
`item_name` → alias resolver (`lib/item-resolver.ts`, `resolve_item_by_alias`) → item candidates.

**Unit compatibility and variant group rules [v1 implemented]:**
1. **Deterministic Unit Category Compatibility**:
   - `lib/quantity-parser.ts` categorizes items into `weight` (`kg`, `g`), `liquid` (`litre`), or `count` (`packet`, `piece`).
   - If spoken unit does not match the catalog unit's category (e.g. "2 packet chini" when Sugar is sold in kg, or "aadha kilo" for a packaged tea packet), it is rejected immediately with status `unit_mismatch`.
   - Positive quantity enforcement: non-positive quantities (<= 0), empty text, and unrecognized colloquial phrases fail closed without guessing or defaulting to 1 unit.
2. **Variant Groups for Loose vs Packaged SKUs**:
   - Items with multiple forms belong to a `variant_groups` relation (e.g. *Usna Chawal* or *Namak*).
   - Spoken group aliases (e.g. *"namak"*) resolve to the default SKU (*"Tata Salt 1kg"*). If the spoken unit was *"half kg"*, the dispatcher detects the unit category difference, surfaces `status: 'ambiguous'`, and offers the alternative variant (*"Khula Namak (Loose Salt)"* sold in kg) for 1-tap confirmation.
   - Exact SKU phrases (e.g. *"baskathi"*, *"loose salt"*) resolve directly to the exact SKU.
3. **Rounding & Line Total Calculation**:
   - `line_total = Math.round(quantity * unit_price_used * 100) / 100` (round half up to 2 decimal places).
   - Snapshot `unit_price_used` into `session_items`. Database trigger `trg_session_items_subtotal` updates `sessions.subtotal`.

**Proposed Post-v1 Pack-Size Automatic Conversion [proposed]:**
- (Post-v1 proposal): Storing optional `net_content` and `net_content_unit` in `items` table to allow automatic conversion of spoken weights to integer packet multiples (e.g. "200g" on a 100g pack size converting to 2 packets within a ±1% tolerance). Not implemented in v1.

3.6 Tool-response contract, Batch Scheduling & Operator Feedback `[decided]`
Every function-call burst is planned as an utterance transaction plan via `lib/tool-call-batch.ts`:
1. **Priority 1: Catalog mutations** (`register_catalog_item`, `update_catalog_price`) execute and commit first in relative order.
2. **Priority 2: Unambiguous line additions** (`add_line_item`) resolve against the newly updated catalog and commit to `session_items`.
3. **Priority 3: Non-catalog controls** execute in relative order.
4. **Priority 4: Ambiguity prompts** (`item_confirmation_required`) are published to the client only after all clear rows commit.

**Dependent Safety:**
- If a catalog registration or rate update fails, any same-burst line addition dependent on that SKU is blocked fail-closed with an error rather than adding at a stale or invented rate. Independent valid rows proceed unaffected.

**Ambiguity Deferral & Explicit Confirmation Protocol:**
- Ambiguous line items are never inserted into `session_items` prior to explicit operator confirmation.
- The server generates an opaque pending record (`lib/pending-item-confirmations.ts`) with a 5-minute TTL, bound to the originating session and server-validated candidates.
- The client UI renders independent pending cards. Selecting a candidate (via tap or 1-9 keyboard shortcut) only marks that candidate selected in client UI state.
- Deliberate confirmation (clicking "Confirm & Add" or pressing Enter) sends `{ type: 'confirm_pending_item', pendingId, selectedCandidateId }`.
- The server atomically consumes the pending record once, verifies active session and candidate membership, checks current authoritative catalog pricing, and inserts exactly one line item into `session_items`.
- Dismissal sends `{ type: 'dismiss_pending_item', pendingId }` which discards the pending item without any database write.

`status` | Meaning | Earcon | UI
--- | --- | --- | ---
`ok` | Row added/edited/closed | chime | Row appears via Realtime
`not_found` | No alias above threshold | two-tone warning | Unrecognized item banner with spoken query
`ambiguous` | Multiple candidates or variant mismatch | two-tone warning | Deferred from bill; candidate selection + Confirm button
`unit_mismatch` | Spoken unit incompatible with item category | two-tone warning | Inline warning banner with unit mismatch details
`no_active_session` / `error` | Server-side failure or invalid quantity | two-tone warning | Error banner + retry / modal stays open

**Unrecognized Item Handling (`not_found`):**
- In v1, unrecognized items (`not_found`) emit a clear operator-visible warning banner in `components/AmbiguityBanner.tsx` displaying the exact spoken phrase, allowing the shopkeeper to repeat with a known alias or tap a hotkey.
- (Post-v1 proposal): An inline 3-action card to map aliases or register new SKUs directly from the counter table is deferred to a future iteration.

3.7 Audio and activity handling `[decided]`
1. **Warm Audio Pipeline**:
   - Single acquisition of `getUserMedia`, `AudioContext`, and `AudioWorkletNode` (`/audio-worklet.js`) on the first user gesture.
   - Stream and audio graph remain warm; chunk forwarding to WebSocket is gated on press/release without teardown.
   - Gracefully handles tab visibility changes, device changes, and permission denial.
2. **Pre-Roll Ring Buffer**:
   - Browser recorder maintains a circular ring buffer of ~300ms of 16kHz PCM audio samples while idle.
   - On `mic_start`, the pre-roll buffer is prepended before newly incoming audio frames, ensuring the first syllable/word is never clipped.
3. **Release Tail & Worklet Flush Handshake**:
   - On release, continue capturing for a short tail of 300ms (`RELEASE_TAIL_MS = 300`).
   - Post `'flush'` to `workletNode.port` and await worklet flush acknowledgment (`{ type: 'flushed' }`).
   - Send final audio chunk, and ONLY THEN send `mic_stop` to the server. Ordering is strictly deterministic without `setTimeout` races.
4. **Manual Activity Signaling (Gemini Live Protocol)**:
   - *Reference*: Official Google Gemini Multimodal Live API Documentation (`ai.google.dev/api/multimodal-live` and `ai.google.dev/gemini-api/docs/multimodal-live`).
   - Setup message disables server-side VAD:
     ```json
     {
       "setup": {
         "model": "models/gemini-2.5-flash-native-audio-latest",
         "realtimeInputConfig": {
           "automaticActivityDetection": {
             "disabled": true
           }
         },
         "generationConfig": { "responseModalities": ["AUDIO"], "temperature": 0.1 },
         "systemInstruction": { ... },
         "tools": [ ... ]
       }
     }
     ```
   - On `mic_start`: Send `realtimeInput: { activityStart: {} }`.
   - Streaming audio: Send `realtimeInput: { mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: "<base64>" }] }`.
   - On `mic_stop`: Send `realtimeInput: { activityEnd: {} }`.
   - Never send `clientContent.turnComplete` for manual activity signaling turns; `activityEnd` signals end of user speech.
5. **Non-Blocking UI & Server Utterance Queue**:
   - Counter mic button remains enabled post-release; operator can press again immediately while previous utterance is processing.
   - *Protocol constraint*: Gemini Live throws a fatal 1008 WebSocket error if `activityStart` is sent while a tool call response is pending.
   - *Server queue*: If user begins speaking while a tool call is in-flight, audio chunks are buffered server-side. Once the tool response (`toolResponse`) is returned to Gemini, the server immediately dispatches `activityStart` followed by the buffered audio.
   - Tool executions are serialized in an asynchronous server queue to guarantee strict sequential ordering of bill rows.
6. **Speech Recognition Isolation**:
   - Browser `webkitSpeechRecognition` is disabled by default to prevent audio device contention and capture degradation on Android Chrome.
   - Gated behind debug flag: enabled only if URL query parameter `?debugSpeech=true` or `NEXT_PUBLIC_DEBUG_SPEECH=true`.
7. **Status Bar & Idempotency**:
   - Model text thoughts (`ai_thought`) are hidden from operator UI status bars; preserved in server logs only.
   - `close_bill` is idempotent: calling it on an already-closed bill returns `status: 'ok'` with the existing subtotal without creating duplicate records or error states.
8. **Telemetry & Clipping Diagnostics**:
   - Per-turn logging captures: `press_to_release_ms`, `release_to_tool_call_ms`, `tool_call_to_db_commit_ms`, `total_ms`, along with `audio_ms_sent` and `preroll_ms`.

3.8 Data-model deltas required by this section
Change | Reason
--- | ---
`sessions`: unique `(session_date, customer_number)`; date computed in `Asia/Kolkata` | Token resets at local midnight, not 05:30 IST (UTC midnight)
Drop `sessions.date_token` (redundant with the unique pair) | One truth
Token generated atomically (`max+1` inside a transaction or a per-day counter) | Avoid duplicate tokens on concurrent writes
`sessions.subtotal`: derive via view or trigger, or drop | Tap edits and voice edits must not desync it
`session_items.spoken_quantity_label` (keep) | UI subtext "250g (1 paav)" or "100g = 1 packet"
`items.canonical_name unique`, `item_aliases.alias_text unique` (keep) | Requires upsert/conflict handling in alias auto-learn (§3.9)
`items.net_content numeric(10,3) null`, `items.net_content_unit text null check in ('g', 'ml')` | Pack-size conversion (Deferred to Post-v1 Proposal)
Check constraint `chk_items_net_content` on `items` | Ensures `net_content` and `net_content_unit` are set together (Post-v1)
Resolver returns top-N (2–3) with similarity, not `LIMIT 1` | Ambiguity/margin check
3.9 Resolver and alias-learning rules `[Deferred to Post-v1 Proposal]`
Threshold ≥ 0.3 is a starting value only; tune in the spike against real Hinglish transcripts ("atta" vs "aata" scores poorly on trigrams). Return top 2–3; if `top1 − top2 < margin`, return `ambiguous`.
Use the `%` operator with `pg_trgm.similarity_threshold` if index use ever matters (irrelevant at ≤1000 aliases).
Alias auto-learn from quick-map is deferred to post-v1. In v1, unrecognized items surface an operator warning banner with the spoken phrase.
3.10 Mid-bill price updates — IMPLEMENTED `[Phase 3 / Stage 4 & 13]`
Catalog price update via `update_catalog_price` invokes the atomic RPC `update_item_catalog_price(p_item_id, p_new_price, p_session_id)`:
1. Updates `items.current_price`.
2. Appends an immutable audit record to `price_history`.
3. Reprices non-override line items (`is_price_override = false`) in the current active session (`p_session_id`), recomputing `line_total` and updating `sessions.subtotal`.
4. Preserves explicit negotiated per-line overrides (`is_price_override = true`) and leaves past closed bills unchanged.
3.11 Bill retention policy — IMPLEMENTED `[Phase 5 / Stage 8]`
Customer bills (`sessions`) and line items (`session_items`) are retained indefinitely in PostgreSQL. No automated 2-day rolling cleanup is run for v1. Data archiving/purging policies are deferred until formal accounting/khata requirements are established.
3.12 Open items
#	Item	Blocks
1	Confirm `open_session` / `start_new_bill` tools and unit-mismatch reject behavior	Step 10 (Resolved)
2	Spoken vs. silent confirmation: resolved as silent + earcons	Step 15 (Resolved)
3	Hosting target and access gate	Step 7 (Resolved)
4	Gemini Live spike outcomes (§3.7)	Steps 7–10 (Resolved)

---

## 4. Reconciled Mid-Bill Repricing & Post-V1 Proposals

- **Mid-bill Price Updates (Implemented in Phase 3)**:
  - Catalog rate changes update non-override lines for that item in the currently active open/resumed bill, ensuring the customer is billed at the agreed new rate.
  - Per-line negotiated overrides (`chini 70 me lagao`) are permanently locked to preserve the agreed deal.
  - Past closed bills are strictly immutable.
- **Post-V1 Proposals (Deferred per Phase 5 Operator Decision)**:
  - **Alias Auto-Learning**: Mapping unmapped speech directly to SKUs from the UI is deferred to post-v1; v1 uses `AmbiguityBanner` candidate chips and manual catalog curation.
  - **Automatic Pack-Size Conversion**: Automatic fraction-to-pack conversions (e.g. converting 1kg spoken weight to 1 packet of Tata Salt) are deferred to post-v1; v1 uses explicit variant groups.
