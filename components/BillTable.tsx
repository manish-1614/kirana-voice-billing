import React from 'react';
import { ShoppingCart, Pencil, Trash2, Tag, Sparkles, CornerDownRight, Mic, Lock } from 'lucide-react';

export interface BillItem {
  id: string;
  session_id: string;
  item_id: string;
  quantity: number;
  unit: string;
  spoken_quantity_label?: string;
  unit_price_used: number;
  is_price_override: boolean;
  line_total: number;
  created_at: string;
  items?: {
    id?: string;
    canonical_name: string;
    unit_type: string;
    current_price: number;
    variant_group_id?: string;
    variant_group_name?: string;
    available_variants?: Array<{
      id: string;
      canonical_name: string;
      unit_type: string;
      current_price: number;
      is_default?: boolean;
    }>;
  };
}

interface BillTableProps {
  items: BillItem[];
  onEditItem: (item: BillItem) => void;
  onDeleteItem: (id: string) => void;
  onQuickSimulate?: (phrase: string) => void;
  isClosed?: boolean;
}

export const BillTable: React.FC<BillTableProps> = ({
  items,
  onEditItem,
  onDeleteItem,
  onQuickSimulate,
  isClosed = false,
}) => {
  if (items.length === 0) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200/90 p-6 sm:p-12 shadow-sm text-center">
        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-amber-500/10 border border-amber-500/30 mx-auto flex items-center justify-center text-amber-600 mb-3.5 shadow-inner">
          <ShoppingCart className="w-7 h-7 sm:w-8 sm:h-8 stroke-[1.75]" />
        </div>
        <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
          Current Bill is Empty / बिल खाली है
        </h3>
        <p className="text-xs sm:text-sm text-slate-500 mt-1 max-w-md mx-auto font-medium">
          Hold down <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-700 font-mono text-[11px] font-semibold">Spacebar</kbd> or the mic button and speak grocery items in Hindi or English.
        </p>

        {/* Spoken Prompts Quick Launcher Guide */}
        <div className="mt-6 sm:mt-8 max-w-xl mx-auto">
          <div className="flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>Click or speak these Ranchi Kirana phrases:</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
            {[
              { phrase: 'chini aadha kilo', desc: '500g Sugar (Chini)', key: '½ kg' },
              { phrase: 'aata 2 kilo', desc: '2kg Aashirvaad Atta', key: '2 kg' },
              { phrase: 'sarson tel 1 litre', desc: '1L Mustard Oil', key: '1 L' },
              { phrase: '2 packet maggi', desc: 'Packaged count item', key: '2 pcs' },
              { phrase: 'chini 70 me lagao 1 kilo', desc: 'Negotiated price override', key: 'Override' },
              { phrase: 'total batao', desc: 'Close bill and compute final total', key: 'Final' },
            ].map(({ phrase, desc, key }) => (
              <button
                key={phrase}
                type="button"
                onClick={() => onQuickSimulate?.(phrase)}
                className="group flex items-start justify-between p-2.5 sm:p-3 rounded-2xl bg-slate-50 hover:bg-amber-50/80 border border-slate-200/80 hover:border-amber-400/80 text-left transition-all active:scale-[0.98] shadow-2xs hover:shadow-sm"
              >
                <div className="space-y-0.5 min-w-0 pr-1">
                  <div className="text-xs sm:text-sm font-bold text-slate-800 group-hover:text-amber-950 font-mono flex items-center gap-1 truncate">
                    <CornerDownRight className="w-3 h-3 text-amber-500 shrink-0" />
                    <span className="truncate">&ldquo;{phrase}&rdquo;</span>
                  </div>
                  <div className="text-[11px] text-slate-500 group-hover:text-amber-800 font-medium pl-4 truncate">
                    {desc}
                  </div>
                </div>
                <span className="text-[10px] font-bold font-mono uppercase tracking-wider px-2 py-0.5 rounded-md bg-white group-hover:bg-amber-100 text-slate-600 group-hover:text-amber-900 border border-slate-200 group-hover:border-amber-300 shrink-0">
                  {key}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
      {/* 1. Phone-First Mobile Stacked Card View (< 640px) */}
      <div className="block sm:hidden divide-y divide-slate-100">
        {items.map((item, idx) => {
          const name = item.items?.canonical_name || 'Item';
          const catalogPrice = item.items?.current_price;
          const isLast = idx === items.length - 1;

          return (
            <div
              key={item.id}
              className={`p-3.5 transition-colors ${
                isLast ? 'bg-amber-50/30 animate-row-flash' : 'hover:bg-slate-50/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-slate-400 font-mono">#{idx + 1}</span>
                    <span className="font-bold text-sm text-slate-900 tracking-tight">{name}</span>
                    {isLast && (
                      <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 bg-amber-100 text-amber-800 rounded border border-amber-300">
                        New
                      </span>
                    )}
                  </div>

                  {item.spoken_quantity_label && (
                    <div className="flex items-center gap-1 text-[11px] text-slate-500 font-mono mt-0.5">
                      <Mic className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                      <span className="italic truncate">&ldquo;{item.spoken_quantity_label}&rdquo;</span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 mt-1.5 text-xs text-slate-600">
                    <span className="font-mono font-bold bg-slate-100 px-2 py-0.5 rounded-lg border border-slate-200/80">
                      {item.quantity} {item.unit}
                    </span>
                    <span className="text-slate-400">@</span>
                    <span className="font-mono">
                      ₹{item.unit_price_used.toFixed(2)}/{item.unit}
                    </span>
                    {item.is_price_override && (
                      <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 bg-purple-100 text-purple-800 rounded border border-purple-200">
                        Override
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className="text-base font-black text-slate-900 font-mono tracking-tight font-tabular">
                    ₹{item.line_total.toFixed(2)}
                  </span>
                  {!isClosed ? (
                    <div className="flex items-center gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() => onEditItem(item)}
                        className="min-w-[36px] min-h-[36px] p-2 rounded-xl text-slate-500 hover:text-amber-800 hover:bg-amber-100 active:bg-amber-200 transition-colors flex items-center justify-center"
                        title="Edit line"
                        aria-label={`Edit ${name}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteItem(item.id)}
                        className="min-w-[36px] min-h-[36px] p-2 rounded-xl text-slate-500 hover:text-rose-600 hover:bg-rose-100 active:bg-rose-200 transition-colors flex items-center justify-center"
                        title="Delete line"
                        aria-label={`Delete ${name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10px] text-slate-400 flex items-center gap-0.5 mt-1">
                      <Lock className="w-3 h-3" /> Locked
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 2. Tablet & Desktop Full Data Table (>= 640px) */}
      <div className="hidden sm:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              <th className="py-3 px-4 w-12 text-center">#</th>
              <th className="py-3 px-4">Item & Voice Recognition</th>
              <th className="py-3 px-4 w-28">Quantity</th>
              <th className="py-3 px-4 w-32">Rate</th>
              <th className="py-3 px-4 w-32 text-right">Line Total</th>
              <th className="py-3 px-4 w-24 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-sans">
            {items.map((item, idx) => {
              const name = item.items?.canonical_name || 'Item';
              const catalogPrice = item.items?.current_price;
              const isLast = idx === items.length - 1;

              return (
                <tr
                  key={item.id}
                  className={`group transition-all duration-200 hover:bg-amber-50/40 ${
                    isLast ? 'animate-row-flash bg-amber-50/20' : ''
                  }`}
                >
                  {/* Row Number */}
                  <td className="py-3.5 px-4 text-xs font-bold text-slate-400 text-center font-mono font-tabular">
                    {idx + 1}
                  </td>

                  {/* Item Canonical Name & Spoken Label */}
                  <td className="py-3.5 px-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
                        {name}
                      </span>

                      {item.is_price_override && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 border border-purple-200">
                          <Tag className="w-2.5 h-2.5" />
                          Price Override
                        </span>
                      )}

                      {item.items?.variant_group_name && !isClosed && (
                        <button
                          type="button"
                          onClick={() => onEditItem(item)}
                          className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-sky-100 hover:bg-sky-200 text-sky-800 border border-sky-200 cursor-pointer transition-colors"
                          title="Click to switch item variant"
                        >
                          <span>{item.items.variant_group_name}</span>
                        </button>
                      )}

                      {isLast && (
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-300 shadow-2xs animate-pulse">
                          Just Added
                        </span>
                      )}
                    </div>

                    {item.spoken_quantity_label && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono mt-0.5">
                        <Mic className="w-3 h-3 text-amber-600 shrink-0" />
                        <span className="italic text-slate-600">
                          &ldquo;{item.spoken_quantity_label}&rdquo;
                        </span>
                      </div>
                    )}
                  </td>

                  {/* Quantity */}
                  <td className="py-3.5 px-4">
                    <div className="inline-flex items-baseline gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-900 font-mono font-bold text-xs sm:text-sm font-tabular border border-slate-200/80">
                      <span>{item.quantity}</span>
                      <span className="text-slate-500 text-xs font-normal">{item.unit}</span>
                    </div>
                  </td>

                  {/* Unit Price Used */}
                  <td className="py-3.5 px-4">
                    <div className="text-xs sm:text-sm font-semibold text-slate-700 font-mono font-tabular">
                      {item.is_price_override && catalogPrice && catalogPrice !== item.unit_price_used ? (
                        <div className="flex items-baseline gap-1.5">
                          <span className="line-through text-slate-400 text-xs">
                            ₹{catalogPrice}
                          </span>
                          <span className="text-purple-700 font-bold">
                            ₹{item.unit_price_used.toFixed(2)}
                          </span>
                        </div>
                      ) : (
                        <span>₹{item.unit_price_used.toFixed(2)}</span>
                      )}
                      <span className="text-[11px] text-slate-400 font-normal ml-0.5">
                        /{item.unit}
                      </span>
                    </div>
                  </td>

                  {/* Line Total */}
                  <td className="py-3.5 px-4 text-right">
                    <span className="text-base sm:text-lg font-black text-slate-900 font-mono font-tabular tracking-tight">
                      ₹{item.line_total.toFixed(2)}
                    </span>
                  </td>

                  {/* Actions */}
                  <td className="py-3.5 px-4 text-center">
                    {!isClosed ? (
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => onEditItem(item)}
                          className="p-2 rounded-xl text-slate-400 hover:text-amber-800 hover:bg-amber-100 transition-colors active:scale-90"
                          title="Edit quantity or rate"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onDeleteItem(item.id)}
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-100 transition-colors active:scale-90"
                          title="Remove item from bill"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center text-slate-400" title="Bill finalized (immutable)">
                        <Lock className="w-4 h-4" />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

