import assert from 'assert';
import { NextRequest } from 'next/server';
import { GET as exportCatalog } from '../../app/api/catalog/export/route';
import { computeCatalogEtag, buildCatalogExportPayload } from '../catalog-export';
import { GET as syncBills } from '../../app/api/sync/bills/route';
import { resetInMemoryStore, IN_MEMORY_SESSIONS, IN_MEMORY_SESSION_ITEMS } from '../tool-dispatcher';

async function run() {
  console.log('\n--- Running Catalog Export & Sync Bills Test Suite (P3.1) ---');
  process.env.SHOP_PIN = '4821';
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  resetInMemoryStore();

  // 1. Unauthorized rejected
  const unauth = await exportCatalog(new NextRequest('http://localhost/api/catalog/export'));
  assert.strictEqual(unauth.status, 401);

  // 2. Authorized returns items, aliases, variantGroups, variantGroupAliases + ETag
  const res1 = await exportCatalog(new NextRequest('http://localhost/api/catalog/export', {
    headers: { 'x-shop-pin': '4821' },
  }));
  assert.strictEqual(res1.status, 200);
  const etag = res1.headers.get('etag');
  assert(etag && etag.startsWith('"sha256-'), `Expected sha256 ETag, got ${etag}`);
  const body = await res1.json();
  assert(body.items.length >= 20, 'Should export seed catalog items');
  assert(body.aliases.length > 0, 'Should export item aliases');
  assert(body.variantGroups.length > 0, 'Should export variant groups');
  assert(body.variantGroupAliases.length > 0, 'Should export variant group aliases');

  // 3. Conditional request with matching ETag returns 304
  const res304 = await exportCatalog(new NextRequest('http://localhost/api/catalog/export', {
    headers: { 'x-shop-pin': '4821', 'if-none-match': etag! },
  }));
  assert.strictEqual(res304.status, 304);

  // 4. Deterministic ETag helper
  const p = await buildCatalogExportPayload(null);
  assert.strictEqual(computeCatalogEtag(p), etag);

  // 5. GET /api/sync/bills validates date param and returns matching bills with lines
  const badDate = await syncBills(new NextRequest('http://localhost/api/sync/bills?from=not-a-date', {
    headers: { 'x-shop-pin': '4821' },
  }));
  assert.strictEqual(badDate.status, 400);

  IN_MEMORY_SESSIONS.set('sess-sync-1', {
    sessionId: 'sess-sync-1',
    customerNumber: 7,
    sessionDate: '2026-12-21',
    status: 'open',
    customerName: 'Ramesh',
    subtotal: 0,
    createdAt: '2026-12-21T00:00:00Z',
  });
  IN_MEMORY_SESSION_ITEMS.set('sess-sync-1', [{
    id: 'line-sync-1',
    item_id: 'item-001',
    quantity: 2,
    unit: 'kg',
    spoken_quantity_label: '2 kg',
    unit_price_used: 44,
    is_price_override: false,
    line_total: 88,
    items: { canonical_name: 'Sugar (Chini)' },
  }]);

  const billsRes = await syncBills(new NextRequest('http://localhost/api/sync/bills?from=2026-12-20&to=2026-12-22', {
    headers: { 'x-shop-pin': '4821' },
  }));
  assert.strictEqual(billsRes.status, 200);
  const billsBody = await billsRes.json();
  assert.strictEqual(billsBody.sessions.length, 1);
  assert.strictEqual(billsBody.sessions[0].customer_number, 7);
  assert.strictEqual(billsBody.sessions[0].lines.length, 1);
  assert.strictEqual(billsBody.sessions[0].subtotal, 88);

  console.log('✅ All catalog export (ETag/304) and sync bills tests passed.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
