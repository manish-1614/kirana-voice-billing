/**
 * Kirana Voice Billing — Catalog Merge Unit Tests
 * 
 * Verifies Task 6:
 * 1. Self-merge is rejected.
 * 2. Missing source or target is rejected.
 * 3. Incompatible selling modes (loose vs fixed) are rejected.
 * 4. Merging does NOT mutate finalized bills.
 * 5. Active open bills have matching lines updated to survivor SKU.
 * 6. Historical finalized bills maintain snapshot references unchanged.
 * 7. Spoken resolution for archived names/aliases redirects to survivor for future bills.
 */

import {
  mergeCatalogItems,
  dispatchToolCall,
  SessionContext,
  resetInMemoryStore,
  IN_MEMORY_SESSIONS,
  IN_MEMORY_SESSION_ITEMS,
} from './tool-dispatcher';
import { resolveItem } from './item-resolver';
import { addDynamicCatalogItem, getAllCatalogItems } from './catalog-data';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

export async function runCatalogMergeTests() {
  console.log('\n--- Running Catalog Merge Safety Tests ---');

  resetInMemoryStore();

  // Setup test items:
  // Item A: "Loose Toor Dal Special" (loose_weight, Rs 165/kg)
  // Item B: "Toor Dal (Arhar)" (item-005, loose_weight, Rs 160/kg)
  // Item C: "Tata Tea" (item-009, fixed_unit, packet)
  const sourceItem = {
    id: `item-merge-source-${Date.now()}`,
    canonical_name: 'Loose Toor Dal Special',
    unit_type: 'kg' as const,
    selling_mode: 'loose_weight' as const,
    current_price: 165,
    category: 'Dals',
    aliases: ['toor dal special', 'loose arhar dal'],
    is_active: true,
  };
  addDynamicCatalogItem(sourceItem);

  const survivorId = 'item-005'; // Toor Dal (Arhar)

  // 1. Reject self-merge
  const selfMerge = await mergeCatalogItems({
    sourceId: survivorId,
    targetId: survivorId,
  });
  assert(selfMerge.status === 'error', 'Self-merge must be rejected');
  console.log('✅ Test 1 Passed: Self-merge rejected fail-closed.');

  // 2. Reject missing source or target
  const missingSource = await mergeCatalogItems({
    sourceId: 'non-existent-sku-xyz',
    targetId: survivorId,
  });
  assert(missingSource.status === 'error', 'Missing source must fail');

  const missingTarget = await mergeCatalogItems({
    sourceId: sourceItem.id,
    targetId: 'non-existent-survivor-123',
  });
  assert(missingTarget.status === 'error', 'Missing target must fail');
  console.log('✅ Test 2 Passed: Missing source and target rejected fail-closed.');

  // 3. Reject incompatible selling modes (loose_weight into fixed_unit)
  const incompatibleMerge = await mergeCatalogItems({
    sourceId: sourceItem.id,
    targetId: 'item-009', // Tata Tea is fixed_unit
  });
  assert(incompatibleMerge.status === 'error', 'Incompatible selling mode merge must fail');
  assert(incompatibleMerge.message.toLowerCase().includes('incompatible'), 'Error must mention incompatibility');
  console.log('✅ Test 3 Passed: Incompatible selling modes rejected fail-closed.');

  // 4. Finalized bill protection: merge must reject modifying finalized sessions
  const finalizedSessionId = `test-finalized-merge-sess-${Date.now()}`;
  IN_MEMORY_SESSIONS.set(finalizedSessionId, {
    sessionId: finalizedSessionId,
    customerNumber: 50,
    sessionDate: '2026-10-30',
    status: 'finalized',
    subtotal: 165,
    createdAt: new Date().toISOString(),
  });
  IN_MEMORY_SESSION_ITEMS.set(finalizedSessionId, [{
    id: 'final-line-1',
    session_id: finalizedSessionId,
    item_id: sourceItem.id,
    quantity: 1,
    unit: 'kg',
    unit_price_used: 165,
    is_price_override: false,
    line_total: 165,
  }]);

  const rejectedFinalizedMerge = await mergeCatalogItems({
    sourceId: sourceItem.id,
    targetId: survivorId,
    activeSessionId: finalizedSessionId,
  });
  assert(rejectedFinalizedMerge.status === 'error', 'Finalized bill mutation in merge must be rejected');
  // Check that the finalized bill row was NOT modified
  const finalItems = IN_MEMORY_SESSION_ITEMS.get(finalizedSessionId)!;
  assert(finalItems[0].item_id === sourceItem.id, 'Finalized bill row must remain unchanged');
  console.log('✅ Test 4 Passed: Finalized bill rows are untouched and reject modification during merge.');

  // 5. Open bill active update: lines with sourceId updated to survivorId
  const openSessionId = `test-open-merge-sess-${Date.now()}`;
  IN_MEMORY_SESSIONS.set(openSessionId, {
    sessionId: openSessionId,
    customerNumber: 51,
    sessionDate: '2026-11-01',
    status: 'open',
    subtotal: 165,
    createdAt: new Date().toISOString(),
  });
  IN_MEMORY_SESSION_ITEMS.set(openSessionId, [{
    id: 'open-line-1',
    session_id: openSessionId,
    item_id: sourceItem.id,
    quantity: 1,
    unit: 'kg',
    unit_price_used: 165,
    is_price_override: false,
    line_total: 165,
  }]);

  const validMerge = await mergeCatalogItems({
    sourceId: sourceItem.id,
    targetId: survivorId,
    activeSessionId: openSessionId,
  });
  assert(validMerge.status === 'ok', 'Valid merge must succeed');
  assert(validMerge.data?.updated_session_rows_count === 1, 'Should update 1 row in open bill');

  const openItems = IN_MEMORY_SESSION_ITEMS.get(openSessionId)!;
  assert(openItems[0].item_id === survivorId, 'Open bill row must be updated to survivor SKU');
  console.log('✅ Test 5 Passed: Active open bill updated to survivor SKU.');

  // 6. Source is archived, not hard-deleted
  const allItems = getAllCatalogItems();
  const archived = allItems.find((i) => i.id === sourceItem.id);
  assert(archived !== undefined, 'Source item still exists in records (not deleted)');
  assert(archived?.is_active === false, 'Source item marked inactive/archived');
  assert(archived?.replaced_by_item_id === survivorId, 'Source points to survivor');
  console.log('✅ Test 6 Passed: Source product archived and linked to survivor without deletion.');

  // 7. Spoken resolution for archived alias resolves to survivor
  const resolveArchived = await resolveItem('loose arhar dal', { forceFallback: true });
  assert(resolveArchived.status === 'ok', 'Spoken query for archived alias must resolve');
  assert(resolveArchived.item?.id === survivorId, 'Archived alias must resolve to survivor SKU');
  console.log('✅ Test 7 Passed: Spoken resolution for archived alias redirects cleanly to survivor SKU.');

  console.log('\n🎉 ALL CATALOG MERGE TESTS PASSED SUCCESSFULLY!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runCatalogMergeTests().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
