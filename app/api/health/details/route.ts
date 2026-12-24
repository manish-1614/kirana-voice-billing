import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { pinsMatch } from '@/lib/ws-auth';

/**
 * PIN-protected detailed health check (R4.5).
 * Public `/api/health` stays minimal and does not probe external services.
 * Never returns secrets or raw error stacks.
 */
export async function GET(req: NextRequest) {
  const expectedPin = process.env.SHOP_PIN || (process.env.NODE_ENV === 'production' ? '' : '1234');
  if (!expectedPin) {
    return NextResponse.json({ error: 'Server PIN is not configured' }, { status: 503 });
  }
  const providedPin = req.headers.get('x-shop-pin');
  if (!pinsMatch(providedPin, expectedPin)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid Shop PIN' }, { status: 401 });
  }

  const geminiKey = process.env.GEMINI_API_KEY || '';
  const geminiConfigured =
    geminiKey.trim().length > 0 &&
    !geminiKey.includes('your-gemini-api-key') &&
    !geminiKey.includes('placeholder');

  const supabase = getServerSupabase();
  let dbStatus: 'ok' | 'unconfigured' | 'error' = 'unconfigured';
  let dbLatencyMs: number | null = null;

  if (supabase) {
    const start = Date.now();
    try {
      const { error } = await supabase.from('items').select('id').limit(1);
      dbLatencyMs = Date.now() - start;
      dbStatus = error ? 'error' : 'ok';
    } catch {
      dbLatencyMs = Date.now() - start;
      dbStatus = 'error';
    }
  }

  const healthy = dbStatus === 'ok' && geminiConfigured;
  return NextResponse.json(
    {
      status: healthy ? 'ok' : 'degraded',
      db: { status: dbStatus, latencyMs: dbLatencyMs },
      geminiConfigured,
      timestamp: new Date().toISOString(),
    },
    { status: dbStatus === 'error' ? 503 : 200 }
  );
}
