import { createHash } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { getAllCatalogItems, VARIANT_GROUPS } from '@/lib/catalog-data';
import { inferSellingMode } from '@/lib/billing/pricing';
import { pinsMatch } from '@/lib/ws-auth';

export interface CatalogExportItem {
  id: string;
  canonical_name: string;
  unit_type: string;
  selling_mode: 'loose_weight' | 'fixed_unit';
  current_price: number;
  category: string;
  is_active: boolean;
  replaced_by_item_id: string | null;
  variant_group_id: string | null;
}

export interface CatalogExportAlias {
  item_id: string;
  alias_text: string;
}

export interface CatalogExportVariantGroup {
  id: string;
  group_name: string;
  default_item_id: string | null;
}

export interface CatalogExportVariantGroupAlias {
  variant_group_id: string;
  alias_text: string;
}

export interface CatalogExportPayload {
  items: CatalogExportItem[];
  aliases: CatalogExportAlias[];
  variantGroups: CatalogExportVariantGroup[];
  variantGroupAliases: CatalogExportVariantGroupAlias[];
}

export function computeCatalogEtag(payload: CatalogExportPayload): string {
  const canonical = JSON.stringify(payload);
  return `"sha256-${createHash('sha256').update(canonical, 'utf8').digest('hex')}"`;
}

export async function buildCatalogExportPayload(supabase: any): Promise<CatalogExportPayload> {
  if (!supabase) {
    const allItems = getAllCatalogItems();
    const items: CatalogExportItem[] = allItems.map((i) => ({
      id: i.id,
      canonical_name: i.canonical_name,
      unit_type: i.unit_type,
      selling_mode: i.selling_mode || inferSellingMode(i.unit_type, i.category),
      current_price: Number(i.current_price),
      category: i.category || 'General',
      is_active: i.is_active !== false,
      replaced_by_item_id: i.replaced_by_item_id ?? null,
      variant_group_id: i.variant_group_id ?? null,
    }));

    const aliases: CatalogExportAlias[] = [];
    for (const i of allItems) {
      for (const a of i.aliases || []) {
        aliases.push({ item_id: i.id, alias_text: a });
      }
    }

    const variantGroups: CatalogExportVariantGroup[] = VARIANT_GROUPS.map((g) => ({
      id: g.id,
      group_name: g.group_name,
      default_item_id: g.default_item_id ?? null,
    }));

    const variantGroupAliases: CatalogExportVariantGroupAlias[] = [];
    for (const g of VARIANT_GROUPS) {
      for (const a of g.aliases || []) {
        variantGroupAliases.push({ variant_group_id: g.id, alias_text: a });
      }
    }

    return { items, aliases, variantGroups, variantGroupAliases };
  }

  const [itemsRes, aliasesRes, groupsRes, groupAliasesRes] = await Promise.all([
    supabase
      .from('items')
      .select('id, canonical_name, unit_type, selling_mode, current_price, category, is_active, replaced_by_item_id, variant_group_id')
      .order('canonical_name', { ascending: true }),
    supabase
      .from('item_aliases')
      .select('item_id, alias_text')
      .order('alias_text', { ascending: true }),
    supabase
      .from('variant_groups')
      .select('id, group_name, default_item_id')
      .order('group_name', { ascending: true }),
    supabase
      .from('variant_group_aliases')
      .select('variant_group_id, alias_text')
      .order('alias_text', { ascending: true }),
  ]);

  if (itemsRes.error) throw new Error(itemsRes.error.message);
  if (aliasesRes.error) throw new Error(aliasesRes.error.message);

  const items: CatalogExportItem[] = (itemsRes.data || []).map((row: any) => ({
    id: row.id,
    canonical_name: row.canonical_name,
    unit_type: row.unit_type,
    selling_mode: row.selling_mode || inferSellingMode(row.unit_type, row.category),
    current_price: Number(row.current_price),
    category: row.category || 'General',
    is_active: row.is_active !== false,
    replaced_by_item_id: row.replaced_by_item_id ?? null,
    variant_group_id: row.variant_group_id ?? null,
  }));

  return {
    items,
    aliases: (aliasesRes.data || []).map((r: any) => ({ item_id: r.item_id, alias_text: r.alias_text })),
    variantGroups: (groupsRes.data || []).map((r: any) => ({
      id: r.id,
      group_name: r.group_name,
      default_item_id: r.default_item_id ?? null,
    })),
    variantGroupAliases: (groupAliasesRes.data || []).map((r: any) => ({
      variant_group_id: r.variant_group_id,
      alias_text: r.alias_text,
    })),
  };
}

export async function GET(req: NextRequest) {
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');
  if (expectedPin && !pinsMatch(providedPin, expectedPin)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid Shop PIN' }, { status: 401 });
  }

  try {
    const supabase = getServerSupabase();
    const payload = await buildCatalogExportPayload(supabase);
    const etag = computeCatalogEtag(payload);
    const ifNoneMatch = req.headers.get('if-none-match');

    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch.replace(/^W\//, '') === etag)) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: etag, 'Cache-Control': 'no-cache' },
      });
    }

    return NextResponse.json(payload, {
      status: 200,
      headers: { ETag: etag, 'Cache-Control': 'no-cache' },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Catalog export failed' }, { status: 500 });
  }
}
