import React, { useState, useEffect } from 'react';
import { User, Check, Edit2, X, Lock } from 'lucide-react';

interface CustomerNameFieldProps {
  sessionId?: string;
  initialName?: string | null;
  isReadOnly: boolean;
  pin: string;
  onNameUpdated?: (newName: string) => void;
}

export const CustomerNameField: React.FC<CustomerNameFieldProps> = ({
  sessionId,
  initialName = '',
  isReadOnly,
  pin,
  onNameUpdated,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(initialName || '');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(initialName || '');
    setIsEditing(false);
    setError(null);
  }, [sessionId, initialName]);

  const handleSave = async () => {
    if (!sessionId || isReadOnly) return;
    setIsSaving(true);
    setError(null);

    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-shop-pin': pin,
        },
        body: JSON.stringify({
          action: 'update_customer_name',
          sessionId,
          customerName: name.trim(),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to save customer name');
      }

      setIsEditing(false);
      onNameUpdated?.(name.trim());
    } catch (err: any) {
      setError(err.message || 'Error saving name');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCancel = () => {
    setName(initialName || '');
    setIsEditing(false);
    setError(null);
  };

  if (isReadOnly) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-slate-400 bg-slate-800/60 px-2.5 py-1 rounded-lg border border-slate-700/60">
        <User className="w-3.5 h-3.5 text-slate-500" />
        <span className="font-medium truncate max-w-[140px] sm:max-w-[200px]">
          {initialName ? initialName : 'No Customer Name'}
        </span>
        <span title="Finalized bill is read-only">
          <Lock className="w-3 h-3 text-slate-500 ml-0.5" />
        </span>
      </div>
    );
  }

  if (isEditing) {
    return (
      <div className="flex items-center gap-1 bg-slate-800 px-2 py-1 rounded-lg border border-amber-500/50 shadow-sm">
        <User className="w-3.5 h-3.5 text-amber-400 shrink-0" />
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Customer name..."
          disabled={isSaving}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSave();
            if (e.key === 'Escape') handleCancel();
          }}
          className="bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none w-28 sm:w-36"
        />
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="p-1 text-emerald-400 hover:text-emerald-300 disabled:opacity-50"
          title="Save customer name"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleCancel}
          disabled={isSaving}
          className="p-1 text-slate-400 hover:text-slate-200"
          title="Cancel"
        >
          <X className="w-3.5 h-3.5" />
        </button>
        {error && <span className="text-[10px] text-red-400 ml-1">{error}</span>}
      </div>
    );
  }

  return (
    <button
      onClick={() => setIsEditing(true)}
      className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-700/80 transition-all group"
      title="Click to edit customer name"
    >
      <User className="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-400" />
      <span className="font-medium truncate max-w-[120px] sm:max-w-[180px]">
        {initialName ? initialName : '+ Customer Name'}
      </span>
      <Edit2 className="w-3 h-3 text-slate-500 opacity-60 group-hover:opacity-100 ml-0.5" />
    </button>
  );
};
