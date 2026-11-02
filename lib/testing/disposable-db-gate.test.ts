/**
 * Unit tests for Disposable Database Safety Gate
 */

import { verifyDisposableDbGate, assertDisposableDbGate } from './disposable-db-gate';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

export function runGateTests() {
  console.log('\n--- Running Disposable Database Safety Gate Tests ---');

  const origEnv = { ...process.env };

  try {
    // 1. By default (no env vars set), gate must fail closed
    delete process.env.ALLOW_DISPOSABLE_DB_TESTS;
    delete process.env.DISPOSABLE_TEST_DB_URL;
    delete process.env.DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY;

    const gate1 = verifyDisposableDbGate();
    assert(gate1.allowed === false, 'Gate must be closed by default');
    assert(Boolean(gate1.rejectionReason), 'Must provide clear rejection reason');

    let threw = false;
    try {
      assertDisposableDbGate();
    } catch {
      threw = true;
    }
    assert(threw, 'assertDisposableDbGate must throw when gate is closed');
    console.log('✅ Test 1 Passed: Gate fails closed by default.');

    // 2. Setting ALLOW_DISPOSABLE_DB_TESTS=true without URL/key must fail closed
    process.env.ALLOW_DISPOSABLE_DB_TESTS = 'true';
    const gate2 = verifyDisposableDbGate();
    assert(gate2.allowed === false, 'Gate must be closed without disposable URL and key');
    console.log('✅ Test 2 Passed: Gate fails closed when credentials are missing.');

    // 3. Setting DISPOSABLE_TEST_DB_URL equal to NEXT_PUBLIC_SUPABASE_URL must trigger safety violation
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://myproject.supabase.co';
    process.env.DISPOSABLE_TEST_DB_URL = 'https://myproject.supabase.co';
    process.env.DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY = 'mock-key';

    const gate3 = verifyDisposableDbGate();
    assert(gate3.allowed === false, 'Gate must reject identical project URL to protect local database');
    assert(gate3.rejectionReason?.includes('matches NEXT_PUBLIC_SUPABASE_URL') === true, 'Reason explains URL collision');
    console.log('✅ Test 3 Passed: Gate rejects configuration pointing to current project database.');

    // 4. Valid separate disposable URL succeeds
    process.env.DISPOSABLE_TEST_DB_URL = 'https://disposable-sandbox-12345.supabase.co';
    process.env.DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY = 'mock-service-role-key-xyz';

    const gate4 = verifyDisposableDbGate();
    assert(gate4.allowed === true, 'Gate must be allowed when distinct disposable DB is specified');
    assert(gate4.client !== undefined, 'Client must be created for disposable DB');
    console.log('✅ Test 4 Passed: Gate opens only when distinct disposable DB is explicitly configured.');

    console.log('\n🎉 ALL 4 DISPOSABLE DB GATE TESTS PASSED!\n');
  } finally {
    process.env = origEnv;
  }
}

if (typeof require !== 'undefined' && require.main === module) {
  runGateTests();
}
