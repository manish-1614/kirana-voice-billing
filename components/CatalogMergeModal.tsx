import React, { useState, useEffect } from 'react';
import { X, GitMerge, AlertTriangle, Check, Search, ArrowRight, ShieldCheck } from 'lucide-react';
import { CatalogSuggestion } from '@/app/api/catalog/suggestions/route';

interface CatalogMergeModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId?: string;
  pin: string;
  onSuccess?: (result: any) => void;
}

export const CatalogMergeModal: React.FC<CatalogMergeModalProps> = ({
  isOpen,
  onClose,
  sessionId,
  pin,
  onSuccess,
}) => {
  const [sourceQuery, setSourceQuery] = useState('');
  const [sourceResults, setSourceResults] = useState<CatalogSuggestion[]>([]);
  const [selectedSource, setSelectedSource] = useState<CatalogSuggestion | null>(null);

  const [targetQuery, setTargetQuery] = useState('');
  const [targetResults, setTargetResults] = useState<CatalogSuggestion[]>([]);
  const [selectedTarget, setSelectedTarget] = useState<CatalogSuggestion | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Search source suggestions
  useEffect(() => {
    if (!sourceQuery.trim() || selectedSource) {
      setSourceResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/catalog/suggestions?q=${encodeURIComponent(sourceQuery.trim())}`, {
          headers: { 'x-shop-pin': pin },
        });
        if (res.ok) {
          const data = await res.json();
          setSourceResults(data.suggestions || []);
        }
      } catch (err) {
        console.error('Failed to search source items', err);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [sourceQuery, selectedSource, pin]);

  // Search target suggestions
  useEffect(() => {
    if (!targetQuery.trim() || selectedTarget) {
      setTargetResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/catalog/suggestions?q=${encodeURIComponent(targetQuery.trim())}`, {
          headers: { 'x-shop-pin': pin },
        });
        if (res.ok) {
          const data = await res.json();
          setTargetResults(data.suggestions || []);
        }
      } catch (err) {
        console.error('Failed to search target items', err);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [targetQuery, selectedTarget, pin]);

  // Reset state when opening
  useEffect(() => {
    if (isOpen) {
      setSourceQuery('');
      setSelectedSource(null);
      setSourceResults([]);
      setTargetQuery('');
      setSelectedTarget(null);
      setTargetResults([]);
      setError(null);
      setSuccessMessage(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isModeIncompatible = selectedSource && selectedTarget && (
    (selectedSource.unit_type === 'kg') !== (selectedTarget.unit_type === 'kg')
  );

  const isSelfMerge = selectedSource && selectedTarget && selectedSource.id === selectedTarget.id;

  const handleMergeSubmit = async () => {
    if (!selectedSource || !selectedTarget) {
      setError('Please select both the duplicate item and the survivor item.');
      return;
    }
    if (isSelfMerge) {
      setError('Cannot merge an item into itself.');
      return;
    }
    if (isModeIncompatible) {
      setError('Cannot merge items with different selling modes (e.g. loose weight vs fixed packet).');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/catalog/merge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-shop-pin': pin,
        },
        body: JSON.stringify({
          sourceId: selectedSource.id,
          targetId: selectedTarget.id,
          sessionId,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to merge catalog items');
      }

      setSuccessMessage(data.message || 'Items merged successfully!');
      if (onSuccess) {
        onSuccess(data);
      }
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err: any) {
      setError(err.message || 'An error occurred during merge.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="relative w-full max-w-lg bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl p-6 text-zinc-100 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-zinc-800">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <GitMerge className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-semibold text-lg text-white">Merge Catalog Items</h2>
              <p className="text-xs text-zinc-400">Combine duplicate SKUs safely with automatic alias redirection</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <div className="mt-4 space-y-4">
          {error && (
            <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-xl text-red-200 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 rounded-xl text-emerald-200 text-xs flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* 1. Source (Duplicate to Archive) */}
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              1. Duplicate Item (will be archived)
            </label>
            {selectedSource ? (
              <div className="flex items-center justify-between p-3 bg-zinc-800/80 border border-zinc-700 rounded-xl">
                <div>
                  <div className="font-medium text-sm text-zinc-100">{selectedSource.canonical_name}</div>
                  <div className="text-xs text-zinc-400">
                    ₹{selectedSource.current_price} / {selectedSource.unit_type}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedSource(null); setSourceQuery(''); }}
                  className="text-xs text-amber-400 hover:underline"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-3 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Search duplicate SKU name..."
                  value={sourceQuery}
                  onChange={(e) => setSourceQuery(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-xl pl-9 pr-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-amber-500"
                />
                {sourceResults.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-zinc-800 border border-zinc-700 rounded-xl shadow-lg z-20 max-h-40 overflow-y-auto">
                    {sourceResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => { setSelectedSource(item); setSourceResults([]); }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-zinc-700 border-b border-zinc-700/50 last:border-b-0 flex justify-between"
                      >
                        <span className="font-medium text-zinc-200">{item.canonical_name}</span>
                        <span className="text-zinc-400">₹{item.current_price}/{item.unit_type}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Merge Arrow visual */}
          <div className="flex justify-center -my-1">
            <div className="p-1 rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700">
              <ArrowRight className="w-4 h-4" />
            </div>
          </div>

          {/* 2. Target (Canonical Survivor) */}
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              2. Target Survivor SKU (stays active)
            </label>
            {selectedTarget ? (
              <div className="flex items-center justify-between p-3 bg-zinc-800/80 border border-zinc-700 rounded-xl">
                <div>
                  <div className="font-medium text-sm text-emerald-400">{selectedTarget.canonical_name}</div>
                  <div className="text-xs text-zinc-400">
                    ₹{selectedTarget.current_price} / {selectedTarget.unit_type}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedTarget(null); setTargetQuery(''); }}
                  className="text-xs text-emerald-400 hover:underline"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-3 text-zinc-500" />
                <input
                  type="text"
                  placeholder="Search target canonical SKU name..."
                  value={targetQuery}
                  onChange={(e) => setTargetQuery(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-xl pl-9 pr-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
                />
                {targetResults.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 bg-zinc-800 border border-zinc-700 rounded-xl shadow-lg z-20 max-h-40 overflow-y-auto">
                    {targetResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => { setSelectedTarget(item); setTargetResults([]); }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-zinc-700 border-b border-zinc-700/50 last:border-b-0 flex justify-between"
                      >
                        <span className="font-medium text-zinc-200">{item.canonical_name}</span>
                        <span className="text-zinc-400">₹{item.current_price}/{item.unit_type}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Safety Guarantees Notice */}
          <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-xl space-y-1.5 text-[11px] text-zinc-400">
            <div className="flex items-center gap-1.5 text-zinc-300 font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Production Safety Contract</span>
            </div>
            <ul className="list-disc list-inside space-y-0.5 pl-1">
              <li>Duplicate SKU is marked archived, not deleted.</li>
              <li>Past finalized bills retain their original recorded item.</li>
              <li>Future voice additions will seamlessly resolve to the survivor SKU.</li>
              {sessionId && <li>Open bill rows using this SKU will update automatically.</li>}
            </ul>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t border-zinc-800">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl text-sm font-medium text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleMergeSubmit}
            disabled={!selectedSource || !selectedTarget || isSelfMerge || isModeIncompatible || isSubmitting}
            className="flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold bg-amber-600 hover:bg-amber-500 text-white disabled:opacity-40 disabled:cursor-not-allowed transition shadow-lg shadow-amber-900/30"
          >
            {isSubmitting ? (
              <span className="inline-block w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
            ) : (
              <GitMerge className="w-4 h-4" />
            )}
            <span>Confirm Merge</span>
          </button>
        </div>
      </div>
    </div>
  );
};
