import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import {
  registerCatalogItemAndAddLine,
  getOrCreateActiveSession,
} from '@/lib/tool-dispatcher';

export async function POST(req: NextRequest) {
  // 1. PIN Security Gate
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');

  if (!providedPin || providedPin !== expectedPin) {
    return NextResponse.json({ error: 'Unauthorized: Invalid or missing SHOP_PIN' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const {
      sessionId,
      canonicalName,
      aliasText,
      sellingMode,
      unitType,
      price,
      perQuantityText,
      quantity,
      spokenQuantityLabel,
      category,
    } = body;

    if (!sessionId) {
      return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
    }
    if (!canonicalName) {
      return NextResponse.json({ error: 'canonicalName is required' }, { status: 400 });
    }
    if (price === undefined || price === null) {
      return NextResponse.json({ error: 'price is required' }, { status: 400 });
    }
    if (quantity === undefined || quantity === null) {
      return NextResponse.json({ error: 'quantity is required' }, { status: 400 });
    }

    const context = await getOrCreateActiveSession(sessionId);
    const supabase = getServerSupabase();

    const result = await registerCatalogItemAndAddLine(
      {
        canonicalName,
        aliasText,
        sellingMode: sellingMode || (unitType === 'kg' ? 'loose_weight' : 'fixed_unit'),
        unitType: unitType || 'kg',
        price: Number(price),
        perQuantityText,
        quantity: Number(quantity),
        spokenQuantityLabel,
        category,
      },
      context,
      supabase
    );

    if (result.status === 'error' || result.status === 'no_active_session') {
      return NextResponse.json({ error: result.message }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
