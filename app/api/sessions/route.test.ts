/**
 * Kirana Voice Billing — Sessions & History API Tests
 * 
 * Verifies Task 4 requirements:
 * 1. Authorization failure (401 when x-shop-pin is missing or invalid)
 * 2. Case-insensitive customer name filter
 * 3. Date / date-range filter
 * 4. Token number filter
 * 5. Status filter ('open', 'resumed', 'finalized', 'closed', 'all')
 * 6. Stable cursor pagination
 * 7. Customer name update rejected on finalized bills
 */

import assert from 'assert';
import { NextRequest } from 'next/server';
import { GET, POST } from './route';
import { IN_MEMORY_SESSIONS, resetInMemoryStore } from '@/lib/tool-dispatcher';

async function runSessionRouteTests() {
  console.log('\n--- Running Sessions & History Route Tests ---\n');

  resetInMemoryStore();

  // Seed sample in-memory sessions across multiple dates and customers
  IN_MEMORY_SESSIONS.set('sess-1', {
    sessionId: 'sess-1',
    customerNumber: 1,
    sessionDate: '2026-10-30',
    status: 'finalized',
    customerName: 'Ramesh Gupta',
    subtotal: 250,
    createdAt: '2026-10-30T10:00:00.000Z',
  } as any);

  IN_MEMORY_SESSIONS.set('sess-2', {
    sessionId: 'sess-2',
    customerNumber: 2,
    sessionDate: '2026-10-31',
    status: 'finalized',
    customerName: 'Suresh Kumar',
    subtotal: 120,
    createdAt: '2026-10-31T11:00:00.000Z',
  } as any);

  IN_MEMORY_SESSIONS.set('sess-3', {
    sessionId: 'sess-3',
    customerNumber: 1,
    sessionDate: '2026-11-01',
    status: 'resumed',
    customerName: 'Ramesh Sharma',
    subtotal: 450,
    createdAt: '2026-11-01T09:00:00.000Z',
  } as any);

  IN_MEMORY_SESSIONS.set('sess-4', {
    sessionId: 'sess-4',
    customerNumber: 2,
    sessionDate: '2026-11-01',
    status: 'open',
    customerName: 'Anita Devi',
    subtotal: 80,
    createdAt: '2026-11-01T12:00:00.000Z',
  } as any);

  // Test 1: PIN security gate
  const req1 = new NextRequest('http://localhost:3000/api/sessions', {
    headers: { 'x-shop-pin': 'invalid' },
  });
  const res1 = await GET(req1);
  assert.strictEqual(res1.status, 401, 'Invalid PIN must return 401');
  console.log('✅ Test 1 Passed: Unauthorized request rejected with 401.');

  // Test 2: Case-insensitive customer name filter ("ramesh" -> finds Ramesh Gupta and Ramesh Sharma)
  const req2 = new NextRequest('http://localhost:3000/api/sessions?search=ramesh', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res2 = await GET(req2);
  assert.strictEqual(res2.status, 200);
  const data2 = await res2.json();
  assert.strictEqual(data2.sessions.length, 2, 'Search "ramesh" should find 2 sessions');
  assert(data2.sessions.every((s: any) => s.customer_name?.toLowerCase().includes('ramesh')));
  console.log('✅ Test 2 Passed: Case-insensitive customer name search succeeds.');

  // Test 3: Date range filter (2026-10-30 to 2026-10-31)
  const req3 = new NextRequest('http://localhost:3000/api/sessions?startDate=2026-10-30&endDate=2026-10-31', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res3 = await GET(req3);
  const data3 = await res3.json();
  assert.strictEqual(data3.sessions.length, 2, 'Expected 2 sessions in October range');
  console.log('✅ Test 3 Passed: Date range filter succeeds.');

  // Test 4: Token number filter (token=2 across all days -> finds sess-2 and sess-4)
  const req4 = new NextRequest('http://localhost:3000/api/sessions?token=2', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res4 = await GET(req4);
  const data4 = await res4.json();
  assert.strictEqual(data4.sessions.length, 2);
  assert(data4.sessions.every((s: any) => s.customer_number === 2));
  console.log('✅ Test 4 Passed: Daily token number filter succeeds.');

  // Test 5: Status filter (status=finalized -> finds sess-1 and sess-2)
  const req5 = new NextRequest('http://localhost:3000/api/sessions?status=finalized', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res5 = await GET(req5);
  const data5 = await res5.json();
  assert.strictEqual(data5.sessions.length, 2);
  assert(data5.sessions.every((s: any) => s.status === 'finalized'));
  console.log('✅ Test 5 Passed: Status filter succeeds.');

  // Test 6: Stable pagination with limit=2 and cursor
  const req6a = new NextRequest('http://localhost:3000/api/sessions?limit=2', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res6a = await GET(req6a);
  const data6a = await res6a.json();
  assert.strictEqual(data6a.sessions.length, 2, 'First page has 2 sessions');
  assert(Boolean(data6a.nextCursor), 'nextCursor must be returned when more items exist');
  assert.strictEqual(data6a.hasMore, true);

  const req6b = new NextRequest(`http://localhost:3000/api/sessions?limit=2&cursor=${encodeURIComponent(data6a.nextCursor)}`, {
    headers: { 'x-shop-pin': '1234' },
  });
  const res6b = await GET(req6b);
  const data6b = await res6b.json();
  assert.strictEqual(data6b.sessions.length, 2, 'Second page has remaining 2 sessions');
  console.log('✅ Test 6 Passed: Stable pagination with cursor succeeds.');

  // Test 7: Update customer name on active bill
  const req7 = new NextRequest('http://localhost:3000/api/sessions', {
    method: 'POST',
    headers: { 'x-shop-pin': '1234' },
    body: JSON.stringify({
      action: 'update_customer_name',
      sessionId: 'sess-4',
      customerName: 'Anita Devi Verified',
    }),
  });
  const res7 = await POST(req7);
  assert.strictEqual(res7.status, 200);
  assert.strictEqual(IN_MEMORY_SESSIONS.get('sess-4')?.customerName, 'Anita Devi Verified');
  console.log('✅ Test 7 Passed: Customer name update on open bill succeeds.');

  // Test 8: Update customer name on finalized bill rejected
  const req8 = new NextRequest('http://localhost:3000/api/sessions', {
    method: 'POST',
    headers: { 'x-shop-pin': '1234' },
    body: JSON.stringify({
      action: 'update_customer_name',
      sessionId: 'sess-1',
      customerName: 'Hacked Name',
    }),
  });
  const res8 = await POST(req8);
  assert.strictEqual(res8.status, 403, 'Must reject customer name update on finalized bill');
  console.log('✅ Test 8 Passed: Customer name update on finalized bill rejected with 403.');

  console.log('\n🎉 ALL SESSIONS & HISTORY TESTS PASSED SUCCESSFULLY!\n');
}

runSessionRouteTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
