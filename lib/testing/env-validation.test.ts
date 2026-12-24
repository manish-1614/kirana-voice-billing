/**
 * Tests for R4.4 (production PIN >= 6 digits) and R4.5 (PIN-protected /api/health/details).
 */

import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { validateEnvironment } from '../../server';
import { GET } from '../../app/api/health/details/route';
import { isServerSupabaseConfigured } from '../supabase/server';

async function runTests() {
  const saved = {
    SHOP_PIN: process.env.SHOP_PIN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };

  try {
    process.env.GEMINI_API_KEY = 'fake-prod-key-for-unit-test';
    process.env.SUPABASE_URL = 'https://example.invalid';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.invalid';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake-service-role-for-unit-test';

    // 1. Short 4-digit PIN rejected in production
    process.env.SHOP_PIN = '4821';
    const shortRes = validateEnvironment(true);
    assert.equal(shortRes.valid, false, '4-digit PIN must be rejected in production');
    assert.ok(shortRes.errors.some((e) => e.includes('6 digits')));

    // 2. Non-digit 6-char PIN rejected in production
    process.env.SHOP_PIN = '12ab56';
    assert.equal(validateEnvironment(true).valid, false, 'Non-digit PIN must be rejected in production');

    // 3. Valid 6-digit PIN accepted in production
    process.env.SHOP_PIN = '482193';
    const okRes = validateEnvironment(true);
    assert.equal(okRes.valid, true, `Expected valid, got: ${okRes.errors.join('; ')}`);

    // 4. Dev mode stays permissive
    process.env.SHOP_PIN = '4821';
    assert.equal(validateEnvironment(false).valid, true);

    // 5. /api/health/details rejects missing/wrong PIN
    process.env.SHOP_PIN = '482193';
    const unauth = await GET(new NextRequest('http://127.0.0.1:3000/api/health/details'));
    assert.equal(unauth.status, 401);

    const wrong = await GET(
      new NextRequest('http://127.0.0.1:3000/api/health/details', {
        headers: { 'x-shop-pin': '000000' },
      })
    );
    assert.equal(wrong.status, 401);

    // 6. /api/health/details returns structured status with right PIN (unconfigured DB in blank env)
    process.env.SUPABASE_URL = '';
    process.env.NEXT_PUBLIC_SUPABASE_URL = '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    const ok = await GET(
      new NextRequest('http://127.0.0.1:3000/api/health/details', {
        headers: { 'x-shop-pin': '482193' },
      })
    );
    assert.equal(ok.status, 503, 'an unconfigured database is degraded');
    const body = await ok.json();
    assert.equal(body.geminiConfigured, true);
    assert.equal(body.status, 'degraded');
    assert.equal(body.db.status, 'unconfigured');
    assert.equal('GEMINI_API_KEY' in body, false);

    // 7. SUPABASE_URL alone is enough for the server client, as it is for startup
    process.env.SUPABASE_URL = 'https://valid-project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'valid-service-role-key';
    assert.equal(isServerSupabaseConfigured(), true);

    console.log('✅ All 7 env-validation & detailed-health tests passed');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
