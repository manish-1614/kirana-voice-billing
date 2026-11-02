import assert from 'assert';
import {
  registerPendingConfirmation,
  getPendingConfirmation,
  claimPendingConfirmation,
  dismissPendingConfirmation,
  clearPendingConfirmationsForSession,
  _resetPendingStoreForTest,
} from './pending-item-confirmations';

console.log('--- Running Pending Item Confirmations Test Suite ---\n');

function runTests() {
  _resetPendingStoreForTest();

  // Test 1: eachAmbiguityGetsIndependentPendingId
  const reg1 = registerPendingConfirmation({
    originalCallId: 'call-1',
    sessionId: 'session-A',
    utteranceQuery: 'namak',
    item_name: 'namak',
    quantity_text: '1 packet',
    parsedQuantity: 1,
    unit_type: 'packet',
    candidates: [
      { id: 'salt-1', canonical_name: 'Tata Salt 1kg', unit_type: 'packet', current_price: 28 },
      { id: 'salt-2', canonical_name: 'Aashirvaad Salt', unit_type: 'packet', current_price: 25 },
    ],
  });

  const reg2 = registerPendingConfirmation({
    originalCallId: 'call-2',
    sessionId: 'session-A',
    utteranceQuery: 'chawal',
    item_name: 'chawal',
    quantity_text: '5 kilo',
    parsedQuantity: 5,
    unit_type: 'kg',
    candidates: [
      { id: 'rice-1', canonical_name: 'Basmati Rice', unit_type: 'kg', current_price: 90 },
      { id: 'rice-2', canonical_name: 'Sona Masoori', unit_type: 'kg', current_price: 60 },
    ],
  });

  assert(reg1.pendingId.startsWith('pend_'), 'Pending ID should have pend_ prefix');
  assert(reg2.pendingId.startsWith('pend_'), 'Pending ID should have pend_ prefix');
  assert.notStrictEqual(reg1.pendingId, reg2.pendingId, 'Each ambiguous item must have an independent unique pending ID');
  console.log('✅ eachAmbiguityGetsIndependentPendingId: Independent opaque pending IDs created.');

  // Test 2: pendingStateIsSessionScopedAndExpires
  // 2a: Session scoping
  const foundSameSession = getPendingConfirmation(reg1.pendingId, 'session-A');
  assert(foundSameSession !== null, 'Should find pending item for correct session');
  const foundWrongSession = getPendingConfirmation(reg1.pendingId, 'session-B');
  assert(foundWrongSession === null, 'Foreign session cannot access pending confirmation');

  // 2b: Expiration
  const expiringReg = registerPendingConfirmation({
    originalCallId: 'call-exp',
    sessionId: 'session-A',
    utteranceQuery: 'expiring item',
    item_name: 'expiring',
    quantity_text: '1 kg',
    parsedQuantity: 1,
    unit_type: 'kg',
    candidates: [],
    ttlMs: -100, // already expired
  });
  const foundExpired = getPendingConfirmation(expiringReg.pendingId, 'session-A');
  assert(foundExpired === null, 'Expired pending item must return null');
  console.log('✅ pendingStateIsSessionScopedAndExpires: Session scoping and TTL expiration verified.');

  // Test 3: One-time consumption (claim)
  const claimed = claimPendingConfirmation(reg1.pendingId, 'session-A');
  assert(claimed !== null, 'First claim must succeed');
  assert.strictEqual(claimed?.item_name, 'namak');

  const replayClaim = claimPendingConfirmation(reg1.pendingId, 'session-A');
  assert(replayClaim === null, 'Replay claim must fail: cannot claim consumed confirmation twice');
  console.log('✅ oneTimeConsumptionClaim: Atomic one-time consumption prevents replay attacks.');

  // Test 4: Dismissal and session cleanup
  const dismissed = dismissPendingConfirmation(reg2.pendingId, 'session-A');
  assert(dismissed, 'Dismissal should return true');
  const afterDismiss = getPendingConfirmation(reg2.pendingId, 'session-A');
  assert(afterDismiss === null, 'Dismissed item must no longer exist in store');

  // Register 3 items for session-C and clear
  registerPendingConfirmation({
    originalCallId: 'c1',
    sessionId: 'session-C',
    utteranceQuery: 'item 1',
    item_name: 'item 1',
    quantity_text: '1',
    parsedQuantity: 1,
    unit_type: 'piece',
    candidates: [],
  });
  registerPendingConfirmation({
    originalCallId: 'c2',
    sessionId: 'session-C',
    utteranceQuery: 'item 2',
    item_name: 'item 2',
    quantity_text: '1',
    parsedQuantity: 1,
    unit_type: 'piece',
    candidates: [],
  });
  const cleared = clearPendingConfirmationsForSession('session-C');
  assert.strictEqual(cleared, 2, 'Should clear exactly 2 items for session-C');
  console.log('✅ dismissalAndSessionCleanup: Dismissal and session teardown clean up state.\n');

  console.log('🎉 ALL PENDING CONFIRMATIONS TESTS PASSED!\n');
}

runTests();
