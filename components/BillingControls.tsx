import React, { useEffect, useRef, useState } from 'react';
import { Mic, CheckCircle, PlusCircle, Send, Sparkles, Volume2, Radio, Check, ChevronDown, Settings2, AlertTriangle, RotateCcw, Undo2, Clock } from 'lucide-react';
import { SessionContext } from '@/lib/tool-dispatcher';
import { formatMicrophoneLabel } from '@/lib/audio/mic-labels';
import { ManualItemAdd } from './ManualItemAdd';

/** Presses shorter than this are treated as accidental taps and discarded. */
const MIN_HOLD_MS = 300;

interface BillingControlsProps {
  session: SessionContext | null;
  itemsCount: number;
  subtotal: number;
  micState: 'idle' | 'listening' | 'processing';
  volumeLevel?: number;
  isTurnSlow?: boolean;
  lastLatencyMs?: number | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onCancelRecording?: () => void;
  onCloseBill: () => void;
  onReopenBill?: () => void;
  onUndoLastItem?: () => void;
  onStartNewBill: () => void;
  onSendTextPrompt: (text: string) => void;
  availableDevices?: MediaDeviceInfo[];
  selectedDeviceId?: string;
  onSelectDevice?: (deviceId: string) => void;
  isDbOffline?: boolean;
  shopPin?: string;
  onManualAddItem?: (itemName: string, quantityText: string) => Promise<boolean | void> | void;
  onOpenUnknownItemModal?: (initialName: string) => void;
}

export const BillingControls: React.FC<BillingControlsProps> = ({
  session,
  itemsCount,
  subtotal,
  micState,
  volumeLevel = 0,
  isTurnSlow = false,
  lastLatencyMs = null,
  onStartRecording,
  onStopRecording,
  onCancelRecording,
  onCloseBill,
  onReopenBill,
  onUndoLastItem,
  onStartNewBill,
  onSendTextPrompt,
  availableDevices = [],
  selectedDeviceId = '',
  onSelectDevice,
  isDbOffline = false,
  shopPin = '1234',
  onManualAddItem,
  onOpenUnknownItemModal,
}) => {
  const [typedText, setTypedText] = useState('');
  const [isMicSelectorOpen, setIsMicSelectorOpen] = useState(false);
  const [showHoldHint, setShowHoldHint] = useState(false);

  // Pointer-based hold-to-talk state (refs so re-renders never drop the gesture)
  const activePointerIdRef = useRef<number | null>(null);
  const pressStartedAtRef = useRef<number>(0);
  const holdHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
  }, []);

  const cancelOrStop = () => {
    if (onCancelRecording) onCancelRecording();
    else onStopRecording();
  };

  const endPress = (reason: 'release' | 'cancel') => {
    if (activePointerIdRef.current === null) return;
    activePointerIdRef.current = null;
    if (reason === 'cancel') {
      cancelOrStop();
      return;
    }
    const heldMs = Date.now() - pressStartedAtRef.current;
    if (heldMs < MIN_HOLD_MS) {
      // Accidental tap: discard instead of sending a near-empty voice turn
      cancelOrStop();
      setShowHoldHint(true);
      if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
      holdHintTimerRef.current = setTimeout(() => setShowHoldHint(false), 2500);
      return;
    }
    onStopRecording();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isDbOffline) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerIdRef.current !== null) return; // ignore second finger
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    activePointerIdRef.current = e.pointerId;
    pressStartedAtRef.current = Date.now();
    setShowHoldHint(false);
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(15); } catch {}
    }
    onStartRecording();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== activePointerIdRef.current) return;
    endPress('release');
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== activePointerIdRef.current) return;
    endPress('cancel');
  };

  const handleLostPointerCapture = (e: React.PointerEvent<HTMLButtonElement>) => {
    // Fires after pointerup too; endPress is a no-op if already ended
    if (e.pointerId !== activePointerIdRef.current) return;
    endPress('release');
  };

  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = typedText.trim();
    if (clean) {
      onSendTextPrompt(clean);
      setTypedText('');
    }
  };

  const isClosed = session?.status === 'closed' || session?.status === 'finalized';

  return (
    <div className="space-y-4">
      {/* 1. Subtotal Display Card (Billboard Display) */}
      <div className={`rounded-3xl border p-5 sm:p-6 shadow-sm transition-all relative overflow-hidden ${
        isClosed
          ? 'bg-gradient-to-br from-emerald-900 to-slate-900 border-emerald-500/40 text-white shadow-emerald-950/20'
          : 'bg-white border-slate-200/90 text-slate-900'
      }`}>
        <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider mb-2">
          <span className={isClosed ? 'text-emerald-300' : 'text-slate-400'}>
            Total Payable / कुल देय
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold font-mono ${
            isClosed ? 'bg-emerald-800/80 text-emerald-200' : 'bg-slate-100 text-slate-600'
          }`}>
            {itemsCount} {itemsCount === 1 ? 'item' : 'items'}
          </span>
        </div>

        <div className="flex items-baseline gap-1">
          <span className={`text-2xl sm:text-3xl font-bold font-mono ${
            isClosed ? 'text-emerald-300' : 'text-slate-400'
          }`}>
            ₹
          </span>
          <span className={`text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight font-mono font-tabular ${
            isClosed ? 'text-white' : 'text-slate-900'
          }`}>
            {subtotal.toFixed(2)}
          </span>
        </div>

        {isClosed ? (
          <div className="mt-3 text-xs font-bold px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-200 border border-emerald-500/30 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Bill Closed · Ready for QR / Cash Payment</span>
          </div>
        ) : (
          <div className="mt-3 flex items-center justify-between text-[11px] text-slate-400 font-medium">
            <span>Customer Token #{session?.customerNumber || 1}</span>
            <span>Live updating</span>
          </div>
        )}
      </div>

      {/* 2. The Big Ergonomic Hold-to-Talk Mic Button */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-5 shadow-sm text-center relative overflow-hidden">
        {/* Shimmer line when processing */}
        {micState === 'processing' && (
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-transparent via-amber-500 to-transparent animate-laser-shimmer" />
        )}

        {/* Network delay indicator (> 2 seconds turn budget) */}
        {isTurnSlow && micState === 'processing' && (
          <div className="mb-3 p-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center justify-center gap-2 animate-pulse">
            <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>Slow Network: Taking longer than expected... / थोड़ा समय लग रहा है...</span>
          </div>
        )}

        <div className="flex items-center justify-between mb-3 px-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Voice Mic / बोलकर जोड़ें
          </span>
          <div className="flex items-center gap-1.5 text-xs font-mono">
            {micState === 'listening' ? (
              <span className="flex items-center gap-1 text-rose-600 font-bold animate-pulse">
                <span className="w-2 h-2 rounded-full bg-rose-600" />
                LIVE REC {volumeLevel > 0 ? `· ${volumeLevel}%` : ''}
              </span>
            ) : micState === 'processing' ? (
              <span className="text-amber-600 font-semibold">
                {isTurnSlow ? 'Awaiting cloud...' : 'Analyzing...'}
              </span>
            ) : (
              <span className="text-slate-400">
                {lastLatencyMs ? `${lastLatencyMs}ms · Ready` : 'Idle / Ready'}
              </span>
            )}
          </div>
        </div>

        {/* Primary Tactile Button */}
        <div className="relative flex justify-center items-center">
          {/* Reactive Outer Glow Rings */}
          {micState === 'listening' && (
            <>
              <span className="absolute w-28 h-28 rounded-full bg-rose-500/20 animate-ring-wave pointer-events-none" />
              <span
                className="absolute w-24 h-24 rounded-full bg-rose-500/30 transition-transform duration-75 pointer-events-none"
                style={{ transform: `scale(${1 + (volumeLevel / 100) * 0.4})` }}
              />
            </>
          )}

          <button
            type="button"
            disabled={isDbOffline}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onLostPointerCapture={handleLostPointerCapture}
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            style={{
              touchAction: 'none',
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              userSelect: 'none',
              WebkitTapHighlightColor: 'transparent',
            }}
            className={`w-full relative py-7 px-5 rounded-2xl font-bold flex flex-col items-center justify-center gap-3 transition-all duration-150 select-none ${
              isDbOffline
                ? 'bg-slate-200 text-slate-500 cursor-not-allowed border border-slate-300'
                : micState === 'listening'
                ? 'bg-rose-600 text-white shadow-xl shadow-rose-600/30 scale-[0.98] cursor-pointer'
                : micState === 'processing'
                ? 'bg-amber-600 text-white shadow-md shadow-amber-600/20 cursor-pointer'
                : 'bg-slate-900 hover:bg-slate-800 text-white shadow-md hover:shadow-lg active:scale-[0.98] cursor-pointer'
            }`}
          >
            {/* Mic Glyph Container with separate, decorative processing background */}
            <div className="relative flex items-center justify-center">
              {/* Decorative processing-only background pulse (aria-hidden, pointer-events-none) */}
              {micState === 'processing' && !isDbOffline && (
                <div
                  aria-hidden="true"
                  className="absolute -inset-2.5 rounded-3xl bg-amber-400/40 blur-xs animate-processing-pulse pointer-events-none"
                />
              )}

              {/* Mic Icon Wrapper - remains static in all states */}
              <div
                className={`w-16 h-16 rounded-2xl flex items-center justify-center transition-all duration-200 relative z-10 ${
                  isDbOffline
                    ? 'bg-slate-100 text-slate-400'
                    : micState === 'listening'
                    ? 'bg-white text-rose-600 shadow-inner'
                    : micState === 'processing'
                    ? 'bg-white text-amber-600 shadow-inner'
                    : 'bg-white/10 text-amber-400 group-hover:scale-105'
                }`}
              >
                {isDbOffline ? (
                  <AlertTriangle className="w-8 h-8 stroke-[2.25] text-amber-600" />
                ) : (
                  <Mic className="w-8 h-8 stroke-[2.25]" />
                )}
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-lg sm:text-xl font-black tracking-tight block">
                {isDbOffline
                  ? 'DATABASE OFFLINE'
                  : micState === 'listening'
                  ? 'LISTENING... RELEASE TO SEND'
                  : micState === 'processing'
                  ? 'GEMINI LIVE DECODING...'
                  : 'HOLD TO TALK / बोलें'}
              </span>
              <span className="text-xs text-slate-300 font-medium block">
                {isDbOffline
                  ? 'Resume Supabase project to enable voice billing'
                  : micState === 'listening'
                  ? 'Speak grocery items in Hindi/Hinglish'
                  : showHoldHint
                  ? 'Keep holding while you speak / दबाकर रखें'
                  : 'Press and hold button or hold Spacebar'}
              </span>
            </div>
          </button>
        </div>

        {/* Spacebar key shortcut helper */}
        <div className="mt-3.5 flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <kbd className="px-2.5 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-slate-700 font-mono font-bold text-[11px] shadow-2xs">
            Spacebar
          </kbd>
          <span className="font-medium">Hold to speak from counter</span>
        </div>

        {/* Microphone Device Status & Switcher */}
        {(() => {
          const activeDevice = availableDevices.find((d) => d.deviceId === selectedDeviceId) || availableDevices[0];
          const activeFormatted = activeDevice ? formatMicrophoneLabel(activeDevice) : null;
          return (
            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs px-1">
              <div className="flex items-center gap-1.5 text-slate-500 overflow-hidden pr-2 min-w-0">
                <Radio className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span
                  className="text-[11px] font-medium text-slate-600 truncate"
                  title={activeFormatted?.secondaryLabel || activeDevice?.label || 'System Default'}
                >
                  Mic: {activeFormatted?.displayLabel || 'System Default'}
                </span>
              </div>

              {availableDevices.length > 0 && onSelectDevice && (
                <button
                  type="button"
                  onClick={() => setIsMicSelectorOpen(!isMicSelectorOpen)}
                  className="text-[11px] font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200/60 px-2.5 py-1 rounded-lg transition-colors shrink-0 flex items-center gap-1 cursor-pointer"
                >
                  <span>Switch</span>
                  <ChevronDown className={`w-3 h-3 transition-transform ${isMicSelectorOpen ? 'rotate-180' : ''}`} />
                </button>
              )}
            </div>
          );
        })()}

        {/* Microphone Selection Popover Panel */}
        {isMicSelectorOpen && availableDevices.length > 0 && (
          <div className="mt-3 p-3 bg-slate-50 border border-slate-200 rounded-2xl text-left space-y-2.5 animate-in fade-in zoom-in-95 duration-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Select Microphone / माइक्रोफ़ोन
              </span>
              <button
                type="button"
                onClick={() => setIsMicSelectorOpen(false)}
                className="text-[10px] text-slate-500 hover:text-slate-700 font-semibold px-2 py-0.5 rounded bg-slate-200 hover:bg-slate-300 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
              {availableDevices.map((dev, idx) => {
                const formatted = formatMicrophoneLabel(dev, idx);
                const isSelected = dev.deviceId === selectedDeviceId || (!selectedDeviceId && dev.deviceId === 'default');
                return (
                  <button
                    key={dev.deviceId || dev.label || idx}
                    type="button"
                    onClick={() => {
                      if (onSelectDevice) onSelectDevice(dev.deviceId);
                    }}
                    className={`w-full text-left p-2 rounded-xl text-xs font-medium flex items-center justify-between transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-slate-950 font-bold shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200/80'
                    }`}
                    title={formatted.secondaryLabel || dev.label}
                  >
                    <div className="truncate pr-2">
                      <span className="block truncate">{formatted.displayLabel}</span>
                      {formatted.secondaryLabel && (
                        <span className={`block text-[10px] truncate ${isSelected ? 'text-slate-900/80 font-normal' : 'text-slate-400'}`}>
                          {formatted.secondaryLabel}
                        </span>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>

            {/* Live Volume Feedback in Selector */}
            <div className="pt-2 border-t border-slate-200 flex items-center gap-2 text-[11px] text-slate-500">
              <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <div className="flex-1 bg-slate-200 h-2 rounded-full overflow-hidden">
                <div
                  className="bg-emerald-500 h-full transition-all duration-75"
                  style={{ width: `${Math.min(100, (volumeLevel || 0) * 1.5)}%` }}
                />
              </div>
              <span className="font-mono text-[10px] w-8 text-right font-medium">{volumeLevel || 0}%</span>
            </div>
          </div>
        )}
      </div>

      {/* 3. Primary Bill Actions Grid */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          {/* Finalize Bill / Reopen Bill button */}
          {!isClosed ? (
            <button
              type="button"
              onClick={onCloseBill}
              disabled={itemsCount === 0 || isDbOffline}
              className="py-3 px-3 rounded-2xl font-bold text-xs sm:text-sm bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-sm disabled:opacity-40 disabled:cursor-not-allowed"
              title="Finalize current bill [Shortcut: T]"
            >
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Finalize Bill</span>
              <kbd className="hidden sm:inline px-1 py-0.2 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                T
              </kbd>
            </button>
          ) : (
            <button
              type="button"
              onClick={onReopenBill}
              disabled={isDbOffline}
              className="py-3 px-3 rounded-2xl font-bold text-xs sm:text-sm bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-sm disabled:opacity-40"
              title="Reopen finalized bill"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>Reopen Bill</span>
            </button>
          )}

          {/* Start New Bill button */}
          <button
            type="button"
            onClick={onStartNewBill}
            className="py-3 px-3 rounded-2xl font-bold text-xs sm:text-sm bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-sm shadow-amber-500/20"
            title="Start next customer bill token [Shortcut: N]"
          >
            <PlusCircle className="w-4 h-4 shrink-0" />
            <span>+ Naya Bill</span>
            <kbd className="hidden sm:inline px-1.5 py-0.2 rounded bg-amber-600/70 text-amber-950 text-[10px] font-mono font-bold">
              N
            </kbd>
          </button>
        </div>

        {/* Undo / Remove Last Row button */}
        {itemsCount > 0 && !isClosed && onUndoLastItem && (
          <button
            type="button"
            onClick={onUndoLastItem}
            className="w-full py-2 px-3 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200/80 flex items-center justify-center gap-1.5 transition-colors active:scale-95"
            title="Remove last item row"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo Last Row / पिछला सामान हटाएं</span>
          </button>
        )}
      </div>

      {/* 4. Manual Item Autocomplete & Add (Stage 12) */}
      {onManualAddItem && (
        <ManualItemAdd
          shopPin={shopPin}
          onAddItem={onManualAddItem}
          onOpenUnknownItemModal={onOpenUnknownItemModal}
          disabled={isClosed || isDbOffline}
        />
      )}

      {/* 5. Gemini Live Free-form Prompt Fallback */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-sm space-y-2 scroll-mb-16">
        <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-amber-500" />
          <span>Gemini Prompt Fallback / बोलें या टाइप करें</span>
        </div>
        <form onSubmit={handleTextSubmit} className="flex gap-2">
          <input
            type="text"
            value={typedText}
            onChange={(e) => setTypedText(e.target.value)}
            onFocus={(e) => {
              // Ensure comfortable visibility when mobile virtual keyboard slides open
              setTimeout(() => {
                e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
              }, 250);
            }}
            placeholder="Type speech e.g. 'chini aadha kilo'..."
            className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500 font-mono transition-all"
          />
          <button
            type="submit"
            disabled={!typedText.trim()}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-30 disabled:cursor-not-allowed transition-all flex items-center justify-center active:scale-95 shadow-xs shrink-0"
            title="Send text to Gemini Live"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
};
