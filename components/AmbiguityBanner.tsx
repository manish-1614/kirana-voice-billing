import React from 'react';
import { HelpCircle, AlertTriangle, AlertOctagon, X, Check } from 'lucide-react';

export interface CandidateItem {
  id: string;
  canonical_name: string;
  current_price: number;
  unit_type: string;
  similarity?: number;
}

export interface PendingConfirmationItem {
  pendingId: string;
  originalCallId?: string;
  utteranceQuery: string;
  itemName: string;
  quantityDisplay: string;
  candidates: CandidateItem[];
  selectedCandidateId?: string;
  error?: string;
  isConfirming?: boolean;
}

export interface AmbiguityState {
  type: 'ambiguous' | 'not_found' | 'unit_mismatch' | 'no_tool_call' | 'error';
  message: string;
  query?: string;
  spokenQuantity?: string;
  candidates?: CandidateItem[];
}

export interface AmbiguityBannerProps {
  // Pending items awaiting deliberate confirmation
  pendingItems?: PendingConfirmationItem[];
  onSelectCandidate?: (pendingId: string, candidateId: string) => void;
  onConfirmItem?: (pendingId: string, candidateId: string) => void;
  onDismissItem?: (pendingId: string) => void;

  // Informational alert banner (not_found, unit_mismatch, no_tool_call, error)
  alertState?: AmbiguityState | null;
  onDismissAlert?: () => void;
  onAddUnknownItem?: (query?: string) => void;

  // Backward compatibility
  state?: AmbiguityState | null;
  onSelectCandidateLegacy?: (candidateName: string) => void;
  onDismiss?: () => void;
}

export const AmbiguityBanner: React.FC<AmbiguityBannerProps> = ({
  pendingItems = [],
  onSelectCandidate,
  onConfirmItem,
  onDismissItem,
  alertState,
  onDismissAlert,
  onAddUnknownItem,
  state,
  onDismiss,
}) => {
  const activeAlert = alertState || (state && state.type !== 'ambiguous' ? state : null);
  const handleAlertDismiss = onDismissAlert || onDismiss;

  const hasPending = pendingItems.length > 0;
  const hasAlert = Boolean(activeAlert);

  if (!hasPending && !hasAlert) return null;

  return (
    <div className="space-y-3">
      {/* 1. Pending Confirmations List */}
      {pendingItems.map((pending, itemIdx) => {
        const hasSelected = Boolean(pending.selectedCandidateId);
        return (
          <div
            key={pending.pendingId}
            className="rounded-3xl p-5 border border-amber-300/90 bg-gradient-to-r from-amber-50 to-orange-50/60 text-amber-950 shadow-md animate-in fade-in slide-in-from-top-2 duration-200"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <div className="p-2.5 rounded-2xl shrink-0 mt-0.5 shadow-xs bg-amber-200/90 text-amber-900 border border-amber-300">
                  <HelpCircle className="w-5 h-5 stroke-[2.25]" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm sm:text-base font-black tracking-tight text-amber-950">
                      Clarify Item: &ldquo;{pending.utteranceQuery}&rdquo; ({pending.quantityDisplay})
                    </h4>
                    <span className="text-xs px-2 py-0.5 rounded-md bg-amber-200/80 font-bold text-amber-900">
                      Pending #{itemIdx + 1}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-black/75 mt-1 font-medium leading-relaxed">
                    Select the exact item variant below and click &ldquo;Confirm & Add&rdquo; to add it to the bill.
                  </p>

                  {/* Candidates */}
                  {pending.candidates && pending.candidates.length > 0 && (
                    <div className="mt-3.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-black/60">
                        <span>Press [1-{Math.min(9, pending.candidates.length)}] or click to choose:</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {pending.candidates.map((cand, idx) => {
                          const isSelected = pending.selectedCandidateId === cand.id;
                          return (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => onSelectCandidate?.(pending.pendingId, cand.id)}
                              className={`group inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl border text-slate-900 shadow-xs transition-all active:scale-95 text-left ${
                                isSelected
                                  ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/30 font-bold'
                                  : 'bg-white hover:bg-amber-100/70 border-amber-300/90 hover:shadow-md'
                              }`}
                            >
                              <kbd
                                className={`w-5 h-5 rounded-md font-mono font-black text-xs flex items-center justify-center shadow-2xs transition-transform ${
                                  isSelected
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-amber-500 text-slate-950 group-hover:scale-105'
                                }`}
                              >
                                {isSelected ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : idx + 1}
                              </kbd>
                              <span className="text-xs sm:text-sm tracking-tight">
                                {cand.canonical_name}
                              </span>
                              <span
                                className={`text-xs font-mono font-bold pl-1 border-l ${
                                  isSelected
                                    ? 'text-emerald-900 border-emerald-300'
                                    : 'text-amber-900 border-amber-200'
                                }`}
                              >
                                ₹{cand.current_price}/{cand.unit_type}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Error display if confirmation failed */}
                  {pending.error && (
                    <div className="mt-2.5 flex items-center gap-1.5 text-xs font-bold text-rose-700 bg-rose-100/80 px-2.5 py-1.5 rounded-xl border border-rose-200">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{pending.error}</span>
                    </div>
                  )}

                  {/* Explicit Confirmation Action Bar */}
                  <div className="mt-4 pt-3 border-t border-amber-200/70 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-amber-900/80 font-medium">
                      {hasSelected
                        ? 'Ready to insert. Click Confirm & Add below.'
                        : 'Select an option above to enable confirmation.'}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onDismissItem?.(pending.pendingId)}
                        className="px-3 py-1.5 text-xs font-bold rounded-xl border border-amber-300/80 hover:bg-amber-200/60 text-amber-900 transition-colors"
                      >
                        Cancel
                      </button>

                      <button
                        type="button"
                        disabled={!hasSelected || pending.isConfirming}
                        onClick={() => {
                          if (pending.selectedCandidateId) {
                            onConfirmItem?.(pending.pendingId, pending.selectedCandidateId);
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold rounded-xl shadow-xs transition-all ${
                          hasSelected && !pending.isConfirming
                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-700/20 active:scale-95 cursor-pointer'
                            : 'bg-slate-200 text-slate-400 border border-slate-300 cursor-not-allowed opacity-60'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        <span>{pending.isConfirming ? 'Adding...' : 'Confirm & Add'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <button
                onClick={() => onDismissItem?.(pending.pendingId)}
                className="p-2 rounded-xl text-black/50 hover:text-black hover:bg-black/10 transition-colors shrink-0 active:scale-90"
                title="Dismiss warning [Esc]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })}

      {/* 2. Informational Alert Banner (for not_found, unit_mismatch, no_tool_call, error) */}
      {activeAlert && (
        <div
          className={`rounded-3xl p-5 border shadow-md transition-all animate-in fade-in slide-in-from-top-2 duration-200 ${
            activeAlert.type === 'unit_mismatch' || activeAlert.type === 'error'
              ? 'bg-gradient-to-r from-rose-50 to-pink-50/50 border-rose-300/80 text-rose-950 shadow-rose-500/5'
              : 'bg-gradient-to-r from-slate-100 to-zinc-100 border-slate-300 text-slate-900 shadow-slate-500/5'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <div
                className={`p-2.5 rounded-2xl shrink-0 mt-0.5 shadow-xs ${
                  activeAlert.type === 'unit_mismatch' || activeAlert.type === 'error'
                    ? 'bg-rose-200/80 text-rose-900 border border-rose-300'
                    : 'bg-slate-200 text-slate-800 border border-slate-300'
                }`}
              >
                {activeAlert.type === 'unit_mismatch' || activeAlert.type === 'error' ? (
                  <AlertTriangle className="w-5 h-5 stroke-[2.25]" />
                ) : (
                  <AlertOctagon className="w-5 h-5 stroke-[2.25]" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm sm:text-base font-black tracking-tight">
                    {activeAlert.type === 'unit_mismatch'
                      ? 'Unit Mismatch / माप में अंतर'
                      : activeAlert.type === 'no_tool_call'
                      ? 'No Item Recognized / आवाज़ समझ नहीं आई'
                      : activeAlert.type === 'error'
                      ? 'Billing Error / बिलिंग में त्रुटि'
                      : 'Unrecognized Item / सामान सूची में नहीं मिला'}
                  </h4>
                  {activeAlert.query && (
                    <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-lg bg-black/10 text-black/90">
                      &ldquo;{activeAlert.query}&rdquo;
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-black/75 mt-1 font-medium leading-relaxed">
                  {activeAlert.message}
                </p>

                {activeAlert.type === 'not_found' && onAddUnknownItem && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => onAddUnknownItem(activeAlert.query)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all active:scale-95"
                    >
                      <span>+ Register & Add &ldquo;{activeAlert.query || 'Item'}&rdquo; to Bill</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={() => handleAlertDismiss?.()}
              className="p-2 rounded-xl text-black/50 hover:text-black hover:bg-black/10 transition-colors shrink-0 active:scale-90"
              title="Dismiss warning [Esc]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
