/**
 * Unit tests for Tiered Item Resolver
 */

import { resolveItem, trigramSimilarity, normalizeHinglish, normalizeResolverRows } from './item-resolver';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

export async function runResolverTests() {
  console.log('--- Running Item Resolver Test Suite ---');

  // 1. Trigram Engine Validation
  const sim1 = trigramSimilarity('chini', 'chini');
  assert(sim1 === 1.0, 'Identical strings must have similarity 1.0');

  const sim2 = trigramSimilarity('aashirvaad', 'aashirvad');
  assert(sim2 > 0.5, 'aashirvaad vs aashirvad similarity must be above 0.5');

  // 2. Phonetic Normalization (Handling short Hinglish double-letter quirks)
  const norm1 = normalizeHinglish('Cheeni');
  assert(norm1 === 'chini', 'Cheeni must normalize to chini');

  const norm2 = normalizeHinglish('atta');
  const norm3 = normalizeHinglish('aata');
  assert(norm2 === norm3 && norm2 === 'ata', 'atta and aata must both phonetically normalize to ata');

  // 3. Exact Match (deterministic in-memory fallback)
  const testOpts = { forceFallback: true };
  let r = await resolveItem('chini', testOpts);
  assert(r.status === 'ok' && r.item?.canonical_name === 'Sugar (Chini)', 'Exact "chini" -> Sugar');

  r = await resolveItem('sarso tel', testOpts);
  assert(r.status === 'ok' && r.item?.canonical_name === 'Mustard Oil (Kachhi Ghani)', 'Exact "sarso tel" -> Mustard Oil');

  // 4. Phonetic & Fuzzy Variation
  r = await resolveItem('cheeni', testOpts);
  assert(r.status === 'ok' && r.item?.canonical_name === 'Sugar (Chini)', 'Phonetic "cheeni" -> Sugar');

  r = await resolveItem('aashirvad aata', testOpts);
  assert(r.status === 'ok' && r.item?.canonical_name === 'Aashirvaad Atta', 'Fuzzy "aashirvad aata" -> Aashirvaad Atta');

  // 5. Ambiguity Margin Check (e.g. generic "dal" matches multiple dals closely)
  r = await resolveItem('dal', testOpts);
  assert(
    r.status === 'ambiguous' && (r.candidates?.length ?? 0) >= 2,
    'Generic "dal" must be flagged as ambiguous with multiple candidates'
  );
  console.log('   Ambiguity candidates for "dal":', r.candidates?.map(c => `${c.canonical_name} (${c.similarity})`).join(', '));

  // 6. Unknown SKU
  r = await resolveItem('pizza cheese burst', testOpts);
  assert(r.status === 'not_found', 'Unknown item must return not_found');

  // 7. Variant Group Default Resolution: "usna chawal" -> default "Usna Chawal (Baba)"
  r = await resolveItem('usna chawal', testOpts);
  assert(r.status === 'ok', 'Group alias "usna chawal" must resolve to ok');
  assert(r.item?.canonical_name === 'Usna Chawal (Baba)', `Expected default "Usna Chawal (Baba)", got ${r.item?.canonical_name}`);
  assert(r.item?.available_variants?.length === 5, `Expected 5 Usna variants, got ${r.item?.available_variants?.length}`);
  console.log('✅ Passed: Group alias "usna chawal" resolved to default variant (Baba) with 5 alternatives.');

  // 8. Variant Group Default Resolution: "namak" -> default "Tata Salt 1kg"
  r = await resolveItem('namak', testOpts);
  assert(r.status === 'ok', 'Group alias "namak" must resolve to ok');
  assert(r.item?.canonical_name === 'Tata Salt 1kg', `Expected default "Tata Salt 1kg", got ${r.item?.canonical_name}`);
  assert(r.item?.available_variants?.length === 2, `Expected 2 Salt variants, got ${r.item?.available_variants?.length}`);
  console.log('✅ Passed: Group alias "namak" resolved to default variant (Tata Salt 1kg) with alternatives.');

  // 9. Exact SKU Resolution for a variant: "baskathi" -> "Usna Chawal (Baskathi)"
  r = await resolveItem('baskathi', testOpts);
  assert(r.status === 'ok', 'Specific SKU alias "baskathi" must resolve to ok');
  assert(r.item?.canonical_name === 'Usna Chawal (Baskathi)', `Expected "Usna Chawal (Baskathi)", got ${r.item?.canonical_name}`);
  assert(r.item?.current_price === 42, `Expected Rs 42, got ${r.item?.current_price}`);
  assert(r.item?.available_variants?.length === 5, `Expected 5 Usna variants on SKU item, got ${r.item?.available_variants?.length}`);
  console.log('✅ Passed: Specific variant "baskathi" resolved to Baskathi SKU with alternatives.');

  // 10. Dependency injection seam test with mock Supabase client
  let mockRpcCalled = false as boolean;
  const mockSupabase = {
    from: () => ({
      select: () => ({
        ilike: () => ({
          maybeSingle: async () => ({ data: null }),
        }),
      }),
    }),
    rpc: async (fnName: string, params: any) => {
      mockRpcCalled = true;
      assert(fnName === 'resolve_item_by_alias', `Expected resolve_item_by_alias, got ${fnName}`);
      return {
        data: [{
          id: 'mock-sku-1',
          canonical_name: 'Mock Rice',
          unit_type: 'kg',
          current_price: 50,
          matched_alias: 'mock chawal',
          similarity: 1.0,
          is_exact: true,
        }],
        error: null,
      };
    },
  };
  const mockRes = await resolveItem('mock chawal', { supabaseClient: mockSupabase });
  assert(mockRpcCalled === true, 'Mock Supabase RPC must be called when client is injected');
  assert(mockRes.status === 'ok' && mockRes.item?.canonical_name === 'Mock Rice', 'Mock item resolved from injected client');
  console.log('✅ Passed: Dependency injection with mock Supabase client operates deterministically.');

  // 11. DB-shaped RPC rows use `item_id` (A7): resolved item and ambiguous candidates must expose `id`
  const dbRows = (rows: any[]) => ({
    from: () => ({ select: () => ({ ilike: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    rpc: async () => ({ data: rows, error: null }),
  });
  const dbShapedOk = await resolveItem('db shaped chawal', {
    supabaseClient: dbRows([
      { item_id: 'db-sku-1', canonical_name: 'DB Rice', unit_type: 'kg', current_price: 55, matched_alias: 'db shaped chawal', similarity: 1.0, is_exact: true },
    ]),
  });
  assert(dbShapedOk.status === 'ok' && dbShapedOk.item?.id === 'db-sku-1', `item_id must map to id, got ${dbShapedOk.item?.id}`);

  const dbShapedAmbiguous = await resolveItem('db shaped dal', {
    supabaseClient: dbRows([
      { item_id: 'db-dal-1', canonical_name: 'DB Dal A', unit_type: 'kg', current_price: 100, matched_alias: 'db dal a', similarity: 0.80, is_exact: false },
      { item_id: 'db-dal-2', canonical_name: 'DB Dal B', unit_type: 'kg', current_price: 110, matched_alias: 'db dal b', similarity: 0.78, is_exact: false },
    ]),
  });
  assert(dbShapedAmbiguous.status === 'ambiguous', `Expected ambiguous, got ${dbShapedAmbiguous.status}`);
  const candIds = (dbShapedAmbiguous.candidates || []).map((c) => c.id);
  assert(candIds.length === 2 && candIds.every((id) => typeof id === 'string' && id.startsWith('db-dal-')), `Ambiguous candidates must carry ids, got ${JSON.stringify(candIds)}`);
  const alreadyId = normalizeResolverRows([{ id: 'x', item_id: 'y' }]);
  assert(alreadyId[0].id === 'x', 'existing id must not be overwritten by item_id');
  console.log('✅ Passed: RPC rows with item_id are normalised to id (single and ambiguous candidates).');

  console.log('✅ All Item Resolver Tests Passed Successfully!');
}

if (typeof require !== 'undefined' && require.main === module) {
  runResolverTests().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
