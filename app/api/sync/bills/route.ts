import { NextRequest, NextResponse } from 'next/server';
import { getServerSupabase } from '@/lib/supabase/server';
import { IN_MEMORY_SESSIONS, IN_MEMORY_SESSION_ITEMS } from '@/lib/tool-dispatcher';
import { pinsMatch } from '@/lib/ws-auth';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(req: NextRequest) {
  const expectedPin = process.env.SHOP_PIN || '1234';
  const providedPin = req.headers.get('x-shop-pin');
  if (expectedPin && !pinsMatch(providedPin, expectedPin)) {
    return NextResponse.json({ error: 'Unauthorized: Invalid Shop PIN' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const from = searchParams.get('from');
  const to = searchParams.get('to');

  if (!from || !DATE_RE.test(from)) {
    return NextResponse.json({ error: 'Valid "from" date (YYYY-MM-DD) is required' }, { status: 400 });
  }
  if (to && !DATE_RE.test(to)) {
    return NextResponse.json({ error: 'Valid "to" date (YYYY-MM-DD) is required' }, { status: 400 });
  }

  const endDate = to || from;
  if (from > endDate) {
    return NextResponse.json({ error: '"from" date must not be after "to" date' }, { status: 400 });
  }

  const supabase = getServerSupabase();
  if (!supabase) {
    const sessions = Array.from(IN_MEMORY_SESSIONS.values())
      .filter((s: any) => {
        const d = s.sessionDate || s.session_date || '';
        return d >= from && d <= endDate;
      })
      .map((s: any) => {
        const id = s.sessionId || s.id;
        const lines = (IN_MEMORY_SESSION_ITEMS.get(id) || []).map((row: any) => ({
          id: row.id,
          session_id: id,
          item_id: row.item_id,
          canonical_name: row.items?.canonical_name || 'Unknown Item',
          quantity: Number(row.quantity),
          unit: row.unit,
          spoken_quantity_label: row.spoken_quantity_label,
          unit_price_used: Number(row.unit_price_used),
          is_price_override: Boolean(row.is_price_override),
          line_total: Number(row.line_total),
          created_at: row.created_at || null,
        }));
        return {
          id,
          customer_number: s.customerNumber ?? s.customer_number ?? 0,
          session_date: s.sessionDate || s.session_date,
          status: s.status || 'open',
          customer_name: s.customerName ?? s.customer_name ?? null,
          subtotal: lines.reduce((sum: number, l: any) => sum + Number(l.line_total || 0), 0),
          created_at: s.createdAt || s.created_at || null,
          closed_at: s.closedAt || s.closed_at || null,
          lines,
        };
      });

    return NextResponse.json({ sessions, from, to: endDate });
  }

  try {
    const { data: sessionRows, error: sessErr } = await supabase
      .from('sessions')
      .select('id, customer_number, session_date, status, customer_name, subtotal, created_at, closed_at')
      .gte('session_date', from)
      .lte('session_date', endDate)
      .order('session_date', { ascending: false })
      .order('customer_number', { ascending: false });

    if (sessErr) {
      return NextResponse.json({ error: sessErr.message }, { status: 500 });
    }

    const ids = (sessionRows || []).map((s: any) => s.id);
    let linesBySession = new Map<string, any[]>();

    if (ids.length > 0) {
      const { data: lineRows, error: lineErr } = await supabase
        .from('session_items')
        .select('id, session_id, item_id, quantity, unit, spoken_quantity_label, unit_price_used, is_price_override, line_total, created_at, items(canonical_name)')
        .in('session_id', ids)
        .order('created_at', { ascending: true });

      if (lineErr) {
        return NextResponse.json({ error: lineErr.message }, { status: 500 });
      }

      for (const row of lineRows || []) {
        const list = linesBySession.get(row.session_id) || [];
        list.push({
          id: row.id,
          session_id: row.session_id,
          item_id: row.item_id,
          canonical_name: (row as any).items?.canonical_name || 'Unknown Item',
          quantity: Number(row.quantity),
          unit: row.unit,
          spoken_quantity_label: row.spoken_quantity_label,
          unit_price_used: Number(row.unit_price_used),
          is_price_override: Boolean(row.is_price_override),
          line_total: Number(row.line_total),
          created_at: row.created_at || null,
        });
        linesBySession.set(row.session_id, list);
      }
    }

    const sessions = (sessionRows || []).map((s: any) => ({
      ...s,
      subtotal: Number(s.subtotal ?? 0),
      lines: linesBySession.get(s.id) || [],
    }));

    return NextResponse.json({ sessions, from, to: endDate });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to export bills' }, { status: 500 });
  }
}
