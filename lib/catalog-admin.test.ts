/**
 * Tests for PIN-protected catalogue admin API & helpers (R2.1)
 */

import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST, PATCH, DELETE } from '../app/api/catalog/items/route';
import {
  resetInMemoryStore,
  IN_MEMORY_PRICE_HISTORY,
} from './tool-dispatcher';
import { getAllCatalogItems } from './catalog-data';

async function runTests() {
  process.env.SHOP_PIN = '4821';
  resetInMemoryStore();

  const makeReq = (method: string, body?: any, pin = '4821') =>
    new NextRequest('http://127.0.0.1:3000/api/catalog/items', {
      method,
      headers: { 'content-type': 'application/json', 'x-shop-pin': pin },
      body: JSON.stringify(body),
    });

  // 1. Wrong PIN refused (401)
  {
    const res = await POST(makeReq('POST', { name: 'Bad', priceText: '10', unitType: 'kg' }, '0000'));
    assert.equal(res.status, 401);
  }
  {
    const res = await PATCH(makeReq('PATCH', { action: 'archive', itemId: 'item-001' }, 'wrong'));
    assert.equal(res.status, 401);
  }

  // 2. Create with pack price (25 / 250g -> 100/kg)
  const createRes = await POST(
    makeReq('POST', {
      name: 'Gota Sarso Test',
      priceText: '25',
      perQuantityText: '250g',
      unitType: 'g',
      category: 'Spices',
    })
  );
  assert.equal(createRes.status, 201);
  const createdJson = await createRes.json();
  assert.equal(createdJson.item.current_price, 100);
  assert.equal(createdJson.item.unit_type, 'kg');
  assert.equal(createdJson.item.selling_mode, 'loose_weight');
  const itemId = createdJson.item.id;

  // 3. Duplicate rejected (409)
  const dupRes = await POST(
    makeReq('POST', { name: 'Gota Sarso Test', priceText: '120', unitType: 'kg' })
  );
  assert.equal(dupRes.status, 409);

  // 4. Price change with pack price records price_history
  const historyBefore = IN_MEMORY_PRICE_HISTORY.length;
  const priceRes = await PATCH(
    makeReq('PATCH', {
      action: 'price',
      itemId,
      priceText: '30',
      perQuantityText: 'paav',
    })
  );
  assert.equal(priceRes.status, 200);
  const priceJson = await priceRes.json();
  assert.equal(priceJson.item.old_price, 100);
  assert.equal(priceJson.item.new_price, 120);
  assert.equal(IN_MEMORY_PRICE_HISTORY.length, historyBefore + 1);

  // 5. Rename & duplicate rename rejected
  const renRes = await PATCH(
    makeReq('PATCH', { action: 'rename', itemId, newName: 'Black Mustard Seed' })
  );
  assert.equal(renRes.status, 200);
  assert.ok(
    getAllCatalogItems().find((i) => i.id === itemId)?.aliases.includes('black mustard seed'),
    'the new name must be searchable as an alias'
  );
  const renTaken = await PATCH(makeReq('PATCH', { action: 'rename', itemId, newName: 'Chini' }));
  assert.equal(renTaken.status, 409, 'a name that is another item\'s alias must be refused');

  // Database path: the resolver matches aliases only, so rename must write one
  const aliasRows: any[] = [];
  const fakeDb = {
    from(table: string) {
      const q: any = {
        select: () => q,
        ilike: () => q,
        neq: () => q,
        eq: () => q,
        update: (v: any) => ((q.updated = v), q),
        insert: async (v: any) => (aliasRows.push(v), { error: null }),
        maybeSingle: async () =>
          table === 'items' && q.updated ? { data: { id: 'db-1', ...q.updated }, error: null } : { data: null, error: null },
      };
      return q;
    },
  };
  const { renameCatalogItem } = await import('./catalog-admin');
  const dbRen = await renameCatalogItem({ itemId: 'db-1', newName: 'Kali Sarson' }, fakeDb);
  assert.equal(dbRen.status, 200);
  assert.deepEqual(aliasRows, [{ item_id: 'db-1', alias_text: 'kali sarson' }]);

  const renDup = await PATCH(
    makeReq('PATCH', { action: 'rename', itemId, newName: 'Sugar (Chini)' })
  );
  assert.equal(renDup.status, 409);

  // 6. Add alias & duplicate alias rejected
  const aliasRes = await PATCH(
    makeReq('PATCH', { action: 'add_alias', itemId, aliasText: 'kali sarso' })
  );
  assert.equal(aliasRes.status, 201);
  const aliasDup = await PATCH(
    makeReq('PATCH', { action: 'add_alias', itemId, aliasText: 'chini' })
  );
  assert.equal(aliasDup.status, 409);

  // 7. Archive sets is_active = false (item still exists, never hard-deleted)
  const archRes = await PATCH(makeReq('PATCH', { action: 'archive', itemId }));
  assert.equal(archRes.status, 200);
  const found = getAllCatalogItems().find((i) => i.id === itemId);
  assert.ok(found, 'Archived item must still exist in store (no hard-delete)');
  assert.equal(found?.is_active, false);

  // 7b. Archived items are not resolvable, are listed, and can be restored
  {
    const { resolveItem } = await import('./item-resolver');
    const { GET } = await import('../app/api/catalog/items/route');
    const opts = { supabaseClient: null };
    const gone = await resolveItem('black mustard seed', opts);
    assert.ok(gone.status !== 'ok' || gone.item?.id !== itemId, 'archived item must not resolve');

    const listed = await (await GET(makeReq('GET'))).json();
    assert.ok(listed.items.some((i: any) => i.id === itemId), 'archived item is listed for restore');

    const restored = await PATCH(makeReq('PATCH', { action: 'restore', itemId }));
    assert.equal(restored.status, 200);
    assert.equal((await resolveItem('black mustard seed', opts)).item?.id, itemId);

    // An archived variant-group default must not be picked through the group name
    const before = await resolveItem('namak', opts);
    assert.equal(before.status, 'ok');
    const defaultId = before.item!.id;
    await PATCH(makeReq('PATCH', { action: 'archive', itemId: defaultId }));
    const after = await resolveItem('namak', opts);
    assert.notEqual(after.item?.id, defaultId);
    assert.ok(!(after.item?.available_variants || []).some((v) => v.id === defaultId));
    assert.ok(!(after.candidates || []).some((v) => v.id === defaultId));
    await PATCH(makeReq('PATCH', { action: 'restore', itemId: defaultId }));
    assert.equal((await resolveItem('namak', opts)).item?.id, defaultId);
  }

  // 8. DELETE refused with 405
  const delRes = await DELETE();
  assert.equal(delRes.status, 405);

  // 9. Price update on legacy 'g' item refused (prevents 1000x repricing)
  const { addDynamicCatalogItem } = await import('./catalog-data');
  addDynamicCatalogItem({
    id: 'legacy-gram-item',
    canonical_name: 'Legacy Spice Gram',
    unit_type: 'g',
    current_price: 20,
    category: 'Spices',
    aliases: ['legacy spice'],
  });
  const legacyRes = await PATCH(
    makeReq('PATCH', {
      action: 'price',
      itemId: 'legacy-gram-item',
      priceText: '25',
      perQuantityText: '250g',
    })
  );
  assert.equal(legacyRes.status, 400);

  // 10. Preview returns the rate that would be saved and writes nothing
  const { POST: PREVIEW } = await import('../app/api/catalog/items/preview/route');
  const historyNow = IN_MEMORY_PRICE_HISTORY.length;
  const itemsNow = getAllCatalogItems().length;
  const pre = await PREVIEW(makeReq('POST', { priceText: '25', perQuantityText: '250g', unitType: 'kg' }));
  assert.equal(pre.status, 200);
  assert.deepEqual((await pre.json()).preview, { rate: 100, unit: 'kg', pack_label: '₹25 per 250g' });
  const preBad = await PREVIEW(makeReq('POST', { priceText: '25 ka 250g', unitType: 'kg' }));
  assert.equal(preBad.status, 400);
  const preItem = await PREVIEW(makeReq('POST', { itemId, priceText: '30', perQuantityText: 'paav' }));
  assert.equal((await preItem.json()).preview.rate, 120);
  assert.equal(IN_MEMORY_PRICE_HISTORY.length, historyNow);
  assert.equal(getAllCatalogItems().length, itemsNow);

  console.log('✅ All 10 catalog-admin tests passed');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
