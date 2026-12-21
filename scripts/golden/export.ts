/**
 * Exports golden parity fixtures from the authoritative TypeScript domain implementations (P4.1).
 *
 * Usage:
 *   pnpm golden:update  — writes contracts/golden/*.golden.json and catalog.fixture.json
 *   pnpm golden:check   — regenerates in memory and exits 1 on any diff
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseSpokenQuantity, CatalogUnitType } from '../../lib/quantity-parser';
import { parsePricePhrase } from '../../lib/price-parser';
import { inferSellingMode, calculateLineTotal, SellingMode } from '../../lib/billing/pricing';
import { normalizeHinglish, trigramSimilarity, resolveItem } from '../../lib/item-resolver';
import { SEED_CATALOG, VARIANT_GROUPS } from '../../lib/catalog-data';

const ROOT = path.resolve(__dirname, '..', '..');
const GOLDEN_DIR = path.join(ROOT, 'contracts', 'golden');
const INPUTS_DIR = path.join(GOLDEN_DIR, 'inputs');

function readJson(name: string): any {
  return JSON.parse(fs.readFileSync(path.join(INPUTS_DIR, name), 'utf-8'));
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

async function generateAll(): Promise<Record<string, string>> {
  const outputs: Record<string, string> = {};

  // 1. Catalog snapshot used by Kotlin resolver parity tests
  outputs['catalog.fixture.json'] = stableJson({
    items: SEED_CATALOG,
    variantGroups: VARIANT_GROUPS,
  });

  // 2. Quantity parser golden
  const qInputs: { rawText: string; unit: CatalogUnitType }[] = readJson('quantity.inputs.json');
  outputs['quantity.golden.json'] = stableJson(
    qInputs.map((inp) => ({
      input: inp,
      output: parseSpokenQuantity(inp.rawText, inp.unit),
    }))
  );

  // 3. Price parser golden
  const pInputs: (string | number | null)[] = readJson('price.inputs.json');
  outputs['price.golden.json'] = stableJson(
    pInputs.map((inp) => ({
      input: inp,
      output: parsePricePhrase(inp),
    }))
  );

  // 4. Pricing golden
  const prInputs: {
    inferSellingMode: { unit: string; category?: string }[];
    calculateLineTotal: { sellingMode: SellingMode; unit: string; quantity: number; unitPrice: number; isPriceOverride?: boolean }[];
  } = readJson('pricing.inputs.json');
  outputs['pricing.golden.json'] = stableJson({
    inferSellingMode: prInputs.inferSellingMode.map((inp) => ({
      input: inp,
      output: inferSellingMode(inp.unit, inp.category),
    })),
    calculateLineTotal: prInputs.calculateLineTotal.map((inp) => {
      try {
        return { input: inp, ok: true, output: calculateLineTotal(inp) };
      } catch (err: any) {
        return { input: inp, ok: false, error: err.message };
      }
    }),
  });

  // 5. Resolver golden (in-memory fallback against SEED_CATALOG)
  const rInputs: {
    normalizeHinglish: string[];
    trigramSimilarity: [string, string][];
    resolve: string[];
  } = readJson('resolver.inputs.json');
  const resolveResults = [];
  for (const query of rInputs.resolve) {
    const res = await resolveItem(query, { forceFallback: true });
    resolveResults.push({
      query,
      status: res.status,
      itemId: res.item?.id ?? null,
      canonicalName: res.item?.canonical_name ?? null,
      similarity: res.item?.similarity ?? null,
      isExact: res.item?.is_exact ?? null,
      variantGroupId: res.item?.variant_group_id ?? null,
      candidateIds: res.candidates?.map((c) => c.id) ?? null,
    });
  }
  outputs['resolver.golden.json'] = stableJson({
    normalizeHinglish: rInputs.normalizeHinglish.map((input) => ({
      input,
      output: normalizeHinglish(input),
    })),
    trigramSimilarity: rInputs.trigramSimilarity.map(([a, b]) => ({
      a,
      b,
      output: trigramSimilarity(a, b),
    })),
    resolve: resolveResults,
  });

  return outputs;
}

async function main() {
  const mode = process.argv.includes('--check') ? 'check' : 'update';
  const generated = await generateAll();

  if (mode === 'update') {
    fs.mkdirSync(GOLDEN_DIR, { recursive: true });
    for (const [file, content] of Object.entries(generated)) {
      fs.writeFileSync(path.join(GOLDEN_DIR, file), content, 'utf-8');
    }
    console.log(`✅ Updated ${Object.keys(generated).length} golden fixture files in contracts/golden/`);
    return;
  }

  let mismatches = 0;
  for (const [file, expected] of Object.entries(generated)) {
    const target = path.join(GOLDEN_DIR, file);
    if (!fs.existsSync(target)) {
      console.error(`FAIL: missing golden file contracts/golden/${file} (run pnpm golden:update)`);
      mismatches++;
      continue;
    }
    const actual = fs.readFileSync(target, 'utf-8').replace(/\r\n/g, '\n');
    if (actual !== expected) {
      console.error(`FAIL: drift detected in contracts/golden/${file} (run pnpm golden:update to review diff)`);
      mismatches++;
    }
  }
  if (mismatches > 0) {
    process.exit(1);
  }
  console.log(`✅ All ${Object.keys(generated).length} golden fixtures match TS implementations.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
