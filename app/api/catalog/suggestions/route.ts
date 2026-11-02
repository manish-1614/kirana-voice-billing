import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { getAllCatalogItems } from '@/lib/catalog-data';

export interface CatalogSuggestion {
  id: string;
  canonical_name: string;
  unit_type: string;
  current_price: number;
  matched_alias?: string;
}

export async function GET(req: NextRequest) {
  // 1. PIN Security Gate (Stage 1 & Stage 12)
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');

  if (!providedPin || providedPin !== expectedPin) {
    return NextResponse.json({ error: 'Unauthorized: Invalid or missing SHOP_PIN' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const query = (searchParams.get('q') || '').trim();

  if (!query) {
    return NextResponse.json({ suggestions: [] });
  }

  const cleanQuery = query.toLowerCase();
  const supabase = getServerSupabase();

  if (supabase) {
    try {
      // 1. Search canonical names matching substring (case-insensitive)
      const { data: nameMatches } = await supabase
        .from('items')
        .select('id, canonical_name, unit_type, current_price')
        .ilike('canonical_name', `%${query}%`)
        .limit(5);

      const seenIds = new Set<string>();
      const results: CatalogSuggestion[] = [];

      if (Array.isArray(nameMatches)) {
        for (const item of nameMatches) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            results.push({
              id: item.id,
              canonical_name: item.canonical_name,
              unit_type: item.unit_type,
              current_price: Number(item.current_price),
            });
          }
        }
      }

      // 2. If under 5, search aliases matching substring
      if (results.length < 5) {
        const { data: aliasMatches } = await supabase
          .from('item_aliases')
          .select('alias_text, item_id, items(id, canonical_name, unit_type, current_price)')
          .ilike('alias_text', `%${query}%`)
          .limit(10);

        if (Array.isArray(aliasMatches)) {
          for (const am of aliasMatches) {
            if (results.length >= 5) break;
            const item: any = am.items;
            if (item && !seenIds.has(item.id)) {
              seenIds.add(item.id);
              results.push({
                id: item.id,
                canonical_name: item.canonical_name,
                unit_type: item.unit_type,
                current_price: Number(item.current_price),
                matched_alias: am.alias_text,
              });
            }
          }
        }
      }

      return NextResponse.json({ suggestions: results.slice(0, 5) });
    } catch (err) {
      console.warn('[Suggestions API] Supabase search failed, falling back to in-memory catalog:', err);
    }
  }

  // In-memory fallback
  const allItems = getAllCatalogItems();
  const seenIds = new Set<string>();
  const suggestions: CatalogSuggestion[] = [];

  // Pass 1: Canonical names
  for (const item of allItems) {
    if (suggestions.length >= 5) break;
    if (item.canonical_name.toLowerCase().includes(cleanQuery)) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        suggestions.push({
          id: item.id,
          canonical_name: item.canonical_name,
          unit_type: item.unit_type,
          current_price: item.current_price,
        });
      }
    }
  }

  // Pass 2: Aliases
  if (suggestions.length < 5) {
    for (const item of allItems) {
      if (suggestions.length >= 5) break;
      if (seenIds.has(item.id)) continue;
      const matchedAlias = item.aliases.find((a) => a.toLowerCase().includes(cleanQuery));
      if (matchedAlias) {
        seenIds.add(item.id);
        suggestions.push({
          id: item.id,
          canonical_name: item.canonical_name,
          unit_type: item.unit_type,
          current_price: item.current_price,
          matched_alias: matchedAlias,
        });
      }
    }
  }

  return NextResponse.json({ suggestions: suggestions.slice(0, 5) });
}
