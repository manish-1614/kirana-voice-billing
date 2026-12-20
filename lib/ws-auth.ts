/**
 * Shop PIN authentication helpers (P0.4, audit finding A4).
 *
 * - Constant-time PIN comparison (crypto.timingSafeEqual on SHA-256 digests, so
 *   length differences do not leak either).
 * - PIN extraction: `x-shop-pin` header (native clients) with `?pin=` as the browser fallback.
 * - In-memory failure rate limiter: N failures per window per client key, then HTTP 429.
 *
 * Pure and dependency-free so it can be unit-tested without starting the server.
 */

import { createHash, timingSafeEqual } from 'crypto';

export const AUTH_MAX_FAILURES = 10;
export const AUTH_WINDOW_MS = 5 * 60 * 1000;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time PIN comparison. Returns false for any non-string input. */
export function pinsMatch(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string') return false;
  return timingSafeEqual(digest(provided), digest(expected));
}

function firstValue(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Header `x-shop-pin` wins; `?pin=` query value is the fallback. */
export function extractPin(
  headers: Record<string, string | string[] | undefined>,
  query: Record<string, string | string[] | undefined> = {}
): string | undefined {
  return firstValue(headers['x-shop-pin']) ?? firstValue(query.pin);
}

/**
 * Client key for rate limiting. Behind Cloud Run, `x-forwarded-for` is appended to by
 * the Google front end, so the rightmost entry is the one a caller cannot forge.
 */
export function getClientKey(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress?: string
): string {
  const xff = firstValue(headers['x-forwarded-for']);
  if (xff) {
    const parts = xff.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return remoteAddress || 'unknown';
}

export class AuthRateLimiter {
  private failures = new Map<string, number[]>();

  constructor(
    private readonly maxFailures: number = AUTH_MAX_FAILURES,
    private readonly windowMs: number = AUTH_WINDOW_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.failures.get(key) || []).filter((t) => t > cutoff);
    if (list.length === 0) this.failures.delete(key);
    else this.failures.set(key, list);
    return list;
  }

  isBlocked(key: string): boolean {
    return this.recent(key).length >= this.maxFailures;
  }

  recordFailure(key: string): void {
    const list = this.recent(key);
    list.push(this.now());
    this.failures.set(key, list);
  }

  /** A successful login clears the client's failure history. */
  recordSuccess(key: string): void {
    this.failures.delete(key);
  }
}

export type AuthDecision = 'ok' | 'unauthorized' | 'rate_limited';

/**
 * Single decision point used by both the REST gate and the WebSocket upgrade.
 * Blocked clients get 'rate_limited' even with a correct PIN, so a guesser cannot
 * keep probing after hitting the limit.
 */
export function authorize(
  limiter: AuthRateLimiter,
  clientKey: string,
  provided: unknown,
  expectedPin: string
): AuthDecision {
  if (!expectedPin) return 'ok';
  if (limiter.isBlocked(clientKey)) return 'rate_limited';
  if (pinsMatch(provided, expectedPin)) {
    limiter.recordSuccess(clientKey);
    return 'ok';
  }
  limiter.recordFailure(clientKey);
  return 'unauthorized';
}
