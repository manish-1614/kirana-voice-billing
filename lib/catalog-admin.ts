/**
 * Kirana Voice Billing — Catalogue Admin Service (R2.1)
 *
 * PIN-protected catalogue management operations used by `/api/catalog/items`.
 * Reuses R1.1 (`resolveCatalogRate`) and the existing `register_catalog_item` /
 * `update_item_catalog_price` RPCs (with in-memory Mode A fallback).
 *
 * Items are NEVER hard-deleted: `archiveCatalogItem` sets `is_active = false`.
 */

import { getServerSupabase } from './supabase/server';
import { addDynamicCatalogItem, getAllCatalogItems, CatalogItem } from './catalog-data';
import { resolveCatalogRate } from './billing/catalog-rate';
import {
  IN_MEMORY_CATALOG_PRICES,
  IN_MEMORY_PRICE_HISTORY,
  IN_MEMORY_SESSIONS,
  IN_MEMORY_SESSION_ITEMS,
} from './tool-dispatcher';
import { calculateLineTotal, inferSellingMode, SellingMode } from './billing/pricing';

export interface CatalogAdminResult<T = any> {
  ok: boolean;
  status: number;
  error?: string;
  data?: T;
}

function broadcastCatalog() {
  if (typeof (globalThis as any).__broadcastCatalogUpdate === 'function') {
    (globalThis as any).__broadcastCatalogUpdate();
  }
}

function broadcastBill(sessionId?: string | null) {
  if (sessionId && typeof (globalThis as any).__broadcastBillUpdate === 'function') {
    (globalThis as any).__broadcastBillUpdate(sessionId);
  }
}

function isMissingRpc(error: any): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || (typeof error.message === 'string' && error.message.includes('schema cache'));
}

/**
 * Dry run: the rate a create or price change would save. Writes nothing, so the
 * operator can see e.g. "₹100/kg (₹25 per 250g)" before confirming.
 */
export async function previewCatalogRate(
  params: {
    itemId?: string;
    priceText: string | number;
    perQuantityText?: string;
    unitType?: string;
    category?: string;
  },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  let unitType = params.unitType;
  let category = params.category;

  if (params.itemId) {
    const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
    const item = supabase
      ? (await supabase.from('items').select('unit_type, category').eq('id', params.itemId).maybeSingle()).data
      : getAllCatalogItems().find((i) => i.id === params.itemId);
    if (!item) return { ok: false, status: 404, error: 'Item not found.' };
    if (String(item.unit_type || '').toLowerCase() === 'g') {
      return { ok: false, status: 400, error: "This item uses legacy unit 'g'. Convert it to 'kg' first." };
    }
    unitType = item.unit_type;
    category = item.category;
  }

  const res = resolveCatalogRate({
    priceText: params.priceText,
    perQuantityText: params.perQuantityText,
    unitType,
    category,
  });
  if (!res.ok) return { ok: false, status: 400, error: res.error };
  return {
    ok: true,
    status: 200,
    data: { rate: res.rate, unit: res.unit, ...(res.packLabel ? { pack_label: res.packLabel } : {}) },
  };
}

export async function createCatalogItem(
  params: {
    name: string;
    priceText: string | number;
    perQuantityText?: string;
    unitType: string;
    category?: string;
    aliasText?: string;
  },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  const cleanName = (params.name || '').trim();
  if (!cleanName) {
    return { ok: false, status: 400, error: 'Item name is required.' };
  }

  const rateRes = resolveCatalogRate({
    priceText: params.priceText,
    perQuantityText: params.perQuantityText,
    unitType: params.unitType,
    category: params.category,
  });
  if (!rateRes.ok) {
    return { ok: false, status: 400, error: rateRes.error };
  }

  const cleanAlias = (params.aliasText || cleanName).trim().toLowerCase();
  const cleanCategory = (params.category || 'General').trim() || 'General';
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (supabase) {
    const { data, error } = await supabase.rpc('register_catalog_item', {
      p_canonical_name: cleanName,
      p_alias_text: cleanAlias,
      p_unit_type: rateRes.unit,
      p_price: rateRes.rate,
      p_category: cleanCategory,
    });

    if (error) {
      const msg = String(error.message || 'Failed to create item');
      if (msg.includes('ALREADY_EXISTS') || msg.includes('NEAR_MATCH_EXISTS')) {
        return { ok: false, status: 409, error: msg };
      }
      if (!isMissingRpc(error)) {
        return { ok: false, status: 500, error: msg };
      }

      // Direct insert fallback when RPC not yet in schema cache
      const { data: dup } = await supabase
        .from('items')
        .select('id, canonical_name, current_price, unit_type')
        .ilike('canonical_name', cleanName)
        .maybeSingle();
      if (dup) {
        return {
          ok: false,
          status: 409,
          error: `${dup.canonical_name} already exists at ₹${dup.current_price}/${dup.unit_type}.`,
        };
      }

      const { data: inserted, error: insErr } = await supabase
        .from('items')
        .insert({
          canonical_name: cleanName,
          unit_type: rateRes.unit,
          current_price: rateRes.rate,
          selling_mode: rateRes.sellingMode,
          category: cleanCategory,
          is_active: true,
        })
        .select('id, canonical_name, unit_type, current_price, selling_mode, category, is_active')
        .single();
      if (insErr || !inserted) {
        return { ok: false, status: 500, error: insErr?.message || 'Insert failed.' };
      }

      const { error: aliasErr } = await supabase
        .from('item_aliases')
        .insert({ item_id: inserted.id, alias_text: cleanAlias });
      if (aliasErr) {
        await supabase.from('items').delete().eq('id', inserted.id);
        return { ok: false, status: 409, error: `Alias "${cleanAlias}" could not be saved: ${aliasErr.message}` };
      }

      await supabase.from('price_history').insert({
        item_id: inserted.id,
        old_price: rateRes.rate,
        new_price: rateRes.rate,
      });

      broadcastCatalog();
      return {
        ok: true,
        status: 201,
        data: { ...inserted, pack_label: rateRes.packLabel },
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    broadcastCatalog();
    return {
      ok: true,
      status: 201,
      data: {
        id: row?.item_id || row?.id,
        canonical_name: row?.canonical_name || cleanName,
        unit_type: row?.unit_type || rateRes.unit,
        current_price: Number(row?.current_price ?? rateRes.rate),
        selling_mode: rateRes.sellingMode,
        category: cleanCategory,
        is_active: true,
        ...(rateRes.packLabel ? { pack_label: rateRes.packLabel } : {}),
      },
    };
  }

  // In-memory Mode A
  const all = getAllCatalogItems();
  const dup = all.find((i) => i.canonical_name.toLowerCase() === cleanName.toLowerCase());
  if (dup) {
    const price = IN_MEMORY_CATALOG_PRICES.get(dup.id) ?? dup.current_price;
    return {
      ok: false,
      status: 409,
      error: `${dup.canonical_name} already exists at ₹${price}/${dup.unit_type}.`,
    };
  }
  const dupAlias = all.find((i) => i.aliases.some((a) => a.toLowerCase() === cleanAlias));
  if (dupAlias) {
    return {
      ok: false,
      status: 409,
      error: `Alias "${cleanAlias}" is already mapped to "${dupAlias.canonical_name}".`,
    };
  }

  const newId = `dyn-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const item: CatalogItem = {
    id: newId,
    canonical_name: cleanName,
    unit_type: rateRes.unit,
    selling_mode: rateRes.sellingMode,
    current_price: rateRes.rate,
    category: cleanCategory,
    is_active: true,
    aliases: [cleanAlias],
  };
  addDynamicCatalogItem(item);
  IN_MEMORY_PRICE_HISTORY.push({
    item_id: newId,
    old_price: rateRes.rate,
    new_price: rateRes.rate,
    created_at: new Date().toISOString(),
  });
  broadcastCatalog();

  return {
    ok: true,
    status: 201,
    data: { ...item, ...(rateRes.packLabel ? { pack_label: rateRes.packLabel } : {}) },
  };
}

export async function changeCatalogItemPrice(
  params: {
    itemId: string;
    priceText: string | number;
    perQuantityText?: string;
    activeSessionId?: string | null;
  },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  if (!params.itemId) {
    return { ok: false, status: 400, error: 'itemId is required.' };
  }

  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (supabase) {
    const { data: existing, error: fetchErr } = await supabase
      .from('items')
      .select('id, canonical_name, unit_type, current_price, category, selling_mode')
      .eq('id', params.itemId)
      .maybeSingle();
    if (fetchErr || !existing) {
      return { ok: false, status: 404, error: 'Item not found.' };
    }
    if (String(existing.unit_type || '').toLowerCase() === 'g') {
      return {
        ok: false,
        status: 400,
        error: `"${existing.canonical_name}" uses legacy unit 'g'. Convert it to 'kg' before updating price.`,
      };
    }

    const rateRes = resolveCatalogRate({
      priceText: params.priceText,
      perQuantityText: params.perQuantityText,
      unitType: existing.unit_type,
      category: existing.category,
    });
    if (!rateRes.ok) {
      return { ok: false, status: 400, error: rateRes.error };
    }

    const { data: rpcData, error: rpcErr } = await supabase.rpc('update_item_catalog_price', {
      p_item_id: params.itemId,
      p_new_price: rateRes.rate,
      p_session_id: params.activeSessionId || null,
    });

    if (rpcErr) {
      if (!isMissingRpc(rpcErr)) {
        return { ok: false, status: 500, error: rpcErr.message };
      }
      const { error: updErr } = await supabase
        .from('items')
        .update({ current_price: rateRes.rate })
        .eq('id', params.itemId);
      if (updErr) return { ok: false, status: 500, error: updErr.message };
      await supabase.from('price_history').insert({
        item_id: params.itemId,
        old_price: existing.current_price,
        new_price: rateRes.rate,
      });

      // Match RPC & Mode A: reprice non-override rows only when active bill is 'open'
      if (params.activeSessionId) {
        const { data: sess } = await supabase
          .from('sessions')
          .select('status')
          .eq('id', params.activeSessionId)
          .maybeSingle();
        if (sess?.status === 'open') {
          const { data: rows } = await supabase
            .from('session_items')
            .select('id, quantity, unit, is_price_override')
            .eq('session_id', params.activeSessionId)
            .eq('item_id', params.itemId)
            .eq('is_price_override', false);
          if (rows && rows.length > 0) {
            const mode = (existing.selling_mode as SellingMode) || inferSellingMode(existing.unit_type, existing.category);
            for (const r of rows) {
              const newTotal = calculateLineTotal({
                sellingMode: mode,
                unit: r.unit || existing.unit_type,
                quantity: Number(r.quantity),
                unitPrice: rateRes.rate,
                isPriceOverride: false,
              });
              await supabase
                .from('session_items')
                .update({ unit_price_used: rateRes.rate, line_total: newTotal })
                .eq('id', r.id);
            }
          }
        }
      }
    }

    broadcastBill(params.activeSessionId);
    broadcastCatalog();
    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    return {
      ok: true,
      status: 200,
      data: {
        id: params.itemId,
        canonical_name: existing.canonical_name,
        old_price: Number(row?.old_price ?? existing.current_price),
        new_price: rateRes.rate,
        unit_type: existing.unit_type,
        ...(rateRes.packLabel ? { pack_label: rateRes.packLabel } : {}),
      },
    };
  }

  // In-memory Mode A
  const item = getAllCatalogItems().find((i) => i.id === params.itemId);
  if (!item) {
    return { ok: false, status: 404, error: 'Item not found.' };
  }
  if (String(item.unit_type || '').toLowerCase() === 'g') {
    return {
      ok: false,
      status: 400,
      error: `"${item.canonical_name}" uses legacy unit 'g'. Convert it to 'kg' before updating price.`,
    };
  }

  const rateRes = resolveCatalogRate({
    priceText: params.priceText,
    perQuantityText: params.perQuantityText,
    unitType: item.unit_type,
    category: item.category,
  });
  if (!rateRes.ok) {
    return { ok: false, status: 400, error: rateRes.error };
  }

  const oldPrice = IN_MEMORY_CATALOG_PRICES.get(item.id) ?? item.current_price;
  IN_MEMORY_CATALOG_PRICES.set(item.id, rateRes.rate);
  IN_MEMORY_PRICE_HISTORY.push({
    item_id: item.id,
    old_price: oldPrice,
    new_price: rateRes.rate,
    created_at: new Date().toISOString(),
  });

  if (params.activeSessionId) {
    const sess = IN_MEMORY_SESSIONS.get(params.activeSessionId);
    if (sess && sess.status === 'open') {
      const rows = IN_MEMORY_SESSION_ITEMS.get(params.activeSessionId) || [];
      let subtotal = 0;
      for (const row of rows) {
        if ((row.item_id || row.items?.id) === item.id && !row.is_price_override) {
          row.unit_price_used = rateRes.rate;
          const mode = (row.items?.selling_mode as SellingMode) || inferSellingMode(row.unit || item.unit_type, item.category);
          row.line_total = calculateLineTotal({
            sellingMode: mode,
            unit: row.unit || item.unit_type,
            quantity: Number(row.quantity),
            unitPrice: rateRes.rate,
            isPriceOverride: false,
          });
        }
        subtotal += Number(row.line_total || 0);
      }
      sess.subtotal = Math.round(subtotal * 100) / 100;
      broadcastBill(params.activeSessionId);
    }
  }

  broadcastCatalog();
  return {
    ok: true,
    status: 200,
    data: {
      id: item.id,
      canonical_name: item.canonical_name,
      old_price: oldPrice,
      new_price: rateRes.rate,
      unit_type: item.unit_type,
      ...(rateRes.packLabel ? { pack_label: rateRes.packLabel } : {}),
    },
  };
}

export async function renameCatalogItem(
  params: { itemId: string; newName: string },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  const cleanName = (params.newName || '').trim();
  if (!params.itemId || !cleanName) {
    return { ok: false, status: 400, error: 'itemId and newName are required.' };
  }

  // The database resolver matches aliases only, so the new name has to become one.
  const nameAlias = cleanName.toLowerCase();
  const likeSafe = (v: string) => v.replace(/[\\%_]/g, '\\$&');

  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  if (supabase) {
    const { data: taken } = await supabase
      .from('item_aliases')
      .select('item_id, items(canonical_name)')
      .ilike('alias_text', likeSafe(nameAlias))
      .maybeSingle();
    if (taken && (taken as any).item_id !== params.itemId) {
      return {
        ok: false,
        status: 409,
        error: `"${cleanName}" is already a spoken name for "${(taken as any).items?.canonical_name || 'another item'}".`,
      };
    }

    const { data: dup } = await supabase
      .from('items')
      .select('id, canonical_name')
      .ilike('canonical_name', cleanName)
      .neq('id', params.itemId)
      .maybeSingle();
    if (dup) {
      return { ok: false, status: 409, error: `Item "${dup.canonical_name}" already exists.` };
    }

    const { data: updated, error } = await supabase
      .from('items')
      .update({ canonical_name: cleanName })
      .eq('id', params.itemId)
      .select('id, canonical_name, unit_type, current_price, is_active')
      .maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!updated) return { ok: false, status: 404, error: 'Item not found.' };
    if (!taken) {
      const { error: aliasErr } = await supabase
        .from('item_aliases')
        .insert({ item_id: params.itemId, alias_text: nameAlias });
      if (aliasErr) {
        broadcastCatalog();
        return {
          ok: false,
          status: 500,
          error: `Renamed, but voice search for "${cleanName}" could not be saved. Add it as a spoken alias.`,
        };
      }
    }
    broadcastCatalog();
    return { ok: true, status: 200, data: updated };
  }

  const all = getAllCatalogItems();
  const item = all.find((i) => i.id === params.itemId);
  if (!item) return { ok: false, status: 404, error: 'Item not found.' };
  const dup = all.find((i) => i.id !== params.itemId && i.canonical_name.toLowerCase() === cleanName.toLowerCase());
  if (dup) return { ok: false, status: 409, error: `Item "${dup.canonical_name}" already exists.` };

  const taken = all.find((i) => i.id !== params.itemId && i.aliases.some((a) => a.toLowerCase() === nameAlias));
  if (taken) {
    return { ok: false, status: 409, error: `"${cleanName}" is already a spoken name for "${taken.canonical_name}".` };
  }

  item.canonical_name = cleanName;
  if (!item.aliases.some((a) => a.toLowerCase() === nameAlias)) item.aliases.push(nameAlias);
  broadcastCatalog();
  return { ok: true, status: 200, data: { id: item.id, canonical_name: item.canonical_name } };
}

export async function addCatalogItemAlias(
  params: { itemId: string; aliasText: string },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  const cleanAlias = (params.aliasText || '').trim().toLowerCase();
  if (!params.itemId || !cleanAlias) {
    return { ok: false, status: 400, error: 'itemId and aliasText are required.' };
  }

  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  if (supabase) {
    const { data: existingAlias } = await supabase
      .from('item_aliases')
      .select('item_id, alias_text, items(canonical_name)')
      .ilike('alias_text', cleanAlias)
      .maybeSingle();
    if (existingAlias) {
      return {
        ok: false,
        status: 409,
        error: `Alias "${cleanAlias}" is already mapped to "${(existingAlias as any).items?.canonical_name || 'another item'}".`,
      };
    }

    const { error } = await supabase.from('item_aliases').insert({
      item_id: params.itemId,
      alias_text: cleanAlias,
    });
    if (error) return { ok: false, status: 500, error: error.message };
    broadcastCatalog();
    return { ok: true, status: 201, data: { item_id: params.itemId, alias_text: cleanAlias } };
  }

  const all = getAllCatalogItems();
  const item = all.find((i) => i.id === params.itemId);
  if (!item) return { ok: false, status: 404, error: 'Item not found.' };
  const dup = all.find((i) => i.aliases.some((a) => a.toLowerCase() === cleanAlias));
  if (dup) {
    return {
      ok: false,
      status: 409,
      error: `Alias "${cleanAlias}" is already mapped to "${dup.canonical_name}".`,
    };
  }
  item.aliases.push(cleanAlias);
  broadcastCatalog();
  return { ok: true, status: 201, data: { item_id: item.id, alias_text: cleanAlias } };
}

/**
 * Archives a catalog item (soft delete). Never hard-deletes items referenced by bills.
 */
export async function archiveCatalogItem(
  params: { itemId: string },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  if (!params.itemId) {
    return { ok: false, status: 400, error: 'itemId is required.' };
  }

  const archivedAt = new Date().toISOString();
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();

  if (supabase) {
    const { data: updated, error } = await supabase
      .from('items')
      .update({ is_active: false, archived_at: archivedAt })
      .eq('id', params.itemId)
      .select('id, canonical_name, is_active, archived_at')
      .maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!updated) return { ok: false, status: 404, error: 'Item not found.' };
    broadcastCatalog();
    return { ok: true, status: 200, data: updated };
  }

  const item = getAllCatalogItems().find((i) => i.id === params.itemId);
  if (!item) return { ok: false, status: 404, error: 'Item not found.' };
  item.is_active = false;
  item.archived_at = archivedAt;
  broadcastCatalog();
  return {
    ok: true,
    status: 200,
    data: { id: item.id, canonical_name: item.canonical_name, is_active: false, archived_at: archivedAt },
  };
}

/** Archived items that can be restored (merged duplicates are not listed). */
export async function listArchivedCatalogItems(supabaseClient?: any): Promise<CatalogAdminResult> {
  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  if (supabase) {
    const { data, error } = await supabase
      .from('items')
      .select('id, canonical_name, unit_type, current_price')
      .eq('is_active', false)
      .is('replaced_by_item_id', null)
      .order('canonical_name');
    if (error) return { ok: false, status: 500, error: error.message };
    return { ok: true, status: 200, data: data || [] };
  }

  const data = getAllCatalogItems()
    .filter((i) => i.is_active === false && !i.replaced_by_item_id)
    .map((i) => ({ id: i.id, canonical_name: i.canonical_name, unit_type: i.unit_type, current_price: i.current_price }));
  return { ok: true, status: 200, data };
}

/** Undoes an archive. A merged duplicate stays archived so its history is not split again. */
export async function restoreCatalogItem(
  params: { itemId: string },
  supabaseClient?: any
): Promise<CatalogAdminResult> {
  if (!params.itemId) {
    return { ok: false, status: 400, error: 'itemId is required.' };
  }

  const supabase = supabaseClient !== undefined ? supabaseClient : getServerSupabase();
  if (supabase) {
    const { data: updated, error } = await supabase
      .from('items')
      .update({ is_active: true, archived_at: null })
      .eq('id', params.itemId)
      .is('replaced_by_item_id', null)
      .select('id, canonical_name, is_active')
      .maybeSingle();
    if (error) return { ok: false, status: 500, error: error.message };
    if (!updated) return { ok: false, status: 404, error: 'No archived item to restore (merged items stay archived).' };
    broadcastCatalog();
    return { ok: true, status: 200, data: updated };
  }

  const item = getAllCatalogItems().find((i) => i.id === params.itemId && !i.replaced_by_item_id);
  if (!item) return { ok: false, status: 404, error: 'No archived item to restore (merged items stay archived).' };
  item.is_active = true;
  item.archived_at = undefined;
  broadcastCatalog();
  return { ok: true, status: 200, data: { id: item.id, canonical_name: item.canonical_name, is_active: true } };
}

