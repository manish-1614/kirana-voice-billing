/**
 * Kirana Voice Billing — WebSocket Broadcast Targeting Tests (P0.2)
 *
 * Verifies:
 * 1. selectBroadcastTargets / broadcastToClients iterate clientSessions (works even when no Gemini bridge exists — A1).
 * 2. Session-scoped broadcasts only reach open sockets bound to that sessionId.
 * 3. start_new_bill targeting (targetSessionId + requestingSocket) reaches the requester and session-bound
 *    sockets exactly once without jumping other devices bound to different sessions (A2).
 * 4. Closed / connecting sockets are skipped.
 */

import assert from 'assert';
import { WebSocket } from 'ws';
import {
  selectBroadcastTargets,
  broadcastToClients,
  BroadcastClientSocket,
} from '../../server';

interface MockSocket extends BroadcastClientSocket {
  id: string;
  sent: string[];
}

function makeSocket(id: string, readyState: number = WebSocket.OPEN): MockSocket {
  return {
    id,
    readyState,
    sent: [],
    send(data: string) {
      this.sent.push(data);
    },
  };
}

function runBroadcastTests() {
  console.log('\n--- Running WebSocket Broadcast Targeting Tests ---');

  // 1. Clients tracked in clientSessions receive broadcasts without requiring a Gemini bridge (A1)
  const wsNoGeminiA = makeSocket('no-gemini-a');
  const wsNoGeminiB = makeSocket('no-gemini-b');
  const wsClosed = makeSocket('closed-a', WebSocket.CLOSED);
  const sessions = new Map<MockSocket, string>([
    [wsNoGeminiA, 'sess-1'],
    [wsNoGeminiB, 'sess-2'],
    [wsClosed, 'sess-1'],
  ]);

  const sess1Targets = selectBroadcastTargets(sessions, {
    targetSessionId: 'sess-1',
    openReadyState: WebSocket.OPEN,
  });
  assert.deepStrictEqual(
    sess1Targets.map((s) => s.id),
    ['no-gemini-a'],
    'Only open sockets bound to sess-1 should be selected'
  );

  broadcastToClients(
    { type: 'bill_items_changed', sessionId: 'sess-1' },
    'sess-1',
    undefined,
    sessions as unknown as ReadonlyMap<WebSocket, string>
  );
  assert.strictEqual(wsNoGeminiA.sent.length, 1, 'Session 1 socket must receive bill_items_changed');
  assert.strictEqual(wsNoGeminiB.sent.length, 0, 'Session 2 socket must NOT receive session 1 update');
  assert.strictEqual(wsClosed.sent.length, 0, 'Closed socket must NOT receive broadcast');
  console.log('✅ Test 1 Passed: Session-targeted broadcasts iterate clientSessions and skip other sessions/closed sockets.');

  // 2. start_new_bill targeting: requestingSocket + any socket on the new session, without pulling other sessions (A2)
  const requester = makeSocket('requester');
  const coViewerOnNew = makeSocket('co-viewer-new');
  const otherDevice = makeSocket('other-device');
  const startNewSessions = new Map<MockSocket, string>([
    [requester, 'sess-new'],
    [coViewerOnNew, 'sess-new'],
    [otherDevice, 'sess-old'],
  ]);

  const newBillTargets = selectBroadcastTargets(startNewSessions, {
    targetSessionId: 'sess-new',
    requestingSocket: requester,
    openReadyState: WebSocket.OPEN,
  });
  assert.deepStrictEqual(
    newBillTargets.map((s) => s.id),
    ['requester', 'co-viewer-new'],
    'New bill update must target requester once and other sockets on sess-new, never other sessions'
  );

  broadcastToClients(
    { type: 'session_updated', session: { sessionId: 'sess-new', customerNumber: 5 } },
    'sess-new',
    requester as unknown as WebSocket,
    startNewSessions as unknown as ReadonlyMap<WebSocket, string>
  );
  assert.strictEqual(requester.sent.length, 1, 'Requester must receive session_updated exactly once');
  assert.strictEqual(coViewerOnNew.sent.length, 1, 'Co-viewer on new session must receive session_updated');
  assert.strictEqual(otherDevice.sent.length, 0, 'Other device on sess-old must NOT jump to sess-new');
  console.log('✅ Test 2 Passed: start_new_bill targets requester and bound clients without hijacking other sessions.');

  // 3. Requesting socket included even if not yet present in map; ignored if closed
  const unmappedOpen = makeSocket('unmapped-open');
  const unmappedClosed = makeSocket('unmapped-closed', WebSocket.CLOSING);
  const emptyMap = new Map<MockSocket, string>();

  assert.deepStrictEqual(
    selectBroadcastTargets(emptyMap, {
      targetSessionId: 'sess-x',
      requestingSocket: unmappedOpen,
      openReadyState: WebSocket.OPEN,
    }).map((s) => s.id),
    ['unmapped-open'],
    'Open requestingSocket should be included even if missing from sessions map'
  );
  assert.deepStrictEqual(
    selectBroadcastTargets(emptyMap, {
      targetSessionId: 'sess-x',
      requestingSocket: unmappedClosed,
      openReadyState: WebSocket.OPEN,
    }),
    [],
    'Non-open requestingSocket must not be included'
  );
  console.log('✅ Test 3 Passed: Requesting socket fallback respects WebSocket.OPEN state.');

  // 4. Unscoped broadcast reaches all open sockets in sessionsMap
  const open1 = makeSocket('open-1');
  const open2 = makeSocket('open-2');
  const connecting = makeSocket('connecting', WebSocket.CONNECTING);
  const allMap = new Map<MockSocket, string>([
    [open1, 'sess-1'],
    [open2, 'sess-2'],
    [connecting, 'sess-3'],
  ]);
  assert.deepStrictEqual(
    selectBroadcastTargets(allMap, { openReadyState: WebSocket.OPEN }).map((s) => s.id),
    ['open-1', 'open-2'],
    'Unscoped broadcast must select all open sockets'
  );
  console.log('✅ Test 4 Passed: Unscoped broadcast reaches all open sockets.');

  console.log('\n🎉 ALL WEBSOCKET BROADCAST TESTS PASSED SUCCESSFULLY!\n');
}

if (typeof require !== 'undefined' && require.main === module) {
  runBroadcastTests();
}
