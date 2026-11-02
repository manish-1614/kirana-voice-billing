import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Plus, Check, Loader2, X, AlertCircle, ShoppingBag } from 'lucide-react';
import { CatalogSuggestion } from '@/app/api/catalog/suggestions/route';

interface ManualItemAddProps {
  shopPin: string;
  onAddItem: (itemName: string, quantityText: string) => Promise<boolean | void> | void;
  onOpenUnknownItemModal?: (initialName: string) => void;
  disabled?: boolean;
}

export const ManualItemAdd: React.FC<ManualItemAddProps> = ({
  shopPin,
  onAddItem,
  onOpenUnknownItemModal,
  disabled = false,
}) => {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  // Selected item state
  const [selectedItem, setSelectedItem] = useState<CatalogSuggestion | null>(null);
  const [quantityText, setQuantityText] = useState('1');
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Refs for debouncing and stale response cancellation
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const latestRequestIdRef = useRef<number>(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const quantityInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Fetch suggestions with exact 300ms debounce
  const fetchSuggestions = useCallback(
    (searchQuery: string) => {
      const clean = searchQuery.trim();
      if (!clean) {
        setSuggestions([]);
        setIsLoading(false);
        setHasSearched(false);
        setFetchError(null);
        setIsOpen(false);
        return;
      }

      setIsLoading(true);
      setFetchError(null);
      const requestId = ++latestRequestIdRef.current;

      fetch(`/api/catalog/suggestions?q=${encodeURIComponent(clean)}`, {
        headers: { 'x-shop-pin': shopPin },
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP error ${res.status}`);
          return res.json();
        })
        .then((data) => {
          // Ignore stale responses from earlier queries
          if (requestId === latestRequestIdRef.current) {
            setSuggestions(data.suggestions || []);
            setHasSearched(true);
            setIsLoading(false);
            setIsOpen(true);
            setHighlightedIndex(-1);
          }
        })
        .catch((err) => {
          if (requestId === latestRequestIdRef.current) {
            setFetchError('Could not load suggestions');
            setIsLoading(false);
          }
        });
    },
    [shopPin]
  );

  const handleQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    setSelectedItem(null);
    setQuantityError(null);

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    if (!val.trim()) {
      setSuggestions([]);
      setIsOpen(false);
      setIsLoading(false);
      return;
    }

    // Exact 300 ms debounce per Stage 12 requirements
    debounceTimerRef.current = setTimeout(() => {
      fetchSuggestions(val);
    }, 300);
  };

  // Keyboard navigation for suggestions
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || suggestions.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
        handleSelectItem(suggestions[highlightedIndex]);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    }
  };

  const handleSelectItem = (item: CatalogSuggestion) => {
    setSelectedItem(item);
    setQuery(item.canonical_name);
    setIsOpen(false);
    setSuggestions([]);
    setQuantityError(null);
    // Suggest default quantity based on unit
    const defaultQty = item.unit_type === 'piece' || item.unit_type === 'packet' ? '1 packet' : '1 kilo';
    setQuantityText(defaultQty);

    // Focus quantity input
    setTimeout(() => {
      quantityInputRef.current?.focus();
      quantityInputRef.current?.select();
    }, 50);
  };

  const handleClearSelection = () => {
    setSelectedItem(null);
    setQuery('');
    setSuggestions([]);
    setIsOpen(false);
    setQuantityError(null);
    inputRef.current?.focus();
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem) return;

    const cleanQty = quantityText.trim();
    if (!cleanQty) {
      setQuantityError('Please enter a quantity (e.g. "1 kilo", "2 packet")');
      return;
    }

    setIsSubmitting(true);
    setQuantityError(null);

    try {
      await onAddItem(selectedItem.canonical_name, cleanQty);
      // Reset form on success
      handleClearSelection();
    } catch (err: any) {
      setQuantityError(err.message || 'Failed to add line item');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  return (
    <div ref={containerRef} className="bg-white rounded-2xl border border-slate-200/90 p-3.5 shadow-sm space-y-3">
      <div className="flex items-center justify-between text-xs font-bold text-slate-700 tracking-wide uppercase">
        <div className="flex items-center gap-1.5">
          <ShoppingBag className="w-3.5 h-3.5 text-amber-600" />
          <span>Manual Item Lookup / सामान खोजें</span>
        </div>
        <span className="text-[10px] font-normal text-slate-400 lowercase">300ms autocomplete</span>
      </div>

      {/* Item Search Input */}
      <div className="relative">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={handleQueryChange}
            onKeyDown={handleKeyDown}
            onFocus={() => {
              if (suggestions.length > 0) setIsOpen(true);
            }}
            disabled={disabled}
            placeholder="Search catalog item (e.g. 'chini', 'atta', 'maggi')..."
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500 transition-all disabled:opacity-50"
            autoComplete="off"
            role="combobox"
            aria-expanded={isOpen}
            aria-autocomplete="list"
          />
          {isLoading && (
            <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin absolute right-3 pointer-events-none" />
          )}
          {query && !isLoading && (
            <button
              type="button"
              onClick={handleClearSelection}
              className="absolute right-2.5 p-0.5 text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-200"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Suggestion Dropdown */}
        {isOpen && (
          <div
            role="listbox"
            className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg z-30 max-h-56 overflow-y-auto divide-y divide-slate-100"
          >
            {suggestions.length === 0 ? (
              <div className="p-3 text-center text-xs text-slate-400">
                {fetchError ? (
                  <span className="text-red-500">{fetchError}</span>
                ) : hasSearched ? (
                  <div className="space-y-2 py-1">
                    <div>No items found matching &quot;{query}&quot;</div>
                    {onOpenUnknownItemModal && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          onOpenUnknownItemModal(query);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs rounded-xl shadow-xs transition-all active:scale-95"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add &quot;{query}&quot; to Catalog & Bill</span>
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            ) : (
              suggestions.map((item, idx) => {
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isHighlighted}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectItem(item)}
                    className={`w-full text-left px-3 py-2.5 text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isHighlighted ? 'bg-amber-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="truncate pr-2">
                      <span className="font-semibold block truncate">{item.canonical_name}</span>
                      {item.matched_alias && (
                        <span className="text-[10px] text-slate-400 block truncate">
                          Matched: &quot;{item.matched_alias}&quot;
                        </span>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className="font-mono font-bold text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded text-[11px]">
                        ₹{item.current_price.toFixed(2)} / {item.unit_type}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Selected Item & Quantity Input Form */}
      {selectedItem && (
        <form onSubmit={handleAddSubmit} className="pt-2 border-t border-slate-100 space-y-2 animate-in fade-in duration-100">
          <div className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded-xl border border-slate-200/80">
            <div className="truncate pr-2">
              <span className="font-bold text-slate-800">{selectedItem.canonical_name}</span>
              <span className="text-slate-400 text-[11px] ml-1.5 font-mono">
                (₹{selectedItem.current_price.toFixed(2)}/{selectedItem.unit_type})
              </span>
            </div>
            <button
              type="button"
              onClick={handleClearSelection}
              className="text-[10px] text-slate-500 hover:text-slate-800 font-semibold px-1.5 py-0.5 rounded bg-slate-200"
            >
              Change
            </button>
          </div>

          <div className="flex gap-2">
            <div className="flex-1">
              <input
                ref={quantityInputRef}
                type="text"
                value={quantityText}
                onChange={(e) => setQuantityText(e.target.value)}
                placeholder={`e.g. 1 ${selectedItem.unit_type}, 500g, 1 paav...`}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500 font-mono transition-all"
              />
            </div>
            <button
              type="submit"
              disabled={isSubmitting || disabled || !quantityText.trim()}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Add</span>
            </button>
          </div>

          {quantityError && (
            <div className="flex items-center gap-1.5 text-xs text-red-600 bg-red-50 p-2 rounded-xl border border-red-200">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{quantityError}</span>
            </div>
          )}
        </form>
      )}
    </div>
  );
};
