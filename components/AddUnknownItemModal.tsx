import React, { useState, useEffect } from 'react';
import { X, Sparkles, Check, AlertCircle, Scale, Package } from 'lucide-react';
import { calculateLineTotal, SellingMode } from '@/lib/billing/pricing';
import { CatalogUnitType } from '@/lib/quantity-parser';

interface AddUnknownItemModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionId?: string;
  pin: string;
  initialItemName?: string;
  initialQuantityText?: string;
  initialQuantity?: number;
  initialUnit?: string;
  onSuccess?: (result: any) => void;
}

export const AddUnknownItemModal: React.FC<AddUnknownItemModalProps> = ({
  isOpen,
  onClose,
  sessionId,
  pin,
  initialItemName = '',
  initialQuantityText = '',
  initialQuantity = 1,
  initialUnit = 'kg',
  onSuccess,
}) => {
  const [canonicalName, setCanonicalName] = useState(initialItemName);
  const [aliasText, setAliasText] = useState(initialItemName.toLowerCase());
  const [sellingMode, setSellingMode] = useState<SellingMode>(initialUnit === 'kg' ? 'loose_weight' : 'fixed_unit');
  const [unitType, setUnitType] = useState<CatalogUnitType>((initialUnit as CatalogUnitType) || 'kg');
  const [price, setPrice] = useState<string>('');
  const [quantity, setQuantity] = useState<string>(String(initialQuantity || 1));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setCanonicalName(initialItemName);
      setAliasText(initialItemName.toLowerCase());
      const isKg = initialUnit === 'kg';
      setSellingMode(isKg ? 'loose_weight' : 'fixed_unit');
      setUnitType(isKg ? 'kg' : (initialUnit as CatalogUnitType) || 'packet');
      setQuantity(String(initialQuantity || 1));
      setPrice('');
      setError(null);
    }
  }, [isOpen, initialItemName, initialUnit, initialQuantity]);

  // Handle selling mode toggling
  const handleModeChange = (mode: SellingMode) => {
    setSellingMode(mode);
    if (mode === 'loose_weight') {
      setUnitType('kg');
    } else if (unitType === 'kg') {
      setUnitType('packet');
    }
  };

  // Preview line total calculation
  const numPrice = parseFloat(price);
  const numQty = parseFloat(quantity);
  let previewTotal: number | null = null;
  if (!isNaN(numPrice) && numPrice > 0 && !isNaN(numQty) && numQty > 0) {
    try {
      previewTotal = calculateLineTotal({
        sellingMode,
        unit: unitType,
        quantity: numQty,
        unitPrice: numPrice,
      });
    } catch {
      previewTotal = null;
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionId) {
      setError('No active bill session.');
      return;
    }

    if (!canonicalName.trim()) {
      setError('Please provide a product name.');
      return;
    }

    if (isNaN(numPrice) || numPrice <= 0) {
      setError('Please enter a valid positive price.');
      return;
    }

    if (isNaN(numQty) || numQty <= 0) {
      setError('Please enter a valid positive quantity.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/catalog/register-and-add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-shop-pin': pin,
        },
        body: JSON.stringify({
          sessionId,
          canonicalName: canonicalName.trim(),
          aliasText: aliasText.trim() || canonicalName.trim().toLowerCase(),
          sellingMode,
          unitType,
          price: numPrice,
          quantity: numQty,
          spokenQuantityLabel: initialQuantityText || `${numQty} ${unitType}`,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to register and add item');
      }

      onSuccess?.(data);
      onClose();
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-md w-full border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-700 flex items-center justify-center font-bold">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900 tracking-tight">
                New Product: Add & Bill
              </h3>
              <p className="text-xs text-slate-500">Register into catalog and add to current bill</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Product Name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Product Name (Canonical)
            </label>
            <input
              type="text"
              value={canonicalName}
              onChange={(e) => setCanonicalName(e.target.value)}
              placeholder="e.g. Suji (Semolina)"
              required
              className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400 font-medium"
            />
          </div>

          {/* Spoken Alias */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Spoken Hinglish Alias
            </label>
            <input
              type="text"
              value={aliasText}
              onChange={(e) => setAliasText(e.target.value)}
              placeholder="e.g. suji, sooji, rawa"
              className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400 font-medium text-slate-600"
            />
          </div>

          {/* Selling Mode Selection */}
          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Selling Mode & Unit Type
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleModeChange('loose_weight')}
                className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-all ${
                  sellingMode === 'loose_weight'
                    ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/20 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Scale className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <div className="text-xs font-bold">Loose Weight</div>
                  <div className="text-[10px] text-slate-500">₹/kg (Ceiling rule)</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleModeChange('fixed_unit')}
                className={`p-2.5 rounded-xl border text-left flex items-center gap-2 transition-all ${
                  sellingMode === 'fixed_unit'
                    ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/20 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Package className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <div className="text-xs font-bold">Fixed Pack/Piece</div>
                  <div className="text-[10px] text-slate-500">Per packet, pc, etc.</div>
                </div>
              </button>
            </div>
          </div>

          {/* Unit selection when fixed_unit */}
          {sellingMode === 'fixed_unit' && (
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Packaged Unit
              </label>
              <select
                value={unitType}
                onChange={(e) => setUnitType(e.target.value as CatalogUnitType)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400"
              >
                <option value="packet">Packet (pkt)</option>
                <option value="piece">Piece (pc)</option>
                <option value="litre">Litre (l)</option>
                <option value="bottle">Bottle</option>
                <option value="box">Box</option>
              </select>
            </div>
          )}

          {/* Rate and Quantity Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Rate (₹ per {sellingMode === 'loose_weight' ? 'kg' : unitType})
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 font-bold">₹</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="0.00"
                  required
                  className="w-full pl-7 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400 font-mono font-bold"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Quantity to Add
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  step="any"
                  min="0.001"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  placeholder="1"
                  required
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:border-amber-400 font-mono font-bold"
                />
                <span className="text-xs font-bold text-slate-500 uppercase">{unitType}</span>
              </div>
            </div>
          </div>

          {/* Calculated Line Total Preview */}
          {previewTotal !== null && (
            <div className="p-3 bg-amber-50/80 border border-amber-300 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-slate-700">Calculated Line Total:</span>
                {sellingMode === 'loose_weight' && (
                  <span className="text-[10px] text-amber-800 ml-1.5 block">Ceiled to whole rupees</span>
                )}
              </div>
              <span className="text-base font-black text-slate-900 font-mono">
                ₹{previewTotal.toFixed(2)}
              </span>
            </div>
          )}

          {/* Submit Action */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.98] disabled:opacity-50"
            >
              <Check className="w-4 h-4 text-emerald-400" />
              <span>{isSubmitting ? 'Registering & Adding...' : 'Confirm & Add to Bill'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
