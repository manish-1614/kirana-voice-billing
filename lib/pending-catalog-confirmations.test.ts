/**
 * Unit tests for pending voice catalog confirmations (R1.3)
 * Verifies: nothing written before confirm; confirm writes once; expiry/cancel/reconnect write nothing.
 */

import assert from 'node:assert/strict';
import {
  registerPendingCatalogConfirmation,
  getPendingCatalogConfirmation,
  dismissPendingCatalogConfirmation,
  clearPendingCatalogConfirmationsForSession,
  _resetPendingCatalogStoreForTest,
} from './pending-catalog-confirmations';
import {
  resetInMemoryStore,
  confirmPendingCatalogItem,
  IN_MEMORY_CATALOG_PRICES,
  SessionContext,
} from './tool-dispatcher';
import { getAllCatalogItems } from './catalog-data';
import { clientSupportsCatalogConfirm } from './protocol';

async function runTests() {
  resetInMemoryStore();
  _resetPendingCatalogStoreForTest();

  const session: SessionContext = {
    sessionId: 'cat-sess-1',
    customerNumber: 1,
    sessionDate: '2026-12-24',
    status: 'open',
  };

  // 1. Nothing written before confirm
  const pending = registerPendingCatalogConfirmation({
    originalCallId: 'c1',
    sessionId: session.sessionId,
    action: 'register_catalog_item',
    itemName: 'Gota Sarso',
    aliasText: 'gota sarso',
    unitType: 'kg',
    rate: 100,
    sellingMode: 'loose_weight',
    packLabel: '₹25 per 250g',
  });
  assert.equal(pending.displayLabel, 'Gota Sarso — ₹100/kg (₹25 per 250g)');
  assert.equal(
    getAllCatalogItems().some((i) => i.canonical_name === 'Gota Sarso'),
    false,
    'Item must NOT exist in catalog before Save'
  );

  // 2. Confirm writes once; replay fails
  const confirm1 = await confirmPendingCatalogItem(pending.pendingId, session, null);
  assert.equal(confirm1.status, 'ok');
  assert.equal(confirm1.data?.current_price, 100);
  assert.equal(
    getAllCatalogItems().some((i) => i.canonical_name === 'Gota Sarso'),
    true,
    'Item must exist in catalog after Save'
  );

  const confirm2 = await confirmPendingCatalogItem(pending.pendingId, session, null);
  assert.equal(confirm2.status, 'error', 'Second confirm (replay) must fail');

  // 3. Cancel/dismiss writes nothing
  const pendingCancel = registerPendingCatalogConfirmation({
    originalCallId: 'c2',
    sessionId: session.sessionId,
    action: 'update_catalog_price',
    itemName: 'Sugar (Chini)',
    unitType: 'kg',
    rate: 99,
    sellingMode: 'loose_weight',
    oldPrice: 44,
  });
  assert.equal(pendingCancel.displayLabel, 'Sugar (Chini) — ₹44 → ₹99/kg');
  assert.equal(dismissPendingCatalogConfirmation(pendingCancel.pendingId, session.sessionId), true);
  assert.equal(getPendingCatalogConfirmation(pendingCancel.pendingId, session.sessionId), null);
  const afterCancel = await confirmPendingCatalogItem(pendingCancel.pendingId, session, null);
  assert.equal(afterCancel.status, 'error');
  assert.equal(IN_MEMORY_CATALOG_PRICES.size, 0, 'Cancel must not mutate catalog prices');

  // 4. Expiry writes nothing
  const pendingExpired = registerPendingCatalogConfirmation({
    originalCallId: 'c3',
    sessionId: session.sessionId,
    action: 'register_catalog_item',
    itemName: 'Expired Item',
    unitType: 'packet',
    rate: 10,
    sellingMode: 'fixed_unit',
    ttlMs: -1,
  });
  const afterExpiry = await confirmPendingCatalogItem(pendingExpired.pendingId, session, null);
  assert.equal(afterExpiry.status, 'error');
  assert.equal(getAllCatalogItems().some((i) => i.canonical_name === 'Expired Item'), false);

  // 5. Reconnect / session clear drops pending cards
  registerPendingCatalogConfirmation({
    originalCallId: 'c4',
    sessionId: session.sessionId,
    action: 'register_catalog_item',
    itemName: 'Cleared Item',
    unitType: 'packet',
    rate: 20,
    sellingMode: 'fixed_unit',
  });
  assert.equal(clearPendingCatalogConfirmationsForSession(session.sessionId), 1);

  // 6. Wrong session cannot claim another session's pending card
  const pendingOther = registerPendingCatalogConfirmation({
    originalCallId: 'c5',
    sessionId: 'other-session',
    action: 'register_catalog_item',
    itemName: 'Other Item',
    unitType: 'packet',
    rate: 15,
    sellingMode: 'fixed_unit',
  });
  const wrongSessionRes = await confirmPendingCatalogItem(pendingOther.pendingId, session, null);
  assert.equal(wrongSessionRes.status, 'error');

  // 7. Capability check
  assert.equal(clientSupportsCatalogConfirm({}, {}), false);
  assert.equal(clientSupportsCatalogConfirm({ 'x-client': 'android/0.1.0(1); proto=1' }, {}), false);
  assert.equal(clientSupportsCatalogConfirm({ 'x-client': 'android/0.1.0(1); proto=1; caps=catalog_confirm' }, {}), true);
  assert.equal(clientSupportsCatalogConfirm({ 'x-client': 'android/0.2.0(2); proto=2' }, {}), true);
  assert.equal(clientSupportsCatalogConfirm({}, { caps: 'catalog_confirm' }), true);

  console.log('✅ All 7 pending-catalog-confirmations tests passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
