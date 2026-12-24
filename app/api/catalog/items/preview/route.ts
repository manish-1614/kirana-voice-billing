import { NextRequest, NextResponse } from 'next/server';
import { pinsMatch } from '@/lib/ws-auth';
import { previewCatalogRate } from '@/lib/catalog-admin';

/** Dry run of a catalogue create or price change; writes nothing. */
export async function POST(req: NextRequest) {
  const expectedPin = process.env.SHOP_PIN || (process.env.NODE_ENV === 'production' ? '' : '1234');
  if (!expectedPin) {
    return NextResponse.json({ error: 'Server PIN is not configured' }, { status: 503 });
  }
  if (!pinsMatch(req.headers.get('x-shop-pin'), expectedPin)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid Shop PIN' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const res = await previewCatalogRate({
      itemId: body.itemId,
      priceText: body.priceText,
      perQuantityText: body.perQuantityText,
      unitType: body.unitType,
      category: body.category,
    });
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ preview: res.data });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Bad request' }, { status: 400 });
  }
}
