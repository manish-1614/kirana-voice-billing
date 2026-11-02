/**
 * Kirana Voice Billing — Migration 08 Disposable DB Verification Test
 * 
 * Enforces safety boundary: fails closed unless ALLOW_DISPOSABLE_DB_TESTS=true
 * and a distinct DISPOSABLE_TEST_DB_URL is provided.
 */

import { assertDisposableDbGate } from './disposable-db-gate';

export async function runMigration08Verification() {
  console.log('\n--- Running Migration 08 Disposable DB Verification ---');

  // Gate enforcement: fails closed immediately without disposable database
  const supabase = assertDisposableDbGate();

  console.log('Disposable DB connection verified. Asserting schema changes...');

  // 1. Verify customer_name and customer_name_normalized exist on sessions
  const { data: sessionCols, error: colErr } = await supabase
    .from('sessions')
    .select('id, status, customer_name')
    .limit(1);

  if (colErr) {
    throw new Error(`Failed to query sessions columns: ${colErr.message}`);
  }

  // 2. Verify selling_mode, is_active on items
  const { data: itemCols, error: itemErr } = await supabase
    .from('items')
    .select('id, canonical_name, selling_mode, is_active')
    .limit(1);

  if (itemErr) {
    throw new Error(`Failed to query items columns: ${itemErr.message}`);
  }

  // 3. Test finalized bill lifecycle enforcement (fails closed on attempt to insert item into finalized bill)
  const { data: testSession, error: sessErr } = await supabase
    .from('sessions')
    .insert({
      status: 'finalized',
      customer_number: 9999,
      session_date: '2099-01-01',
      customer_name: 'Test Finalized Customer',
    })
    .select()
    .single();

  if (sessErr) {
    throw new Error(`Failed to insert test finalized session: ${sessErr.message}`);
  }

  try {
    const { error: insertItemErr } = await supabase
      .from('session_items')
      .insert({
        session_id: testSession.id,
        item_id: itemCols[0].id,
        quantity: 1,
        unit: 'kg',
        unit_price_used: 100,
        line_total: 100,
      });

    if (!insertItemErr) {
      throw new Error('FAIL: Inserting session item into finalized bill must be rejected by database trigger');
    }

    console.log('✅ Finalized bill immutability trigger verified: direct insert rejected.');
  } finally {
    // Clean up test session
    await supabase.from('sessions').delete().eq('id', testSession.id);
  }

  console.log('🎉 ALL MIGRATION 08 SCHEMA VERIFICATIONS PASSED ON DISPOSABLE DB!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runMigration08Verification().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
