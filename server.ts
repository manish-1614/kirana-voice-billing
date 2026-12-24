/**
 * Kirana Voice Billing — Custom Node.js Server (Next.js + WebSocket Gateway)
 * 
 * Co-locates Next.js App Router and an integrated WebSocket server on a single port.
 * Handles client PCM audio streaming to Gemini Live API with server-side API key protection
 * and validates the 4-digit SHOP_PIN on connection.
 */

import * as dotenv from 'dotenv';
import * as path from 'path';
import * as net from 'net';

// Load environment variables immediately before module imports
dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { createServer, IncomingMessage, ServerResponse } from 'http';
import { parse } from 'url';
import next from 'next';
import { WebSocketServer, WebSocket } from 'ws';
import { GeminiLiveBridge } from './lib/gemini-live-bridge';
import {
  getOrCreateActiveSession,
  getSessionById,
  createNewSession,
  confirmPendingCandidateItem,
  confirmPendingCatalogItem,
  dispatchToolCall,
  SessionContext,
} from './lib/tool-dispatcher';
import {
  dismissPendingConfirmation,
  clearPendingConfirmationsForSession,
} from './lib/pending-item-confirmations';
import {
  dismissPendingCatalogConfirmation,
  clearPendingCatalogConfirmationsForSession,
} from './lib/pending-catalog-confirmations';
import { AuthRateLimiter, authorize, extractPin, getClientKey } from './lib/ws-auth';
import { buildConnectionAck, clientSupportsCatalogConfirm } from './lib/protocol';

const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
const dev = !isProduction;
const expectedPin = process.env.SHOP_PIN || '1234';
const geminiApiKey = process.env.GEMINI_API_KEY || '';
// 10 failed PIN attempts per 5 minutes per client, shared by REST and WebSocket (A4)
const authLimiter = new AuthRateLimiter();

/**
 * Validates critical environment variables.
 * In production mode, enforces that SHOP_PIN is non-default and all external keys are present.
 */
export function validateEnvironment(isProd: boolean): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const pin = process.env.SHOP_PIN;
  const geminiKey = process.env.GEMINI_API_KEY;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (isProd) {
    const trimmedPin = (pin || '').trim();
    if (!trimmedPin || trimmedPin === '1234') {
      errors.push('CRITICAL: SHOP_PIN must be set to a secure non-default PIN in production (cannot be "1234").');
    } else if (!/^\d{6,}$/.test(trimmedPin)) {
      errors.push('CRITICAL: SHOP_PIN must be at least 6 digits in production (R4.4).');
    }
    if (!geminiKey || geminiKey.includes('placeholder') || geminiKey.trim() === '') {
      errors.push('CRITICAL: GEMINI_API_KEY is missing or invalid in production.');
    }
    if (!supabaseUrl || supabaseUrl.includes('placeholder') || supabaseUrl.trim() === '') {
      errors.push('CRITICAL: SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL is missing or invalid in production.');
    }
    if (!serviceKey || serviceKey.includes('placeholder') || serviceKey.trim() === '') {
      errors.push('CRITICAL: SUPABASE_SERVICE_ROLE_KEY is missing or invalid in production.');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Parses requested port from CLI arguments (--port, -p) or process.env.PORT.
 * Defaults to 3000.
 */
function parseRequestedPort(): number {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--port' || arg === '-p') {
      const val = args[i + 1];
      if (val && !isNaN(parseInt(val, 10))) {
        return parseInt(val, 10);
      }
    } else if (arg.startsWith('--port=')) {
      const val = arg.substring('--port='.length);
      if (val && !isNaN(parseInt(val, 10))) {
        return parseInt(val, 10);
      }
    } else if (arg.startsWith('-p=')) {
      const val = arg.substring('-p='.length);
      if (val && !isNaN(parseInt(val, 10))) {
        return parseInt(val, 10);
      }
    }
  }
  if (process.env.PORT && !isNaN(parseInt(process.env.PORT, 10))) {
    return parseInt(process.env.PORT, 10);
  }
  return 3000;
}

/**
 * Probes a specific host interface via TCP socket connection to determine if a service is listening.
 */
function isHostOccupiedByConnect(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(300);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

/**
 * Checks if a given port is available to listen on a specific host interface.
 */
function isPortAvailableOnHost(port: number, host?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => {
      resolve(false);
    });
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    if (host) {
      server.listen(port, host);
    } else {
      server.listen(port);
    }
  });
}

/**
 * Checks if a given port is available across loopback (127.0.0.1, ::1) and wildcard interfaces (0.0.0.0).
 */
async function isPortAvailable(port: number): Promise<boolean> {
  const occV4 = await isHostOccupiedByConnect(port, '127.0.0.1');
  if (occV4) return false;

  const occV6 = await isHostOccupiedByConnect(port, '::1');
  if (occV6) return false;

  const avail127 = await isPortAvailableOnHost(port, '127.0.0.1');
  if (!avail127) return false;

  const availDefault = await isPortAvailableOnHost(port);
  if (!availDefault) return false;

  const availIPv4 = await isPortAvailableOnHost(port, '0.0.0.0');
  if (!availIPv4) return false;

  return true;
}

/**
 * Searches sequentially starting from requestedPort up to maxAttempts to find an available port.
 */
async function findAvailablePort(startPort: number, maxAttempts = 20): Promise<number> {
  let p = startPort;
  for (let i = 0; i < maxAttempts; i++) {
    if (await isPortAvailable(p)) {
      return p;
    }
    p++;
  }
  throw new Error(`Could not find an available port starting from ${startPort} after ${maxAttempts} attempts.`);
}

// Track active bridge instances and bound sessionIds per client WebSocket connection
const clientBridges = new Map<WebSocket, GeminiLiveBridge>();
const clientSessions = new Map<WebSocket, string>();

export interface BroadcastClientSocket {
  readyState: number;
  send(data: string): void;
}

/**
 * Pure helper selecting target WebSocket clients for a broadcast.
 * Filters open sockets in `sessions` matching `targetSessionId` (or all open sockets if omitted),
 * and optionally includes `requestingSocket` without duplicating it.
 */
export function selectBroadcastTargets<T extends BroadcastClientSocket>(
  sessions: ReadonlyMap<T, string>,
  options: {
    targetSessionId?: string;
    requestingSocket?: T;
    openReadyState?: number;
  } = {}
): T[] {
  const openState = options.openReadyState ?? WebSocket.OPEN;
  const targets = new Set<T>();

  for (const [clientWs, boundSessionId] of sessions.entries()) {
    if (clientWs.readyState !== openState) continue;
    if (!options.targetSessionId || boundSessionId === options.targetSessionId) {
      targets.add(clientWs);
    }
  }

  if (options.requestingSocket && options.requestingSocket.readyState === openState) {
    targets.add(options.requestingSocket);
  }

  return Array.from(targets);
}

export interface SwitchSessionDeps {
  ws: BroadcastClientSocket;
  requestedSessionId: unknown;
  clientSessions: Map<WebSocket, string>;
  bridge?: GeminiLiveBridge | null;
  lookupSession?: (sessionId: string) => Promise<SessionContext | null>;
  clearPending?: (sessionId: string) => void;
  broadcast?: (payload: any, targetSessionId?: string, requestingSocket?: WebSocket) => void;
}

/**
 * Handles a client `switch_session` request without creating or falling back to another bill.
 * Replies with `error{code: 'SESSION_NOT_FOUND', sessionId}` and preserves the current binding if not found.
 */
export async function handleSwitchSession({
  ws,
  requestedSessionId,
  clientSessions,
  bridge = null,
  lookupSession = (id) => getSessionById(id),
  clearPending = (sid: string) => {
    clearPendingConfirmationsForSession(sid);
    clearPendingCatalogConfirmationsForSession(sid);
  },
  broadcast = broadcastToClients,
}: SwitchSessionDeps): Promise<SessionContext | null> {
  const sessionId = typeof requestedSessionId === 'string' ? requestedSessionId.trim() : '';
  const switched = sessionId ? await lookupSession(sessionId) : null;

  if (!switched) {
    ws.send(JSON.stringify({
      type: 'error',
      code: 'SESSION_NOT_FOUND',
      sessionId: typeof requestedSessionId === 'string' ? requestedSessionId : undefined,
      message: 'Selected bill was not found / चयनित बिल नहीं मिला',
    }));
    return null;
  }

  const oldSessionId = clientSessions.get(ws as WebSocket);
  if (oldSessionId && oldSessionId !== switched.sessionId) {
    clearPending(oldSessionId);
  }

  clientSessions.set(ws as WebSocket, switched.sessionId);
  if (bridge) {
    bridge.updateSessionContext(switched);
  }
  broadcast(
    {
      type: 'session_updated',
      session: switched,
      message: `Switched to Token #${switched.customerNumber}`,
    },
    switched.sessionId,
    ws as WebSocket
  );
  return switched;
}

/**
 * Broadcasts an event to connected operator WebSockets tracked in clientSessions.
 * If targetSessionId is provided, broadcasts only to clients viewing that session (plus requestingSocket if given).
 */
export function broadcastToClients(
  payload: any,
  targetSessionId?: string,
  requestingSocket?: WebSocket,
  sessionsMap: ReadonlyMap<WebSocket, string> = clientSessions
) {
  const json = JSON.stringify(payload);
  const targets = selectBroadcastTargets(sessionsMap, {
    targetSessionId,
    requestingSocket,
    openReadyState: WebSocket.OPEN,
  });
  for (const clientWs of targets) {
    clientWs.send(json);
  }
}

// Global broadcast hooks for internal Next.js API routes
(globalThis as any).__broadcastBillUpdate = (sessionId: string) => {
  broadcastToClients({ type: 'bill_items_changed', sessionId }, sessionId);
};
(globalThis as any).__broadcastSessionUpdate = (session: SessionContext) => {
  broadcastToClients({ type: 'session_updated', session }, session.sessionId);
};
(globalThis as any).__broadcastCatalogUpdate = (etag?: string) => {
  broadcastToClients(etag ? { type: 'catalog_changed', etag } : { type: 'catalog_changed' });
};

async function startServer() {
  // Fail-fast environment validation
  const envCheck = validateEnvironment(isProduction);
  if (!envCheck.valid) {
    console.error('\n❌ [Production Startup Guard] Configuration validation failed:');
    for (const err of envCheck.errors) {
      console.error(`   - ${err}`);
    }
    console.error('\nAborting startup to prevent running insecure production instance.\n');
    process.exit(1);
  }

  const requestedPort = parseRequestedPort();
  const port = await findAvailablePort(requestedPort);

  if (port !== requestedPort) {
    console.warn(`\n[Server] ⚠️ Requested port ${requestedPort} is currently in use.`);
    console.warn(`[Server] 🔄 Automatically bound to next available port: ${port}\n`);
  }

  const app = next({ dev, hostname: '0.0.0.0', port });
  const handle = app.getRequestHandler();

  await app.prepare();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const startTime = Date.now();
    const parsedUrl = parse(req.url || '', true);
    const pathname = parsedUrl.pathname || '';

    // PIN check for REST API routes (/api/*), strictly exempting ONLY /api/health
    if (pathname.startsWith('/api/') && pathname !== '/api/health') {
      const decision = authorize(
        authLimiter,
        getClientKey(req.headers, req.socket.remoteAddress),
        extractPin(req.headers),
        expectedPin
      );
      if (decision !== 'ok') {
        const status = decision === 'rate_limited' ? 429 : 401;
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (status === 429) headers['Retry-After'] = '300';
        res.writeHead(status, headers);
        res.end(JSON.stringify({
          error: status === 429 ? 'Too many failed attempts. Try again later.' : 'Unauthorized: Invalid Shop PIN',
        }));
        console.warn(`[API] ${status} on ${req.method} ${pathname} (${Date.now() - startTime}ms)`);
        return;
      }
    }

    res.on('finish', () => {
      // Structured redacted logging: never log authorization tokens, body speech, or credentials
      if (pathname.startsWith('/api/')) {
        console.log(`[API] ${req.method} ${pathname} -> ${res.statusCode} (${Date.now() - startTime}ms)`);
      }
    });

    handle(req, res, parsedUrl);
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Server] ❌ Port ${port} was occupied. Please specify another port using --port <port>.`);
    } else {
      console.error('[Server] ❌ Server error:', err);
    }
    process.exit(1);
  });

  // Attach WebSocket Server on path /ws/live
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const { pathname, query } = parse(request.url || '', true);

    if (pathname === '/ws/live') {
      // Validate PIN (x-shop-pin header for native clients, ?pin= for the browser)
      const decision = authorize(
        authLimiter,
        getClientKey(request.headers, request.socket.remoteAddress),
        extractPin(request.headers, query),
        expectedPin
      );
      if (decision !== 'ok') {
        if (decision === 'rate_limited') {
          socket.write('HTTP/1.1 429 Too Many Requests\r\nRetry-After: 300\r\n\r\n');
        } else {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        }
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', async (ws: WebSocket, req: IncomingMessage) => {
    const { query } = parse(req.url || '', true);
    const requestedSessionId = query.sessionId as string | undefined;

    console.log(`[WS] Client connected. Requested session: ${requestedSessionId || 'latest open'}`);

    try {
      // 1. Resolve or create active session context for this connection
      const activeSession: SessionContext = await getOrCreateActiveSession(requestedSessionId);
      console.log(`[WS] Session bound: Token #${activeSession.customerNumber} (${activeSession.sessionId})`);
      clientSessions.set(ws, activeSession.sessionId);

      // 2. Initialize Gemini Live Bridge if API key is present
      let bridge: GeminiLiveBridge | null = null;
      const supportsCatalogConfirm = clientSupportsCatalogConfirm(
        req.headers as Record<string, string | string[] | undefined>,
        query as Record<string, string | string[] | undefined>
      );

      if (geminiApiKey && !geminiApiKey.includes('your-gemini-api-key')) {
        bridge = new GeminiLiveBridge({
          apiKey: geminiApiKey,
          clientWs: ws,
          sessionContext: activeSession,
          supportsCatalogConfirm,
          onContextChange: (newContext) => {
            console.log(`[WS] Session context updated: Token #${newContext.customerNumber} (${newContext.sessionId})`);
            clientSessions.set(ws, newContext.sessionId);
            broadcastToClients({
              type: 'session_updated',
              session: newContext,
              message: `Session updated (Token #${newContext.customerNumber})`,
            }, newContext.sessionId);
          },
        });
        clientBridges.set(ws, bridge);
      } else {
        console.warn('[WS] ⚠️ GEMINI_API_KEY missing or placeholder. Running in offline/mock mode.');
      }

      // 3. Send connection acknowledgment with active session details
      ws.send(JSON.stringify(buildConnectionAck(activeSession, Boolean(bridge))));

      // 4. Handle client messages (audio chunks & control events)
      ws.on('message', async (data: Buffer | string, isBinary: boolean) => {
        if (isBinary) {
          // Raw 16kHz 16-bit Mono PCM audio chunk from Hold-to-Talk recorder
          if (bridge) {
            bridge.sendAudioChunk(data);
          }
        } else {
          try {
            const msg = JSON.parse(data.toString());

            switch (msg.type) {
              case 'ping':
                ws.send(JSON.stringify({ type: 'pong' }));
                break;

              case 'mic_start':
                console.log('[WS] Hold-to-Talk pressed (speech started)');
                if (bridge) {
                  bridge.startSpeech();
                }
                break;

              case 'mic_stop':
                console.log(`[WS] Hold-to-Talk released (speech ended). Audio sent: ${msg.audioMsSent || 0}ms (preroll: ${msg.prerollMs || 0}ms)`);
                if (bridge) {
                  bridge.stopSpeech({
                    audioMsSent: msg.audioMsSent,
                    prerollMs: msg.prerollMs,
                  });
                } else {
                  ws.send(JSON.stringify({
                    type: 'tool_result',
                    status: 'error',
                    message: 'Gemini Live bridge is offline or not configured',
                    earcon: 'warning',
                  }));
                }
                break;

              case 'mic_cancel':
                console.log('[WS] Hold-to-Talk cancelled');
                if (bridge) {
                  bridge.cancelSpeech();
                }
                break;

              case 'user_text':
                // For direct text input or testing without microphone
                console.log(`[WS] Received user text input: "${msg.text}"`);
                if (bridge) {
                  bridge.sendUserText(msg.text);
                }
                break;

              case 'start_new_bill': {
                console.log('[WS] Manual start_new_bill requested by client');
                const newContext = await createNewSession();
                clientSessions.set(ws, newContext.sessionId);
                if (bridge) {
                  bridge.updateSessionContext(newContext);
                }
                broadcastToClients(
                  {
                    type: 'session_updated',
                    session: newContext,
                    message: `New bill started (Token #${newContext.customerNumber})`,
                  },
                  newContext.sessionId,
                  ws
                );
                break;
              }

              case 'switch_session': {
                console.log(`[WS] Session switch requested: ${msg.sessionId}`);
                await handleSwitchSession({
                  ws,
                  requestedSessionId: msg.sessionId,
                  clientSessions,
                  bridge,
                });
                break;
              }

              case 'confirm_pending_item': {
                console.log(`[WS] Confirmation requested for pending ID: ${msg.pendingId} -> candidate: ${msg.selectedCandidateId}`);
                if (!msg.pendingId || !msg.selectedCandidateId) {
                  ws.send(JSON.stringify({
                    type: 'confirmation_result',
                    status: 'error',
                    pendingId: msg.pendingId,
                    message: 'Missing pendingId or selectedCandidateId for confirmation.',
                  }));
                  break;
                }

                const boundSessionId = clientSessions.get(ws);
                const currentContext = bridge
                  ? bridge.getSessionContext()
                  : await getOrCreateActiveSession(boundSessionId);

                const result = await confirmPendingCandidateItem(
                  msg.pendingId,
                  msg.selectedCandidateId,
                  currentContext
                );

                ws.send(JSON.stringify({
                  type: 'confirmation_result',
                  status: result.status,
                  pendingId: msg.pendingId,
                  message: result.message,
                  data: result.data,
                }));

                if (result.status === 'ok') {
                  ws.send(JSON.stringify({
                    type: 'tool_result',
                    status: 'ok',
                    earcon: 'chime',
                    tool: 'add_line_item',
                    message: result.message,
                    data: result.data,
                  }));
                  (globalThis as any).__broadcastBillUpdate?.(currentContext.sessionId);
                }
                break;
              }

              case 'dismiss_pending_item': {
                console.log(`[WS] Dismiss requested for pending ID: ${msg.pendingId}`);
                const boundSessionId = clientSessions.get(ws) || '';
                dismissPendingConfirmation(msg.pendingId, boundSessionId);
                ws.send(JSON.stringify({
                  type: 'pending_dismissed',
                  pendingId: msg.pendingId,
                }));
                break;
              }

              case 'confirm_pending_catalog': {
                console.log(`[WS] Catalog confirmation requested for pending ID: ${msg.pendingId}`);
                if (!msg.pendingId) {
                  ws.send(JSON.stringify({
                    type: 'catalog_confirmation_result',
                    status: 'error',
                    pendingId: msg.pendingId,
                    message: 'Missing pendingId for catalogue confirmation.',
                  }));
                  break;
                }

                const boundSessionId = clientSessions.get(ws);
                const currentContext = bridge
                  ? bridge.getSessionContext()
                  : await getOrCreateActiveSession(boundSessionId);

                const result = await confirmPendingCatalogItem(msg.pendingId, currentContext);

                ws.send(JSON.stringify({
                  type: 'catalog_confirmation_result',
                  status: result.status,
                  pendingId: msg.pendingId,
                  action: result.action,
                  message: result.message,
                  data: result.data,
                }));

                if (result.status === 'ok') {
                  ws.send(JSON.stringify({
                    type: 'tool_result',
                    status: 'ok',
                    earcon: 'chime',
                    tool: result.action || 'register_catalog_item',
                    message: result.message,
                    data: result.data,
                  }));
                  (globalThis as any).__broadcastCatalogUpdate?.();
                }
                break;
              }

              case 'dismiss_pending_catalog': {
                console.log(`[WS] Catalog dismiss requested for pending ID: ${msg.pendingId}`);
                const boundSessionId = clientSessions.get(ws) || '';
                dismissPendingCatalogConfirmation(msg.pendingId, boundSessionId);
                ws.send(JSON.stringify({
                  type: 'pending_dismissed',
                  pendingId: msg.pendingId,
                }));
                break;
              }

              case 'finalize_bill': {
                console.log('[WS] Manual finalize_bill requested by client');
                const boundSessionId = clientSessions.get(ws);
                const currentContext = bridge
                  ? bridge.getSessionContext()
                  : await getOrCreateActiveSession(boundSessionId);
                const result = await dispatchToolCall('finalize_bill', {}, currentContext);
                ws.send(JSON.stringify({ type: 'tool_result', ...result }));
                if (result.contextUpdate) {
                  if (bridge) bridge.updateSessionContext(result.contextUpdate);
                  broadcastToClients({
                    type: 'session_updated',
                    session: { ...currentContext, ...result.contextUpdate },
                    message: result.message,
                  }, currentContext.sessionId);
                }
                break;
              }

              case 'reopen_bill': {
                console.log(`[WS] Reopen bill requested: Token #${msg.tokenNumber || msg.customerNumber}`);
                const boundSessionId = clientSessions.get(ws);
                const currentContext = bridge
                  ? bridge.getSessionContext()
                  : await getOrCreateActiveSession(boundSessionId);
                const targetToken = msg.tokenNumber || msg.customerNumber || currentContext.customerNumber;
                const result = await dispatchToolCall('reopen_bill', {
                  token_number: targetToken,
                }, currentContext);
                ws.send(JSON.stringify({ type: 'tool_result', ...result }));
                if (result.contextUpdate) {
                  if (bridge) bridge.updateSessionContext(result.contextUpdate);
                  if (result.data?.session_id) {
                    clientSessions.set(ws, result.data.session_id);
                  }
                  broadcastToClients({
                    type: 'session_updated',
                    session: { ...currentContext, ...result.contextUpdate },
                    message: result.message,
                  }, result.data?.session_id || currentContext.sessionId);
                }
                break;
              }

              default:
                console.log('[WS] Unhandled message type:', msg.type);
            }
          } catch (err) {
            console.error('[WS] Failed to parse client message:', err);
          }
        }
      });

      // 5. Cleanup on disconnect
      ws.on('close', () => {
        console.log(`[WS] Client disconnected from session: ${activeSession.sessionId}`);
        const sessId = clientSessions.get(ws);
        if (sessId) {
          clearPendingConfirmationsForSession(sessId);
          clearPendingCatalogConfirmationsForSession(sessId);
        }
        clientSessions.delete(ws);
        const activeBridge = clientBridges.get(ws);
        if (activeBridge) {
          activeBridge.destroy();
          clientBridges.delete(ws);
        }
      });

      ws.on('error', (err) => {
        console.error('[WS] Client socket error:', err);
        const sessId = clientSessions.get(ws);
        if (sessId) {
          clearPendingConfirmationsForSession(sessId);
          clearPendingCatalogConfirmationsForSession(sessId);
        }
        clientSessions.delete(ws);
        const activeBridge = clientBridges.get(ws);
        if (activeBridge) {
          activeBridge.destroy();
          clientBridges.delete(ws);
        }
      });
    } catch (err: any) {
      console.error('[WS] Error initializing client connection:', err);
      ws.send(JSON.stringify({
        type: 'error',
        code: 'DB_CONNECTION_FAILED',
        message: `Failed to initialize session: ${err.message}`,
      }));

      // Register fallback message handler so incoming audio/control packets are not unhandled
      ws.on('message', () => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            type: 'tool_result',
            status: 'error',
            message: 'Database connection failed. Please resolve configuration before billing.',
            earcon: 'warning',
          }));
        }
      });
    }
  });

  server.listen(port, '0.0.0.0', () => {
    // Find local LAN IPv4 address for multi-device tablet access
    let networkIp = 'localhost';
    try {
      const os = require('os');
      const interfaces = os.networkInterfaces();
      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
          if (iface.family === 'IPv4' && !iface.internal) {
            networkIp = iface.address;
            break;
          }
        }
      }
    } catch {}

    console.log(`\n> Kirana Voice Billing is ready!`);
    console.log(`  - Local (Browser):   http://localhost:${port}`);
    console.log(`  - Local (IPv4):      http://127.0.0.1:${port}`);
    console.log(`  - Network (Tablet):  http://${networkIp}:${port}`);
    console.log(`  - WebSocket Gateway: ws://localhost:${port}/ws/live\n`);
  });
}

const isDirectRun = process.argv[1] && (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('[Server] ❌ Failed to start server:', err);
    process.exit(1);
  });
}
