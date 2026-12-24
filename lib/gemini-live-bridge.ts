/**
 * Kirana Voice Billing — Gemini Live WebSocket Bridge
 * 
 * Bridges client-side PCM audio to Gemini Live API via server-to-server WebSocket.
 * 
 * Key Responsibilities & Protocol Compliance:
 * 1. Establishes secure WebSocket connection with Gemini Live API v1alpha.
 * 2. Handshakes with Kirana billing system instructions and function tools (HLD §3.3-3.4).
 * 3. Manual Activity Signaling: Disables automatic VAD in setup message and signals explicit
 *    turn boundaries via realtimeInput: { activityStart: {} } and realtimeInput: { activityEnd: {} }.
 * 4. Protocol Guard & Queue: Buffers speech if user talks while a tool call is in-flight to prevent
 *    fatal Gemini 1008 protocol errors; dispatches queued activity signals immediately upon tool response.
 * 5. Serializes tool call executions sequentially via async promise chain.
 * 6. Dispatches to PostgreSQL/Supabase and returns function responses to keep the Gemini turn alive.
 * 7. Suppresses model audio chunks (HLD §3.7: earcon cues + visual DOM updates only, no TTS).
 * 8. Measures and logs end-to-end latency breakdowns along with audio duration telemetry.
 */

import WebSocket from 'ws';
import {
  dispatchToolCall,
  prepareCatalogConfirmation,
  GEMINI_TOOL_DECLARATIONS,
  SessionContext,
  ToolExecutionResult,
} from './tool-dispatcher';
import { planToolCallBatch, PlannedToolCall } from './tool-call-batch';
import { registerPendingConfirmation } from './pending-item-confirmations';
import { registerPendingCatalogConfirmation } from './pending-catalog-confirmations';
import { normalizeHinglish } from './item-resolver';
import { coercePriceOverride } from './price-parser';
import { resolveCatalogRate } from './billing/catalog-rate';

export interface GeminiBridgeOptions {
  apiKey: string;
  clientWs: WebSocket;
  sessionContext: SessionContext;
  model?: string;
  onContextChange?: (updatedContext: SessionContext) => void;
  geminiWs?: WebSocket;
  dispatcher?: (toolName: string, args: any, context: SessionContext) => Promise<ToolExecutionResult>;
  supabaseClient?: any;
  /** Whether the connected client supports the R1.3 catalog confirmation card. */
  supportsCatalogConfirm?: boolean;
  /** Defaults to true (fail-closed: never write voice catalog changes without Save). */
  requireCatalogConfirm?: boolean;
  /** Server-side timeout after stopSpeech/sendUserText if Gemini emits no tool call or turnComplete (R1.5). */
  noToolCallTimeoutMs?: number;
}

export class GeminiLiveBridge {
  private geminiWs: WebSocket | null = null;
  private clientWs: WebSocket;
  private apiKey: string;
  private model: string;
  private sessionContext: SessionContext;
  private onContextChange?: (updatedContext: SessionContext) => void;
  private customGeminiWs?: WebSocket;
  private dispatcher?: (toolName: string, args: any, context: SessionContext) => Promise<ToolExecutionResult>;
  private supabaseClient?: any;
  private supportsCatalogConfirm: boolean;
  private requireCatalogConfirm: boolean;
  private noToolCallTimeoutMs: number;
  private turnTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTurnTranscript = '';

  private isGeminiReady = false;
  private isDestroyed = false;
  private isReconnecting = false;
  private resumptionHandle: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private utteranceStartTime = 0;
  private utteranceEndTime = 0;

  // Telemetry diagnostics
  private lastAudioMsSent = 0;
  private lastPrerollMs = 0;

  // Turn and concurrency management
  private isToolTurnPending = false;
  private isSpeechQueued = false;
  private isSpeechEndQueued = false;
  private hasToolCallInTurn = false;
  private hasUtteranceActive = false;
  private queuedAudioChunks: Buffer[] = [];
  private toolExecutionQueue: Promise<void> = Promise.resolve();

  // Audio chunk buffer (~100ms chunks)
  private audioChunks: Buffer[] = [];
  private totalBufferedBytes = 0;
  private readonly CHUNK_FLUSH_THRESHOLD = 3200; // 100ms of 16kHz 16-bit mono PCM

  constructor(options: GeminiBridgeOptions) {
    this.apiKey = options.apiKey;
    this.clientWs = options.clientWs;
    this.sessionContext = options.sessionContext;
    // Pinned model ID (R1.6) — avoids silent drift from the `-latest` alias.
    // Source: https://ai.google.dev/gemini-api/docs/models & deprecation schedule (preview-12-2025 shutdown: 2027-03-31; successor: gemini-live-1).
    this.model = options.model || process.env.GEMINI_MODEL || 'models/gemini-2.5-flash-native-audio-preview-12-2025';
    this.onContextChange = options.onContextChange;
    this.customGeminiWs = options.geminiWs;
    this.dispatcher = options.dispatcher;
    this.supabaseClient = options.supabaseClient;
    this.supportsCatalogConfirm = options.supportsCatalogConfirm ?? false;
    this.requireCatalogConfirm = options.requireCatalogConfirm ?? true;
    this.noToolCallTimeoutMs = options.noToolCallTimeoutMs ?? 6000;

    this.connect();
  }

  /**
   * Connects to the Gemini Live v1alpha WebSocket endpoint
   */
  private connect() {
    if (this.isDestroyed) return;

    if (this.customGeminiWs) {
      this.geminiWs = this.customGeminiWs;
    } else {
      const host = 'generativelanguage.googleapis.com';
      const apiVersion = 'v1alpha';
      const wsUrl = `wss://${host}/ws/google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContent?key=${this.apiKey}`;

      console.log(`[Gemini Bridge] Connecting to Gemini Live (${this.model})...`);
      this.geminiWs = new WebSocket(wsUrl);
    }

    if (this.geminiWs.readyState === WebSocket.OPEN) {
      this.sendSetupMessage();
    } else {
      this.geminiWs.on('open', () => {
        console.log('[Gemini Bridge] ✅ Connected to Gemini Live API');
        this.sendSetupMessage();
      });
    }

    this.geminiWs.on('message', (data: Buffer | string) => {
      this.handleGeminiMessage(data);
    });

    this.geminiWs.on('error', (err) => {
      console.error('[Gemini Bridge] ❌ WebSocket error:', err.message);
      this.notifyClient({
        type: 'error',
        message: `Gemini Live connection error: ${err.message}`,
      });
    });

    this.geminiWs.on('close', (code, reason) => {
      console.log(`[Gemini Bridge] Gemini Live closed: code=${code}, reason=${reason?.toString() || 'Normal'}`);
      this.isGeminiReady = false;

      // Auto-reconnect if client is still active and bridge wasn't explicitly destroyed
      if (!this.isDestroyed && this.clientWs.readyState === WebSocket.OPEN) {
        this.scheduleReconnect(1500);
      }
    });
  }

  private scheduleReconnect(delayMs: number) {
    if (this.isDestroyed || this.reconnectTimer) return;
    this.isReconnecting = true;
    this.notifyClient({
      type: 'error',
      code: 'VOICE_RECONNECTING',
      message: 'Voice connection is reconnecting — please retry in a moment',
    });
    console.log(`[Gemini Bridge] Reconnecting to Gemini Live in ${delayMs}ms...`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  /**
   * Sends initial setup handshake disabling server-side VAD (manual activity signaling per HLD §3.7)
   */
  private sendSetupMessage() {
    if (!this.geminiWs || this.geminiWs.readyState !== WebSocket.OPEN) return;

    const setupMessage = {
      setup: {
        model: this.model,
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: true,
          },
        },
        generationConfig: {
          // Native audio model requires AUDIO modality; audio output is suppressed server-side
          responseModalities: ['AUDIO'],
          temperature: 0.1,
        },
        // Resume across routine Gemini Live connection rotations (P2.5)
        sessionResumption: {
          handle: this.resumptionHandle,
        },
        // Compress context window so long shop shifts do not hit audio-only duration limits
        contextWindowCompression: {
          triggerTokens: 25000,
          slidingWindow: {
            targetTokens: 12500,
          },
        },
        systemInstruction: {
          parts: [
            {
              text: [
                'You are a silent billing assistant at a kirana shop counter in Ranchi. The shopkeeper speaks Hinglish.',
                'Rules:',
                '1. On customer item purchases and quantities, call add_line_item for each item/quantity pair in the utterance. If the operator speaks multiple items in one burst (e.g. "chini aadha kilo, atta ek kilo, chai patti do packet"), emit a separate add_line_item call for each one in order. Each call must represent exactly one item and its own quantity. Never combine several items into one item name or quantity.',
                '2. Pass price_override only if a specific sale rate is quoted for that item ("chini aadha kilo, 70 rupaye me lagao", "atta ek kilo, rate 35"). In multi-item bursts, attach each spoken price_override strictly to the item it describes. Pass price_override as spoken (e.g. "70", "nabbe", "rate 35"). Do not carry an override across calls.',
                '3. Corrections to the last row ("chini nahi, aata", "quantity 1 kilo karo", "wo hata do") -> edit_last_line_item.',
                '4. "total batao" / "bill complete" -> close_bill.',
                '5. "chini ka rate 75 karo" or "sarso ka rate 30 rupaye paav karo" (explicit permanent catalog rate change for an existing item) -> update_catalog_price. Pass new_price and optional per_quantity_text as spoken; never calculate unit rates yourself. Never confuse a one-sale negotiated rate with a permanent catalog update.',
                '6. "token 12 kholo" -> open_session. "naya bill" -> start_new_bill.',
                '7. Output item_name and quantity_text in Roman script (Hinglish), never Devanagari. Pass quantity_text and price_override exactly as spoken; do not convert or compute numbers.',
                '8. Never speak conversational filler; the screen and audio cues are the response.',
                '9. Catalog registration commands (e.g. "gota sarso ko database me add karo, Rs. 25 ka 250g", "urad dal ko add karo - 120 rupya kilo", "naya item register karo urad dal 120 rupaye kilo", "jeera 50 ka 100 gram daal do", "sarso 30 rupaye paav jod do"): Whenever the utterance specifies an item name, a unit rate or pack price, and an add/register verb ("add karo", "database me add karo", "register karo", "daal do", "jod do"), ALWAYS call register_catalog_item with item_name, price_text, optional per_quantity_text, and unit_type, even if a customer bill is currently active. "X ka Y gram" WITH an add/register verb is a catalog command; WITHOUT one it is a bill line (add_line_item). Never calculate per-kg rates yourself: pass price_text and per_quantity_text exactly as spoken. Registering an item only updates the catalog; it does not add a line item to the active bill.',
                '10. Catalog merges or deletions require explicit PIN verification and owner confirmation. Never execute automatic unverified catalog item merges or deletions over voice.',
              ].join('\n'),
            },
          ],
        },
        tools: [
          {
            functionDeclarations: GEMINI_TOOL_DECLARATIONS,
          },
        ],
      },
    };

    this.geminiWs.send(JSON.stringify(setupMessage));
    console.log('[Gemini Bridge] Handshake setup sent with automaticActivityDetection.disabled = true.');
  }

  /**
   * Forwards binary 16kHz PCM audio chunk from Hold-to-Talk to Gemini Live
   */
  public sendAudioChunk(pcmChunk: Buffer | ArrayBuffer | string) {
    const buffer = Buffer.isBuffer(pcmChunk)
      ? pcmChunk
      : typeof pcmChunk === 'string'
      ? Buffer.from(pcmChunk)
      : Buffer.from(pcmChunk);

    // If speech is queued due to an in-flight tool turn, buffer the chunk
    if (this.isSpeechQueued) {
      this.queuedAudioChunks.push(buffer);
      return;
    }

    if (!this.geminiWs || this.geminiWs.readyState !== WebSocket.OPEN || !this.isGeminiReady) {
      return;
    }

    this.audioChunks.push(buffer);
    this.totalBufferedBytes += buffer.length;

    // Send when accumulated buffer reaches ~100ms
    if (this.totalBufferedBytes >= this.CHUNK_FLUSH_THRESHOLD) {
      this.flushAudio();
    }
  }

  private flushAudio() {
    if (this.audioChunks.length === 0 || !this.geminiWs || this.geminiWs.readyState !== WebSocket.OPEN) {
      return;
    }

    const combined = Buffer.concat(this.audioChunks);
    this.audioChunks = [];
    this.totalBufferedBytes = 0;

    const base64Audio = combined.toString('base64');
    const audioMessage = {
      realtimeInput: {
        mediaChunks: [
          {
            mimeType: 'audio/pcm;rate=16000',
            data: base64Audio,
          },
        ],
      },
    };

    this.geminiWs.send(JSON.stringify(audioMessage));
  }

  private clearTurnTimeout() {
    if (this.turnTimeoutTimer) {
      clearTimeout(this.turnTimeoutTimer);
      this.turnTimeoutTimer = null;
    }
  }

  private armTurnTimeout() {
    this.clearTurnTimeout();
    if (this.noToolCallTimeoutMs <= 0) return;
    this.turnTimeoutTimer = setTimeout(() => {
      this.turnTimeoutTimer = null;
      if (!this.hasUtteranceActive || this.hasToolCallInTurn || this.isToolTurnPending || this.isDestroyed) {
        return;
      }
      this.hasUtteranceActive = false;
      const heard = this.lastTurnTranscript.trim();
      const message = heard
        ? `Could not save command (heard: "${heard}") — please retry / आवाज़ समझ नहीं आई`
        : 'No item or command recognized — please try again / आवाज़ समझ नहीं आई';
      this.notifyClient({
        type: 'tool_result',
        tool: 'none',
        status: 'no_tool_call',
        earcon: 'warning',
        message,
        session: this.sessionContext,
      });
      this.notifyClient({
        type: 'status_change',
        status: 'ready',
      });
    }, this.noToolCallTimeoutMs);
  }

  /**
   * Triggered when Hold-to-Talk button is pressed:
   * Sends explicit activityStart signal to Gemini Live per manual activity protocol
   */
  public startSpeech() {
    this.clearTurnTimeout();
    this.lastTurnTranscript = '';
    this.audioChunks = [];
    this.totalBufferedBytes = 0;
    this.utteranceStartTime = Date.now();
    this.hasToolCallInTurn = false;
    this.hasUtteranceActive = true;

    this.notifyClient({
      type: 'status_change',
      status: 'listening',
    });

    // Guard: Gemini Live protocol forbids activityStart while a tool call is pending (throws 1008)
    if (this.isToolTurnPending) {
      console.log('[Gemini Bridge] ⏳ Tool turn pending; queueing utterance start to prevent 1008 error.');
      this.isSpeechQueued = true;
      this.isSpeechEndQueued = false;
      this.queuedAudioChunks = [];
      return;
    }

    if (this.geminiWs && this.geminiWs.readyState === WebSocket.OPEN && this.isGeminiReady) {
      const activityStartMessage = {
        realtimeInput: {
          activityStart: {},
        },
      };
      this.geminiWs.send(JSON.stringify(activityStartMessage));
      console.log('[Gemini Bridge] 🎙️ Speech started: Sent activityStart signal.');
    } else if (this.isReconnecting) {
      this.notifyClient({
        type: 'error',
        code: 'VOICE_RECONNECTING',
        message: 'Voice connection is reconnecting — please retry in a moment',
      });
    }
  }

  /**
   * Triggered when Hold-to-Talk button is released:
   * Sends explicit activityEnd signal to Gemini Live
   */
  public stopSpeech(telemetry?: { audioMsSent?: number; prerollMs?: number }) {
    this.utteranceEndTime = Date.now();
    const duration = this.utteranceEndTime - (this.utteranceStartTime || this.utteranceEndTime);

    if (telemetry) {
      this.lastAudioMsSent = telemetry.audioMsSent || 0;
      this.lastPrerollMs = telemetry.prerollMs || 0;
    }

    // If this utterance was queued, mark end of speech on the queue
    if (this.isSpeechQueued) {
      console.log(`[Gemini Bridge] ⏳ Queued utterance release recorded (${duration}ms). Will dispatch after tool response.`);
      this.isSpeechEndQueued = true;
      this.notifyClient({
        type: 'status_change',
        status: 'processing',
      });
      return;
    }

    // Flush any remaining audio samples in local buffer
    this.flushAudio();

    console.log(`[Gemini Bridge] 🛑 Utterance finished (${duration}ms | audioSent=${this.lastAudioMsSent}ms, preroll=${this.lastPrerollMs}ms). Sending activityEnd...`);

    if (this.geminiWs && this.geminiWs.readyState === WebSocket.OPEN && this.isGeminiReady) {
      const activityEndMessage = {
        realtimeInput: {
          activityEnd: {},
        },
      };
      this.geminiWs.send(JSON.stringify(activityEndMessage));
    }

    this.notifyClient({
      type: 'status_change',
      status: 'processing',
    });
    this.armTurnTimeout();
  }

  /**
   * Immediately aborts active speech turn, clears buffers, and restores idle status
   */
  public cancelSpeech() {
    this.clearTurnTimeout();
    this.lastTurnTranscript = '';
    this.audioChunks = [];
    this.totalBufferedBytes = 0;
    this.isSpeechQueued = false;
    this.isSpeechEndQueued = false;
    this.queuedAudioChunks = [];

    if (this.hasUtteranceActive) {
      this.hasUtteranceActive = false;
      if (this.geminiWs && this.geminiWs.readyState === WebSocket.OPEN && this.isGeminiReady) {
        this.geminiWs.send(JSON.stringify({
          realtimeInput: {
            activityEnd: {},
          },
        }));
      }
    }

    this.notifyClient({
      type: 'status_change',
      status: 'idle',
    });
  }

  /**
   * Text simulation mode: sends simulated text prompt for testing or manual input
   */
  public sendUserText(text: string) {
    if (!this.geminiWs || this.geminiWs.readyState !== WebSocket.OPEN || !this.isGeminiReady) {
      console.warn('[Gemini Bridge] Cannot send text; Gemini is not ready');
      if (this.isReconnecting) {
        this.notifyClient({
          type: 'error',
          code: 'VOICE_RECONNECTING',
          message: 'Voice connection is reconnecting — please retry in a moment',
        });
      }
      return;
    }

    this.utteranceStartTime = Date.now();
    this.utteranceEndTime = Date.now();
    this.hasToolCallInTurn = false;
    this.hasUtteranceActive = true;
    this.lastTurnTranscript = text;

    const textMessage = {
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text }],
          },
        ],
        turnComplete: true,
      },
    };

    console.log(`[Gemini Bridge] Sending text prompt: "${text}"`);
    this.geminiWs.send(JSON.stringify(textMessage));

    this.notifyClient({
      type: 'status_change',
      status: 'processing',
    });
    this.armTurnTimeout();
  }

  /**
   * Updates the active session context bound to this connection
   */
  public updateSessionContext(newContext: Partial<SessionContext> | SessionContext) {
    this.sessionContext = { ...this.sessionContext, ...newContext };
  }

  /**
   * Returns current active session context bound to this bridge
   */
  public getSessionContext(): SessionContext {
    return this.sessionContext;
  }

  /**
   * Processes incoming messages from Gemini Live
   */
  private async handleGeminiMessage(raw: Buffer | string) {
    try {
      const response = JSON.parse(raw.toString());

      // 1. Setup acknowledgment
      if (response.setupComplete) {
        this.isGeminiReady = true;
        this.isReconnecting = false;
        console.log('[Gemini Bridge] ✅ Setup confirmed by Gemini Live API!');
        this.notifyClient({
          type: 'gemini_ready',
          status: 'ready',
          model: this.model,
          session: this.sessionContext,
        });
        return;
      }

      // 1b. Session resumption token updates (P2.5)
      if (response.sessionResumptionUpdate) {
        const update = response.sessionResumptionUpdate;
        if (update.resumable && typeof update.newHandle === 'string' && update.newHandle.length > 0) {
          this.resumptionHandle = update.newHandle;
        }
      }

      // 1c. Server goAway notice before scheduled connection termination (P2.5)
      if (response.goAway) {
        console.log(`[Gemini Bridge] goAway received (timeLeft=${response.goAway.timeLeft || 'unknown'}). Rotating connection with resumption handle.`);
        this.isGeminiReady = false;
        this.scheduleReconnect(100);
        return;
      }

      // 2. Function calls via top-level toolCall
      if (response.toolCall?.functionCalls) {
        this.clearTurnTimeout();
        this.hasToolCallInTurn = true;
        this.isToolTurnPending = true;
        const calls = response.toolCall.functionCalls.map((fc: any) => ({
          name: fc.name,
          args: fc.args,
          id: fc.id,
        }));
        this.toolExecutionQueue = this.toolExecutionQueue.then(() =>
          this.executeBatchAndRespond(calls)
        );
      }

      // 3. Server content (model turn)
      if (response.serverContent) {
        // Discard any model audio chunks (silent counter operation per HLD §3.7)

        const parts = response.serverContent.modelTurn?.parts || [];
        const modelCalls: { name: string; args: any; id: string }[] = [];

        for (const part of parts) {
          // Capture explicit user input transcript if provided by Gemini (never model thoughts)
          if (response.serverContent.inputTranscription?.text) {
            this.lastTurnTranscript = String(response.serverContent.inputTranscription.text).trim();
          }

          // Model text thoughts or reasoning: logged to server only, hidden from counter UI
          if (part.text) {
            console.log(`[Gemini Bridge] 💭 AI Thought: ${part.text.replace(/\n/g, ' ')}`);
          }

          // Check if function call arrived inside modelTurn
          if (part.functionCall) {
            modelCalls.push({
              name: part.functionCall.name,
              args: part.functionCall.args,
              id: part.functionCall.id || `call_${Date.now()}_${modelCalls.length}`,
            });
          }
        }

        if (modelCalls.length > 0) {
          this.clearTurnTimeout();
          this.hasToolCallInTurn = true;
          this.isToolTurnPending = true;
          this.toolExecutionQueue = this.toolExecutionQueue.then(() =>
            this.executeBatchAndRespond(modelCalls)
          );
        }

        if (response.serverContent.turnComplete) {
          this.clearTurnTimeout();
          if (this.hasUtteranceActive && !this.hasToolCallInTurn && !this.isToolTurnPending) {
            this.hasUtteranceActive = false;
            const heard = this.lastTurnTranscript.trim();
            this.notifyClient({
              type: 'tool_result',
              tool: 'none',
              status: 'no_tool_call',
              earcon: 'warning',
              message: heard
                ? `No item or command recognized (heard: "${heard}") / आवाज़ समझ नहीं आई`
                : 'No item or quantity recognized / आवाज़ समझ नहीं आई',
              session: this.sessionContext,
            });
          }
          if (this.hasToolCallInTurn) {
            this.hasUtteranceActive = false;
          }
          if (!this.isToolTurnPending && !this.isSpeechQueued) {
            this.notifyClient({
              type: 'status_change',
              status: 'ready',
            });
          }
        }
      }
    } catch (err) {
      console.error('[Gemini Bridge] Failed to parse message from Gemini:', err);
    }
  }

  /**
   * Executes a batch of tool calls for a turn, streams individual notifications to the client tablet,
   * groups all function responses into one message back to Gemini Live, and releases queued speech.
   */
  /**
   * Executes a batch of tool calls for a turn:
   * 1. Partitions batch into priority groups (catalog mutations -> bill additions -> controls).
   * 2. Executes catalog mutations first and tracks outcomes.
   * 3. Blocks dependent adds if catalog mutations fail; holds ambiguous additions as server-scoped pending confirmations.
   * 4. Commits unambiguous additions and publishes ambiguity prompts after clear lines.
   * 5. Groups all function responses into one correlated message back to Gemini Live preserving original IDs.
   */
  private async executeBatchAndRespond(calls: { name: string; args: any; id: string }[]) {
    // 1. Plan and partition batch into priority groups
    const plan = planToolCallBatch(calls);

    if (!plan.isValid) {
      console.warn(`[Gemini Bridge] ⚠️ Rejected unsafe mixed batch: ${plan.incompatibleReason}`);
      this.notifyClient({
        type: 'tool_result',
        tool: 'batch',
        status: 'error',
        earcon: 'warning',
        message: plan.incompatibleReason || 'Incompatible mixed control commands in single utterance',
        session: this.sessionContext,
      });

      const functionResponses = calls.map((call) => ({
        id: call.id,
        response: {
          output: {
            status: 'error',
            message: plan.incompatibleReason,
          },
        },
      }));

      if (this.geminiWs && this.geminiWs.readyState === WebSocket.OPEN && functionResponses.length > 0) {
        this.geminiWs.send(JSON.stringify({ toolResponse: { functionResponses } }));
      }

      this.isToolTurnPending = false;
      this.dispatchQueuedSpeechIfAny();
      return;
    }

    const responsesByCallId = new Map<string, { status: string; message?: string; data?: any }>();
    const failedCatalogItems = new Set<string>();

    const catalogCalls = plan.plannedCalls.filter((c) => c.category === 'catalog_mutation');
    const billAddCalls = plan.plannedCalls.filter((c) => c.category === 'bill_addition');
    const otherCalls = plan.plannedCalls.filter(
      (c) => c.category !== 'catalog_mutation' && c.category !== 'bill_addition'
    );

    const executeCall = async (call: PlannedToolCall): Promise<ToolExecutionResult> => {
      const toolStartTime = Date.now();
      const toolCallLatency = this.utteranceEndTime ? toolStartTime - this.utteranceEndTime : 0;
      const detectedSpeech = this.formatDetectedSpeech(call.name, call.args);

      console.log(`\n[Gemini Bridge] 🛠️ Tool Call Received (${toolCallLatency}ms post-utterance) [Priority: ${call.category}]:`);
      console.log(`   Tool: ${call.name}`);
      console.log(`   Args:`, JSON.stringify(call.args));
      console.log(`   Detected Speech: ${detectedSpeech}`);

      this.notifyClient({
        type: 'voice_detected',
        tool: call.name,
        detectedSpeech,
        args: call.args,
      });

      const result: ToolExecutionResult = this.dispatcher
        ? await this.dispatcher(call.name, call.args, this.sessionContext)
        : await dispatchToolCall(call.name, call.args, this.sessionContext, this.supabaseClient);

      const dbCommitTime = Date.now();
      const dbLatency = dbCommitTime - toolStartTime;
      const totalLatency = this.utteranceEndTime ? dbCommitTime - this.utteranceEndTime : dbLatency;

      console.log(`[Gemini Bridge] 💾 Tool Result [${result.status}] in ${dbLatency}ms (Total: ${totalLatency}ms | AudioSent: ${this.lastAudioMsSent}ms, PreRoll: ${this.lastPrerollMs}ms):`);
      console.log(`   Message: ${result.message || ''}`);
      console.log(`   Earcon:  ${result.earcon}`);

      if (result.contextUpdate) {
        this.sessionContext = {
          ...this.sessionContext,
          ...result.contextUpdate,
        };
        if (this.onContextChange) {
          this.onContextChange(this.sessionContext);
        }
      }

      return {
        ...result,
        _telemetry: { toolCallLatency, dbLatency, totalLatency, detectedSpeech },
      } as any;
    };

    const emitToolResultNotification = (call: PlannedToolCall, result: any) => {
      const tel = result._telemetry || {};
      this.notifyClient({
        type: 'tool_result',
        tool: call.name,
        status: result.status,
        earcon: result.earcon,
        message: result.message,
        data: result.data,
        detectedSpeech: tel.detectedSpeech || this.formatDetectedSpeech(call.name, call.args),
        args: call.args,
        session: this.sessionContext,
        latency: {
          geminiLiveMs: tel.toolCallLatency || 0,
          dbCommitMs: tel.dbLatency || 0,
          totalMs: tel.totalLatency || 0,
        },
        telemetry: {
          audioMsSent: this.lastAudioMsSent,
          prerollMs: this.lastPrerollMs,
        },
      });
    };

    // Priority 0: Session Init (if start_new_bill was at index 0)
    const p0SessionInit = plan.plannedCalls.filter(
      (c) => c.name === 'start_new_bill' && c.originalIndex === 0
    );
    for (const call of p0SessionInit) {
      const res = await executeCall(call);
      emitToolResultNotification(call, res);
      responsesByCallId.set(call.id, { status: res.status, message: res.message, data: res.data });
    }

    // Priority 1: Execute all catalog mutations first
    for (const call of catalogCalls) {
      if (this.requireCatalogConfirm && (call.name === 'register_catalog_item' || call.name === 'update_catalog_price')) {
        const rawItemName = call.args?.item_name || call.args?.canonical_name || '';
        const blockDependent = () => {
          if (rawItemName) failedCatalogItems.add(normalizeHinglish(rawItemName));
          if (call.args?.alias_text) failedCatalogItems.add(normalizeHinglish(call.args.alias_text));
        };

        if (!this.supportsCatalogConfirm) {
          // Older app that cannot show the confirmation card: refuse, never silently write
          blockDependent();
          const updateRequiredMsg = 'Please update the app to save catalogue changes by voice.';
          emitToolResultNotification(call, {
            status: 'error',
            earcon: 'warning',
            message: updateRequiredMsg,
            _telemetry: {
              toolCallLatency: 0,
              dbLatency: 0,
              totalLatency: 0,
              detectedSpeech: this.formatDetectedSpeech(call.name, call.args),
            },
          });
          responsesByCallId.set(call.id, { status: 'error', message: updateRequiredMsg });
          continue;
        }

        const prep = await prepareCatalogConfirmation(call.name, call.args, this.sessionContext, this.supabaseClient);
        if (!('action' in prep)) {
          // Validation or duplicate error: notify and block dependent lines
          blockDependent();
          emitToolResultNotification(call, {
            ...prep,
            _telemetry: {
              toolCallLatency: 0,
              dbLatency: 0,
              totalLatency: 0,
              detectedSpeech: this.formatDetectedSpeech(call.name, call.args),
            },
          });
          responsesByCallId.set(call.id, { status: prep.status, message: prep.message });
          continue;
        }

        // Valid catalog change: park for Save/Cancel confirmation & block same-burst dependent adds
        blockDependent();
        if (prep.itemName) failedCatalogItems.add(normalizeHinglish(prep.itemName));

        const pending = registerPendingCatalogConfirmation({
          originalCallId: call.id,
          sessionId: this.sessionContext.sessionId,
          action: prep.action,
          itemName: prep.itemName,
          aliasText: prep.aliasText,
          unitType: prep.unitType,
          rate: prep.rate,
          sellingMode: prep.sellingMode,
          packLabel: prep.packLabel,
          category: prep.category,
          existingItemId: prep.existingItemId,
          oldPrice: prep.oldPrice,
        });

        this.notifyClient({
          type: 'catalog_confirmation_required',
          pendingId: pending.pendingId,
          originalCallId: call.id,
          action: pending.action,
          itemName: pending.itemName,
          rate: pending.rate,
          unitType: pending.unitType,
          sellingMode: pending.sellingMode,
          packLabel: pending.packLabel ?? null,
          oldPrice: pending.oldPrice ?? null,
          displayLabel: pending.displayLabel,
          session: this.sessionContext,
        });

        const confirmMsg = `Confirm to save: ${pending.displayLabel}`;
        emitToolResultNotification(call, {
          status: 'ambiguous',
          earcon: 'warning',
          message: confirmMsg,
          data: { pendingId: pending.pendingId, action: pending.action },
          _telemetry: {
            toolCallLatency: this.utteranceEndTime ? Date.now() - this.utteranceEndTime : 0,
            dbLatency: 0,
            totalLatency: this.utteranceEndTime ? Date.now() - this.utteranceEndTime : 0,
            detectedSpeech: this.formatDetectedSpeech(call.name, call.args),
          },
        });
        responsesByCallId.set(call.id, {
          status: 'confirmation_required',
          message: confirmMsg,
          data: { pendingId: pending.pendingId },
        });
        continue;
      }

      const res = await executeCall(call);
      if (res.status !== 'ok') {
        const rawItemName = call.args?.item_name || call.args?.canonical_name || '';
        if (rawItemName) failedCatalogItems.add(normalizeHinglish(rawItemName));
        if (call.args?.alias_text) failedCatalogItems.add(normalizeHinglish(call.args.alias_text));
      }
      emitToolResultNotification(call, res);
      responsesByCallId.set(call.id, { status: res.status, message: res.message, data: res.data });
    }

    // Priority 2: Execute bill line additions (with dependent safety and ambiguity hold)
    const pendingAmbiguities: Array<{ call: PlannedToolCall; pending: any; result: any }> = [];

    for (const call of billAddCalls) {
      const normAddName = normalizeHinglish(call.args?.item_name || '');
      if (failedCatalogItems.has(normAddName)) {
        // Dependent line blocked because its catalog mutation failed
        const blockedMsg = `Blocked: Catalog action for "${call.args.item_name}" failed. Cannot add dependent bill line.`;
        const blockedResult: ToolExecutionResult = {
          status: 'error',
          message: blockedMsg,
          earcon: 'warning',
        };
        const tel = {
          toolCallLatency: 0,
          dbLatency: 0,
          totalLatency: 0,
          detectedSpeech: this.formatDetectedSpeech(call.name, call.args),
        };
        emitToolResultNotification(call, { ...blockedResult, _telemetry: tel });
        responsesByCallId.set(call.id, { status: 'error', message: blockedMsg });
        continue;
      }

      const res = await executeCall(call);

      if (res.status === 'ambiguous') {
        // Hold ambiguous outcome; register in server-owned pending confirmation store
        const candidates = (res.data?.candidates || []).map((c: any) => ({
          id: c.id,
          canonical_name: c.canonical_name,
          unit_type: c.unit_type,
          current_price: c.current_price,
          similarity: c.similarity,
        }));

        const pending = registerPendingConfirmation({
          originalCallId: call.id,
          sessionId: this.sessionContext.sessionId,
          utteranceQuery: call.args?.item_name || '',
          item_name: call.args?.item_name || '',
          quantity_text: call.args?.quantity_text || '',
          parsedQuantity: res.data?.quantity || 1,
          unit_type: candidates[0]?.unit_type || 'piece',
          price_override: coercePriceOverride(call.args?.price_override),
          candidates,
        });

        pendingAmbiguities.push({ call, pending, result: res });
        responsesByCallId.set(call.id, {
          status: 'ambiguous',
          message: res.message,
          data: { ...res.data, pendingId: pending.pendingId },
        });
      } else {
        // Unambiguous line addition committed
        emitToolResultNotification(call, res);
        responsesByCallId.set(call.id, { status: res.status, message: res.message, data: res.data });
      }
    }

    // Priority 3: Non-catalog corrections / controls (excluding session init already run)
    const remainingControls = otherCalls.filter((c) => !(c.name === 'start_new_bill' && c.originalIndex === 0));
    for (const call of remainingControls) {
      const res = await executeCall(call);
      emitToolResultNotification(call, res);
      responsesByCallId.set(call.id, { status: res.status, message: res.message, data: res.data });
    }

    // Priority 4: Publish pending ambiguity prompts AFTER all clear additions have committed
    for (const item of pendingAmbiguities) {
      this.notifyClient({
        type: 'item_confirmation_required',
        pendingId: item.pending.pendingId,
        originalCallId: item.call.id,
        utteranceQuery: item.pending.utteranceQuery,
        itemName: item.pending.item_name,
        quantityDisplay: item.pending.quantity_text,
        candidates: item.pending.candidates,
        session: this.sessionContext,
      });

      emitToolResultNotification(item.call, {
        ...item.result,
        data: {
          ...item.result.data,
          pendingId: item.pending.pendingId,
        },
      });
    }

    // Correlate one Gemini functionResponse for every original call ID in original order
    const functionResponses = calls.map((c) => ({
      id: c.id,
      response: {
        output: responsesByCallId.get(c.id) || { status: 'ok' },
      },
    }));

    // 1. Send single grouped toolResponse message back to Gemini Live once all calls in batch complete
    if (this.geminiWs && this.geminiWs.readyState === WebSocket.OPEN && functionResponses.length > 0) {
      const toolResponseMsg = {
        toolResponse: {
          functionResponses,
        },
      };
      this.geminiWs.send(JSON.stringify(toolResponseMsg));
    }

    // Mark tool turn completed only after the whole batch finished
    this.isToolTurnPending = false;

    // 2. Process any queued speech that arrived while this batch was executing
    this.dispatchQueuedSpeechIfAny();
  }

  /**
   * Backward compatibility helper for single tool call execution
   */
  private async executeAndRespondTool(toolName: string, args: any, callId: string) {
    return this.executeBatchAndRespond([{ name: toolName, args, id: callId }]);
  }

  /**
   * Dispatches queued speech signals and buffered audio once tool response is safely sent
   */
  private dispatchQueuedSpeechIfAny() {
    if (!this.isSpeechQueued || !this.geminiWs || this.geminiWs.readyState !== WebSocket.OPEN || !this.isGeminiReady) {
      return;
    }

    console.log(`[Gemini Bridge] 🚀 Dispatched queued speech after tool turn. Flushing ${this.queuedAudioChunks.length} chunks.`);

    // 1. Send activityStart
    this.geminiWs.send(JSON.stringify({
      realtimeInput: {
        activityStart: {},
      },
    }));

    // 2. Stream all buffered media chunks
    if (this.queuedAudioChunks.length > 0) {
      const combined = Buffer.concat(this.queuedAudioChunks);
      this.queuedAudioChunks = [];
      this.geminiWs.send(JSON.stringify({
        realtimeInput: {
          mediaChunks: [
            {
              mimeType: 'audio/pcm;rate=16000',
              data: combined.toString('base64'),
            },
          ],
        },
      }));
    }

    this.isSpeechQueued = false;

    // 3. If the user already released while queued, send activityEnd immediately
    if (this.isSpeechEndQueued) {
      this.geminiWs.send(JSON.stringify({
        realtimeInput: {
          activityEnd: {},
        },
      }));
      this.isSpeechEndQueued = false;
      console.log('[Gemini Bridge] 🛑 Sent queued activityEnd signal.');
    }
  }

  private formatDetectedSpeech(toolName: string, args: any): string {
    if (!args) return toolName;
    switch (toolName) {
      case 'add_line_item':
        return `"${args.item_name} ${args.quantity_text}"` + (args.price_override ? ` at ₹${args.price_override}` : '');
      case 'edit_last_line_item':
        return `Correction: ${args.correction_type} ${args.new_value || ''}`.trim();
      case 'update_catalog_price': {
        if (args.per_quantity_text) {
          const rateRes = resolveCatalogRate({
            priceText: args.new_price,
            perQuantityText: args.per_quantity_text,
            unitType: args.unit_type || 'kg',
          });
          if (rateRes.ok) {
            return `Rate change: "${args.item_name}" to ₹${rateRes.rate}/${rateRes.unit}${rateRes.packLabel ? ` (${rateRes.packLabel})` : ''}`;
          }
          return `Rate change: "${args.item_name}" to ₹${args.new_price} per ${args.per_quantity_text}`;
        }
        return `Rate change: "${args.item_name}" to ₹${args.new_price}`;
      }
      case 'close_bill':
        return '"total batao" (Close Bill)';
      case 'open_session':
        return `"token ${args.token_number} kholo"`;
      case 'start_new_bill':
        return '"naya bill" (New Bill)';
      case 'register_catalog_item': {
        if (args.per_quantity_text) {
          const rateRes = resolveCatalogRate({
            priceText: args.price_text,
            perQuantityText: args.per_quantity_text,
            unitType: args.unit_type || 'kg',
          });
          if (rateRes.ok) {
            return `Register: "${args.item_name}" at ₹${rateRes.rate}/${rateRes.unit}${rateRes.packLabel ? ` (${rateRes.packLabel})` : ''}`;
          }
          return `Register: "${args.item_name}" at ₹${args.price_text} per ${args.per_quantity_text}`;
        }
        return `Register: "${args.item_name}" at ₹${args.price_text}/${args.unit_type || 'kg'}`;
      }
      default:
        return `${toolName}`;
    }
  }

  /**
   * Helper to send JSON payloads to the connected client
   */
  private notifyClient(payload: any) {
    if (this.clientWs && this.clientWs.readyState === WebSocket.OPEN) {
      this.clientWs.send(JSON.stringify(payload));
    }
  }

  /**
   * Clean teardown when client disconnects
   */
  public destroy() {
    this.isDestroyed = true;
    this.isGeminiReady = false;
    this.isReconnecting = false;
    this.clearTurnTimeout();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.geminiWs) {
      this.geminiWs.removeAllListeners();
      if (this.geminiWs.readyState === WebSocket.OPEN) {
        this.geminiWs.close();
      }
      this.geminiWs = null;
    }
  }
}
