/**
 * Kirana Voice Billing — Catalog Suggestions API Tests
 * 
 * Verifies Stage 12 requirements:
 * 1. PIN security gate (401 on missing/wrong PIN)
 * 2. Case-insensitive substring matching on canonical names
 * 3. Case-insensitive substring matching on aliases
 * 4. At most 5 unique SKU results
 * 5. Empty query handling
 */

import assert from 'assert';
import { NextRequest } from 'next/server';
import { GET } from './route';

async function runTests() {
  console.log('\n--- Running Catalog Suggestions API Tests ---\n');

  // Test 1: Missing or invalid PIN rejected with 401
  const req1 = new NextRequest('http://localhost:3000/api/catalog/suggestions?q=chini', {
    headers: { 'x-shop-pin': 'wrong_pin' },
  });
  const res1 = await GET(req1);
  assert.strictEqual(res1.status, 401, 'Invalid PIN must return 401 Unauthorized');
  console.log('✅ Test 1 Passed: Unauthorized request rejected with 401.');

  // Test 2: Substring match on canonical name
  const req2 = new NextRequest('http://localhost:3000/api/catalog/suggestions?q=sugar', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res2 = await GET(req2);
  assert.strictEqual(res2.status, 200);
  const data2 = await res2.json();
  assert(data2.suggestions.length > 0, 'Should find Sugar');
  assert(data2.suggestions.some((s: any) => s.canonical_name.includes('Sugar')));
  console.log('✅ Test 2 Passed: Substring match on canonical name succeeds.');

  // Test 3: Substring match on alias
  const req3 = new NextRequest('http://localhost:3000/api/catalog/suggestions?q=cheeni', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res3 = await GET(req3);
  const data3 = await res3.json();
  assert(data3.suggestions.length > 0);
  assert(data3.suggestions[0].canonical_name.includes('Sugar'));
  console.log('✅ Test 3 Passed: Substring match on spoken alias succeeds.');

  // Test 4: Results capped at 5 unique SKUs
  const req4 = new NextRequest('http://localhost:3000/api/catalog/suggestions?q=a', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res4 = await GET(req4);
  const data4 = await res4.json();
  assert(data4.suggestions.length <= 5, 'Must be capped at 5 results');
  const ids = data4.suggestions.map((s: any) => s.id);
  const uniqueIds = new Set(ids);
  assert.strictEqual(ids.length, uniqueIds.size, 'Suggestions must be unique by SKU');
  console.log('✅ Test 4 Passed: Results capped at 5 unique SKUs.');

  // Test 5: Empty query returns empty suggestions
  const req5 = new NextRequest('http://localhost:3000/api/catalog/suggestions?q=', {
    headers: { 'x-shop-pin': '1234' },
  });
  const res5 = await GET(req5);
  const data5 = await res5.json();
  assert.strictEqual(data5.suggestions.length, 0);
  console.log('✅ Test 5 Passed: Empty query returns empty suggestions array.');

  console.log('\n🎉 ALL 5 SUGGESTIONS API TESTS PASSED SUCCESSFULLY!\n');
}

runTests().catch((err) => {
  console.error('\n❌ Test failed with error:', err);
  process.exit(1);
});
