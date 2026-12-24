'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { Header } from '@/components/Header';
import { BillTable, BillItem } from '@/components/BillTable';
import { BillingControls } from '@/components/BillingControls';
import { AmbiguityBanner, AmbiguityState, PendingConfirmationItem } from '@/components/AmbiguityBanner';
import { EditItemModal } from '@/components/EditItemModal';
import { RecentBillsDrawer, SessionRecord } from '@/components/RecentBillsDrawer';
import { CustomerNameField } from '@/components/CustomerNameField';
import { AddUnknownItemModal } from '@/components/AddUnknownItemModal';
import { CatalogMergeModal } from '@/components/CatalogMergeModal';
import { PinModal } from '@/components/PinModal';
import { VoiceActivityConsole, VoiceLogItem } from '@/components/VoiceActivityConsole';
import { PcmAudioRecorder } from '@/lib/audio/recorder';
import { playEarcon } from '@/lib/audio/earcon';
import { SessionContext } from '@/lib/tool-dispatcher';

export default function KiranaBillingApp() {
  // State
  const [session, setSession] = useState<SessionContext | null>(null);
  const [items, setItems] = useState<BillItem[]>([]);
  const [subtotal, setSubtotal] = useState<number>(0);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [geminiReady, setGeminiReady] = useState<boolean>(false);
  const [micState, setMicState] = useState<'idle' | 'listening' | 'processing'>('idle');
  const [ambiguityState, setAmbiguityState] = useState<AmbiguityState | null>(null);
  const [pendingConfirmations, setPendingConfirmations] = useState<PendingConfirmationItem[]>([]);
  const [pendingCatalogConfirmations, setPendingCatalogConfirmations] = useState<Array<{
    pendingId: string;
    action: 'register_catalog_item' | 'update_catalog_price';
    itemName: string;
    rate: number;
    unitType: string;
    packLabel?: string | null;
    oldPrice?: number | null;
    displayLabel: string;
  }>>([]);
  const [unknownItemModal, setUnknownItemModal] = useState<{ isOpen: boolean; itemName: string; quantityText: string; quantity?: number; unit?: string } | null>(null);
  const [catalogNotification, setCatalogNotification] = useState<{ message: string; timestamp: number } | null>(null);
  const [sessionToast, setSessionToast] = useState<string | null>(null);

  // Auto-dismiss catalog notification after 5 seconds
  useEffect(() => {
    if (!catalogNotification) return;
    const timer = setTimeout(() => {
      setCatalogNotification(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [catalogNotification]);

  // Auto-dismiss session error toast after 5 seconds
  useEffect(() => {
    if (!sessionToast) return;
    const timer = setTimeout(() => {
      setSessionToast(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [sessionToast]);

  // Microphone device selection state
  const [availableDevices, setAvailableDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [isDbOffline, setIsDbOffline] = useState<boolean>(false);

  // Live Voice Transcript & Audio Feedback State
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [lastDetectedSpeech, setLastDetectedSpeech] = useState<string>('');
  const [lastAiThought, setLastAiThought] = useState<string>('');
  const [volumeLevel, setVolumeLevel] = useState<number>(0);
  const [voiceHistory, setVoiceHistory] = useState<VoiceLogItem[]>([]);
  const [isTurnSlow, setIsTurnSlow] = useState<boolean>(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  // Modals & Drawers
  const [editingItem, setEditingItem] = useState<BillItem | null>(null);
  const [isRecentOpen, setIsRecentOpen] = useState<boolean>(false);
  const [isPinModalOpen, setIsPinModalOpen] = useState<boolean>(false);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState<boolean>(false);
  const [recentSessions, setRecentSessions] = useState<SessionRecord[]>([]);
  const [shopPin, setShopPin] = useState<string>('1234');

  // References
  const wsRef = useRef<WebSocket | null>(null);
  const recorderRef = useRef<PcmAudioRecorder | null>(null);
  const isHoldingSpacebar = useRef<boolean>(false);
  const sessionRef = useRef<SessionContext | null>(null);
  const processingWatchdogRef = useRef<NodeJS.Timeout | null>(null);
  const micReleaseTimeRef = useRef<number | null>(null);
  const slowWatchdogRef = useRef<NodeJS.Timeout | null>(null);
  sessionRef.current = session;

  const finishTurnTelemetry = useCallback(() => {
    if (slowWatchdogRef.current) {
      clearTimeout(slowWatchdogRef.current);
      slowWatchdogRef.current = null;
    }
    if (micReleaseTimeRef.current) {
      const elapsed = Date.now() - micReleaseTimeRef.current;
      setLastLatencyMs(elapsed);
      micReleaseTimeRef.current = null;
    }
    setIsTurnSlow(false);
  }, []);

  // Load PIN and preferred microphone from localStorage on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedPin = localStorage.getItem('KIRANA_SHOP_PIN') || '1234';
      setShopPin(savedPin);

      const savedMic = localStorage.getItem('kirana_selected_mic_id') || '';
      setSelectedDeviceId(savedMic);

      PcmAudioRecorder.getAudioInputDevices().then((devs) => {
        setAvailableDevices(devs);
      });
    }

    return () => {
      if (processingWatchdogRef.current) {
        clearTimeout(processingWatchdogRef.current);
        processingWatchdogRef.current = null;
      }
      recorderRef.current?.destroy();
      recorderRef.current = null;
    };
  }, []);

  // Fetch session items
  const fetchSessionItems = useCallback(async (sessionId: string) => {
    try {
      const res = await fetch(`/api/session-items?sessionId=${sessionId}`, {
        headers: { 'x-shop-pin': shopPin },
      });
      if (res.ok) {
        const data = await res.json();
        setItems(data.items || []);
        // Calculate subtotal
        const total = (data.items || []).reduce(
          (acc: number, item: BillItem) => acc + (item.line_total || 0),
          0
        );
        setSubtotal(total);
      }
    } catch (err) {
      console.error('Failed to fetch session items:', err);
    }
  }, [shopPin]);

  // Fetch recent bills
  const fetchRecentBills = useCallback(async () => {
    try {
      const res = await fetch('/api/sessions', {
        headers: { 'x-shop-pin': shopPin },
      });
      if (res.ok) {
        const data = await res.json();
        setRecentSessions(data.sessions || []);
      }
    } catch (err) {
      console.error('Failed to fetch recent sessions:', err);
    }
  }, [shopPin]);

  // Switch counter microphone device
  const handleSelectDevice = useCallback(async (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    if (typeof window !== 'undefined') {
      localStorage.setItem('kirana_selected_mic_id', deviceId);
    }
    if (recorderRef.current) {
      try {
        await recorderRef.current.switchDevice(deviceId);
        const devs = await PcmAudioRecorder.getAudioInputDevices();
        setAvailableDevices(devs);
      } catch (err) {
        console.warn('[App] Failed to switch microphone:', err);
      }
    }
  }, []);

  // WebSocket Connection
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let reconnectTimer: NodeJS.Timeout;
    let ws: WebSocket;

    const connectWebSocket = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;
      const wsUrl = `${protocol}//${host}/ws/live?pin=${encodeURIComponent(shopPin)}&caps=catalog_confirm`;

      console.log('[App] Connecting WebSocket to:', wsUrl);
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[App] ✅ Connected to Kirana Live Gateway');
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          switch (msg.type) {
            case 'connection_ack':
              setIsDbOffline(false);
              if (processingWatchdogRef.current) {
                clearTimeout(processingWatchdogRef.current);
                processingWatchdogRef.current = null;
              }
              setSession(msg.session);
              sessionRef.current = msg.session;
              if (msg.session?.sessionId) {
                fetchSessionItems(msg.session.sessionId);
              }
              break;

            case 'gemini_ready':
              setGeminiReady(true);
              setMicState('idle');
              break;

            case 'status_change':
              setMicState(msg.status);
              if (msg.status === 'listening') {
                setInterimTranscript('');
              } else if (msg.status === 'idle') {
                finishTurnTelemetry();
              }
              break;

            case 'voice_detected':
              if (msg.detectedSpeech) {
                setLastDetectedSpeech(msg.detectedSpeech);
              }
              break;

            case 'ai_thought':
              // HLD §3.7: Hide model thought text from operator UI status bar (preserved in server logs only)
              break;

            case 'tool_result':
              console.log('[App] Tool Result received:', msg);
              finishTurnTelemetry();
              if (processingWatchdogRef.current) {
                clearTimeout(processingWatchdogRef.current);
                processingWatchdogRef.current = null;
              }
              setMicState('idle');
              setInterimTranscript('');

              // Play auditory feedback earcon
              if (msg.earcon) {
                playEarcon(msg.earcon);
              }

              // Update detected speech and redacted history
              if (msg.detectedSpeech || msg.tool) {
                const cleanDetected = msg.detectedSpeech
                  ? (msg.detectedSpeech.length > 35 ? msg.detectedSpeech.substring(0, 32) + '...' : msg.detectedSpeech)
                  : (msg.tool || 'voice_action');

                if (msg.detectedSpeech) {
                  setLastDetectedSpeech(cleanDetected);
                }
                const newLog: VoiceLogItem = {
                  id: `log_${Date.now()}`,
                  timestamp: new Date().toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  }),
                  detectedText: cleanDetected,
                  tool: msg.tool,
                  status: msg.status,
                  details: msg.message,
                };
                setVoiceHistory((prev) => [newLog, ...prev.slice(0, 4)]);
              }

              // Update active session if updated by tool
              if (msg.session) {
                setSession(msg.session);
                sessionRef.current = msg.session;
              }

              const activeSessionId = msg.session?.sessionId || sessionRef.current?.sessionId;

              if (msg.status === 'ok') {
                if (msg.tool === 'register_catalog_item' || msg.tool === 'update_catalog_price') {
                  setCatalogNotification({
                    message: msg.message || 'Catalog updated successfully / सामान सूची अपडेट हो गई',
                    timestamp: Date.now(),
                  });
                }
                if (activeSessionId) {
                  fetchSessionItems(activeSessionId);
                }
              } else if (msg.status === 'not_found') {
                setAmbiguityState({
                  type: 'not_found',
                  message: msg.message,
                  query: msg.data?.query,
                });
              } else if (msg.status === 'unit_mismatch') {
                setAmbiguityState({
                  type: 'unit_mismatch',
                  message: msg.message,
                  query: msg.data?.spokenQuantity,
                  spokenQuantity: msg.data?.spokenQuantity,
                });
              } else if (msg.status === 'no_tool_call') {
                setAmbiguityState({
                  type: 'no_tool_call',
                  message: msg.message || 'No item or quantity recognized / आवाज़ समझ नहीं आई',
                });
              } else if (msg.status === 'error') {
                setAmbiguityState({
                  type: 'error',
                  message: msg.message || 'Billing error / बिलिंग में त्रुटि',
                });
              }
              break;

            case 'item_confirmation_required':
              setPendingConfirmations((prev) => {
                if (prev.some((p) => p.pendingId === msg.pendingId)) return prev;
                return [
                  ...prev,
                  {
                    pendingId: msg.pendingId,
                    originalCallId: msg.originalCallId,
                    utteranceQuery: msg.utteranceQuery || msg.itemName,
                    itemName: msg.itemName,
                    quantityDisplay: msg.quantityDisplay,
                    candidates: msg.candidates || [],
                  },
                ];
              });
              break;

            case 'confirmation_result':
              if (msg.status === 'ok') {
                setPendingConfirmations((prev) => prev.filter((p) => p.pendingId !== msg.pendingId));
                const activeId = sessionRef.current?.sessionId;
                if (activeId) {
                  fetchSessionItems(activeId);
                }
              } else {
                setPendingConfirmations((prev) =>
                  prev.map((p) =>
                    p.pendingId === msg.pendingId
                      ? { ...p, error: msg.message || 'Confirmation failed.', isConfirming: false }
                      : p
                  )
                );
              }
              break;

            case 'pending_dismissed':
              setPendingConfirmations((prev) => prev.filter((p) => p.pendingId !== msg.pendingId));
              setPendingCatalogConfirmations((prev) => prev.filter((p) => p.pendingId !== msg.pendingId));
              break;

            case 'catalog_confirmation_required':
              setPendingCatalogConfirmations((prev) => {
                if (prev.some((p) => p.pendingId === msg.pendingId)) return prev;
                return [
                  ...prev,
                  {
                    pendingId: msg.pendingId,
                    action: msg.action,
                    itemName: msg.itemName,
                    rate: msg.rate,
                    unitType: msg.unitType,
                    packLabel: msg.packLabel,
                    oldPrice: msg.oldPrice,
                    displayLabel: msg.displayLabel,
                  },
                ];
              });
              break;

            case 'catalog_confirmation_result':
              setPendingCatalogConfirmations((prev) => prev.filter((p) => p.pendingId !== msg.pendingId));
              if (msg.status === 'ok') {
                setCatalogNotification({
                  type: msg.action === 'update_catalog_price' ? 'update' : 'register',
                  message: msg.message || 'Catalogue updated',
                });
              } else {
                setAmbiguityState({
                  type: 'error',
                  message: msg.message || 'Catalogue save failed',
                });
              }
              break;

            case 'session_updated':
              setSession(msg.session);
              sessionRef.current = msg.session;
              setPendingConfirmations([]);
              setPendingCatalogConfirmations([]);
              if (msg.session?.sessionId) {
                fetchSessionItems(msg.session.sessionId);
              }
              break;

            case 'bill_items_changed':
              // Secure Realtime Event (Option A): Server broadcasts changes over authenticated WebSocket
              if (!msg.sessionId || msg.sessionId === sessionRef.current?.sessionId) {
                const activeId = sessionRef.current?.sessionId || msg.sessionId;
                if (activeId) {
                  fetchSessionItems(activeId);
                }
              }
              break;

            case 'error':
              console.error('[App] Server error message:', msg.message);
              if (processingWatchdogRef.current) {
                clearTimeout(processingWatchdogRef.current);
                processingWatchdogRef.current = null;
              }
              if (msg.code === 'SESSION_NOT_FOUND') {
                playEarcon('warning');
                setSessionToast(msg.message || 'Bill not found / बिल नहीं मिला');
                break;
              }
              if (msg.code === 'DB_CONNECTION_FAILED') {
                setIsDbOffline(true);
              }
              setAmbiguityState({
                type: 'error',
                message: msg.message || 'Server error',
              });
              break;
          }
        } catch (err) {
          console.error('[App] Failed to parse WebSocket message:', err);
        }
      };

      ws.onclose = () => {
        console.warn('[App] WebSocket closed. Reconnecting in 2s...');
        setWsConnected(false);
        setGeminiReady(false);
        if (processingWatchdogRef.current) {
          clearTimeout(processingWatchdogRef.current);
          processingWatchdogRef.current = null;
        }
        if (isPressingMic.current) {
          isPressingMic.current = false;
          if (recorderRef.current) {
            recorderRef.current.cancel();
          }
          setMicState('idle');
        }
        reconnectTimer = setTimeout(connectWebSocket, 2000);
      };

      ws.onerror = (err) => {
        console.error('[App] WebSocket error:', err);
      };
    };

    connectWebSocket();

    return () => {
      clearTimeout(reconnectTimer);
      if (ws) {
        ws.close();
      }
    };
  }, [shopPin, fetchSessionItems]);

  // Secure Realtime Event Flow (Option A):
  // Customer bill rows and totals are broadcast over the PIN-authenticated WebSocket connection
  // (events: 'tool_result', 'session_updated', 'bill_items_changed'). Direct browser Supabase
  // Realtime subscriptions on billing tables are closed to protect customer privacy.

  const isPressingMic = useRef<boolean>(false);
  // Tracks the in-flight recorder.start() so a release/cancel that lands while the mic
  // is still warming up (slow getUserMedia on Android) is applied after start settles.
  const micStartPromiseRef = useRef<Promise<boolean> | null>(null);
  const micTurnIdRef = useRef<number>(0);

  // Audio Recording (Hold-to-Talk)
  const cancelRecording = useCallback(async () => {
    finishTurnTelemetry();
    if (processingWatchdogRef.current) {
      clearTimeout(processingWatchdogRef.current);
      processingWatchdogRef.current = null;
    }
    if (!isPressingMic.current) return;
    isPressingMic.current = false;

    try {
      if (recorderRef.current) {
        recorderRef.current.cancel();
      }
      // If the recorder was still starting, cancel it once start completes
      const pendingStart = micStartPromiseRef.current;
      const cancelledTurnId = micTurnIdRef.current;
      if (pendingStart) {
        pendingStart.then(() => {
          if (micTurnIdRef.current === cancelledTurnId && !isPressingMic.current) {
            recorderRef.current?.cancel();
          }
        });
      }
      setMicState('idle');
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'mic_cancel' }));
      }
    } catch (err) {
      console.error('[Mic] Error cancelling recorder:', err);
      setMicState('idle');
    }
  }, [finishTurnTelemetry]);

  const startRecording = useCallback(async () => {
    if (isPressingMic.current || isDbOffline) return;
    isPressingMic.current = true;
    micTurnIdRef.current += 1;

    let resolveStart: (ok: boolean) => void = () => {};
    micStartPromiseRef.current = new Promise<boolean>((resolve) => {
      resolveStart = resolve;
    });

    try {
      setAmbiguityState(null);
      playEarcon('start');
      setMicState('listening');

      // Send speech start signal to server
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'mic_start' }));
      }

      // Warm Web Audio recorder
      if (!recorderRef.current) {
        recorderRef.current = new PcmAudioRecorder();
        recorderRef.current.setOnDeviceChange(async () => {
          const devs = await PcmAudioRecorder.getAudioInputDevices();
          setAvailableDevices(devs);
        });
      }

      await recorderRef.current.start(
        (chunk: ArrayBuffer) => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(chunk);
          }
        },
        (vol) => setVolumeLevel(vol),
        (interim) => setInterimTranscript(interim),
        selectedDeviceId || undefined
      );
      resolveStart(true);
    } catch (err: any) {
      resolveStart(false);
      console.error('[Mic] Failed to start audio recording:', err);
      isPressingMic.current = false;
      setMicState('idle');
      playEarcon('warning');
      setAmbiguityState({
        type: 'error',
        message: 'Microphone access failed. Please check permissions.',
      });
      // Close open turn on server if mic_start was already sent
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'mic_cancel' }));
      }
    }
  }, [isDbOffline, selectedDeviceId]);

  const stopRecording = useCallback(async () => {
    if (!isPressingMic.current) return;
    isPressingMic.current = false;

    try {
      playEarcon('stop');
      setMicState('processing');

      // Start turn latency measurement and 2-second slow network indicator
      micReleaseTimeRef.current = Date.now();
      if (slowWatchdogRef.current) clearTimeout(slowWatchdogRef.current);
      slowWatchdogRef.current = setTimeout(() => {
        setIsTurnSlow(true);
      }, 2000);

      // 8-second processing watchdog timer
      if (processingWatchdogRef.current) {
        clearTimeout(processingWatchdogRef.current);
      }
      processingWatchdogRef.current = setTimeout(() => {
        console.warn('[Mic] Processing watchdog timed out after 8s');
        finishTurnTelemetry();
        setMicState('idle');
        playEarcon('warning');
        setAmbiguityState({
          type: 'error',
          message: 'Voice decoding timed out / आवाज़ डिकोड नहीं हो सकी. Please speak again.',
        });
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'mic_cancel' }));
        }
      }, 8000);

      // Wait for a still-warming mic (Android) to finish starting before stopping it
      if (micStartPromiseRef.current) {
        const started = await micStartPromiseRef.current;
        if (!started) {
          // Start failed and already reported/cancelled the turn
          finishTurnTelemetry();
          if (processingWatchdogRef.current) {
            clearTimeout(processingWatchdogRef.current);
            processingWatchdogRef.current = null;
          }
          return;
        }
      }

      let telemetry = { audioMsSent: 0, prerollMs: 0 };
      // Stop recorder: captures 300ms tail, flushes worklet, awaits flush ack
      if (recorderRef.current) {
        telemetry = await recorderRef.current.stop();
      }

      // Send speech stop signal to server with audio telemetry
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: 'mic_stop',
          audioMsSent: telemetry.audioMsSent,
          prerollMs: telemetry.prerollMs,
        }));
      }
    } catch (err) {
      finishTurnTelemetry();
      if (processingWatchdogRef.current) {
        clearTimeout(processingWatchdogRef.current);
        processingWatchdogRef.current = null;
      }
      console.error('[Mic] Error stopping recorder:', err);
      setMicState('idle');
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'mic_cancel' }));
      }
    }
  }, [finishTurnTelemetry]);

  // Cancel recording on window blur (e.g. app switch or user clicks outside browser)
  useEffect(() => {
    const handleBlur = () => {
      if (isPressingMic.current) {
        cancelRecording();
      }
    };
    window.addEventListener('blur', handleBlur);
    return () => window.removeEventListener('blur', handleBlur);
  }, [cancelRecording]);

  // Bill Actions
  const handleCloseBill = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'user_text', text: 'total batao' }));
    }
  }, []);

  const handleStartNewBill = useCallback(() => {
    setPendingConfirmations([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'start_new_bill' }));
    }
  }, []);

  const handleSendTextPrompt = useCallback((text: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'user_text', text }));
    }
  }, []);

  const handleManualAddItem = useCallback(async (itemName: string, quantityText: string) => {
    const activeSessionId = session?.sessionId || sessionRef.current?.sessionId;
    if (!activeSessionId) {
      throw new Error('No active bill. Please start or open a bill first.');
    }

    const res = await fetch('/api/session-items', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-shop-pin': shopPin,
      },
      body: JSON.stringify({
        sessionId: activeSessionId,
        itemName,
        quantityText,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Failed to add item (HTTP ${res.status})`);
    }

    // Refresh bill items
    await fetchSessionItems(activeSessionId);
    playEarcon('chime');
  }, [session, shopPin, fetchSessionItems]);

  const handleSelectPendingCandidate = useCallback((pendingId: string, candidateId: string) => {
    setPendingConfirmations((prev) =>
      prev.map((item) =>
        item.pendingId === pendingId
          ? { ...item, selectedCandidateId: candidateId, error: undefined }
          : item
      )
    );
  }, []);

  const handleConfirmPendingItem = useCallback((pendingId: string, candidateId: string) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setPendingConfirmations((prev) =>
        prev.map((item) =>
          item.pendingId === pendingId
            ? { ...item, error: 'Cannot confirm: WebSocket is disconnected.' }
            : item
        )
      );
      return;
    }

    setPendingConfirmations((prev) =>
      prev.map((item) =>
        item.pendingId === pendingId
          ? { ...item, isConfirming: true, error: undefined }
          : item
      )
    );

    wsRef.current.send(
      JSON.stringify({
        type: 'confirm_pending_item',
        pendingId,
        selectedCandidateId: candidateId,
      })
    );
  }, []);

  const handleDismissPendingItem = useCallback((pendingId: string) => {
    setPendingConfirmations((prev) => prev.filter((item) => item.pendingId !== pendingId));
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'dismiss_pending_item',
          pendingId,
        })
      );
    }
  }, []);

  // Keyboard Hotkey support for Counter Keyboard (Spacebar, T, N, Esc, Enter, 1-9)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if user is currently typing in an input
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      // Spacebar: Hold-to-Talk
      if (e.code === 'Space' && !e.repeat && !isHoldingSpacebar.current) {
        e.preventDefault();
        if (isDbOffline) return;
        isHoldingSpacebar.current = true;
        startRecording();
        return;
      }

      // 'T' / 't': Close bill / Total batao
      if ((e.key === 't' || e.key === 'T') && !e.repeat) {
        e.preventDefault();
        handleCloseBill();
        return;
      }

      // 'N' / 'n': Start new bill token
      if ((e.key === 'n' || e.key === 'N') && !e.repeat) {
        e.preventDefault();
        handleStartNewBill();
        return;
      }

      // 'Escape': Clear ambiguity/unrecognized banner or dismiss pending item
      if (e.key === 'Escape') {
        e.preventDefault();
        if (pendingConfirmations.length > 0) {
          handleDismissPendingItem(pendingConfirmations[0].pendingId);
        } else {
          setAmbiguityState(null);
        }
        return;
      }

      // 'Enter': Explicit confirmation of top pending item if candidate selected
      if (e.key === 'Enter') {
        if (pendingConfirmations.length > 0 && pendingConfirmations[0].selectedCandidateId) {
          e.preventDefault();
          handleConfirmPendingItem(
            pendingConfirmations[0].pendingId,
            pendingConfirmations[0].selectedCandidateId
          );
          return;
        }
      }

      // Digit 1-9: Select candidate on top pending item (does NOT confirm)
      if (pendingConfirmations.length > 0) {
        const topPending = pendingConfirmations[0];
        const num = parseInt(e.key, 10);
        if (!isNaN(num) && num >= 1 && num <= topPending.candidates.length) {
          e.preventDefault();
          const target = topPending.candidates[num - 1];
          if (target) {
            handleSelectPendingCandidate(topPending.pendingId, target.id);
          }
          return;
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && isHoldingSpacebar.current) {
        e.preventDefault();
        isHoldingSpacebar.current = false;
        stopRecording();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    startRecording,
    stopRecording,
    handleCloseBill,
    handleStartNewBill,
    handleSelectPendingCandidate,
    handleConfirmPendingItem,
    handleDismissPendingItem,
    pendingConfirmations,
    isDbOffline,
  ]);

  // Row Edit & Delete
  const handleSaveItemEdit = async (
    id: string,
    newQuantityText?: string,
    newPriceOverride?: number,
    newItemId?: string
  ) => {
    try {
      const res = await fetch('/api/session-items', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-shop-pin': shopPin,
        },
        body: JSON.stringify({
          id,
          quantityText: newQuantityText,
          priceOverride: newPriceOverride,
          itemId: newItemId,
        }),
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Update failed with status ${res.status}`);
      }

      if (session?.sessionId) {
        fetchSessionItems(session.sessionId);
        playEarcon('chime');
      }
    } catch (err: any) {
      console.error('Failed to update line item:', err);
      playEarcon('warning');
      throw err;
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      const res = await fetch(`/api/session-items?id=${id}`, {
        method: 'DELETE',
        headers: { 'x-shop-pin': shopPin },
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `Delete failed with status ${res.status}`);
      }

      if (session?.sessionId) {
        fetchSessionItems(session.sessionId);
        playEarcon('chime');
      }
    } catch (err: any) {
      console.error('Failed to delete line item:', err);
      playEarcon('warning');
      throw err;
    }
  };

  const handleUndoLastItem = useCallback(async () => {
    if (items.length === 0) return;
    const lastItem = items[items.length - 1];
    await handleDeleteItem(lastItem.id);
  }, [items, shopPin, session?.sessionId, fetchSessionItems]);

  const handleSavePin = (newPin: string) => {
    setShopPin(newPin);
    if (typeof window !== 'undefined') {
      localStorage.setItem('KIRANA_SHOP_PIN', newPin);
    }
  };

  const handleSwitchSession = (selectedSessionId: string) => {
    setPendingConfirmations([]);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'switch_session', sessionId: selectedSessionId }));
    }
  };

  const handleReopenSession = async (sessionId: string, tokenNumber: number) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({
        type: 'reopen_bill',
        sessionId,
        tokenNumber,
      }));
    } else {
      try {
        const res = await fetch('/api/sessions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-shop-pin': shopPin,
          },
          body: JSON.stringify({
            action: 'reopen',
            sessionId,
            tokenNumber,
          }),
        });
        if (res.ok) {
          handleSwitchSession(sessionId);
        }
      } catch (err) {
        console.error('Failed to reopen session:', err);
      }
    }
  };

  return (
    <div className="min-h-screen min-h-dvh bg-slate-100 flex flex-col antialiased selection:bg-amber-200">
      {/* 1. Counter Header Bar */}
      <Header
        session={session}
        wsConnected={wsConnected}
        geminiReady={geminiReady}
        micState={micState}
        onOpenRecent={() => {
          fetchRecentBills();
          setIsRecentOpen(true);
        }}
        onOpenPin={() => setIsPinModalOpen(true)}
        onOpenMergeModal={() => setIsMergeModalOpen(true)}
        hasValidPin={Boolean(shopPin)}
      />

      {/* 2. Main Billing Layout */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 pb-16 sm:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Live Bill Table (8 cols on lg) */}
          <div className="lg:col-span-8 space-y-4">
            {/* Session Error Toast */}
            {sessionToast && (
              <div
                role="alert"
                className="fixed bottom-5 right-5 z-50 max-w-sm bg-rose-50 border-2 border-rose-500/80 rounded-2xl p-4 shadow-lg text-rose-900 flex items-start justify-between gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200"
              >
                <div className="flex items-start gap-2.5 text-xs font-semibold leading-relaxed">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{sessionToast}</span>
                </div>
                <button
                  onClick={() => setSessionToast(null)}
                  className="p-1 rounded-lg text-rose-700/60 hover:text-rose-900 hover:bg-rose-100 transition-colors shrink-0"
                  title="Dismiss"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Database Offline Notice */}
            {isDbOffline && (
              <div className="bg-amber-50 border-2 border-amber-500/80 rounded-2xl p-4 shadow-sm text-slate-800 space-y-1.5 animate-in fade-in">
                <div className="flex items-center gap-2 text-amber-800 font-bold text-sm">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>Authoritative Database Offline / डेटाबेस अनुपलब्ध</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Supabase could not be reached. If your project was paused, please resume it in the Supabase Dashboard. Counter voice billing will automatically resume once the database connection reconnects.
                </p>
              </div>
            )}

            {/* Catalog Registration Notification Banner */}
            {catalogNotification && (
              <div className="bg-emerald-50 border-2 border-emerald-500/80 rounded-2xl p-4 shadow-sm text-slate-800 space-y-1.5 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>Catalog Updated / सामान सूची में जोड़ा गया</span>
                  </div>
                  <button
                    onClick={() => setCatalogNotification(null)}
                    className="p-1 rounded-lg text-emerald-700/60 hover:text-emerald-900 hover:bg-emerald-100 transition-colors"
                    title="Dismiss"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-emerald-900 font-medium leading-relaxed">
                  {catalogNotification.message}
                </p>
              </div>
            )}

            {/* Ambiguity & Pending Confirmations Banner */}
            <AmbiguityBanner
              pendingItems={pendingConfirmations}
              onSelectCandidate={handleSelectPendingCandidate}
              onConfirmItem={handleConfirmPendingItem}
              onDismissItem={handleDismissPendingItem}
              alertState={ambiguityState}
              onDismissAlert={() => setAmbiguityState(null)}
              onAddUnknownItem={(query) =>
                setUnknownItemModal({
                  isOpen: true,
                  itemName: query || '',
                  quantityText: '1 packet',
                  quantity: 1,
                  unit: 'packet',
                })
              }
            />

            {/* Pending Voice Catalogue Save/Cancel Cards (R1.3) */}
            {pendingCatalogConfirmations.map((cat) => (
              <div
                key={cat.pendingId}
                className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    {cat.action === 'update_catalog_price' ? 'Confirm Rate Change' : 'Confirm New Catalogue Item'}
                  </p>
                  <p className="text-sm font-bold text-slate-900 mt-0.5">{cat.displayLabel}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      wsRef.current?.send(JSON.stringify({ type: 'dismiss_pending_catalog', pendingId: cat.pendingId }));
                      setPendingCatalogConfirmations((prev) => prev.filter((p) => p.pendingId !== cat.pendingId));
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      wsRef.current?.send(JSON.stringify({ type: 'confirm_pending_catalog', pendingId: cat.pendingId }));
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Save
                  </button>
                </div>
              </div>
            ))}

            {/* Active Bill Customer & State Bar */}
            {session && (
              <div className="bg-white rounded-2xl border border-slate-200/90 px-4 py-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-black text-slate-900 font-mono">
                    Token #{session.customerNumber}
                  </span>
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                      session.status === 'open'
                        ? 'bg-emerald-100 text-emerald-800'
                        : session.status === 'resumed'
                        ? 'bg-blue-100 text-blue-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {session.status === 'finalized' || session.status === 'closed' ? 'Finalized (Read-only)' : session.status}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <CustomerNameField
                    sessionId={session.sessionId}
                    initialName={session.customerName}
                    isReadOnly={session.status === 'finalized' || session.status === 'closed'}
                    pin={shopPin}
                    onNameUpdated={(newName) => {
                      setSession((prev) => (prev ? { ...prev, customerName: newName } : null));
                    }}
                  />
                  {(session.status === 'finalized' || session.status === 'closed') && (
                    <button
                      onClick={() => handleReopenSession(session.sessionId, session.customerNumber)}
                      className="text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-lg transition-all"
                    >
                      Reopen Bill
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Bill Table */}
            <BillTable
              items={items}
              onEditItem={(item) => setEditingItem(item)}
              onDeleteItem={handleDeleteItem}
              onQuickSimulate={handleSendTextPrompt}
              isClosed={session?.status === 'finalized' || session?.status === 'closed'}
            />
          </div>

          {/* Right Column: Ergo Controls (4 cols on lg, internally scrollable if viewport is short) */}
          <div className="lg:col-span-4 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto lg:overscroll-contain pr-1">
            <BillingControls
              session={session}
              itemsCount={items.length}
              subtotal={subtotal}
              micState={micState}
              volumeLevel={volumeLevel}
              isTurnSlow={isTurnSlow}
              lastLatencyMs={lastLatencyMs}
              onStartRecording={startRecording}
              onStopRecording={stopRecording}
              onCancelRecording={cancelRecording}
              onCloseBill={handleCloseBill}
              onReopenBill={() => session && handleReopenSession(session.sessionId, session.customerNumber)}
              onUndoLastItem={handleUndoLastItem}
              onStartNewBill={handleStartNewBill}
              onSendTextPrompt={handleSendTextPrompt}
              availableDevices={availableDevices}
              selectedDeviceId={selectedDeviceId}
              onSelectDevice={handleSelectDevice}
              isDbOffline={isDbOffline}
              shopPin={shopPin}
              onManualAddItem={handleManualAddItem}
              onOpenUnknownItemModal={(itemName) =>
                setUnknownItemModal({
                  isOpen: true,
                  itemName,
                  quantityText: '1 packet',
                  quantity: 1,
                  unit: 'packet',
                })
              }
            />
          </div>
        </div>
      </main>

      {/* 3. Live Voice Activity & Transcript Console (Bottom of screen) */}
      <VoiceActivityConsole
        micState={micState}
        interimTranscript={interimTranscript}
        lastDetectedSpeech={lastDetectedSpeech}
        lastAiThought={lastAiThought}
        volumeLevel={volumeLevel}
        history={voiceHistory}
        isTurnSlow={isTurnSlow}
        lastLatencyMs={lastLatencyMs}
      />

      {/* 4. Modals & Drawers */}
      <EditItemModal
        item={editingItem}
        onClose={() => setEditingItem(null)}
        onSave={handleSaveItemEdit}
        onDelete={handleDeleteItem}
      />

      <RecentBillsDrawer
        isOpen={isRecentOpen}
        onClose={() => setIsRecentOpen(false)}
        pin={shopPin}
        activeSessionId={session?.sessionId}
        onSelectSession={handleSwitchSession}
        onReopenSession={handleReopenSession}
      />

      <AddUnknownItemModal
        isOpen={Boolean(unknownItemModal?.isOpen)}
        onClose={() => setUnknownItemModal(null)}
        sessionId={session?.sessionId}
        pin={shopPin}
        initialItemName={unknownItemModal?.itemName}
        initialQuantityText={unknownItemModal?.quantityText}
        initialQuantity={unknownItemModal?.quantity}
        initialUnit={unknownItemModal?.unit}
        onSuccess={() => {
          if (session?.sessionId) {
            fetchSessionItems(session.sessionId);
          }
        }}
      />

      <PinModal
        isOpen={isPinModalOpen}
        onClose={() => setIsPinModalOpen(false)}
        currentPin={shopPin}
        onSavePin={handleSavePin}
      />

      <CatalogMergeModal
        isOpen={isMergeModalOpen}
        onClose={() => setIsMergeModalOpen(false)}
        sessionId={session?.sessionId}
        pin={shopPin}
        onSuccess={() => {
          if (session?.sessionId) {
            fetchSessionItems(session.sessionId);
          }
        }}
      />
    </div>
  );
}
