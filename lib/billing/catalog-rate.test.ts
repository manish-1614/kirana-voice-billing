/**
 * Unit tests for deterministic pack-price catalog rate conversion (R1.1)
 */

import assert from 'node:assert/strict';
import { resolveCatalogRate } from './catalog-rate';
import { calculateLineTotal } from './pricing';

function runTests() {
  let passed = 0;

  // 1. Owner's phrase: 25 ka 250g -> 100/kg loose_weight
  {
    const res = resolveCatalogRate({
      priceText: '25',
      perQuantityText: '250g',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 100);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'loose_weight');
      assert.equal(res.packLabel, '₹25 per 250g');
    }
    passed++;
  }

  // Price text must be only an amount: a pack size hidden in it must never become the unit rate
  {
    for (const priceText of ['25 ka 250g', 'Rs. 25 ka 250g', '30 rupaye paav', '25/250g', '50 100 gram', '120 rupaye 2 kilo']) {
      const res = resolveCatalogRate({ priceText, unitType: 'kg' });
      assert.equal(res.ok, false, `"${priceText}" must be rejected`);
    }
    passed++;
  }

  // Plain amounts, currency words and "per one unit" stay accepted
  {
    const cases: [string, string, number][] = [
      ['120', 'kg', 120], ['₹120', 'kg', 120], ['Rs. 120', 'kg', 120], ['120 rupya kilo', 'kg', 120],
      ['120 per kg', 'kg', 120], ['120/kg', 'kg', 120], ['120 ka 1 kg', 'kg', 120], ['nabbe rupaye', 'kg', 90],
      ['rate 75 karo', 'kg', 75], ['ek sau pachas', 'kg', 150], ['170 litre', 'litre', 170], ['20 rupaye packet', 'packet', 20],
    ];
    for (const [priceText, unitType, rate] of cases) {
      const res = resolveCatalogRate({ priceText, unitType });
      assert.equal(res.ok, true, `"${priceText}" should be accepted`);
      if (res.ok) assert.equal(res.rate, rate, priceText);
    }
    passed++;
  }

  // A unit in the price together with a pack size is contradictory; money in the pack size is too
  {
    assert.equal(resolveCatalogRate({ priceText: '120 kilo', perQuantityText: '250g', unitType: 'kg' }).ok, false);
    assert.equal(resolveCatalogRate({ priceText: '10', perQuantityText: '5 rupaye wala packet', unitType: 'packet' }).ok, false);
    passed++;
  }

  // 2. Unit 'g' with perQuantityText converts to 'kg'
  {
    const res = resolveCatalogRate({
      priceText: '25 rupaye',
      perQuantityText: '250 gram',
      unitType: 'g',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 100);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'loose_weight');
    }
    passed++;
  }

  // 3. Floor rounding prevents loose overcharge: 10 / 150g -> 66.66, 150g bills ₹10
  {
    const res = resolveCatalogRate({
      priceText: '10',
      perQuantityText: '150g',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 66.66);
      assert.equal(res.unit, 'kg');
      const lineTotal = calculateLineTotal({
        sellingMode: res.sellingMode,
        unit: res.unit,
        quantity: 0.15,
        unitPrice: res.rate,
      });
      assert.equal(lineTotal, 10);
    }
    passed++;
  }

  // 4. Floor rounding: 25 / 300g -> 83.33, 300g bills ₹25
  {
    const res = resolveCatalogRate({
      priceText: '25',
      perQuantityText: '300g',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 83.33);
      const lineTotal = calculateLineTotal({
        sellingMode: res.sellingMode,
        unit: res.unit,
        quantity: 0.3,
        unitPrice: res.rate,
      });
      assert.equal(lineTotal, 25);
    }
    passed++;
  }

  // 5. Paav: 30 / paav -> 120/kg
  {
    const res = resolveCatalogRate({
      priceText: '30',
      perQuantityText: 'paav',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 120);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'loose_weight');
      assert.equal(res.packLabel, '₹30 per paav');
    }
    passed++;
  }

  // 6. Aadha kilo: 60 / aadha kilo -> 120/kg
  {
    const res = resolveCatalogRate({
      priceText: '60',
      perQuantityText: 'aadha kilo',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 120);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'loose_weight');
    }
    passed++;
  }

  // 7. 100 gram: 15 / 100 gram -> 150/kg
  {
    const res = resolveCatalogRate({
      priceText: '15',
      perQuantityText: '100 gram',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 150);
      assert.equal(res.unit, 'kg');
    }
    passed++;
  }

  // 8. Oils category with kg stays fixed_unit
  {
    const res = resolveCatalogRate({
      priceText: '180',
      unitType: 'kg',
      category: 'Oils',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 180);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'fixed_unit');
    }
    passed++;
  }

  // 9. Volume: 500 ml -> litre fixed_unit
  {
    const res = resolveCatalogRate({
      priceText: '85',
      perQuantityText: '500 ml',
      unitType: 'litre',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 170);
      assert.equal(res.unit, 'litre');
      assert.equal(res.sellingMode, 'fixed_unit');
      assert.equal(res.packLabel, '₹85 per 500 ml');
    }
    passed++;
  }

  // 10. Volume: "litre" -> 1 litre
  {
    const res = resolveCatalogRate({
      priceText: '140',
      perQuantityText: 'litre',
      unitType: 'litre',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 140);
      assert.equal(res.unit, 'litre');
      assert.equal(res.sellingMode, 'fixed_unit');
    }
    passed++;
  }

  // 11. Count: "5 ka 2 piece" -> 2.5
  {
    const res = resolveCatalogRate({
      priceText: '5',
      perQuantityText: '2 piece',
      unitType: 'piece',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 2.5);
      assert.equal(res.unit, 'piece');
      assert.equal(res.sellingMode, 'fixed_unit');
      assert.equal(res.packLabel, '₹5 per 2 piece');
    }
    passed++;
  }

  // 12. Count: packet with no per-quantity
  {
    const res = resolveCatalogRate({
      priceText: '14',
      unitType: 'packet',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 14);
      assert.equal(res.unit, 'packet');
      assert.equal(res.sellingMode, 'fixed_unit');
      assert.equal(res.packLabel, undefined);
    }
    passed++;
  }

  // 13. No per-quantity for kg -> price is already per kg
  {
    const res = resolveCatalogRate({
      priceText: '120',
      unitType: 'kg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.rate, 120);
      assert.equal(res.unit, 'kg');
      assert.equal(res.sellingMode, 'loose_weight');
      assert.equal(res.packLabel, undefined);
    }
    passed++;
  }

  // 14. Reject zero price
  {
    const res = resolveCatalogRate({ priceText: '0', unitType: 'kg' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'INVALID_PRICE');
    passed++;
  }

  // 15. Reject missing unit
  {
    const res = resolveCatalogRate({ priceText: '25', perQuantityText: '250g', unitType: '' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'MISSING_UNIT');
    passed++;
  }

  // 16. Reject unit 'g' without perQuantityText
  {
    const res = resolveCatalogRate({ priceText: '25', unitType: 'g' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'MISSING_PER_QUANTITY_FOR_GRAM');
    passed++;
  }

  // 17. Reject rate below ₹1 (e.g. ₹1 for 2 piece -> 0.5)
  {
    const res = resolveCatalogRate({ priceText: '1', perQuantityText: '2 piece', unitType: 'piece' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'RATE_OUT_OF_RANGE');
    passed++;
  }

  // 18. Reject rate above ₹100000
  {
    const res = resolveCatalogRate({ priceText: '150000', unitType: 'kg' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'RATE_OUT_OF_RANGE');
    passed++;
  }

  // 19. Reject unit mismatch
  {
    const res = resolveCatalogRate({ priceText: '50', perQuantityText: '500 ml', unitType: 'kg' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'UNIT_MISMATCH');
    passed++;
  }

  // 20. Reject invalid per-quantity phrase
  {
    const res = resolveCatalogRate({ priceText: '25', perQuantityText: 'thoda sa', unitType: 'kg' });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, 'INVALID_PER_QUANTITY');
    passed++;
  }

  console.log(`✅ All ${passed} catalog-rate tests passed`);
}

runTests();
