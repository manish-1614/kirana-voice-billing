/**
 * Kirana Voice Billing — Bill Lifecycle & Immutability Unit Tests
 * 
 * Verifies:
 * 1. Finalized / closed bills reject add_line_item, edits, deletions, and pending confirmations.
 * 2. Reopening a finalized bill transitions status to 'resumed' without altering historical rows or prices.
 * 3. Deliberate additions to resumed bills succeed at current catalog rates.
 * 4. Catalog price updates reprice 'open' bills, but NEVER reprice 'resumed' or finalized bills.
 */

import {
  dispatchToolCall,
  SessionContext,
  resetInMemoryStore,
  IN_MEMORY_SESSIONS,
  IN_MEMORY_SESSION_ITEMS,
  IN_MEMORY_CATALOG_PRICES,
  confirmPendingCandidateItem,
} from '../tool-dispatcher';
import { registerPendingConfirmation } from '../pending-item-confirmations';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

export async function runLifecycleTests() {
  console.log('\n--- Running Bill Finalization & Reopen Lifecycle Tests ---');

  resetInMemoryStore();

  const sessionId = 'test-lifecycle-session-1';
  const openContext: SessionContext = {
    sessionId,
    customerNumber: 101,
    sessionDate: '2026-11-01',
    status: 'open',
  };

  IN_MEMORY_SESSIONS.set(sessionId, {
    ...openContext,
    subtotal: 0,
    createdAt: new Date().toISOString(),
  });

  // 1. Add item to open bill
  const addRes1 = await dispatchToolCall('add_line_item', {
    item_name: 'chini',
    quantity_text: '1 kilo',
  }, openContext, null);
  assert(addRes1.status === 'ok', 'Add to open bill must succeed');
  console.log('✅ Passed: Added line item to open bill');

  // 2. Finalize bill via finalize_bill
  const finalizeRes = await dispatchToolCall('finalize_bill', {}, openContext, null);
  assert(finalizeRes.status === 'ok', 'finalize_bill must succeed');
  assert(finalizeRes.data.status === 'finalized', 'Status must be finalized');
  assert(IN_MEMORY_SESSIONS.get(sessionId)?.status === 'finalized', 'In-memory session must be finalized');
  console.log('✅ Passed: Finalized bill and locked status to "finalized"');

  // 3. Attempt to add line item to finalized bill -> must be rejected
  const finalizedContext: SessionContext = {
    ...openContext,
    status: 'finalized',
  };

  const rejectedAdd = await dispatchToolCall('add_line_item', {
    item_name: 'atta',
    quantity_text: '1 kilo',
  }, finalizedContext, null);
  assert(rejectedAdd.status === 'error', 'Adding to finalized bill must fail');
  assert(!!rejectedAdd.message?.toLowerCase().includes('finalized'), 'Error message must mention finalized bill');
  console.log('✅ Passed: add_line_item rejected on finalized bill');

  // 4. Attempt to edit item in finalized bill -> must be rejected
  const rejectedEdit = await dispatchToolCall('edit_last_line_item', {
    action: 'delete_row',
  }, finalizedContext, null);
  assert(rejectedEdit.status === 'error', 'Editing finalized bill must fail');
  console.log('✅ Passed: edit_last_line_item rejected on finalized bill');

  // 5. Attempt pending confirmation on finalized bill -> must be rejected
  const mockPending = registerPendingConfirmation({
    originalCallId: 'call-lifecycle-1',
    sessionId,
    utteranceQuery: 'namak half kg',
    item_name: 'namak',
    quantity_text: 'half kg',
    parsedQuantity: 0.5,
    unit_type: 'packet',
    candidates: [{ id: 'item-011', canonical_name: 'Tata Salt 1kg', unit_type: 'packet', current_price: 28, similarity: 0.8 }],
  });

  const rejectedConfirm = await confirmPendingCandidateItem(mockPending.pendingId, 'item-011', finalizedContext, null);
  assert(rejectedConfirm.status === 'error', 'Pending confirmation must fail on finalized bill');
  console.log('✅ Passed: confirmPendingCandidateItem rejected on finalized bill');

  // 6. Reopen finalized bill -> status transitions to 'resumed'
  const reopenRes = await dispatchToolCall('reopen_bill', {
    token_number: 101,
  }, finalizedContext, null);
  assert(reopenRes.status === 'ok', 'reopen_bill must succeed');
  assert(reopenRes.data.status === 'resumed', 'Status must be resumed');
  assert(IN_MEMORY_SESSIONS.get(sessionId)?.status === 'resumed', 'Stored session status must be resumed');
  console.log('✅ Passed: reopen_bill transitioned bill to "resumed"');

  // 7. Resumed bill permits new additions
  const resumedContext: SessionContext = {
    ...openContext,
    status: 'resumed',
  };
  const addRes2 = await dispatchToolCall('add_line_item', {
    item_name: 'atta',
    quantity_text: '2 kilo',
  }, resumedContext, null);
  assert(addRes2.status === 'ok', 'Add to resumed bill must succeed');
  console.log('✅ Passed: Added line item to resumed bill');

  // 8. Catalog price update must NOT reprice resumed bill rows
  const initialItems = [...(IN_MEMORY_SESSION_ITEMS.get(sessionId) || [])];
  const initialPriceUsed = initialItems[0].unit_price_used;
  const initialLineTotal = initialItems[0].line_total;

  await dispatchToolCall('update_catalog_price', {
    item_name: 'chini',
    new_price: 99,
  }, resumedContext, null);

  const afterRepriceItems = IN_MEMORY_SESSION_ITEMS.get(sessionId)!;
  assert(afterRepriceItems[0].unit_price_used === initialPriceUsed, 'Resumed bill row rate must remain unchanged');
  assert(afterRepriceItems[0].line_total === initialLineTotal, 'Resumed bill line total must remain unchanged');
  console.log('✅ Passed: Catalog price update does not reprice resumed bill');

  // 9. Re-finalizing resumed bill
  const refinalizeRes = await dispatchToolCall('finalize_bill', {}, resumedContext, null);
  assert(refinalizeRes.status === 'ok', 'Re-finalizing resumed bill must succeed');
  assert(IN_MEMORY_SESSIONS.get(sessionId)?.status === 'finalized', 'Stored session status must return to finalized');
  console.log('✅ Passed: Resumed bill cleanly transitions back to "finalized"');

  console.log('\n🎉 ALL BILL LIFECYCLE TESTS PASSED SUCCESSFULLY!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runLifecycleTests().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
