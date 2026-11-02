import React, { useState, useEffect } from 'react';
import { X, Clock, Search, RotateCcw, Filter, User, Calendar, CheckCircle2, ChevronRight, Lock } from 'lucide-react';

export interface SessionRecord {
  id: string;
  customer_number: number;
  session_date: string;
  status: 'open' | 'closed' | 'resumed' | 'finalized';
  customer_name?: string | null;
  subtotal: number;
  created_at: string;
  closed_at?: string | null;
}

interface RecentBillsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  pin: string;
  activeSessionId?: string;
  onSelectSession: (sessionId: string) => void;
  onReopenSession?: (sessionId: string, tokenNumber: number) => void;
}

export const RecentBillsDrawer: React.FC<RecentBillsDrawerProps> = ({
  isOpen,
  onClose,
  pin,
  activeSessionId,
  onSelectSession,
  onReopenSession,
}) => {
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resumed' | 'finalized'>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  const fetchSessions = async (cursor?: string | null, isNewSearch = false) => {
    if (!isOpen) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (dateFilter) params.set('date', dateFilter);
      if (cursor) params.set('cursor', cursor);
      params.set('limit', '15');

      const res = await fetch(`/api/sessions?${params.toString()}`, {
        headers: { 'x-shop-pin': pin },
      });

      if (!res.ok) {
        throw new Error('Failed to load sessions');
      }

      const data = await res.json();
      if (isNewSearch || !cursor) {
        setSessions(data.sessions || []);
      } else {
        setSessions((prev) => [...prev, ...(data.sessions || [])]);
      }
      setNextCursor(data.nextCursor || null);
      setHasMore(Boolean(data.hasMore));
    } catch (err) {
      console.error('[RecentBillsDrawer] Error fetching sessions:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchSessions(null, true);
    }
  }, [isOpen, search, statusFilter, dateFilter]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity"
      />

      {/* Slide-over panel */}
      <div className="absolute inset-y-0 right-0 max-w-full flex pl-6 sm:pl-10">
        <div className="w-screen max-w-md bg-white border-l border-slate-200 shadow-2xl flex flex-col">
          {/* Header */}
          <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div className="flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-600" />
              <div>
                <h3 className="text-base font-bold text-slate-900 tracking-tight">
                  Bill History & Tokens
                </h3>
                <p className="text-xs text-slate-500">All dates · Customer search</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowFilters(!showFilters)}
                className={`p-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                  showFilters || statusFilter !== 'all' || dateFilter
                    ? 'bg-amber-100 border-amber-300 text-amber-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
                title="Toggle filters"
              >
                <Filter className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Filters</span>
              </button>
              <button
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Search Bar */}
          <div className="p-3 bg-white border-b border-slate-100 space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by customer name..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Collapsible Filter Row */}
            {showFilters && (
              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  {(['all', 'open', 'resumed', 'finalized'] as const).map((st) => (
                    <button
                      key={st}
                      onClick={() => setStatusFilter(st)}
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-md capitalize transition-all ${
                        statusFilter === st
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1 ml-auto">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    className="text-xs bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 text-slate-700"
                  />
                  {dateFilter && (
                    <button
                      onClick={() => setDateFilter('')}
                      className="text-[10px] text-slate-400 hover:text-slate-600"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Sessions List */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
            {loading && sessions.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">Loading bills...</div>
            ) : sessions.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                No bills found matching query.
              </div>
            ) : (
              sessions.map((sess) => {
                const isActive = sess.id === activeSessionId;
                const isFinalized = sess.status === 'finalized' || sess.status === 'closed';

                return (
                  <div
                    key={sess.id}
                    className={`w-full p-3.5 rounded-xl border transition-all flex flex-col gap-2 ${
                      isActive
                        ? 'bg-amber-50/90 border-amber-400 shadow-xs ring-2 ring-amber-400/20'
                        : isFinalized
                        ? 'bg-slate-50 border-slate-200'
                        : 'bg-white hover:bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base font-black text-slate-900 font-mono">
                          Token #{sess.customer_number}
                        </span>
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                            sess.status === 'open'
                              ? 'bg-emerald-100 text-emerald-800'
                              : sess.status === 'resumed'
                              ? 'bg-blue-100 text-blue-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {isFinalized ? 'Finalized' : sess.status}
                        </span>
                        {isActive && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-amber-500 text-slate-950">
                            Active
                          </span>
                        )}
                      </div>

                      <span className="text-lg font-black text-slate-900 font-mono">
                        ₹{(sess.subtotal || 0).toFixed(2)}
                      </span>
                    </div>

                    {/* Customer & Date line */}
                    <div className="flex items-center justify-between text-xs text-slate-500 pt-0.5">
                      <div className="flex items-center gap-1.5 truncate max-w-[200px]">
                        <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate font-medium text-slate-700">
                          {sess.customer_name || 'No customer name'}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {sess.session_date}
                      </span>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-200/60 mt-0.5">
                      {isFinalized && onReopenSession && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onReopenSession(sess.id, sess.customer_number);
                            onClose();
                          }}
                          className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg flex items-center gap-1 transition-all"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reopen</span>
                        </button>
                      )}

                      <button
                        onClick={() => {
                          onSelectSession(sess.id);
                          onClose();
                        }}
                        className="px-3 py-1 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center gap-1 transition-all"
                      >
                        {isFinalized ? (
                          <>
                            <Lock className="w-3 h-3 text-slate-400" />
                            <span>View Read-Only</span>
                          </>
                        ) : (
                          <>
                            <span>Open Bill</span>
                            <ChevronRight className="w-3 h-3 text-slate-400" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            {hasMore && (
              <div className="pt-2 text-center">
                <button
                  onClick={() => fetchSessions(nextCursor)}
                  disabled={loading}
                  className="w-full py-2 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-all disabled:opacity-50"
                >
                  {loading ? 'Loading more...' : 'Load older bills'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
