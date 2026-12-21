import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { mergeCatalogItems } from '@/lib/tool-dispatcher';

export async function POST(req: NextRequest) {
  // 1. PIN Security Gate
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');

  if (!providedPin || providedPin !== expectedPin) {
    return NextResponse.json({ error: 'Unauthorized: Invalid or missing SHOP_PIN' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { sourceId, targetId, sessionId } = body;

    if (!sourceId || !targetId) {
      return NextResponse.json({ error: 'Both sourceId and targetId are required' }, { status: 400 });
    }

    if (sourceId === targetId) {
      return NextResponse.json({ error: 'Cannot merge an item into itself' }, { status: 400 });
    }

    const supabase = getServerSupabase();
    const result = await mergeCatalogItems({
      sourceId,
      targetId,
      activeSessionId: sessionId,
      supabaseClient: supabase,
    });

    if (result.status === 'error') {
      return NextResponse.json({ error: result.message }, { status: 400 });
    }

    if (sessionId && result.data && result.data.updated_session_rows_count > 0) {
      if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
        (globalThis as any).__broadcastBillUpdate(sessionId);
      }
    }

    if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
      (globalThis as any).__broadcastCatalogUpdate();
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
