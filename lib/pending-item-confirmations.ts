/**
 * Kirana Voice Billing — Server-Owned Pending Item Confirmation Store
 *
 * Implements Task 3 of Conflict Resolution and Catalog Priority (2026-10-03):
 * - Holds prepared ambiguous line item additions without inserting into session_items.
 * - Generates unique, opaque, server-scoped pending IDs bound to the active session.
 * - Enforces bounded size and TTL expiration (default: 5 minutes).
 * - Enforces atomic one-time consumption (claim) to prevent replay/duplicate insertions.
 * - Cleans up on session switch or explicit dismissal.
 */

import crypto from 'crypto';

export interface PendingCandidate {
  id: string;
  canonical_name: string;
  unit_type: string;
  current_price: number;
  similarity?: number;
}

export interface PendingItemConfirmation {
  pendingId: string;
  originalCallId: string;
  sessionId: string;
  utteranceQuery: string;
  item_name: string;
  quantity_text: string;
  parsedQuantity: number;
  unit_type: string;
  price_override?: number;
  candidates: PendingCandidate[];
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_PENDING_PER_SESSION = 20;

// Global in-memory store for pending confirmations, keyed by pendingId
const gPending = globalThis as unknown as { __kiranaPendingStore?: Map<string, PendingItemConfirmation> };
if (!gPending.__kiranaPendingStore) {
  gPending.__kiranaPendingStore = new Map<string, PendingItemConfirmation>();
}
const PENDING_STORE = gPending.__kiranaPendingStore;

/**
 * Creates and registers a new pending item confirmation.
 */
export function registerPendingConfirmation(params: {
  originalCallId: string;
  sessionId: string;
  utteranceQuery: string;
  item_name: string;
  quantity_text: string;
  parsedQuantity: number;
  unit_type: string;
  price_override?: number;
  candidates: PendingCandidate[];
  ttlMs?: number;
}): PendingItemConfirmation {
  cleanupExpiredPending();

  // Enforce session bound capacity
  const sessionPendingCount = Array.from(PENDING_STORE.values()).filter(
    (p) => p.sessionId === params.sessionId
  ).length;

  if (sessionPendingCount >= MAX_PENDING_PER_SESSION) {
    // Evict oldest entry for this session
    const oldest = Array.from(PENDING_STORE.values())
      .filter((p) => p.sessionId === params.sessionId)
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) {
      PENDING_STORE.delete(oldest.pendingId);
    }
  }

  const pendingId = `pend_${crypto.randomBytes(8).toString('hex')}`;
  const now = Date.now();
  const ttl = params.ttlMs || DEFAULT_TTL_MS;

  const record: PendingItemConfirmation = {
    pendingId,
    originalCallId: params.originalCallId,
    sessionId: params.sessionId,
    utteranceQuery: params.utteranceQuery,
    item_name: params.item_name,
    quantity_text: params.quantity_text,
    parsedQuantity: params.parsedQuantity,
    unit_type: params.unit_type,
    price_override: params.price_override,
    candidates: params.candidates,
    createdAt: now,
    expiresAt: now + ttl,
  };

  PENDING_STORE.set(pendingId, record);
  return record;
}

/**
 * Retrieves a pending confirmation, verifying session binding and TTL.
 */
export function getPendingConfirmation(
  pendingId: string,
  sessionId?: string
): PendingItemConfirmation | null {
  cleanupExpiredPending();
  const record = PENDING_STORE.get(pendingId);
  if (!record) return null;

  if (sessionId && record.sessionId !== sessionId) {
    return null;
  }

  if (Date.now() > record.expiresAt) {
    PENDING_STORE.delete(pendingId);
    return null;
  }

  return record;
}

/**
 * Atomically claims and consumes a pending confirmation for confirmation.
 * Returns null if missing, wrong session, expired, or already claimed.
 */
export function claimPendingConfirmation(
  pendingId: string,
  sessionId: string
): PendingItemConfirmation | null {
  const record = getPendingConfirmation(pendingId, sessionId);
  if (!record) return null;

  PENDING_STORE.delete(pendingId);
  return record;
}

/**
 * Dismisses a pending confirmation without creating any bill line.
 */
export function dismissPendingConfirmation(
  pendingId: string,
  sessionId: string
): boolean {
  const record = getPendingConfirmation(pendingId, sessionId);
  if (!record) return false;

  PENDING_STORE.delete(pendingId);
  return true;
}

/**
 * Clears all pending confirmations for a given session.
 */
export function clearPendingConfirmationsForSession(sessionId: string): number {
  let cleared = 0;
  for (const [id, record] of PENDING_STORE.entries()) {
    if (record.sessionId === sessionId) {
      PENDING_STORE.delete(id);
      cleared++;
    }
  }
  return cleared;
}

/**
 * Cleans up expired pending confirmations.
 */
export function cleanupExpiredPending(): number {
  const now = Date.now();
  let expired = 0;
  for (const [id, record] of PENDING_STORE.entries()) {
    if (now > record.expiresAt) {
      PENDING_STORE.delete(id);
      expired++;
    }
  }
  return expired;
}

/**
 * Resets the entire pending store (strictly for testing).
 */
export function _resetPendingStoreForTest() {
  PENDING_STORE.clear();
}
