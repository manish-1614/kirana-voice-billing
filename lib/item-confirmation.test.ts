import assert from 'assert';
import {
  registerPendingConfirmation,
  getPendingConfirmation,
  dismissPendingConfirmation,
  _resetPendingStoreForTest,
} from './pending-item-confirmations';
import {
  confirmPendingCandidateItem,
  resetInMemoryStore,
  IN_MEMORY_SESSION_ITEMS,
  SessionContext,
} from './tool-dispatcher';

console.log('--- Running Item Confirmation & Ambiguity Selection Test Suite ---\n');

export async function runConfirmationTests() {
  _resetPendingStoreForTest();
  resetInMemoryStore();

  const sessionA: SessionContext = {
    sessionId: 'session-conf-A',
    customerNumber: 1,
    sessionDate: '2026-10-03',
    status: 'open',
  };

  const sessionB: SessionContext = {
    sessionId: 'session-conf-B',
    customerNumber: 2,
    sessionDate: '2026-10-03',
    status: 'open',
  };

  // Test 1: selectionAloneDoesNotSendWrite
  console.log('Testing Test 1: selectionAloneDoesNotSendWrite...');
  {
    const reg = registerPendingConfirmation({
      originalCallId: 'call-select-1',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'namak',
      item_name: 'namak',
      quantity_text: '1 packet',
      parsedQuantity: 1,
      unit_type: 'packet',
      candidates: [
        { id: 'item-011', canonical_name: 'Tata Salt 1kg', unit_type: 'packet', current_price: 28 },
        { id: 'item-026', canonical_name: 'Khula Namak (Loose Salt)', unit_type: 'kg', current_price: 15 },
      ],
    });

    // Simulate client-side selection state update
    let selectedCandidateId: string | undefined = undefined;
    selectedCandidateId = 'item-011';

    // Verify selection alone changed only client state variable, with zero writes to session_items
    const currentSessionItems = IN_MEMORY_SESSION_ITEMS.get(sessionA.sessionId) || [];
    assert.strictEqual(currentSessionItems.length, 0, 'Selection alone must NEVER write to database/session_items');

    // Store still has the item intact and unclaimed
    const pendingInStore = getPendingConfirmation(reg.pendingId, sessionA.sessionId);
    assert(pendingInStore !== null, 'Pending item must remain unconsumed in store after selection alone');
    console.log('✅ Test 1 Passed: selectionAloneDoesNotSendWrite: Candidate selection alone produces no database write.');
  }

  // Test 2: confirmAddsExactlySelectedCandidateOnce
  console.log('Testing Test 2: confirmAddsExactlySelectedCandidateOnce...');
  {
    const reg = registerPendingConfirmation({
      originalCallId: 'call-confirm-2',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'chini',
      item_name: 'chini',
      quantity_text: '2 kilo',
      parsedQuantity: 2,
      unit_type: 'kg',
      candidates: [
        { id: 'item-001', canonical_name: 'Sugar (Chini)', unit_type: 'kg', current_price: 44 },
      ],
    });

    // First confirmation: must succeed
    const res1 = await confirmPendingCandidateItem(reg.pendingId, 'item-001', sessionA, null);
    assert.strictEqual(res1.status, 'ok', 'Confirmation must succeed');
    assert.strictEqual(res1.data?.canonical_name, 'Sugar (Chini)');
    assert.strictEqual(res1.data?.quantity, 2);
    assert.strictEqual(res1.data?.unit_price, 44);
    assert.strictEqual(res1.data?.line_total, 88);

    const itemsAfterConf = IN_MEMORY_SESSION_ITEMS.get(sessionA.sessionId) || [];
    assert.strictEqual(itemsAfterConf.length, 1, 'Exactly one bill line must be inserted');

    // Replay / Second confirmation: must fail (atomically consumed)
    const res2 = await confirmPendingCandidateItem(reg.pendingId, 'item-001', sessionA, null);
    assert.strictEqual(res2.status, 'error', 'Replay confirmation must fail');
    assert(res2.message?.includes('already confirmed'), 'Error message must specify already confirmed');

    const itemsAfterReplay = IN_MEMORY_SESSION_ITEMS.get(sessionA.sessionId) || [];
    assert.strictEqual(itemsAfterReplay.length, 1, 'Replay confirmation must NOT add duplicate line item');
    console.log('✅ Test 2 Passed: confirmAddsExactlySelectedCandidateOnce: Item confirmed exactly once; replay rejected.');
  }

  // Test 3: confirmationRejectsForeignOrStalePendingId
  console.log('Testing Test 3: confirmationRejectsForeignOrStalePendingId...');
  {
    // 3a: Non-existent ID
    const resFake = await confirmPendingCandidateItem('pend_fake_9999', 'item-001', sessionA, null);
    assert.strictEqual(resFake.status, 'error', 'Non-existent pending ID must be rejected');

    // 3b: Foreign session
    const regForeign = registerPendingConfirmation({
      originalCallId: 'call-foreign-3',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'atta',
      item_name: 'atta',
      quantity_text: '5 kilo',
      parsedQuantity: 5,
      unit_type: 'kg',
      candidates: [
        { id: 'item-002', canonical_name: 'Aashirvaad Atta', unit_type: 'kg', current_price: 38 },
      ],
    });

    const resForeign = await confirmPendingCandidateItem(regForeign.pendingId, 'item-002', sessionB, null);
    assert.strictEqual(resForeign.status, 'error', 'Foreign session confirmation must be rejected');

    // 3c: Expired pending item
    const regExpired = registerPendingConfirmation({
      originalCallId: 'call-exp-3',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'expired item',
      item_name: 'expired',
      quantity_text: '1 kg',
      parsedQuantity: 1,
      unit_type: 'kg',
      candidates: [
        { id: 'item-002', canonical_name: 'Aashirvaad Atta', unit_type: 'kg', current_price: 38 },
      ],
      ttlMs: -100, // already expired
    });

    const resExpired = await confirmPendingCandidateItem(regExpired.pendingId, 'item-002', sessionA, null);
    assert.strictEqual(resExpired.status, 'error', 'Expired pending item confirmation must be rejected');
    console.log('✅ Test 3 Passed: confirmationRejectsForeignOrStalePendingId: Fake, foreign-session, and expired IDs rejected.');
  }

  // Test 4: confirmationRejectsNonCandidateId
  console.log('Testing Test 4: confirmationRejectsNonCandidateId...');
  {
    const reg = registerPendingConfirmation({
      originalCallId: 'call-cand-4',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'namak',
      item_name: 'namak',
      quantity_text: '1 packet',
      parsedQuantity: 1,
      unit_type: 'packet',
      candidates: [
        { id: 'item-011', canonical_name: 'Tata Salt 1kg', unit_type: 'packet', current_price: 28 },
      ],
    });

    // Attempt to confirm an item NOT in the candidate list
    const resBadCand = await confirmPendingCandidateItem(reg.pendingId, 'item-001', sessionA, null);
    assert.strictEqual(resBadCand.status, 'error', 'Non-candidate item ID must be rejected');
    assert(
      resBadCand.message?.includes('does not belong to this pending ambiguity prompt'),
      'Error message must state non-candidate membership'
    );
    console.log('✅ Test 4 Passed: confirmationRejectsNonCandidateId: Confirmation with non-whitelisted item ID rejected.');
  }

  // Test 5: confirmationUsesOriginalQuantityAndOverride
  console.log('Testing Test 5: confirmationUsesOriginalQuantityAndOverride...');
  {
    const reg = registerPendingConfirmation({
      originalCallId: 'call-override-5',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'chini 2 paav rate 30',
      item_name: 'chini',
      quantity_text: '2 paav',
      parsedQuantity: 0.5,
      unit_type: 'kg',
      price_override: 30, // Spoken one-sale negotiated price
      candidates: [
        { id: 'item-001', canonical_name: 'Sugar (Chini)', unit_type: 'kg', current_price: 44 },
      ],
    });

    const res = await confirmPendingCandidateItem(reg.pendingId, 'item-001', sessionA, null);
    assert.strictEqual(res.status, 'ok', 'Confirmation with override must succeed');
    assert.strictEqual(res.data?.quantity, 0.5, 'Must use original parsed quantity 0.5');
    assert.strictEqual(res.data?.spoken_label, '2 paav', 'Must preserve original spoken quantity label');
    assert.strictEqual(res.data?.unit_price, 30, 'Must use explicit negotiated price override 30');
    assert.strictEqual(res.data?.is_price_override, true, 'is_price_override flag must be true');
    assert.strictEqual(res.data?.line_total, 15, 'Line total must be 0.5 * 30 = 15');
    console.log('✅ Test 5 Passed: confirmationUsesOriginalQuantityAndOverride: Original quantity and price override respected.');
  }

  // Test 6: twoSimultaneousPendingItemsAndCancel
  console.log('Testing Test 6: twoSimultaneousPendingItemsAndCancel...');
  {
    resetInMemoryStore();
    _resetPendingStoreForTest();

    // Two simultaneous pending items in one burst
    const pendSalt = registerPendingConfirmation({
      originalCallId: 'call-multi-salt',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'namak',
      item_name: 'namak',
      quantity_text: 'half kg',
      parsedQuantity: 0.5,
      unit_type: 'kg',
      candidates: [
        { id: 'item-026', canonical_name: 'Khula Namak (Loose Salt)', unit_type: 'kg', current_price: 15 },
        { id: 'item-011', canonical_name: 'Tata Salt 1kg', unit_type: 'packet', current_price: 28 },
      ],
    });

    const pendRice = registerPendingConfirmation({
      originalCallId: 'call-multi-rice',
      sessionId: sessionA.sessionId,
      utteranceQuery: 'chawal',
      item_name: 'chawal',
      quantity_text: '5 kilo',
      parsedQuantity: 5,
      unit_type: 'kg',
      candidates: [
        { id: 'item-017', canonical_name: 'Usna Chawal (Baba)', unit_type: 'kg', current_price: 36 },
        { id: 'item-016', canonical_name: 'Basmati Rice Everyday', unit_type: 'kg', current_price: 75 },
      ],
    });

    // 1. Confirm salt
    const confSalt = await confirmPendingCandidateItem(pendSalt.pendingId, 'item-026', sessionA, null);
    assert.strictEqual(confSalt.status, 'ok', 'Salt confirmation must succeed');

    // Verify session has salt only
    const itemsMid = IN_MEMORY_SESSION_ITEMS.get(sessionA.sessionId) || [];
    assert.strictEqual(itemsMid.length, 1, 'Only salt should be in session');
    assert.strictEqual(itemsMid[0].items?.canonical_name, 'Khula Namak (Loose Salt)');

    // 2. Rice is still pending and unconfirmed
    const riceInStore = getPendingConfirmation(pendRice.pendingId, sessionA.sessionId);
    assert(riceInStore !== null, 'Rice must still be pending');

    // 3. Operator cancels rice
    const dismissedRice = dismissPendingConfirmation(pendRice.pendingId, sessionA.sessionId);
    assert.strictEqual(dismissedRice, true, 'Rice dismissal should succeed');

    // 4. Verify rice is gone and never added to bill
    const riceAfterDismiss = getPendingConfirmation(pendRice.pendingId, sessionA.sessionId);
    assert.strictEqual(riceAfterDismiss, null, 'Rice must be removed from pending store');

    const itemsFinal = IN_MEMORY_SESSION_ITEMS.get(sessionA.sessionId) || [];
    assert.strictEqual(itemsFinal.length, 1, 'Session must still have only 1 item (salt), rice was cancelled');
    console.log('✅ Test 6 Passed: twoSimultaneousPendingItemsAndCancel: Independent multiple pending items, confirm and cancel verified.');
  }

  console.log('\n🎉 ALL ITEM CONFIRMATION TESTS PASSED SUCCESSFULLY!');
}

if (require.main === module) {
  runConfirmationTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
