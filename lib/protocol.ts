/**
 * Wire-protocol constants and message builders shared by server.ts and the contract tests (P0.7).
 *
 * Protocol rules (docs/protocol.md): within one protocolVersion, changes are ADDITIVE ONLY.
 * Never remove or rename a field or message type; sideloaded Android APKs cannot be force-updated.
 */

import type { SessionContext } from './tool-dispatcher';

/** Current WebSocket/REST protocol version. */
export const PROTOCOL_VERSION = 1;

/** Server build label reported in connection_ack. Bump on notable server releases. */
export const SERVER_VERSION = '0.1.0';

/**
 * Lowest Android versionCode the server still fully supports. Older APKs show an
 * "Update required" banner (manual entry keeps working). 0 = no minimum yet.
 */
export const MIN_ANDROID_VERSION_CODE = 0;

export const CLIENT_CAPABILITY_CATALOG_CONFIRM = 'catalog_confirm';

/**
 * Checks whether a connecting WebSocket client supports the voice catalogue
 * Save/Cancel confirmation card (`catalog_confirmation_required`).
 *
 * Older sideloaded APKs do not send this capability, so the server must return
 * an error message instead of silently writing catalogue mutations.
 */
export function clientSupportsCatalogConfirm(
  headers?: Record<string, string | string[] | undefined>,
  query?: Record<string, string | string[] | undefined>
): boolean {
  const rawXClient = headers?.['x-client'];
  const xClient = Array.isArray(rawXClient) ? rawXClient[0] : rawXClient;
  if (typeof xClient === 'string' && xClient.length > 0) {
    if (xClient.toLowerCase().includes(CLIENT_CAPABILITY_CATALOG_CONFIRM)) {
      return true;
    }
    const protoMatch = xClient.match(/proto=(\d+)/i);
    if (protoMatch && Number(protoMatch[1]) >= 2) {
      return true;
    }
  }

  const rawCaps = query?.caps;
  const caps = Array.isArray(rawCaps) ? rawCaps.join(',') : rawCaps;
  if (typeof caps === 'string' && caps.toLowerCase().includes(CLIENT_CAPABILITY_CATALOG_CONFIRM)) {
    return true;
  }

  const rawFlag = query?.catalogConfirm;
  const flag = Array.isArray(rawFlag) ? rawFlag[0] : rawFlag;
  if (flag === '1' || flag === 'true') {
    return true;
  }

  return false;
}

/** Every client → server message type handled by server.ts (one fixture each in contracts/ws/v1/client). */
export const CLIENT_MESSAGE_TYPES = [
  'ping',
  'mic_start',
  'mic_stop',
  'mic_cancel',
  'user_text',
  'start_new_bill',
  'switch_session',
  'confirm_pending_item',
  'dismiss_pending_item',
  'confirm_pending_catalog',
  'dismiss_pending_catalog',
  'finalize_bill',
  'reopen_bill',
] as const;

/** Every server → client message type (one fixture each in contracts/ws/v1/server). */
export const SERVER_MESSAGE_TYPES = [
  'connection_ack',
  'gemini_ready',
  'status_change',
  'voice_detected',
  'tool_result',
  'item_confirmation_required',
  'catalog_confirmation_required',
  'catalog_confirmation_result',
  'confirmation_result',
  'pending_dismissed',
  'session_updated',
  'bill_items_changed',
  'catalog_changed',
  'error',
  'pong',
] as const;

export function buildConnectionAck(session: SessionContext, geminiConfigured: boolean) {
  return {
    type: 'connection_ack' as const,
    message: 'Connected to Kirana Voice Gateway',
    session,
    geminiConfigured,
    timestamp: new Date().toISOString(),
    protocolVersion: PROTOCOL_VERSION,
    serverVersion: SERVER_VERSION,
    minAndroidVersionCode: MIN_ANDROID_VERSION_CODE,
  };
}
