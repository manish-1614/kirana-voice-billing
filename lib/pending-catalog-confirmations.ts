/**
 * Kirana Voice Billing — Server-Owned Pending Catalog Confirmation Store (R1.3)
 *
 * Holds voice-initiated catalog writes (register_catalog_item, update_catalog_price)
 * in server memory until the operator explicitly taps Save or Cancel.
 *
 * Invariants:
 * - Nothing is written to the catalog DB or in-memory catalog until claimed & confirmed.
 * - Opaque `catpend_...` IDs are bound to the active session.
 * - 5-minute TTL expiration, bounded capacity per session (20).
 * - Atomic one-time claim prevents replay / duplicate writes.
 * - Cleared on WebSocket disconnect and session switch.
 */

import crypto from 'crypto';
import type { CanonicalCatalogUnit } from './billing/catalog-rate';
import type { SellingMode } from './billing/pricing';

export type PendingCatalogAction = 'register_catalog_item' | 'update_catalog_price';

export interface PendingCatalogConfirmation {
  pendingId: string;
  originalCallId: string;
  sessionId: string;
  action: PendingCatalogAction;
  itemName: string;
  aliasText?: string;
  unitType: CanonicalCatalogUnit;
  rate: number;
  sellingMode: SellingMode;
  packLabel?: string;
  category?: string;
  existingItemId?: string;
  oldPrice?: number;
  displayLabel: string;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_PENDING_PER_SESSION = 20;

const gCatPending = globalThis as unknown as {
  __kiranaPendingCatalogStore?: Map<string, PendingCatalogConfirmation>;
};
if (!gCatPending.__kiranaPendingCatalogStore) {
  gCatPending.__kiranaPendingCatalogStore = new Map<string, PendingCatalogConfirmation>();
}
const PENDING_CATALOG_STORE = gCatPending.__kiranaPendingCatalogStore;

function formatRate(rate: number): string {
  return Number.isInteger(rate) ? String(rate) : rate.toFixed(2).replace(/\.?0+$/, '');
}

export function buildCatalogDisplayLabel(params: {
  action: PendingCatalogAction;
  itemName: string;
  rate: number;
  unitType: CanonicalCatalogUnit;
  packLabel?: string;
  oldPrice?: number;
}): string {
  const rateText = `₹${formatRate(params.rate)}/${params.unitType}`;
  const packSuffix = params.packLabel ? ` (${params.packLabel})` : '';
  if (params.action === 'update_catalog_price' && params.oldPrice !== undefined) {
    return `${params.itemName} — ₹${formatRate(params.oldPrice)} → ${rateText}${packSuffix}`;
  }
  return `${params.itemName} — ${rateText}${packSuffix}`;
}

export function registerPendingCatalogConfirmation(params: {
  originalCallId: string;
  sessionId: string;
  action: PendingCatalogAction;
  itemName: string;
  aliasText?: string;
  unitType: CanonicalCatalogUnit;
  rate: number;
  sellingMode: SellingMode;
  packLabel?: string;
  category?: string;
  existingItemId?: string;
  oldPrice?: number;
  ttlMs?: number;
}): PendingCatalogConfirmation {
  cleanupExpiredPendingCatalog();

  const sessionPendingCount = Array.from(PENDING_CATALOG_STORE.values()).filter(
    (p) => p.sessionId === params.sessionId
  ).length;

  if (sessionPendingCount >= MAX_PENDING_PER_SESSION) {
    const oldest = Array.from(PENDING_CATALOG_STORE.values())
      .filter((p) => p.sessionId === params.sessionId)
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) {
      PENDING_CATALOG_STORE.delete(oldest.pendingId);
    }
  }

  const pendingId = `catpend_${crypto.randomBytes(8).toString('hex')}`;
  const now = Date.now();
  const ttl = params.ttlMs ?? DEFAULT_TTL_MS;

  const displayLabel = buildCatalogDisplayLabel({
    action: params.action,
    itemName: params.itemName,
    rate: params.rate,
    unitType: params.unitType,
    packLabel: params.packLabel,
    oldPrice: params.oldPrice,
  });

  const record: PendingCatalogConfirmation = {
    pendingId,
    originalCallId: params.originalCallId,
    sessionId: params.sessionId,
    action: params.action,
    itemName: params.itemName,
    aliasText: params.aliasText,
    unitType: params.unitType,
    rate: params.rate,
    sellingMode: params.sellingMode,
    packLabel: params.packLabel,
    category: params.category,
    existingItemId: params.existingItemId,
    oldPrice: params.oldPrice,
    displayLabel,
    createdAt: now,
    expiresAt: now + ttl,
  };

  PENDING_CATALOG_STORE.set(pendingId, record);
  return record;
}

export function getPendingCatalogConfirmation(
  pendingId: string,
  sessionId?: string
): PendingCatalogConfirmation | null {
  cleanupExpiredPendingCatalog();
  const record = PENDING_CATALOG_STORE.get(pendingId);
  if (!record) return null;

  if (sessionId && record.sessionId !== sessionId) {
    return null;
  }

  if (Date.now() > record.expiresAt) {
    PENDING_CATALOG_STORE.delete(pendingId);
    return null;
  }

  return record;
}

export function claimPendingCatalogConfirmation(
  pendingId: string,
  sessionId: string
): PendingCatalogConfirmation | null {
  const record = getPendingCatalogConfirmation(pendingId, sessionId);
  if (!record) return null;
  PENDING_CATALOG_STORE.delete(pendingId);
  return record;
}

export function dismissPendingCatalogConfirmation(
  pendingId: string,
  sessionId: string
): boolean {
  const record = getPendingCatalogConfirmation(pendingId, sessionId);
  if (!record) return false;
  PENDING_CATALOG_STORE.delete(pendingId);
  return true;
}

export function clearPendingCatalogConfirmationsForSession(sessionId: string): number {
  let cleared = 0;
  for (const [id, record] of PENDING_CATALOG_STORE.entries()) {
    if (record.sessionId === sessionId) {
      PENDING_CATALOG_STORE.delete(id);
      cleared++;
    }
  }
  return cleared;
}

export function cleanupExpiredPendingCatalog(): number {
  const now = Date.now();
  let expired = 0;
  for (const [id, record] of PENDING_CATALOG_STORE.entries()) {
    if (now > record.expiresAt) {
      PENDING_CATALOG_STORE.delete(id);
      expired++;
    }
  }
  return expired;
}

export function _resetPendingCatalogStoreForTest() {
  PENDING_CATALOG_STORE.clear();
}
