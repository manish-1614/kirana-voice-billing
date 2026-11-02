import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import {
  createNewSession,
  getOrCreateActiveSession,
  dispatchToolCall,
  IN_MEMORY_SESSIONS,
} from '@/lib/tool-dispatcher';

function verifyShopPin(req: NextRequest): boolean {
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');
  return Boolean(providedPin && providedPin === expectedPin);
}

export async function GET(req: NextRequest) {
  // 1. PIN Security Gate
  if (!verifyShopPin(req)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid or missing SHOP_PIN' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const date = searchParams.get('date');
  const startDate = searchParams.get('startDate');
  const endDate = searchParams.get('endDate');
  const tokenParam = searchParams.get('token');
  const tokenNumber = tokenParam ? parseInt(tokenParam, 10) : undefined;
  const status = searchParams.get('status');
  const cursor = searchParams.get('cursor');
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '20', 10), 1), 50);

  const supabase = getServerSupabase();

  if (!supabase) {
    // In-memory / offline search
    let all = Array.from(IN_MEMORY_SESSIONS.values()).map((s: any) => ({
      id: s.sessionId || s.id,
      customer_number: s.customerNumber || s.customer_number,
      session_date: s.sessionDate || s.session_date,
      status: s.status,
      customer_name: s.customerName || s.customer_name || null,
      subtotal: s.subtotal || 0,
      created_at: s.createdAt || s.created_at || new Date().toISOString(),
      closed_at: s.closedAt || s.closed_at || null,
    }));

    // Filter by customer name
    if (search) {
      all = all.filter((s) => s.customer_name && s.customer_name.toLowerCase().includes(search));
    }

    // Filter by single date
    if (date) {
      all = all.filter((s) => s.session_date === date);
    }

    // Filter by date range
    if (startDate) {
      all = all.filter((s) => s.session_date >= startDate);
    }
    if (endDate) {
      all = all.filter((s) => s.session_date <= endDate);
    }

    // Filter by token number
    if (tokenNumber !== undefined && !isNaN(tokenNumber)) {
      all = all.filter((s) => s.customer_number === tokenNumber);
    }

    // Filter by status
    if (status && status !== 'all') {
      all = all.filter((s) => s.status === status);
    }

    // Sort by created_at desc
    all.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    // Cursor pagination (cursor is created_at)
    let startIndex = 0;
    if (cursor) {
      const idx = all.findIndex((s) => s.created_at < cursor);
      if (idx !== -1) {
        startIndex = idx;
      } else {
        startIndex = all.length;
      }
    }

    const paged = all.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < all.length;
    const nextCursor = hasMore && paged.length > 0 ? paged[paged.length - 1].created_at : null;

    return NextResponse.json({
      sessions: paged,
      nextCursor,
      hasMore,
    });
  }

  // Authoritative Supabase query
  let query = supabase
    .from('sessions')
    .select('id, session_date, customer_number, customer_name, status, subtotal, created_at, closed_at')
    .order('created_at', { ascending: false });

  if (search) {
    query = query.ilike('customer_name', `%${search}%`);
  }

  if (date) {
    query = query.eq('session_date', date);
  }

  if (startDate) {
    query = query.gte('session_date', startDate);
  }

  if (endDate) {
    query = query.lte('session_date', endDate);
  }

  if (tokenNumber !== undefined && !isNaN(tokenNumber)) {
    query = query.eq('customer_number', tokenNumber);
  }

  if (status && status !== 'all') {
    query = query.eq('status', status);
  }

  if (cursor) {
    query = query.lt('created_at', cursor);
  }

  query = query.limit(limit + 1);

  const { data: rows, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const items = rows || [];
  const hasMore = items.length > limit;
  const sessions = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore && sessions.length > 0 ? sessions[sessions.length - 1].created_at : null;

  return NextResponse.json({
    sessions,
    nextCursor,
    hasMore,
  });
}

export async function POST(req: NextRequest) {
  // 1. PIN Security Gate
  if (!verifyShopPin(req)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid or missing SHOP_PIN' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action || 'create';
    const supabase = getServerSupabase();

    if (action === 'create') {
      const newSession = await createNewSession();
      return NextResponse.json({ session: newSession });
    }

    if (action === 'get_active') {
      const active = await getOrCreateActiveSession(body.sessionId);
      return NextResponse.json({ session: active });
    }

    if (action === 'update_customer_name') {
      const { sessionId, customerName } = body;
      if (!sessionId) {
        return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
      }

      const cleanName = (customerName || '').trim();

      if (!supabase) {
        const mem = IN_MEMORY_SESSIONS.get(sessionId);
        if (!mem) {
          return NextResponse.json({ error: 'Session not found' }, { status: 404 });
        }
        if (mem.status === 'finalized' || mem.status === 'closed') {
          return NextResponse.json({ error: 'Cannot update customer name on a finalized bill' }, { status: 403 });
        }
        (mem as any).customerName = cleanName;
        return NextResponse.json({ success: true, sessionId, customerName: cleanName });
      }

      // Authoritative database check
      const { data: sess, error: fetchErr } = await supabase
        .from('sessions')
        .select('id, status')
        .eq('id', sessionId)
        .maybeSingle();

      if (fetchErr || !sess) {
        return NextResponse.json({ error: 'Session not found' }, { status: 404 });
      }

      if (sess.status === 'finalized' || sess.status === 'closed') {
        return NextResponse.json({ error: 'Cannot update customer name on a finalized bill' }, { status: 403 });
      }

      const { error: updateErr } = await supabase
        .from('sessions')
        .update({ customer_name: cleanName || null })
        .eq('id', sessionId);

      if (updateErr) {
        return NextResponse.json({ error: updateErr.message }, { status: 500 });
      }

      if (typeof (globalThis as any).__broadcastBillUpdate === 'function') {
        (globalThis as any).__broadcastBillUpdate(sessionId);
      }

      return NextResponse.json({ success: true, sessionId, customerName: cleanName });
    }

    if (action === 'finalize') {
      const { sessionId } = body;
      if (!sessionId) {
        return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
      }
      const active = await getOrCreateActiveSession(sessionId);
      const res = await dispatchToolCall('finalize_bill', {}, active, supabase);
      return NextResponse.json(res);
    }

    if (action === 'reopen') {
      const { sessionId, tokenNumber } = body;
      const active = await getOrCreateActiveSession(sessionId);
      const targetToken = tokenNumber || active.customerNumber;
      const res = await dispatchToolCall('reopen_bill', { token_number: targetToken }, active, supabase);
      return NextResponse.json(res);
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
