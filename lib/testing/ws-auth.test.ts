/**
 * Kirana Voice Billing — Shop PIN auth tests (P0.4, finding A4).
 * Pure unit tests: no server, no network, no database.
 */

import assert from 'assert';
import {
  pinsMatch,
  extractPin,
  getClientKey,
  AuthRateLimiter,
  authorize,
} from '../ws-auth';

function run() {
  console.log('\n--- Running Shop PIN Auth Tests ---');

  // 1. Constant-time compare semantics
  assert.strictEqual(pinsMatch('4821', '4821'), true);
  assert.strictEqual(pinsMatch('4822', '4821'), false);
  assert.strictEqual(pinsMatch('', '4821'), false);
  assert.strictEqual(pinsMatch('48210', '4821'), false, 'different length must not throw or match');
  assert.strictEqual(pinsMatch(undefined, '4821'), false);
  assert.strictEqual(pinsMatch(['4821'], '4821'), false, 'arrays are not accepted');
  console.log('✅ pinsMatch: equal, unequal, length mismatch, non-string');

  // 2. Header first, query fallback
  assert.strictEqual(extractPin({ 'x-shop-pin': '1111' }, { pin: '2222' }), '1111');
  assert.strictEqual(extractPin({}, { pin: '2222' }), '2222');
  assert.strictEqual(extractPin({ 'x-shop-pin': ['3333', '4444'] }), '3333');
  assert.strictEqual(extractPin({}, {}), undefined);
  console.log('✅ extractPin: header preferred, query fallback');

  // 3. Client key
  assert.strictEqual(getClientKey({ 'x-forwarded-for': '9.9.9.9, 1.2.3.4' }, '10.0.0.1'), '1.2.3.4');
  assert.strictEqual(getClientKey({}, '10.0.0.1'), '10.0.0.1');
  assert.strictEqual(getClientKey({}), 'unknown');
  console.log('✅ getClientKey: rightmost forwarded entry, socket fallback');

  // 4. Rate limit: 10 failures per 5 minutes, then blocked, then window expiry
  let t = 1_000_000;
  const limiter = new AuthRateLimiter(10, 5 * 60 * 1000, () => t);
  for (let i = 0; i < 10; i++) {
    assert.strictEqual(authorize(limiter, 'ip-a', 'bad', '4821'), 'unauthorized', `failure ${i + 1}`);
    t += 1000;
  }
  assert.strictEqual(authorize(limiter, 'ip-a', 'bad', '4821'), 'rate_limited');
  assert.strictEqual(authorize(limiter, 'ip-a', '4821', '4821'), 'rate_limited', 'correct PIN still blocked');
  assert.strictEqual(authorize(limiter, 'ip-b', '4821', '4821'), 'ok', 'other clients unaffected');
  t += 5 * 60 * 1000;
  assert.strictEqual(authorize(limiter, 'ip-a', '4821', '4821'), 'ok', 'window expired');
  console.log('✅ rate limiter: blocks at 10 failures, per-client, expires after window');

  // 5. Success resets the failure count
  const limiter2 = new AuthRateLimiter(3, 60_000, () => t);
  authorize(limiter2, 'ip-c', 'bad', '4821');
  authorize(limiter2, 'ip-c', 'bad', '4821');
  assert.strictEqual(authorize(limiter2, 'ip-c', '4821', '4821'), 'ok');
  authorize(limiter2, 'ip-c', 'bad', '4821');
  authorize(limiter2, 'ip-c', 'bad', '4821');
  assert.strictEqual(authorize(limiter2, 'ip-c', 'bad', '4821'), 'unauthorized', 'count restarted after success');
  console.log('✅ rate limiter: success clears history');

  // 6. Empty expected PIN disables auth (matches prior behaviour)
  assert.strictEqual(authorize(new AuthRateLimiter(), 'x', undefined, ''), 'ok');
  console.log('✅ authorize: empty expected PIN allows');

  console.log('\n🎉 All Shop PIN Auth tests passed!\n');
}

run();
