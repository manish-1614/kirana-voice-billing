# Kirana Voice Billing — client/server protocol (v1)

This is the contract between the server (`server.ts`, Cloud Run) and its clients: the Next.js web UI and the native Android app. It describes **protocol version 1 exactly as implemented**.

Machine-readable samples: [`contracts/ws/v1/client/*.json`](../contracts/ws/v1/client) and [`contracts/ws/v1/server/*.json`](../contracts/ws/v1/server), one file per message type. They are checked by `pnpm test:protocol` (`lib/testing/protocol-contract.test.ts`), which runs the real server code and Gemini bridge and fails if a message uses a key the fixture does not document. Constants and the `connection_ack` builder live in `lib/protocol.ts`.

## 1. Compatibility rules (read first)

Sideloaded Android APKs cannot be force-updated, so old clients will keep talking to new servers.

- Within one `protocolVersion`, changes are **additive only**. Never remove or rename a field or a message type. Never change a field's type or meaning.
- Clients must ignore unknown message types and unknown fields (Kotlin: `ignoreUnknownKeys = true`, plus an `Unknown` fallback in the sealed `ServerMessage`).
- `tool_result.data` is free-form per tool; treat it as an opaque JSON object.
- Any contract change must update this file and `contracts/` in the same commit.
- `connection_ack` reports `protocolVersion`, `serverVersion` and `minAndroidVersionCode`. If the installed app's `versionCode` is lower than `minAndroidVersionCode`, show an "Update required" banner but keep manual entry working.

## 2. Authentication

One shared 4-digit `SHOP_PIN` (no user accounts).

| Transport | How to send the PIN |
|---|---|
| REST `/api/*` | `x-shop-pin: <pin>` header (every endpoint except `GET /api/health`) |
| WebSocket `/ws/live` | `x-shop-pin` header on the upgrade request (native clients), or `?pin=<pin>` query (browser) |

If both are present the header wins. The server compares in constant time and rate-limits failures: **10 failed attempts per 5 minutes per client address, then HTTP 429** (`Retry-After: 300`). A blocked client gets 429 even with the correct PIN until the window passes. A successful login clears the client's failure count.

| Result | REST | WebSocket upgrade |
|---|---|---|
| Wrong/missing PIN | `401 {"error":"Unauthorized: Invalid Shop PIN"}` | `HTTP/1.1 401`, socket closed |
| Rate limited | `429 {"error":"Too many failed attempts. Try again later."}` | `HTTP/1.1 429`, socket closed |

Prefer the header: query strings appear in Cloud Run request logs.

Optional client identification header on every request: `X-Client: android/<versionName>(<versionCode>); proto=<n>; caps=catalog_confirm`. Browser clients pass `?caps=catalog_confirm` on `/ws/live` to advertise Save/Cancel card support. Clients without `catalog_confirm` (or `proto >= 2`) receive an error instead of a silent write on voice catalogue mutations.

## 3. WebSocket `/ws/live`

URL: `ws(s)://<host>/ws/live?sessionId=<optional bill id>[&pin=<pin>]`

- `sessionId` binds the connection to an existing bill. If it is omitted, or does not exist, the server **creates or reuses the latest open bill** and tells the client which one in `connection_ack.session`. (Protocol v2 will stop connect from creating a bill; v1 keeps this behaviour.)
- Cloud Run cuts every WebSocket after **60 minutes** (`--timeout=3600`). Clients must reconnect silently and re-bind with `sessionId`.
- Pending ambiguity prompts live in server memory and are **cleared when the socket closes**. Clients must clear their ambiguity UI on reconnect.
- Send a `ping` every ~20 s; the server answers `pong`.
- If `GEMINI_API_KEY` is not configured, there is no voice bridge: audio is ignored, `connection_ack.geminiConfigured` is `false`, and `mic_stop` returns an error `tool_result`. Typed/REST billing still works.

### 3.1 Audio

Client → server **binary frames**: raw PCM, **16 kHz, 16-bit signed little-endian, mono**. The clients send 100 ms chunks (3200 bytes). There is no header and no model audio comes back.

Hold-to-talk sequence: `mic_start` → pre-roll audio (last ~300 ms captured before the press) → live audio chunks → ~300 ms release tail → `mic_stop {audioMsSent, prerollMs}`. Frames and JSON must be sent in order on the same socket.

### 3.2 Client → server messages

| `type` | Fields | Effect |
|---|---|---|
| `ping` | — | Server replies `pong`. |
| `mic_start` | — | Marks the start of a spoken turn (Gemini `activityStart`). |
| `mic_stop` | `audioMsSent?`, `prerollMs?` | Ends the turn; the server logs the numbers and Gemini processes the speech. |
| `mic_cancel` | — | Discards the current turn. |
| `user_text` | `text` | Sends text to Gemini as if spoken (needs the voice bridge). |
| `start_new_bill` | — | Creates a new bill and binds this socket to it. Replies `session_updated`. |
| `switch_session` | `sessionId` | Binds this socket to an existing bill. Replies `session_updated`, or `error{code:"SESSION_NOT_FOUND"}` and the binding is unchanged. |
| `confirm_pending_item` | `pendingId`, `selectedCandidateId` | Confirms one candidate of an ambiguous item. Replies `confirmation_result` (+ `tool_result` on success). |
| `dismiss_pending_item` | `pendingId` | Drops the pending ambiguity. Replies `pending_dismissed`. |
| `confirm_pending_catalog` | `pendingId` | Saves a parked voice catalogue registration or price change (R1.3). Replies `catalog_confirmation_result` (+ `tool_result` + `catalog_changed` on success). |
| `dismiss_pending_catalog` | `pendingId` | Cancels a parked voice catalogue write without modifying the catalogue. Replies `pending_dismissed`. |
| `finalize_bill` | — | Deterministically finalizes the bound bill (no Gemini). Replies `tool_result` (+ `session_updated`). |
| `reopen_bill` | `tokenNumber` | Reopens a finalized bill by its token. Replies `tool_result` (+ `session_updated`). |

Unknown client message types are logged and ignored.

### 3.3 Server → client messages

| `type` | Key fields | When |
|---|---|---|
| `connection_ack` | `message`, `session`, `geminiConfigured`, `timestamp`, `protocolVersion`, `serverVersion`, `minAndroidVersionCode` | Once, right after connect. |
| `gemini_ready` | `status`, `model`, `session` | Gemini Live setup finished. |
| `status_change` | `status`: `listening` \| `processing` \| `ready` \| `idle` | Voice turn progress. |
| `voice_detected` | `tool`, `detectedSpeech`, `args` | A tool call was recognized from speech, before it runs. |
| `tool_result` | `tool`, `status`, `earcon`, `message`, `data`, `detectedSpeech`, `args`, `session`, `latency{geminiLiveMs,dbCommitMs,totalMs}`, `telemetry{audioMsSent,prerollMs}` | Outcome of a tool call. Some paths send only `status`, `message`, `earcon` (and `tool`, `data`, `session`). |
| `item_confirmation_required` | `pendingId`, `originalCallId`, `utteranceQuery`, `itemName`, `quantityDisplay`, `candidates[]`, `session` | An item was ambiguous and was **not** added. |
| `catalog_confirmation_required` | `pendingId`, `originalCallId`, `action`, `itemName`, `rate`, `unitType`, `sellingMode`, `packLabel?`, `oldPrice?`, `displayLabel`, `session` | A voice catalogue write was parked and **not** saved yet. Expires after 5 minutes or on reconnect/switch. |
| `catalog_confirmation_result` | `status`, `pendingId`, `action?`, `message`, `data?` | Result of `confirm_pending_catalog`. |
| `confirmation_result` | `status`, `pendingId`, `message`, `data` | Result of `confirm_pending_item`. |
| `pending_dismissed` | `pendingId` | Result of `dismiss_pending_item`. |
| `session_updated` | `session`, `message?` | The bound bill changed (new bill, switch, finalize, reopen, customer name). Sent only to sockets bound to that bill (plus the requester). |
| `bill_items_changed` | `sessionId` | Lines changed. **Client must re-fetch `GET /api/session-items?sessionId=`.** |
| `catalog_changed` | `etag?` | Catalog changed (price update, registration, merge). **Client re-fetches `GET /api/catalog/export` with `If-None-Match`.** |
| `error` | `code?`, `message`, `sessionId?` | See §3.5. |
| `pong` | — | Reply to `ping`. |

`session` objects have this shape: `{ sessionId, customerNumber, sessionDate, status, customerName? }` where `status` is `open` \| `closed` \| `resumed` \| `finalized`, and `customerNumber` is the daily token.

`item_confirmation_required.candidates[]`: `{ id, canonical_name, unit_type, current_price, similarity }`. `id` is what `confirm_pending_item.selectedCandidateId` must carry. A pending item expires after **5 minutes**.

`tool_result.status` is one of `ok`, `not_found`, `ambiguous`, `unit_mismatch`, `no_active_session`, `error`, or `no_tool_call` (speech with no recognized item).

`tool_result.earcon` is one of `chime`, `warning`, `start`, `stop`; the client plays the matching local sound.

`tool_result.tool` is the tool name (`add_line_item`, `edit_last_line_item`, `register_catalog_item`, `update_catalog_price`, `close_bill`, `finalize_bill`, `reopen_bill`, `start_new_bill`, `open_session`), or `none` / `batch` for turn-level outcomes.

### 3.4 Targeting

`bill_items_changed` and `session_updated` go to every open socket bound to the affected bill, and `start_new_bill` / `switch_session` replies also reach the requesting socket. Sockets bound to other bills are not disturbed.

### 3.5 Error codes

| `code` | Meaning |
|---|---|
| `SESSION_NOT_FOUND` | `switch_session` named an unknown bill. Binding unchanged. Carries `sessionId`. |
| `DB_CONNECTION_FAILED` | The server could not initialize the session at connect time. Every later message gets an error `tool_result`. |
| `VOICE_RECONNECTING` | Gemini Live is rotating/reconnecting (e.g., after `goAway`). Retry speech shortly. |
| *(no code)* | Gemini connection errors are sent as `error{message}`. |

## 4. REST `/api/*`

All endpoints need the `x-shop-pin` header except `GET /api/health`. Errors are `{ "error": "<message>" }` with a matching HTTP status. JSON in, JSON out.

| Endpoint | Request | Success response |
|---|---|---|
| `GET /api/health` | — | `200 {status:"healthy", uptime, timestamp}` (no PIN) |
| `GET /api/session-items?sessionId=` | `sessionId` required (400 if missing) | `{items:[...]}`. **Two shapes, see below.** |
| `POST /api/session-items` | `{sessionId, itemName, quantityText}` | `{success:true, item}`. `422` for `unit_mismatch`, `400` for other add failures. |
| `PATCH /api/session-items` | `{id, quantityText?, priceOverride?, itemId?}` | `{item}`. `403` on a finalized bill, `404` unknown line/variant, `400` bad quantity. |
| `DELETE /api/session-items?id=` | `id` required | `{success:true, id}`. `403` on a finalized bill. |
| `GET /api/sessions` | `search`, `date`, `startDate`, `endDate`, `token`, `status`, `cursor`, `limit` (1–50, default 20) | `{sessions:[{id, customer_number, session_date, status, customer_name, subtotal, created_at, closed_at}], nextCursor, hasMore}` |
| `POST /api/sessions` | `{action, ...}` with `action` one of `create` (default), `get_active`, `update_customer_name`, `finalize`, `reopen` | `create`/`get_active`: `{session}`. `update_customer_name{sessionId, customerName}`: `{success, sessionId, customerName}` (`403` if finalized). `finalize{sessionId}` and `reopen`: the dispatcher result (`status`, `message`, `data`). |
| `GET /api/catalog/suggestions?q=` | `q` | `{suggestions:[...]}` (max 5; empty list when `q` is empty) |
| `POST /api/catalog/register-and-add` | `{sessionId, canonicalName, aliasText?, sellingMode?, unitType?, price, quantity, spokenQuantityLabel?, category?}` | Dispatcher result. `400` on a missing field or failure. |
| `POST /api/catalog/merge` | `{sourceId, targetId, sessionId?}` | Dispatcher result. `400` for a missing id or merging an item into itself. **Web-only; Android does not call it.** |
| `GET /api/catalog/export` | Optional `If-None-Match` header | `{items, aliases, variantGroups, variantGroupAliases}` with SHA-256 `ETag`; `304 Not Modified` when unchanged. |
| `GET /api/sync/bills?from=YYYY-MM-DD&to=` | `from` required, `to` defaults to `from` | `{sessions:[{..., lines:[...]}], from, to}`. |

### 4.1 `GET /api/session-items` line shapes

The line shape depends on whether the server has Supabase configured. Clients must accept both (samples: [`contracts/rest/v1/session-items.db.json`](../contracts/rest/v1/session-items.db.json) and [`session-items.memory.json`](../contracts/rest/v1/session-items.memory.json)).

| Field | Database (production) | In-memory (no Supabase) |
|---|---|---|
| line id | `id` | `id` |
| item name | `items.canonical_name` | `canonical_name` |
| unit price | `unit_price_used` | `unit_price` |
| quantity, unit, label | `quantity`, `unit`, `spoken_quantity_label` | same |
| total, override flag | `line_total`, `is_price_override` | same |
| variant info | `items.variant_group_id`, `items.variant_group_name`, `items.available_variants[]` | top-level `variant_group_id`, `variant_group_name`, `available_variants[]` |
| extra | `session_id`, `item_id`, `created_at`, `items.{id, unit_type, current_price}` | — |

Numeric columns may arrive as JSON numbers or numeric strings; parse leniently.

After any mutation, the server broadcasts `bill_items_changed` / `session_updated` over the WebSocket, so other clients refresh.

## 5. Not in v1

These arrive in later protocol versions and are **not available** today: `POST /api/sync` and the `?v=2` WebSocket handshake (no bill created on connect). They will be added to this document, with fixtures in `contracts/ws/v2/`, by their own tasks.
