import assert from 'assert';
import { planToolCallBatch, classifyToolCall, RawToolCall } from './tool-call-batch';

console.log('--- Running Tool Call Batch Planner Test Suite ---\n');

function runTests() {
  // Test 1: plansCatalogMutationsBeforeBillAdds
  // Emitted order: add_line_item (call-1), update_catalog_price (call-2), add_line_item (call-3), register_catalog_item (call-4)
  // Expected plan: call-2 (update), call-4 (register), call-1 (add), call-3 (add)
  const mixedCalls: RawToolCall[] = [
    { id: 'call-1', name: 'add_line_item', args: { item_name: 'chini', quantity_text: '1 kilo' } },
    { id: 'call-2', name: 'update_catalog_price', args: { item_name: 'chini', new_price: 50 } },
    { id: 'call-3', name: 'add_line_item', args: { item_name: 'aata', quantity_text: '2 kilo' } },
    { id: 'call-4', name: 'register_catalog_item', args: { item_name: 'masoor dal', price_text: '90' } },
  ];

  const plan1 = planToolCallBatch(mixedCalls);
  assert(plan1.isValid, 'Plan should be valid');
  assert.strictEqual(plan1.plannedCalls.length, 4, 'Should contain all 4 calls');
  assert.strictEqual(plan1.plannedCalls[0].id, 'call-2', 'First call should be catalog update (call-2)');
  assert.strictEqual(plan1.plannedCalls[1].id, 'call-4', 'Second call should be catalog register (call-4)');
  assert.strictEqual(plan1.plannedCalls[2].id, 'call-1', 'Third call should be first bill add (call-1)');
  assert.strictEqual(plan1.plannedCalls[3].id, 'call-3', 'Fourth call should be second bill add (call-3)');
  console.log('✅ plansCatalogMutationsBeforeBillAdds: Catalog actions prioritized before bill additions.');

  // Test 2: preservesOrderWithinPriorityGroups
  // Two catalog updates, three bill adds in interleaved order
  const interleavedCalls: RawToolCall[] = [
    { id: 'c-add-1', name: 'add_line_item', args: { item_name: 'rice' } },
    { id: 'c-cat-1', name: 'update_catalog_price', args: { item_name: 'rice', new_price: 60 } },
    { id: 'c-add-2', name: 'add_line_item', args: { item_name: 'salt' } },
    { id: 'c-cat-2', name: 'register_catalog_item', args: { item_name: 'poha', price_text: '40' } },
    { id: 'c-add-3', name: 'add_line_item', args: { item_name: 'oil' } },
  ];

  const plan2 = planToolCallBatch(interleavedCalls);
  assert(plan2.isValid);
  // Catalog actions: c-cat-1 then c-cat-2
  assert.strictEqual(plan2.plannedCalls[0].id, 'c-cat-1');
  assert.strictEqual(plan2.plannedCalls[1].id, 'c-cat-2');
  // Bill adds: c-add-1 then c-add-2 then c-add-3
  assert.strictEqual(plan2.plannedCalls[2].id, 'c-add-1');
  assert.strictEqual(plan2.plannedCalls[3].id, 'c-add-2');
  assert.strictEqual(plan2.plannedCalls[4].id, 'c-add-3');
  console.log('✅ preservesOrderWithinPriorityGroups: Relative order within priority groups strictly preserved.');

  // Test 3: preservesEveryCallIdExactlyOnce
  const generatedCalls: RawToolCall[] = [
    { id: 'id-alpha', name: 'add_line_item', args: {} },
    { id: 'id-beta', name: 'update_catalog_price', args: {} },
    { id: 'id-gamma', name: 'edit_last_line_item', args: {} },
    { id: 'id-delta', name: 'register_catalog_item', args: {} },
  ];

  const plan3 = planToolCallBatch(generatedCalls);
  const plannedIds = plan3.plannedCalls.map((c) => c.id);
  assert.strictEqual(plannedIds.length, 4);
  for (const call of generatedCalls) {
    assert(plannedIds.includes(call.id), `Planned calls must contain original ID ${call.id}`);
    assert.strictEqual(
      plannedIds.filter((id) => id === call.id).length,
      1,
      `ID ${call.id} must appear exactly once`
    );
  }
  console.log('✅ preservesEveryCallIdExactlyOnce: Every original call ID preserved exactly once.');

  // Test 4: reportsUnsupportedMixedControlBatch
  // 4a: close_bill preceding add_line_item
  const unsafeBatch1: RawToolCall[] = [
    { id: 'close-1', name: 'close_bill', args: {} },
    { id: 'add-1', name: 'add_line_item', args: { item_name: 'sugar' } },
  ];
  const plan4a = planToolCallBatch(unsafeBatch1);
  assert(!plan4a.isValid, 'close_bill before add_line_item must be rejected');
  assert(plan4a.incompatibleReason?.includes('close_bill'), 'Reason should cite close_bill preceding additions');

  // 4b: start_new_bill after add_line_item
  const unsafeBatch2: RawToolCall[] = [
    { id: 'add-2', name: 'add_line_item', args: { item_name: 'sugar' } },
    { id: 'start-1', name: 'start_new_bill', args: {} },
  ];
  const plan4b = planToolCallBatch(unsafeBatch2);
  assert(!plan4b.isValid, 'start_new_bill after add_line_item must be rejected');
  assert(plan4b.incompatibleReason?.includes('start_new_bill'), 'Reason should cite start_new_bill ambiguity');

  // 4c: Multiple conflicting session lifecycle controls
  const unsafeBatch3: RawToolCall[] = [
    { id: 'start-2', name: 'start_new_bill', args: {} },
    { id: 'close-2', name: 'close_bill', args: {} },
  ];
  const plan4c = planToolCallBatch(unsafeBatch3);
  assert(!plan4c.isValid, 'Multiple lifecycle controls in one utterance must be rejected');
  assert(plan4c.incompatibleReason?.includes('Multiple session lifecycle actions'), 'Reason should cite multiple lifecycle actions');

  console.log('✅ reportsUnsupportedMixedControlBatch: Unsafe mixed control batches detected and rejected cleanly.\n');

  // Test 5 (A9): finalize_bill / reopen_bill are control mutations and participate in the guards
  assert.strictEqual(classifyToolCall('finalize_bill'), 'control_mutation');
  assert.strictEqual(classifyToolCall('reopen_bill'), 'control_mutation');

  const planFinalizeFirst = planToolCallBatch([
    { id: 'fin-1', name: 'finalize_bill', args: {} },
    { id: 'add-9', name: 'add_line_item', args: { item_name: 'sugar' } },
  ]);
  assert(!planFinalizeFirst.isValid, 'finalize_bill before add_line_item must be rejected');
  assert(planFinalizeFirst.incompatibleReason?.includes('finalize_bill'), 'Reason should cite finalize_bill');

  const planFinalizeLast = planToolCallBatch([
    { id: 'add-10', name: 'add_line_item', args: { item_name: 'sugar' } },
    { id: 'fin-2', name: 'finalize_bill', args: {} },
  ]);
  assert(planFinalizeLast.isValid, 'add then finalize is a valid burst');
  assert.strictEqual(planFinalizeLast.plannedCalls[0].id, 'add-10');
  assert.strictEqual(planFinalizeLast.plannedCalls[1].id, 'fin-2');

  const planMixedLifecycle = planToolCallBatch([
    { id: 'fin-3', name: 'finalize_bill', args: {} },
    { id: 'reo-1', name: 'reopen_bill', args: { token_number: 4 } },
  ]);
  assert(!planMixedLifecycle.isValid, 'finalize_bill + reopen_bill in one utterance must be rejected');
  console.log('✅ finalize_bill / reopen_bill classified as control_mutation and covered by mixed-batch guards (A9).\n');
  console.log('🎉 ALL BATCH PLANNER TESTS PASSED!\n');
}

runTests();
