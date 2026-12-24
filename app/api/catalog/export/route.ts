import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { buildCatalogExportPayload, computeCatalogEtag } from '@/lib/catalog-export';
import { pinsMatch } from '@/lib/ws-auth';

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
