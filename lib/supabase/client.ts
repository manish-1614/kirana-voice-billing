/**
 * Kirana Voice Billing — Browser Supabase Client
 * 
 * Safety Boundary (Phase 1 / Option A):
 * Billing tables (sessions, session_items, price_history) are strictly closed to anon access.
 * Customer bill updates are received via the PIN-authenticated server WebSocket gateway.
 * This client is reserved for public read-only catalog queries / autocomplete (items, item_aliases).
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export function isSupabaseConfigured(): boolean {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  return Boolean(
    supabaseUrl && 
    supabaseAnonKey && 
    !supabaseUrl.includes('your-project-ref') && 
    !supabaseAnonKey.includes('your-anon-key')
  );
}

let clientInstance: SupabaseClient | null = null;

export function getBrowserSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (!clientInstance) {
    clientInstance = createClient(supabaseUrl, supabaseAnonKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  }
  return clientInstance;
}
