/**
 * Kirana Voice Billing — WebSocket protocol v1 contract test (P0.7).
 *
 * Guards the contract the Android client decodes (contracts/ws/v1/**, docs/protocol.md):
 * 1. One fixture per message type; file name == `type`.
 * 2. Every client message type has a `case` in server.ts.
 * 3. Messages the server REALLY emits (connection_ack builder, handleSwitchSession error, and the
 *    Gemini bridge's status_change / gemini_ready / voice_detected / tool_result /
 *    item_confirmation_required) only use keys documented in the fixture (additive-only rule).
 *
 * No network, no database, no Gemini: the bridge runs on mock sockets with a null Supabase client.
 */

import assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { GeminiLiveBridge } from '../gemini-live-bridge';
import { resetInMemoryStore, SessionContext } from '../tool-dispatcher';
import {
  PROTOCOL_VERSION,
  CLIENT_MESSAGE_TYPES,
  SERVER_MESSAGE_TYPES,
  buildConnectionAck,
} from '../protocol';
import { handleSwitchSession } from '../../server';

const ROOT = path.resolve(__dirname, '..', '..');
const CONTRACT_DIR = path.join(ROOT, 'contracts', 'ws', 'v1');

type Json = Record<string, any>;

function loadFixture(side: 'client' | 'server', type: string): Json {
  const file = path.join(CONTRACT_DIR, side, `${type}.json`);
  assert(fs.existsSync(file), `Missing fixture: ${path.relative(ROOT, file)}`);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  assert.strictEqual(parsed.type, type, `${type}.json must declare "type": "${type}"`);
  return parsed;
}

/** Every key the server emitted must be documented in the fixture (superset rule). */
function assertKeysDocumented(emitted: Json, fixture: Json, label: string) {
  for (const key of Object.keys(emitted)) {
    if (emitted[key] === undefined) continue;
    assert(key in fixture, `${label}: emitted key "${key}" is not documented in the fixture`);
  }
}

class MockWs extends EventEmitter {
  public readyState = 1;
  public sentMessages: string[] = [];
  send(data: string) {
    this.sentMessages.push(data);
  }
  close() {
    this.readyState = 3;
    this.emit('close', 1000, 'Normal');
  }
  simulateIncoming(data: any) {
    this.emit('message', Buffer.from(JSON.stringify(data)));
  }
  parsed(): Json[] {
    return this.sentMessages.map((m) => JSON.parse(m));
  }
}

async function run() {
  console.log('\n--- Running WebSocket Protocol v1 Contract Tests ---');

  // 1. Fixture completeness
  for (const t of CLIENT_MESSAGE_TYPES) loadFixture('client', t);
  for (const t of SERVER_MESSAGE_TYPES) loadFixture('server', t);
  const onDisk = (side: string) =>
    fs.readdirSync(path.join(CONTRACT_DIR, side)).map((f) => f.replace(/\.json$/, '')).sort();
  assert.deepStrictEqual(onDisk('client'), [...CLIENT_MESSAGE_TYPES].sort(), 'client fixtures == CLIENT_MESSAGE_TYPES');
  assert.deepStrictEqual(onDisk('server'), [...SERVER_MESSAGE_TYPES].sort(), 'server fixtures == SERVER_MESSAGE_TYPES');
  console.log(`✅ ${CLIENT_MESSAGE_TYPES.length} client + ${SERVER_MESSAGE_TYPES.length} server fixtures, one per message type.`);

  // 2. Every client message type is handled by server.ts
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf-8');
  for (const t of CLIENT_MESSAGE_TYPES) {
    assert(serverSrc.includes(`case '${t}'`), `server.ts has no handler for client message "${t}"`);
  }
  console.log('✅ server.ts handles every documented client message type.');

  // 3. connection_ack builder
  const session: SessionContext = { sessionId: 'sess-1', customerNumber: 3, sessionDate: '2026-12-20', status: 'open' };
  const ack = buildConnectionAck(session, true);
  const ackFixture = loadFixture('server', 'connection_ack');
  assertKeysDocumented(ack, ackFixture, 'connection_ack');
  for (const key of Object.keys(ackFixture)) {
    assert(key in ack, `connection_ack builder must emit documented key "${key}"`);
  }
  assert.strictEqual(ack.protocolVersion, PROTOCOL_VERSION);
  assert.strictEqual(ack.protocolVersion, 1);
  assert.strictEqual(typeof ack.serverVersion, 'string');
  assert.strictEqual(ack.minAndroidVersionCode, 0);
  console.log('✅ connection_ack carries protocolVersion=1, serverVersion, minAndroidVersionCode.');

  // 4. SESSION_NOT_FOUND error from the real switch_session handler
  const sent: string[] = [];
  const fakeWs: any = { readyState: 1, send: (d: string) => sent.push(d) };
  await handleSwitchSession({
    ws: fakeWs,
    requestedSessionId: 'does-not-exist',
    clientSessions: new Map(),
    lookupSession: async () => null,
  });
  const errMsg = JSON.parse(sent[0]);
  assert.strictEqual(errMsg.code, 'SESSION_NOT_FOUND');
  assertKeysDocumented(errMsg, loadFixture('server', 'error'), 'error(SESSION_NOT_FOUND)');
  console.log('✅ error{code:SESSION_NOT_FOUND} matches its fixture.');

  // 5. Messages emitted by the real Gemini bridge
  resetInMemoryStore();
  const clientWs = new MockWs();
  const geminiWs = new MockWs();
  const bridge = new GeminiLiveBridge({
    apiKey: 'mock-key',
    clientWs: clientWs as any,
    sessionContext: { ...session, sessionId: 'contract-session' },
    geminiWs: geminiWs as any,
    supabaseClient: null,
  });
  geminiWs.simulateIncoming({ setupComplete: {} });
  bridge.startSpeech();
  geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        { id: 'c1', name: 'add_line_item', args: { item_name: 'maida', quantity_text: '1 kilo' } },
        { id: 'c2', name: 'add_line_item', args: { item_name: 'namak', quantity_text: 'half kg' } },
      ],
    },
  });
  await (bridge as any).toolExecutionQueue;

  const emitted = clientWs.parsed();
  const seen = new Set<string>();
  for (const msg of emitted) {
    if (!(SERVER_MESSAGE_TYPES as readonly string[]).includes(msg.type)) {
      assert.fail(`Bridge emitted undocumented message type "${msg.type}"`);
    }
    assertKeysDocumented(msg, loadFixture('server', msg.type), `bridge ${msg.type}`);
    seen.add(msg.type);
  }
  for (const required of ['gemini_ready', 'status_change', 'voice_detected', 'tool_result', 'item_confirmation_required']) {
    assert(seen.has(required), `Expected the bridge to emit "${required}" in this scenario`);
  }

  const conf = emitted.find((m) => m.type === 'item_confirmation_required')!;
  assert(conf.candidates.length > 0, 'ambiguous prompt must carry candidates');
  for (const cand of conf.candidates) {
    assertKeysDocumented(cand, loadFixture('server', 'item_confirmation_required').candidates[0], 'candidate');
    assert.strictEqual(typeof cand.id, 'string', 'candidate id must be present');
  }
  bridge.destroy();
  console.log(`✅ Bridge-emitted messages (${[...seen].join(', ')}) only use documented keys.`);

  console.log('\n🎉 All WebSocket Protocol v1 contract tests passed!\n');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
