import assert from 'assert';
import { computeLineUpdate, LineItemRecord } from './line-mutations';

function makeLine(overrides: Partial<LineItemRecord> = {}): LineItemRecord {
  return {
    id: 'line-1',
    session_id: 'sess-1',
    item_id: 'item-001',
    quantity: 1,
    unit: 'kg',
    spoken_quantity_label: '1 kg',
    unit_price_used: 44,
    is_price_override: false,
    line_total: 44,
    items: {
      id: 'item-001',
      canonical_name: 'Sugar (Chini)',
      unit_type: 'kg',
      current_price: 44,
      selling_mode: 'loose_weight',
      category: 'Staples',
    },
    ...overrides,
  };
}

function run() {
  console.log('\n--- Running Line Mutations Test Suite (P3.2) ---');

  // 1. Loose quantity update applies ceiling rule
  const q1 = computeLineUpdate({
    current: makeLine({ unit_price_used: 115, items: { id: 'item-x', unit_type: 'kg', current_price: 115, selling_mode: 'loose_weight' } }),
    quantityText: 'aadha kilo',
  });
  assert(q1.ok, 'aadha kilo should be valid');
  assert.strictEqual(q1.update.quantity, 0.5);
  assert.strictEqual(q1.update.line_total, 58, '0.5 * 115 = 57.5 -> ceil 58');

  // 2. Price override sets flag when different from catalog price
  const p1 = computeLineUpdate({
    current: makeLine(),
    priceOverride: '50',
  });
  assert(p1.ok);
  assert.strictEqual(p1.update.unit_price_used, 50);
  assert.strictEqual(p1.update.is_price_override, true);
  assert.strictEqual(p1.update.line_total, 50);

  // 3. Variant switch without priceOverride resets price to new variant and clears override
  const v1 = computeLineUpdate({
    current: makeLine({ is_price_override: true, unit_price_used: 99 }),
    targetItem: { id: 'item-012', canonical_name: 'Aashirvaad Salt', unit_type: 'packet', current_price: 30, selling_mode: 'fixed_unit' },
  });
  assert(v1.ok);
  assert.strictEqual(v1.update.item_id, 'item-012');
  assert.strictEqual(v1.update.unit_price_used, 30);
  assert.strictEqual(v1.update.is_price_override, false);
  assert.strictEqual(v1.update.line_total, 30);

  // 4. Variant switch with explicit priceOverride keeps override
  const v2 = computeLineUpdate({
    current: makeLine(),
    quantityText: '2 packet',
    priceOverride: '25',
    targetItem: { id: 'item-012', canonical_name: 'Aashirvaad Salt', unit_type: 'packet', current_price: 30, selling_mode: 'fixed_unit' },
  });
  assert(v2.ok);
  assert.strictEqual(v2.update.quantity, 2);
  assert.strictEqual(v2.update.unit_price_used, 25);
  assert.strictEqual(v2.update.is_price_override, true);
  assert.strictEqual(v2.update.line_total, 50);

  // 5. Invalid quantity rejected with 400
  const bad = computeLineUpdate({
    current: makeLine(),
    quantityText: '0 kg',
  });
  assert(!bad.ok);
  assert.strictEqual(bad.status, 400);

  // 6. Unit mismatch rejected with 400
  const mismatch = computeLineUpdate({
    current: makeLine(),
    quantityText: '2 litre',
  });
  assert(!mismatch.ok);
  assert.strictEqual(mismatch.status, 400);

  console.log('✅ All 6 line mutation tests passed.');
}

run();
