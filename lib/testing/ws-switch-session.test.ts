/**
 * Kirana Voice Billing — WebSocket switch_session Tests (P0.3 / A3)
 *
 * Verifies:
 * 1. getSessionById returns null for unknown or empty IDs without creating new sessions or allocating tokens.
 * 2. getSessionById resolves valid sessions from in-memory store and mock Supabase client.
 * 3. handleSwitchSession for an unknown session ID replies with error{code:'SESSION_NOT_FOUND', sessionId},
 *    keeps the existing clientSessions binding, leaves bridge context & pending confirmations untouched,
 *    and does not broadcast session_updated.
 * 4. handleSwitchSession for a valid session ID updates binding, clears old pending confirmations,
 *    updates bridge context, and broadcasts session_updated.
 */

import assert from 'assert';
import { WebSocket } from 'ws';
import {
  getSessionById,
  IN_MEMORY_SESSIONS,
  resetInMemoryStore,
  SessionContext,
} from '../tool-dispatcher';
import { handleSwitchSession, BroadcastClientSocket } from '../../server';

interface MockSocket extends BroadcastClientSocket {
  sent: any[];
}

function makeSocket(): MockSocket {
  return {
    readyState: WebSocket.OPEN,
    sent: [],
    send(raw: string) {
      this.sent.push(JSON.parse(raw));
    },
  };
}

async function runSwitchSessionTests() {
  console.log('\n--- Running WebSocket switch_session Tests ---');

  resetInMemoryStore();

  const currentSession: SessionContext = {
    sessionId: 'sess-current',
    customerNumber: 1,
    sessionDate: '2026-12-03',
    status: 'open',
    customerName: 'Ramesh',
  };
  const targetSession: SessionContext = {
    sessionId: 'sess-target',
    customerNumber: 2,
    sessionDate: '2026-12-03',
    status: 'resumed',
    customerName: 'Suresh',
  };

  IN_MEMORY_SESSIONS.set(currentSession.sessionId, {
    ...currentSession,
    subtotal: 100,
    createdAt: '2026-12-03T10:00:00.000Z',
  });
  IN_MEMORY_SESSIONS.set(targetSession.sessionId, {
    ...targetSession,
    subtotal: 250,
    createdAt: '2026-12-03T10:05:00.000Z',
  });

  // 1. getSessionById returns null for unknown/empty IDs without creating a session
  const sizeBefore = IN_MEMORY_SESSIONS.size;
  const missing = await getSessionById('does-not-exist', null);
  assert.strictEqual(missing, null, 'Unknown session ID must return null');
  assert.strictEqual(await getSessionById('   ', null), null, 'Blank session ID must return null');
  assert.strictEqual(IN_MEMORY_SESSIONS.size, sizeBefore, 'Unknown lookup must not create a new session');
  console.log('✅ Test 1 Passed: getSessionById returns null for unknown/empty IDs without creating a bill.');

  // 2. getSessionById resolves valid IDs in-memory and with mock Supabase
  const foundInMemory = await getSessionById('sess-target', null);
  assert.strictEqual(foundInMemory?.sessionId, 'sess-target');
  assert.strictEqual(foundInMemory?.customerNumber, 2);

  let insertCalled = false;
  const makeMockSupabase = (row: any) => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: row, error: null }),
        }),
      }),
      insert: () => {
        insertCalled = true;
        return { select: () => ({ single: async () => ({ data: null, error: null }) }) };
      },
    }),
  });
  const dbMissing = await getSessionById('unknown-db-id', makeMockSupabase(null));
  assert.strictEqual(dbMissing, null, 'Mock DB missing session must return null');
  assert.strictEqual(insertCalled, false, 'Mock DB lookup must never insert a new session');

  const dbFound = await getSessionById('db-sess-42', makeMockSupabase({
    id: 'db-sess-42',
    customer_number: 42,
    session_date: '2026-12-03',
    status: 'open',
    customer_name: 'Kiran',
  }));
  assert.strictEqual(dbFound?.sessionId, 'db-sess-42');
  assert.strictEqual(dbFound?.customerNumber, 42);
  assert.strictEqual(dbFound?.customerName, 'Kiran');
  console.log('✅ Test 2 Passed: getSessionById resolves valid sessions and never inserts on miss.');

  // 3. handleSwitchSession with unknown ID sends SESSION_NOT_FOUND and preserves current binding
  const ws = makeSocket();
  const clientSessions = new Map<WebSocket, string>([[ws as unknown as WebSocket, 'sess-current']]);
  let bridgeUpdated = false;
  let pendingCleared = false;
  let broadcasted = false;

  const mockBridge = {
    updateSessionContext: () => {
      bridgeUpdated = true;
    },
  } as any;

  const resultUnknown = await handleSwitchSession({
    ws,
    requestedSessionId: 'missing-session-999',
    clientSessions,
    bridge: mockBridge,
    lookupSession: (id) => getSessionById(id, null),
    clearPending: () => {
      pendingCleared = true;
    },
    broadcast: () => {
      broadcasted = true;
    },
  });

  assert.strictEqual(resultUnknown, null, 'Unknown switch must return null');
  assert.strictEqual(clientSessions.get(ws as unknown as WebSocket), 'sess-current', 'Current session binding must be preserved');
  assert.strictEqual(bridgeUpdated, false, 'Bridge context must remain unchanged');
  assert.strictEqual(pendingCleared, false, 'Pending confirmations on current bill must not be cleared');
  assert.strictEqual(broadcasted, false, 'Must not broadcast session_updated on failure');
  assert.strictEqual(ws.sent.length, 1, 'Exactly one error message must be sent to requester');
  assert.deepStrictEqual(
    {
      type: ws.sent[0].type,
      code: ws.sent[0].code,
      sessionId: ws.sent[0].sessionId,
    },
    {
      type: 'error',
      code: 'SESSION_NOT_FOUND',
      sessionId: 'missing-session-999',
    },
    'Error payload must have code SESSION_NOT_FOUND and requested sessionId'
  );
  assert.strictEqual(IN_MEMORY_SESSIONS.size, sizeBefore, 'switch_session failure must not allocate any session');
  console.log('✅ Test 3 Passed: Unknown switch_session replies SESSION_NOT_FOUND and keeps current binding.');

  // 4. handleSwitchSession with valid ID updates binding, clears old pending, updates bridge, and broadcasts
  const ws2 = makeSocket();
  const clientSessions2 = new Map<WebSocket, string>([[ws2 as unknown as WebSocket, 'sess-current']]);
  let clearedFor: string | null = null;
  let bridgeContextAfter: SessionContext | null = null;
  let broadcastCall: { payload: any; targetSessionId?: string; requestingSocket?: WebSocket } | null = null;

  const resultValid = await handleSwitchSession({
    ws: ws2,
    requestedSessionId: 'sess-target',
    clientSessions: clientSessions2,
    bridge: {
      updateSessionContext: (ctx: SessionContext) => {
        bridgeContextAfter = ctx;
      },
    } as any,
    lookupSession: (id) => getSessionById(id, null),
    clearPending: (sid) => {
      clearedFor = sid;
    },
    broadcast: (payload, targetSessionId, requestingSocket) => {
      broadcastCall = { payload, targetSessionId, requestingSocket };
    },
  });

  assert.strictEqual(resultValid?.sessionId, 'sess-target');
  assert.strictEqual(clientSessions2.get(ws2 as unknown as WebSocket), 'sess-target');
  assert.strictEqual(clearedFor, 'sess-current');
  assert.strictEqual((bridgeContextAfter as SessionContext | null)?.sessionId, 'sess-target');
  assert.strictEqual((broadcastCall as any)?.payload?.type, 'session_updated');
  assert.strictEqual((broadcastCall as any)?.targetSessionId, 'sess-target');
  assert.strictEqual((broadcastCall as any)?.requestingSocket, ws2 as unknown as WebSocket);
  console.log('✅ Test 4 Passed: Valid switch_session updates binding, bridge, pending state, and broadcasts.');

  console.log('\n🎉 ALL WEBSOCKET SWITCH_SESSION TESTS PASSED SUCCESSFULLY!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runSwitchSessionTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
