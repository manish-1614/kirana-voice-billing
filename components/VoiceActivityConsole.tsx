import React from 'react';
import { Sparkles } from 'lucide-react';

export interface VoiceLogItem {
  id: string;
  timestamp: string;
  detectedText: string;
  tool: string;
  status: 'ok' | 'ambiguous' | 'not_found' | 'unit_mismatch' | 'error';
  details?: string;
}

interface VoiceActivityConsoleProps {
  micState: 'idle' | 'listening' | 'processing';
  interimTranscript: string;
  lastDetectedSpeech: string;
  lastAiThought: string;
  volumeLevel: number;
  history: VoiceLogItem[];
  isTurnSlow?: boolean;
  lastLatencyMs?: number | null;
}

/**
 * Ultra-thin telemetry and debug status bar pinned to the bottom edge.
 * Uses minimal vertical footprint (28-32px) so counter billing and fallback inputs remain unobstructed.
 */
export const VoiceActivityConsole: React.FC<VoiceActivityConsoleProps> = ({
  micState,
  interimTranscript,
  lastDetectedSpeech,
  lastAiThought,
  volumeLevel,
  history,
  isTurnSlow = false,
  lastLatencyMs = null,
}) => {
  const volPct = Math.min(100, Math.max(0, volumeLevel));
  const latestLog = history[0];

  return (
    <aside
      aria-label="Voice Activity & Debug Status Bar"
      className="fixed bottom-0 inset-x-0 z-30 h-7 sm:h-8 bg-slate-950/95 backdrop-blur-md border-t border-slate-800/80 text-slate-400 px-3 sm:px-4 flex items-center justify-between text-[11px] font-mono select-none"
    >
      {/* Left: Live Micro Indicator & Speech Feed */}
      <div className="flex items-center gap-2 min-w-0 flex-1">
        {micState === 'listening' ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500" />
            </span>
            <span className="text-rose-400 font-semibold shrink-0 text-[10px] sm:text-[11px] uppercase tracking-wider">
              Rec:
            </span>
            <span className="text-amber-300 font-bold truncate max-w-[220px] sm:max-w-md">
              {interimTranscript ? `“${interimTranscript}”` : `Listening live (${volPct}%)`}
            </span>
          </div>
        ) : micState === 'processing' ? (
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-3 h-3 text-amber-400 animate-spin shrink-0" />
            <span className="text-amber-400 font-semibold shrink-0 text-[10px] sm:text-[11px]">
              Gemini resolving...
            </span>
            {isTurnSlow && (
              <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-semibold text-[10px] animate-pulse">
                Slow net (&gt;2s)
              </span>
            )}
            {lastAiThought && !isTurnSlow && (
              <span className="text-slate-400 truncate max-w-[160px] sm:max-w-xs italic text-[10px]">
                {lastAiThought}
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
            <span className="text-slate-500 shrink-0 text-[10px]">Status:</span>
            {lastDetectedSpeech ? (
              <span className="text-slate-300 truncate max-w-[240px] sm:max-w-lg font-sans">
                “<span className="text-emerald-300 font-medium">{lastDetectedSpeech}</span>”
              </span>
            ) : (
              <span className="text-slate-500">Ready</span>
            )}
          </div>
        )}
      </div>

      {/* Right: Minimal Telemetry / Latency / Redacted Log Ticker */}
      <div className="flex items-center gap-2 shrink-0 text-[10px] text-slate-500 pl-2">
        {lastLatencyMs !== null && (
          <span className="text-slate-400 font-mono hidden sm:inline" title="Last turn turn-around latency">
            ⚡ {lastLatencyMs}ms
          </span>
        )}
        {latestLog ? (
          <div
            className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300 max-w-[140px] sm:max-w-[220px] truncate"
            title={`${latestLog.detectedText} [${latestLog.tool}] (${latestLog.timestamp})`}
          >
            <span className={latestLog.status === 'ok' ? 'text-emerald-400' : 'text-amber-400'}>
              {latestLog.status === 'ok' ? '✓' : '⚠'}
            </span>
            <span className="truncate text-slate-300 font-medium">
              {latestLog.detectedText || latestLog.tool}
            </span>
          </div>
        ) : (
          <span className="hidden sm:inline text-slate-600">Offline/Live</span>
        )}
      </div>
    </aside>
  );
};
