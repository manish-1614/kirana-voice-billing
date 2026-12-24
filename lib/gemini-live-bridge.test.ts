/**
 * Unit Tests for GeminiLiveBridge — Manual Activity Signaling, Queueing & Tool Serialization
 */

import { EventEmitter } from 'events';
import { GeminiLiveBridge } from './gemini-live-bridge';
import { getPendingConfirmation } from './pending-item-confirmations';
import {
  SessionContext,
  resetInMemoryStore,
  IN_MEMORY_SESSION_ITEMS,
  IN_MEMORY_CATALOG_PRICES,
} from './tool-dispatcher';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

// Mock WebSocket implementation for unit testing Gemini and Client sockets
class MockWs extends EventEmitter {
  public readyState = 1; // WebSocket.OPEN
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
}

export async function runBridgeTests() {
  console.log('\n--- Running GeminiLiveBridge Test Suite ---');
  resetInMemoryStore();

  const mockClientWs = new MockWs();
  const mockGeminiWs = new MockWs();
  const sessionContext: SessionContext = {
    sessionId: 'test-session-123',
    customerNumber: 1,
    sessionDate: '2026-09-19',
    status: 'open',
  };

  // Instantiate bridge with injected mockGeminiWs and null supabaseClient for isolated in-memory testing
  const bridge = new GeminiLiveBridge({
    apiKey: 'mock-key',
    clientWs: mockClientWs as any,
    sessionContext,
    geminiWs: mockGeminiWs as any,
    supabaseClient: null,
  });

  // Test 1: Handshake setup disables automaticActivityDetection
  console.log('Testing Test 1: Setup handshake with automaticActivityDetection.disabled = true...');
  assert(mockGeminiWs.sentMessages.length >= 1, 'Setup message should be sent on connection');
  const setupMsg = JSON.parse(mockGeminiWs.sentMessages[0]);
  assert(
    setupMsg.setup?.realtimeInputConfig?.automaticActivityDetection?.disabled === true,
    'setup must disable automaticActivityDetection'
  );
  console.log('✅ Test 1 Passed: Handshake disables automatic VAD.');

  // Simulate setupComplete from Gemini
  mockGeminiWs.simulateIncoming({ setupComplete: {} });
  assert((bridge as any).isGeminiReady === true, 'Bridge should be marked ready after setupComplete');

  // Test 2: Speech Start sends activityStart signal
  console.log('Testing Test 2: Manual activityStart signaling...');
  const msgCountBeforeStart = mockGeminiWs.sentMessages.length;
  bridge.startSpeech();

  const startMsg = JSON.parse(mockGeminiWs.sentMessages[msgCountBeforeStart]);
  assert(startMsg.realtimeInput?.activityStart !== undefined, 'startSpeech must send realtimeInput.activityStart');
  console.log('✅ Test 2 Passed: activityStart signal dispatched.');

  // Test 3: Audio chunk streaming via realtimeInput.mediaChunks
  console.log('Testing Test 3: PCM audio chunk streaming...');
  const msgCountBeforeChunk = mockGeminiWs.sentMessages.length;
  // Send 3200 bytes (100ms threshold)
  bridge.sendAudioChunk(Buffer.alloc(3200, 1));
  const chunkMsg = JSON.parse(mockGeminiWs.sentMessages[msgCountBeforeChunk]);
  assert(chunkMsg.realtimeInput?.mediaChunks?.length > 0, 'Audio chunk must be sent via realtimeInput.mediaChunks');
  assert(chunkMsg.realtimeInput.mediaChunks[0].mimeType === 'audio/pcm;rate=16000', 'Mime type must be audio/pcm;rate=16000');
  console.log('✅ Test 3 Passed: 16kHz PCM audio chunk streamed.');

  // Test 4: Speech Stop sends activityEnd signal (NOT turnComplete)
  console.log('Testing Test 4: Manual activityEnd signaling on release...');
  const msgCountBeforeStop = mockGeminiWs.sentMessages.length;
  bridge.stopSpeech({ audioMsSent: 400, prerollMs: 200 });

  const stopMsg = JSON.parse(mockGeminiWs.sentMessages[msgCountBeforeStop]);
  assert(stopMsg.realtimeInput?.activityEnd !== undefined, 'stopSpeech must send realtimeInput.activityEnd');
  assert(stopMsg.clientContent === undefined, 'Must not send clientContent.turnComplete on manual activity turn');
  console.log('✅ Test 4 Passed: activityEnd signal dispatched on release.');

  // Test 5: Overlapping speech buffering during in-flight tool call (Gemini 1008 protection)
  console.log('Testing Test 5: Overlapping speech queueing during pending tool call...');
  // Simulate Gemini emitting a tool call
  (bridge as any).isToolTurnPending = true;

  const geminiMsgCountBeforeQueued = mockGeminiWs.sentMessages.length;
  bridge.startSpeech();
  assert(mockGeminiWs.sentMessages.length === geminiMsgCountBeforeQueued, 'Must NOT send activityStart while tool turn is pending');
  assert((bridge as any).isSpeechQueued === true, 'Speech must be marked queued');

  // Stream audio while queued
  bridge.sendAudioChunk(Buffer.alloc(3200, 2));
  assert((bridge as any).queuedAudioChunks.length > 0, 'Audio must be buffered in queuedAudioChunks');

  // User releases while tool is still pending
  bridge.stopSpeech({ audioMsSent: 300, prerollMs: 100 });
  assert((bridge as any).isSpeechEndQueued === true, 'Speech end must be marked queued');
  assert(mockGeminiWs.sentMessages.length === geminiMsgCountBeforeQueued, 'Must NOT send activityEnd while tool turn is pending');

  // Now simulate tool call response completion
  (bridge as any).isToolTurnPending = false;
  (bridge as any).dispatchQueuedSpeechIfAny();

  // Verify that activityStart, mediaChunks, and activityEnd were flushed in sequence
  const newMessages = mockGeminiWs.sentMessages.slice(geminiMsgCountBeforeQueued).map((m) => JSON.parse(m));
  const hasActivityStart = newMessages.some((m) => m.realtimeInput?.activityStart !== undefined);
  const hasMediaChunks = newMessages.some((m) => m.realtimeInput?.mediaChunks !== undefined);
  const hasActivityEnd = newMessages.some((m) => m.realtimeInput?.activityEnd !== undefined);

  assert(hasActivityStart, 'Queued activityStart must be sent after tool turn');
  assert(hasMediaChunks, 'Queued media chunks must be sent after tool turn');
  assert(hasActivityEnd, 'Queued activityEnd must be sent after tool turn');
  // Test 6: Multiple tool calls in one turn and grouped response behavior
  console.log('Testing Test 6: Multiple tool calls in one turn and grouped response...');
  const geminiMsgCountBeforeBatch = mockGeminiWs.sentMessages.length;
  const clientMsgCountBeforeBatch = mockClientWs.sentMessages.length;

  // Simulate Gemini sending a batch of 2 function calls in one turn
  mockGeminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_burst_1',
          name: 'add_line_item',
          args: { item_name: 'chini', quantity_text: '1 paav' },
        },
        {
          id: 'call_burst_2',
          name: 'add_line_item',
          args: { item_name: 'aata', quantity_text: '1 kilo' },
        },
      ],
    },
  });

  // Wait for queue promise to settle
  await (bridge as any).toolExecutionQueue;

  // Verify Gemini received exactly ONE toolResponse containing both functionResponses
  const geminiNewMsgs = mockGeminiWs.sentMessages.slice(geminiMsgCountBeforeBatch).map((m) => JSON.parse(m));
  const toolResponseMsgs = geminiNewMsgs.filter((m) => m.toolResponse !== undefined);
  assert(toolResponseMsgs.length === 1, `Expected 1 grouped toolResponse, got ${toolResponseMsgs.length}`);
  const fResponses = toolResponseMsgs[0].toolResponse.functionResponses;
  assert(fResponses.length === 2, `Expected 2 functionResponses in grouped toolResponse, got ${fResponses.length}`);
  assert(fResponses[0].id === 'call_burst_1', 'First response ID must match call_burst_1');
  assert(fResponses[1].id === 'call_burst_2', 'Second response ID must match call_burst_2');

  // Verify Client tablet received individual real-time updates for each item
  const clientNewMsgs = mockClientWs.sentMessages.slice(clientMsgCountBeforeBatch).map((m) => JSON.parse(m));
  const toolResultMsgs = clientNewMsgs.filter((m) => m.type === 'tool_result');
  assert(toolResultMsgs.length === 2, `Expected 2 client tool_result events, got ${toolResultMsgs.length}`);
  assert(toolResultMsgs[0].data?.canonical_name === 'Sugar (Chini)', 'First tool_result should be Sugar');
  assert(toolResultMsgs[1].data?.canonical_name === 'Aashirvaad Atta', 'Second tool_result should be Atta');
  console.log('✅ Test 6 Passed: Multi-item burst processed sequentially with grouped Gemini toolResponse.');

  // Test 7: Verify no_tool_call detection when speech produces no function calls
  console.log('Testing Test 7: no_tool_call detection on turn completion without tools...');
  bridge.startSpeech();
  bridge.stopSpeech({ audioMsSent: 200, prerollMs: 100 });
  const clientMsgCountBeforeEmptyTurn = mockClientWs.sentMessages.length;
  mockGeminiWs.simulateIncoming({
    serverContent: {
      modelTurn: { parts: [{ text: 'Could not detect items' }] },
      turnComplete: true,
    },
  });

  const emptyTurnMsgs = mockClientWs.sentMessages.slice(clientMsgCountBeforeEmptyTurn).map((m) => JSON.parse(m));
  const noToolCallMsg = emptyTurnMsgs.find((m) => m.type === 'tool_result' && m.status === 'no_tool_call');
  assert(Boolean(noToolCallMsg), 'Expected no_tool_call tool_result when turn completes without function calls');
  assert(noToolCallMsg.earcon === 'warning', 'Expected warning earcon for no_tool_call');
  console.log('✅ Test 7 Passed: Empty turn surfaced actionable no_tool_call feedback.');

  // Test 8: Four reported phrases in single burst: atta, chini, namak (half kg), maida (adha kilo)
  console.log('Testing Test 8: Four reported phrases in burst (atta, chini, namak half kg, maida adha kilo)...');
  bridge.startSpeech();
  bridge.stopSpeech({ audioMsSent: 500, prerollMs: 200 });

  const clientMsgCountBeforeReportedBurst = mockClientWs.sentMessages.length;
  const geminiMsgCountBeforeReportedBurst = mockGeminiWs.sentMessages.length;

  mockGeminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        { id: 'rep_1', name: 'add_line_item', args: { item_name: 'atta', quantity_text: 'do kilo' } },
        { id: 'rep_2', name: 'add_line_item', args: { item_name: 'chini', quantity_text: 'teen kilo' } },
        { id: 'rep_3', name: 'add_line_item', args: { item_name: 'namak', quantity_text: 'half kg' } },
        { id: 'rep_4', name: 'add_line_item', args: { item_name: 'maida', quantity_text: 'adha kilo' } },
      ],
    },
  });

  await (bridge as any).toolExecutionQueue;

  const burstClientMsgs = mockClientWs.sentMessages.slice(clientMsgCountBeforeReportedBurst).map((m) => JSON.parse(m));
  const burstResults = burstClientMsgs.filter((m) => m.type === 'tool_result');
  assert(burstResults.length === 4, `Expected 4 tool_result events, got ${burstResults.length}`);

  // Clear rows commit first (Atta, Chini, Maida)
  // Item 1: Atta -> ok, 2 kg
  assert(burstResults[0].status === 'ok' && burstResults[0].data?.canonical_name === 'Aashirvaad Atta', 'Atta should be added');
  assert(burstResults[0].data?.quantity === 2, 'Atta should be 2 kg');

  // Item 2: Chini -> ok, 3 kg
  assert(burstResults[1].status === 'ok' && burstResults[1].data?.canonical_name === 'Sugar (Chini)', 'Chini should be added');
  assert(burstResults[1].data?.quantity === 3, 'Chini should be 3 kg');

  // Item 3: Maida adha kilo -> ok, 0.5 kg (Rs 20) (commits BEFORE ambiguous prompt!)
  assert(burstResults[2].status === 'ok' && burstResults[2].data?.canonical_name === 'Maida', 'Maida should be committed before ambiguous prompt');
  assert(burstResults[2].data?.quantity === 0.5, 'Maida adha kilo must parse to 0.5 kg');
  assert(burstResults[2].data?.line_total === 20, 'Maida 0.5kg @ Rs 40 must total Rs 20');

  // Item 4: Namak half kg -> ambiguous with candidate variants (Loose vs Tata salt), published after clear additions
  assert(burstResults[3].status === 'ambiguous', 'Namak half kg on packet default should prompt ambiguous variants');
  assert(burstResults[3].data?.candidates?.length >= 2, 'Namak candidates should include variant alternatives');
  assert(burstResults[3].data?.pendingId !== undefined, 'Namak should have a server-assigned pendingId');

  // Verify item_confirmation_required was emitted
  const confRequiredMsg = burstClientMsgs.find((m) => m.type === 'item_confirmation_required');
  assert(Boolean(confRequiredMsg), 'Expected item_confirmation_required event for ambiguous namak');
  assert(confRequiredMsg.pendingId === burstResults[3].data?.pendingId, 'item_confirmation_required pendingId must match');

  // Grouped toolResponse check
  const burstGeminiMsgs = mockGeminiWs.sentMessages.slice(geminiMsgCountBeforeReportedBurst).map((m) => JSON.parse(m));
  const burstToolResp = burstGeminiMsgs.filter((m) => m.toolResponse !== undefined);
  assert(burstToolResp.length === 1, 'Expected 1 grouped toolResponse message for all 4 items');
  assert(burstToolResp[0].toolResponse.functionResponses.length === 4, 'Expected 4 functionResponses in grouped message');

  console.log('✅ Test 8 Passed: Four reported phrases handled with clear lines committed first, variant ambiguity held, and adha normalization.');

  // Test 9: cancelSpeech turn abort and client idle notification
  console.log('Testing Test 9: cancelSpeech turn teardown...');
  bridge.startSpeech();
  bridge.sendAudioChunk(Buffer.alloc(1600, 1));
  const geminiMsgCountBeforeCancel = mockGeminiWs.sentMessages.length;
  bridge.cancelSpeech();

  const cancelGeminiMsgs = mockGeminiWs.sentMessages.slice(geminiMsgCountBeforeCancel).map((m) => JSON.parse(m));
  const hasActivityEndOnCancel = cancelGeminiMsgs.some((m) => m.realtimeInput?.activityEnd !== undefined);
  assert(hasActivityEndOnCancel, 'cancelSpeech must send activityEnd if utterance was active');
  assert((bridge as any).hasUtteranceActive === false, 'hasUtteranceActive must be reset to false');

  const lastClientMsg = JSON.parse(mockClientWs.sentMessages[mockClientWs.sentMessages.length - 1]);
  assert(lastClientMsg.type === 'status_change' && lastClientMsg.status === 'idle', 'Client should be notified with idle status');
  bridge.destroy();
  console.log('✅ Test 9 Passed: cancelSpeech cleanly aborts turn and restores idle status.');

  // Test 10: Unexpected WebSocket closure handling and graceful state reset
  console.log('Testing Test 10: Unexpected WebSocket closure handling...');
  const closingGeminiWs = new MockWs();
  const closingClientWs = new MockWs();
  const bridgeForClose = new GeminiLiveBridge({
    apiKey: 'mock-key',
    clientWs: closingClientWs as any,
    sessionContext,
    geminiWs: closingGeminiWs as any,
    supabaseClient: null,
  });

  closingGeminiWs.simulateIncoming({ setupComplete: {} });
  assert((bridgeForClose as any).isGeminiReady === true, 'Bridge should be ready before close');

  // Trigger unexpected close
  closingGeminiWs.close();
  assert((bridgeForClose as any).isGeminiReady === false, 'isGeminiReady must be reset to false on socket close');
  bridgeForClose.destroy();
  function createTestBridge(
    sessionId = 'test-session-123',
    dispatcher?: (toolName: string, args: any, context: SessionContext) => Promise<any>,
    extraOpts?: { supportsCatalogConfirm?: boolean; requireCatalogConfirm?: boolean }
  ) {
    const clientWs = new MockWs();
    const geminiWs = new MockWs();
    const sessionCtx: SessionContext = {
      sessionId,
      customerNumber: 1,
      sessionDate: '2026-09-19',
      status: 'open',
    };
    const testBridge = new GeminiLiveBridge({
      apiKey: 'mock-key',
      clientWs: clientWs as any,
      sessionContext: sessionCtx,
      geminiWs: geminiWs as any,
      dispatcher,
      supabaseClient: null,
      supportsCatalogConfirm: extraOpts?.supportsCatalogConfirm,
      requireCatalogConfirm: extraOpts?.requireCatalogConfirm ?? false,
    });
    geminiWs.simulateIncoming({ setupComplete: {} });
    return { bridge: testBridge, clientWs, geminiWs, sessionContext: sessionCtx };
  }

  // Test 11: registersBeforeAddingSameBurstNewItem
  console.log('Testing Test 11: registersBeforeAddingSameBurstNewItem...');
  resetInMemoryStore();
  const t11 = createTestBridge('session-t11');
  // In Gemini's burst: add_line_item comes FIRST, register_catalog_item comes SECOND
  t11.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_add_11',
          name: 'add_line_item',
          args: { item_name: 'masoor dal special', quantity_text: '2 kilo' },
        },
        {
          id: 'call_reg_11',
          name: 'register_catalog_item',
          args: {
            item_name: 'Masoor Dal Special',
            price_text: '90',
            unit_type: 'kg',
            alias_text: 'masoor dal special',
          },
        },
      ],
    },
  });
  await (t11.bridge as any).toolExecutionQueue;

  const t11ClientMsgs = t11.clientWs.sentMessages.map((m) => JSON.parse(m));
  const t11Results = t11ClientMsgs.filter((m) => m.type === 'tool_result');
  assert(t11Results.length === 2, `Expected 2 tool_results, got ${t11Results.length}`);

  // Registration executed first
  assert(t11Results[0].tool === 'register_catalog_item', 'Registration must execute before line addition');
  assert(t11Results[0].status === 'ok', 'Registration should succeed');

  // Addition executed second and resolved against newly registered catalog item
  assert(t11Results[1].tool === 'add_line_item', 'Line addition must execute after registration');
  assert(t11Results[1].status === 'ok', 'Line addition should succeed with newly registered SKU');
  assert(t11Results[1].data?.canonical_name === 'Masoor Dal Special', 'Added item name should match registered SKU');
  assert(t11Results[1].data?.unit_price === 90, 'Unit price should be 90 from catalog registration');
  assert(t11Results[1].data?.line_total === 180, 'Line total should be 2 * 90 = 180');

  // Verify Gemini grouped response preserves original call order and IDs
  const t11GeminiMsgs = t11.geminiWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.toolResponse !== undefined);
  assert(t11GeminiMsgs.length === 1, 'Expected 1 grouped toolResponse');
  const t11Responses = t11GeminiMsgs[0].toolResponse.functionResponses;
  assert(t11Responses[0].id === 'call_add_11', 'First Gemini response ID must match call_add_11');
  assert(t11Responses[1].id === 'call_reg_11', 'Second Gemini response ID must match call_reg_11');
  t11.bridge.destroy();
  console.log('✅ Test 11 Passed: registersBeforeAddingSameBurstNewItem: Catalog registration ran before same-burst addition.');

  // Test 12: updatesRateBeforeSameBurstCatalogPricedAdd
  console.log('Testing Test 12: updatesRateBeforeSameBurstCatalogPricedAdd...');
  const t12 = createTestBridge('session-t12');
  // In Gemini's burst: add_line_item FIRST (for chini, default price 44), update_catalog_price SECOND (new price 55)
  t12.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_add_12',
          name: 'add_line_item',
          args: { item_name: 'chini', quantity_text: '2 kilo' },
        },
        {
          id: 'call_rate_12',
          name: 'update_catalog_price',
          args: { item_name: 'chini', new_price: '55' },
        },
      ],
    },
  });
  await (t12.bridge as any).toolExecutionQueue;

  const t12Results = t12.clientWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.type === 'tool_result');
  assert(t12Results.length === 2, `Expected 2 tool_results, got ${t12Results.length}`);

  // Rate update executed first
  assert(t12Results[0].tool === 'update_catalog_price', 'Rate update must execute first');
  assert(t12Results[0].status === 'ok', 'Rate update should succeed');

  // Add line item uses updated catalog price 55
  assert(t12Results[1].tool === 'add_line_item', 'Line addition executes second');
  assert(t12Results[1].status === 'ok', 'Line addition should succeed');
  assert(t12Results[1].data?.unit_price === 55, 'Line addition must use updated catalog price 55');
  assert(t12Results[1].data?.line_total === 110, 'Line total must be 2 * 55 = 110');
  t12.bridge.destroy();
  console.log('✅ Test 12 Passed: updatesRateBeforeSameBurstCatalogPricedAdd: Rate update applied before same-burst line addition.');

  // Test 13: preservesExplicitOverrideAfterCatalogUpdate
  console.log('Testing Test 13: preservesExplicitOverrideAfterCatalogUpdate...');
  const t13 = createTestBridge('session-t13');
  // update_catalog_price sets price to 60, but add_line_item has explicit per-line override 45
  t13.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_rate_13',
          name: 'update_catalog_price',
          args: { item_name: 'chini', new_price: '60' },
        },
        {
          id: 'call_add_13',
          name: 'add_line_item',
          args: { item_name: 'chini', quantity_text: '2 kilo', price_override: '45' },
        },
      ],
    },
  });
  await (t13.bridge as any).toolExecutionQueue;

  const t13Results = t13.clientWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.type === 'tool_result');
  assert(t13Results.length === 2, `Expected 2 tool_results, got ${t13Results.length}`);
  assert(t13Results[1].data?.unit_price === 45, 'Unit price must be the explicit override 45');
  assert(t13Results[1].data?.is_price_override === true, 'is_price_override must be true');
  assert(t13Results[1].data?.line_total === 90, 'Line total must reflect explicit override: 2 * 45 = 90');
  t13.bridge.destroy();
  console.log('✅ Test 13 Passed: preservesExplicitOverrideAfterCatalogUpdate: Explicit line override preserved over catalog update.');

  // Test 14: blocksDependentAddWhenRegistrationFails
  console.log('Testing Test 14: blocksDependentAddWhenRegistrationFails...');
  const t14 = createTestBridge('session-t14');
  // Registration with invalid price (0) fails
  t14.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_reg_14',
          name: 'register_catalog_item',
          args: { item_name: 'bad item', price_text: '0', unit_type: 'kg' },
        },
        {
          id: 'call_add_14',
          name: 'add_line_item',
          args: { item_name: 'bad item', quantity_text: '1 kilo' },
        },
      ],
    },
  });
  await (t14.bridge as any).toolExecutionQueue;

  const t14Results = t14.clientWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.type === 'tool_result');
  assert(t14Results[0].status === 'error', 'Registration must fail');
  assert(t14Results[1].status === 'error', 'Dependent add must be blocked');
  assert(t14Results[1].message?.includes('Blocked: Catalog action'), 'Error message must specify blocked catalog action');

  const t14Items = IN_MEMORY_SESSION_ITEMS.get('session-t14') || [];
  assert(t14Items.length === 0, 'No session items should be created on failed dependent add');
  t14.bridge.destroy();
  console.log('✅ Test 14 Passed: blocksDependentAddWhenRegistrationFails: Dependent addition blocked without inserting row.');

  // Test 15: continuesIndependentAddWhenCatalogActionFails
  console.log('Testing Test 15: continuesIndependentAddWhenCatalogActionFails...');
  const t15 = createTestBridge('session-t15');
  t15.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_reg_15',
          name: 'register_catalog_item',
          args: { item_name: 'failing product', price_text: '0', unit_type: 'kg' },
        },
        {
          id: 'call_add_dep_15',
          name: 'add_line_item',
          args: { item_name: 'failing product', quantity_text: '1 kilo' },
        },
        {
          id: 'call_add_indep_15',
          name: 'add_line_item',
          args: { item_name: 'maida', quantity_text: '1 kilo' },
        },
      ],
    },
  });
  await (t15.bridge as any).toolExecutionQueue;

  const t15Results = t15.clientWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.type === 'tool_result');
  assert(t15Results[0].status === 'error', 'Registration fails');
  assert(t15Results[1].status === 'error', 'Dependent add blocked');
  assert(t15Results[2].status === 'ok', 'Independent valid item (maida) must succeed');
  assert(t15Results[2].data?.canonical_name === 'Maida', 'Independent item must be Maida');
  t15.bridge.destroy();
  console.log('✅ Test 15 Passed: continuesIndependentAddWhenCatalogActionFails: Independent rows succeed despite unrelated catalog failure.');

  // Test 16: ambiguousLineDoesNotInsertBeforeConfirmation
  console.log('Testing Test 16: ambiguousLineDoesNotInsertBeforeConfirmation...');
  const t16 = createTestBridge('session-t16');
  t16.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_clear_16',
          name: 'add_line_item',
          args: { item_name: 'maida', quantity_text: '1 kilo' },
        },
        {
          id: 'call_ambig_16',
          name: 'add_line_item',
          args: { item_name: 'namak', quantity_text: 'half kg' },
        },
      ],
    },
  });
  await (t16.bridge as any).toolExecutionQueue;

  const t16Items = IN_MEMORY_SESSION_ITEMS.get('session-t16') || [];
  assert(t16Items.length === 1, `Expected exactly 1 item in session, got ${t16Items.length}`);
  assert(t16Items[0].items?.canonical_name === 'Maida', 'Only unambiguous item (Maida) should be in session items');

  const t16ClientMsgs = t16.clientWs.sentMessages.map((m) => JSON.parse(m));
  const t16ConfRequired = t16ClientMsgs.find((m) => m.type === 'item_confirmation_required');
  assert(Boolean(t16ConfRequired), 'item_confirmation_required must be emitted for ambiguous line');
  t16.bridge.destroy();
  console.log('✅ Test 16 Passed: ambiguousLineDoesNotInsertBeforeConfirmation: Ambiguous item held without session insertion.');

  // Test 17: clearRowsCommitBeforeAmbiguousPrompt
  console.log('Testing Test 17: clearRowsCommitBeforeAmbiguousPrompt...');
  const t17 = createTestBridge('session-t17');
  // Order in Gemini call: ambiguous first, clear second
  t17.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_ambig_17',
          name: 'add_line_item',
          args: { item_name: 'namak', quantity_text: 'half kg' },
        },
        {
          id: 'call_clear_17',
          name: 'add_line_item',
          args: { item_name: 'chini', quantity_text: '1 kilo' },
        },
      ],
    },
  });
  await (t17.bridge as any).toolExecutionQueue;

  const t17ClientMsgs = t17.clientWs.sentMessages.map((m) => JSON.parse(m));
  const t17Results = t17ClientMsgs.filter((m) => m.type === 'tool_result');
  assert(t17Results[0].status === 'ok', 'Clear line must commit first even when ambiguous call was earlier in Gemini batch');
  assert(t17Results[0].data?.canonical_name === 'Sugar (Chini)', 'First committed item must be Sugar');
  assert(t17Results[1].status === 'ambiguous', 'Ambiguous prompt emitted second');

  // Verify item_confirmation_required appeared AFTER tool_result of clear line
  const clearIndex = t17ClientMsgs.findIndex((m) => m.type === 'tool_result' && m.status === 'ok');
  const ambigPromptIndex = t17ClientMsgs.findIndex((m) => m.type === 'item_confirmation_required');
  assert(clearIndex < ambigPromptIndex, 'Clear line must be committed to client before item_confirmation_required is sent');
  t17.bridge.destroy();
  console.log('✅ Test 17 Passed: clearRowsCommitBeforeAmbiguousPrompt: Clear rows commit before ambiguity prompts.');

  // Test 18: unknownItemDoesNotCreateCatalogRecord
  console.log('Testing Test 18: unknownItemDoesNotCreateCatalogRecord...');
  const t18 = createTestBridge('session-t18');
  t18.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_unknown_18',
          name: 'add_line_item',
          args: { item_name: 'completely unknown product 9999', quantity_text: '1 packet' },
        },
      ],
    },
  });
  await (t18.bridge as any).toolExecutionQueue;

  const t18Results = t18.clientWs.sentMessages.map((m) => JSON.parse(m)).filter((m) => m.type === 'tool_result');
  assert(t18Results[0].status === 'not_found', 'Unknown item must return not_found');
  assert(t18Results[0].earcon === 'warning', 'not_found must have warning earcon');
  const t18ClientMsgs = t18.clientWs.sentMessages.map((m) => JSON.parse(m));
  const hasAmbig = t18ClientMsgs.some((m) => m.type === 'item_confirmation_required');
  assert(!hasAmbig, 'Unknown item must not trigger item_confirmation_required or candidate creation');
  t18.bridge.destroy();
  // Test 19: registersUradDalViaVoiceCommandDuringActiveBill
  console.log('Testing Test 19: registersUradDalViaVoiceCommandDuringActiveBill...');
  const t19 = createTestBridge('session-t19');
  t19.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_reg_urad_19',
          name: 'register_catalog_item',
          args: { item_name: 'urad dal', price_text: '120', unit_type: 'kg' },
        },
      ],
    },
  });
  await (t19.bridge as any).toolExecutionQueue;

  const t19ClientMsgs = t19.clientWs.sentMessages.map((m) => JSON.parse(m));
  const t19Results = t19ClientMsgs.filter((m) => m.type === 'tool_result');
  assert(t19Results.length === 1, `Expected 1 tool_result, got ${t19Results.length}`);
  assert(t19Results[0].status === 'ok', 'Urad Dal registration must succeed');
  assert(t19Results[0].message?.includes('120'), 'Registration message must confirm rate of 120');
  assert(t19Results[0].detectedSpeech.includes('Register: "urad dal" at ₹120/kg'), 'Detected speech must format register_catalog_item');
  t19.bridge.destroy();
  console.log('✅ Test 19 Passed: registersUradDalViaVoiceCommandDuringActiveBill: "urad dal ko add karo - 120 rupya kilo" formats detected speech, registers to catalog, and notifies client.');

  // Test 20 (A8): a spoken string price_override is kept on the pending ambiguity record
  console.log('Testing Test 20: string price_override survives ambiguity hold...');
  const t20 = createTestBridge('session-t20');
  t20.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        { id: 'call_ambig_20', name: 'add_line_item', args: { item_name: 'namak', quantity_text: 'half kg', price_override: '70' } },
      ],
    },
  });
  await (t20.bridge as any).toolExecutionQueue;
  const t20Conf = t20.clientWs.sentMessages.map((m) => JSON.parse(m)).find((m) => m.type === 'item_confirmation_required');
  assert(Boolean(t20Conf), 'item_confirmation_required must be emitted');
  const t20Pending = getPendingConfirmation(t20Conf.pendingId, 'session-t20');
  assert(t20Pending?.price_override === 70, `Pending record must keep price_override 70, got ${t20Pending?.price_override}`);
  t20.bridge.destroy();
  console.log('✅ Test 20 Passed: spoken string price override preserved for confirmation.');

  // Test 21 (P2.5): setup includes sessionResumption and contextWindowCompression
  console.log('Testing Test 21: setup carries sessionResumption and contextWindowCompression...');
  const t21 = createTestBridge('session-t21');
  const t21Setup = JSON.parse(t21.geminiWs.sentMessages[0]);
  assert(
    t21Setup.setup?.sessionResumption !== undefined && t21Setup.setup.sessionResumption.handle === null,
    'Initial setup must include sessionResumption.handle = null'
  );
  assert(
    t21Setup.setup?.contextWindowCompression?.slidingWindow?.targetTokens > 0,
    'Setup must enable contextWindowCompression slidingWindow'
  );
  t21.bridge.destroy();
  console.log('✅ Test 21 Passed: sessionResumption & contextWindowCompression configured.');

  // Test 22 (P2.5): sessionResumptionUpdate caches handle and goAway triggers VOICE_RECONNECTING + reconnect with handle
  console.log('Testing Test 22: sessionResumptionUpdate + goAway rotation...');
  const t22 = createTestBridge('session-t22');
  t22.geminiWs.simulateIncoming({ setupComplete: {} });
  t22.geminiWs.simulateIncoming({
    sessionResumptionUpdate: { newHandle: 'resume-token-abc', resumable: true },
  });
  assert((t22.bridge as any).resumptionHandle === 'resume-token-abc', 'Resumption handle must be cached');
  t22.geminiWs.simulateIncoming({ goAway: { timeLeft: '5s' } });
  const t22ReconnMsg = t22.clientWs.sentMessages.map((m) => JSON.parse(m)).find((m) => m.code === 'VOICE_RECONNECTING');
  assert(Boolean(t22ReconnMsg), 'goAway must notify client with VOICE_RECONNECTING');
  assert((t22.bridge as any).isGeminiReady === false, 'Bridge must not be ready during goAway reconnect');
  // Calling startSpeech while reconnecting emits VOICE_RECONNECTING instead of silent drop
  const beforeStartCount = t22.clientWs.sentMessages.length;
  t22.bridge.startSpeech();
  const afterStartMsgs = t22.clientWs.sentMessages.slice(beforeStartCount).map((m) => JSON.parse(m));
  assert(
    afterStartMsgs.some((m) => m.type === 'error' && m.code === 'VOICE_RECONNECTING'),
    'startSpeech during reconnect must notify VOICE_RECONNECTING'
  );
  // Sending setup on the resumed connection carries the cached handle
  const sentBeforeManualSetup = t22.geminiWs.sentMessages.length;
  (t22.bridge as any).sendSetupMessage();
  const resumedSetup = JSON.parse(t22.geminiWs.sentMessages[sentBeforeManualSetup]);
  assert(
    resumedSetup.setup?.sessionResumption?.handle === 'resume-token-abc',
    'Resumed setup must carry cached resumptionHandle'
  );
  t22.bridge.destroy();
  console.log('✅ Test 22 Passed: goAway rotation and VOICE_RECONNECTING work cleanly.');

  // Test 23 (R1.2): per_quantity_text is passed through and displayed with computed rate
  console.log('Testing Test 23: pack-price per_quantity_text passed through and formatted...');
  let capturedRegisterArgs: any = null;
  const t23 = createTestBridge('session-t23', async (toolName, args) => {
    if (toolName === 'register_catalog_item') {
      capturedRegisterArgs = args;
      return {
        status: 'ok',
        earcon: 'chime',
        message: 'Registered "Gota Sarso" at Rs 100/kg (₹25 per 250g)',
        data: { canonical_name: 'Gota Sarso', current_price: 100, unit_type: 'kg', pack_label: '₹25 per 250g' },
      };
    }
    return { status: 'ok', earcon: 'chime' };
  });
  t23.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_pack_23',
          name: 'register_catalog_item',
          args: { item_name: 'gota sarso', price_text: '25', per_quantity_text: '250g', unit_type: 'g' },
        },
      ],
    },
  });
  await (t23.bridge as any).toolExecutionQueue;
  assert(capturedRegisterArgs?.per_quantity_text === '250g', 'Bridge must pass per_quantity_text through to dispatcher');
  const t23Detected = t23.clientWs.sentMessages.map((m) => JSON.parse(m)).find((m) => m.type === 'voice_detected');
  assert(
    t23Detected?.detectedSpeech?.includes('₹100/kg'),
    `Expected computed rate ₹100/kg in detectedSpeech, got: ${t23Detected?.detectedSpeech}`
  );
  t23.bridge.destroy();
  console.log('✅ Test 23 Passed: per_quantity_text passed through and formatted with computed rate.');

  // Test 24 (R1.3): voice register_catalog_item parks confirmation card & blocks dependent line
  console.log('Testing Test 24: voice catalog write parked until Save, dependent line blocked...');
  resetInMemoryStore();
  const t24 = createTestBridge('session-t24', undefined, {
    supportsCatalogConfirm: true,
    requireCatalogConfirm: true,
  });
  t24.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_reg_24',
          name: 'register_catalog_item',
          args: { item_name: 'Gota Sarso', price_text: '25', per_quantity_text: '250g', unit_type: 'g' },
        },
        {
          id: 'call_add_24',
          name: 'add_line_item',
          args: { item_name: 'Gota Sarso', quantity_text: '500g' },
        },
      ],
    },
  });
  await (t24.bridge as any).toolExecutionQueue;
  const t24Msgs = t24.clientWs.sentMessages.map((m) => JSON.parse(m));
  const t24Card = t24Msgs.find((m) => m.type === 'catalog_confirmation_required');
  assert(Boolean(t24Card), 'catalog_confirmation_required card must be emitted');
  assert(t24Card.displayLabel === 'Gota Sarso — ₹100/kg (₹25 per 250g)', `Unexpected displayLabel: ${t24Card.displayLabel}`);
  const t24ToolResults = t24Msgs.filter((m) => m.type === 'tool_result');
  assert(t24ToolResults.some((m) => m.tool === 'add_line_item' && m.status === 'error' && m.message?.includes('Blocked:')), 'Same-burst dependent line must be blocked');
  assert((IN_MEMORY_SESSION_ITEMS.get('session-t24') || []).length === 0, 'No bill line may be inserted before Save');
  t24.bridge.destroy();
  console.log('✅ Test 24 Passed: voice catalog write parked and dependent line blocked.');

  // Test 25 (R1.3): older client without catalog_confirm gets error, never a silent write
  console.log('Testing Test 25: older client refused without silent catalog write...');
  const t25 = createTestBridge('session-t25', undefined, {
    supportsCatalogConfirm: false,
    requireCatalogConfirm: true,
  });
  t25.geminiWs.simulateIncoming({
    toolCall: {
      functionCalls: [
        {
          id: 'call_upd_25',
          name: 'update_catalog_price',
          args: { item_name: 'chini', new_price: '99' },
        },
      ],
    },
  });
  await (t25.bridge as any).toolExecutionQueue;
  const t25Msgs = t25.clientWs.sentMessages.map((m) => JSON.parse(m));
  assert(!t25Msgs.some((m) => m.type === 'catalog_confirmation_required'), 'Must not send card to older client');
  const t25Err = t25Msgs.find((m) => m.type === 'tool_result');
  assert(t25Err?.status === 'error' && t25Err.message?.includes('update the app'), `Expected update-app error, got ${t25Err?.message}`);
  t25.bridge.destroy();
  console.log('✅ Test 25 Passed: older client receives error and no silent write.');

  // Test 26 (R1.5): released HOLD that gets no tool call or turnComplete times out with clear message without leaking AI thoughts
  console.log('Testing Test 26: server-side no-tool-call timeout omits AI thoughts...');
  const t26Client = new MockWs();
  const t26Gemini = new MockWs();
  const t26Bridge = new GeminiLiveBridge({
    apiKey: 'mock-key',
    clientWs: t26Client as any,
    sessionContext: { sessionId: 'session-t26', customerNumber: 1, sessionDate: '2026-12-24', status: 'open' },
    geminiWs: t26Gemini as any,
    supabaseClient: null,
    noToolCallTimeoutMs: 40,
  });
  t26Gemini.simulateIncoming({ setupComplete: {} });
  t26Bridge.startSpeech();
  t26Gemini.simulateIncoming({ serverContent: { modelTurn: { parts: [{ text: 'INTERNAL_REASONING_SECRET' }] } } });
  t26Bridge.stopSpeech({ audioMsSent: 600, prerollMs: 300 });
  await new Promise((r) => setTimeout(r, 90));
  const t26Timeout = t26Client.sentMessages.map((m) => JSON.parse(m)).find((m) => m.type === 'tool_result' && m.status === 'no_tool_call');
  assert(Boolean(t26Timeout), 'Timeout must emit no_tool_call tool_result');
  assert(!t26Timeout.message?.includes('INTERNAL_REASONING_SECRET'), `Internal model thought must not leak: ${t26Timeout.message}`);
  t26Bridge.destroy();
  console.log('✅ Test 26 Passed: timeout surfaces plain message without leaking internal model thoughts.');

  // Test 27 (R1.6): default Gemini model is pinned (not a -latest alias)
  console.log('Testing Test 27: default GEMINI_MODEL is pinned...');
  const savedModel = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  const t27Client = new MockWs();
  const t27Gemini = new MockWs();
  const t27Bridge = new GeminiLiveBridge({
    apiKey: 'mock-key',
    clientWs: t27Client as any,
    sessionContext: { sessionId: 'session-t27', customerNumber: 1, sessionDate: '2026-12-24', status: 'open' },
    geminiWs: t27Gemini as any,
    supabaseClient: null,
  });
  const t27Setup = JSON.parse(t27Gemini.sentMessages[0]);
  assert(
    typeof t27Setup.setup?.model === 'string' && !t27Setup.setup.model.endsWith('-latest'),
    `Default model must be pinned, got: ${t27Setup.setup?.model}`
  );
  t27Bridge.destroy();
  if (savedModel !== undefined) process.env.GEMINI_MODEL = savedModel;
  console.log('✅ Test 27 Passed: default model pinned to', t27Setup.setup.model);

  console.log('\n🎉 ALL 27 GEMINI LIVE BRIDGE TESTS PASSED SUCCESSFULLY!');
}

// Direct execution support
if (require.main === module) {
  runBridgeTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
