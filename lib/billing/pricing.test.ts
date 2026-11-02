/**
 * Kirana Voice Billing — Pricing & Loose-Weight Ceiling Unit Tests
 */

import { calculateLineTotal, PricingCalculationInput } from './pricing';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

export function runPricingTests() {
  console.log('\n--- Running Pricing & Loose-Weight Calculation Tests ---');

  // 1. Loose goods: 0.5 kg x ₹115 = ₹58 (Math.ceil(57.5) = 58)
  const line1 = calculateLineTotal({
    sellingMode: 'loose_weight',
    unit: 'kg',
    quantity: 0.5,
    unitPrice: 115,
  });
  assert(line1 === 58, `Expected 0.5 kg @ ₹115/kg to be ₹58, got ₹${line1}`);
  console.log('✅ Passed: 0.5 kg loose @ ₹115 = ₹58 (ceiling applied)');

  // 2. Loose goods: 0.25 kg x ₹115 = ₹29 (Math.ceil(28.75) = 29)
  const line2 = calculateLineTotal({
    sellingMode: 'loose_weight',
    unit: 'kg',
    quantity: 0.25,
    unitPrice: 115,
  });
  assert(line2 === 29, `Expected 0.25 kg @ ₹115/kg to be ₹29, got ₹${line2}`);
  console.log('✅ Passed: 0.25 kg loose @ ₹115 = ₹29 (ceiling applied)');

  // 3. Loose goods: 1 kg x ₹115 = ₹115
  const line3 = calculateLineTotal({
    sellingMode: 'loose_weight',
    unit: 'kg',
    quantity: 1,
    unitPrice: 115,
  });
  assert(line3 === 115, `Expected 1 kg @ ₹115/kg to be ₹115, got ₹${line3}`);
  console.log('✅ Passed: 1 kg loose @ ₹115 = ₹115');

  // 4. Loose goods with price override (ceiling applies to override rate)
  const line4 = calculateLineTotal({
    sellingMode: 'loose_weight',
    unit: 'kg',
    quantity: 0.25,
    unitPrice: 115,
    isPriceOverride: true,
  });
  assert(line4 === 29, `Expected loose override 0.25kg @ ₹115 to be ₹29, got ₹${line4}`);
  console.log('✅ Passed: Loose override uses ceiling rule');

  // 5. Packet items: fixed unit pricing without loose conversion
  const line5 = calculateLineTotal({
    sellingMode: 'fixed_unit',
    unit: 'packet',
    quantity: 2,
    unitPrice: 14,
  });
  assert(line5 === 28, `Expected 2 packets @ ₹14 to be ₹28, got ₹${line5}`);
  console.log('✅ Passed: 2 packets @ ₹14 = ₹28 (fixed pricing)');

  // 6. Piece items: fixed unit pricing
  const line6 = calculateLineTotal({
    sellingMode: 'fixed_unit',
    unit: 'piece',
    quantity: 3,
    unitPrice: 10,
  });
  assert(line6 === 30, `Expected 3 pieces @ ₹10 to be ₹30, got ₹${line6}`);
  console.log('✅ Passed: 3 pieces @ ₹10 = ₹30 (fixed pricing)');

  // 7. Mustard Oil (Oils are fixed_unit, NOT loose_weight)
  const line7 = calculateLineTotal({
    sellingMode: 'fixed_unit',
    unit: 'litre',
    quantity: 1,
    unitPrice: 145,
  });
  assert(line7 === 145, `Expected 1 litre oil @ ₹145 to be ₹145, got ₹${line7}`);
  console.log('✅ Passed: Mustard Oil is fixed_unit and not altered by loose ceiling');

  // 8. Rejection of invalid inputs
  let threwZeroQty = false;
  try {
    calculateLineTotal({
      sellingMode: 'loose_weight',
      unit: 'kg',
      quantity: 0,
      unitPrice: 100,
    });
  } catch {
    threwZeroQty = true;
  }
  assert(threwZeroQty, 'Zero quantity must throw');

  let threwNegativePrice = false;
  try {
    calculateLineTotal({
      sellingMode: 'fixed_unit',
      unit: 'packet',
      quantity: 1,
      unitPrice: -10,
    });
  } catch {
    threwNegativePrice = true;
  }
  assert(threwNegativePrice, 'Negative price must throw');

  let threwIncompatibleUnit = false;
  try {
    calculateLineTotal({
      sellingMode: 'loose_weight',
      unit: 'packet',
      quantity: 1,
      unitPrice: 100,
    });
  } catch {
    threwIncompatibleUnit = true;
  }
  assert(threwIncompatibleUnit, 'Loose weight with packet unit must throw');
  console.log('✅ Passed: Invalid price, non-positive quantity, and unit incompatibilities rejected safely');

  console.log('\n🎉 ALL PRICING TESTS PASSED SUCCESSFULLY!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runPricingTests();
}
