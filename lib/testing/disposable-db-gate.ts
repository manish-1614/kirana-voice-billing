/**
 * Kirana Voice Billing — Disposable Database Safety Gate
 * 
 * Enforces safety boundary: prevents database integration tests from running
 * against local .env.local or production Supabase projects.
 * 
 * Fails closed unless explicitly enabled with ALLOW_DISPOSABLE_DB_TESTS=true
 * and configured with a dedicated DISPOSABLE_TEST_DB_URL.
 */

import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface DisposableGateConfig {
  allowed: boolean;
  disposableUrl?: string;
  client?: SupabaseClient;
  rejectionReason?: string;
}

/**
 * Checks whether disposable database execution is explicitly authorized.
 * Never prints secret keys or sensitive URLs.
 */
export function verifyDisposableDbGate(): DisposableGateConfig {
  const allowGate = process.env.ALLOW_DISPOSABLE_DB_TESTS;
  if (allowGate !== 'true') {
    return {
      allowed: false,
      rejectionReason:
        'Database integration tests are gated. To run against a disposable database, set ALLOW_DISPOSABLE_DB_TESTS=true.',
    };
  }

  const disposableUrl = process.env.DISPOSABLE_TEST_DB_URL || '';
  const disposableKey = process.env.DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY || '';

  if (!disposableUrl || !disposableKey) {
    return {
      allowed: false,
      rejectionReason:
        'DISPOSABLE_TEST_DB_URL and DISPOSABLE_TEST_DB_SERVICE_ROLE_KEY must both be set when ALLOW_DISPOSABLE_DB_TESTS=true.',
    };
  }

  // Guard against pointing at the same project as NEXT_PUBLIC_SUPABASE_URL
  const configuredProjectUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  if (configuredProjectUrl && disposableUrl.trim().toLowerCase() === configuredProjectUrl.trim().toLowerCase()) {
    return {
      allowed: false,
      rejectionReason:
        'Safety violation: DISPOSABLE_TEST_DB_URL matches NEXT_PUBLIC_SUPABASE_URL. Disposable database tests must use a distinct, isolated test project.',
    };
  }

  try {
    const client = createClient(disposableUrl, disposableKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    return {
      allowed: true,
      disposableUrl,
      client,
    };
  } catch (err: any) {
    return {
      allowed: false,
      rejectionReason: `Failed to construct disposable client: ${err.message}`,
    };
  }
}

/**
 * Throws or exits if disposable database tests are not authorized.
 */
export function assertDisposableDbGate(): SupabaseClient {
  const gate = verifyDisposableDbGate();
  if (!gate.allowed || !gate.client) {
    throw new Error(`[DisposableDbGate] REJECTED: ${gate.rejectionReason}`);
  }
  return gate.client;
}
