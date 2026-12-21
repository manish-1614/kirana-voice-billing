/**
 * Pure line-item mutation logic extracted from app/api/session-items/route.ts PATCH (P3.2).
 *
 * Reused by POST /api/sync (P5.2) so server-side parsing, variant switching, override rules,
 * and ceiling calculation live in a single place with zero drift.
 */

import { parseSpokenQuantity, CatalogUnitType } from '@/lib/quantity-parser';
import { parsePricePhrase } from '@/lib/price-parser';
import { calculateLineTotal, inferSellingMode } from '@/lib/billing/pricing';

export interface LineItemRecord {
  id: string;
  session_id: string;
  item_id: string;
  quantity: number;
  unit: string;
  spoken_quantity_label: string;
  unit_price_used: number;
  is_price_override: boolean;
  line_total: number;
  items?: {
    id?: string;
    canonical_name?: string;
    unit_type?: string;
    current_price?: number;
    selling_mode?: 'loose_weight' | 'fixed_unit';
    category?: string;
  } | null;
}

export interface CatalogItemSummary {
  id: string;
  canonical_name?: string;
  unit_type: string;
  current_price: number;
  selling_mode?: 'loose_weight' | 'fixed_unit';
  category?: string;
}

export interface ComputeLineUpdateInput {
  current: LineItemRecord;
  quantityText?: string | null;
  priceOverride?: string | number | null;
  targetItem?: CatalogItemSummary | null;
}

export type ComputeLineUpdateResult =
  | {
      ok: true;
      update: {
        item_id: string;
        quantity: number;
        unit: string;
        spoken_quantity_label: string;
        unit_price_used: number;
        is_price_override: boolean;
        line_total: number;
      };
    }
  | { ok: false; status: 400; error: string };

/**
 * Computes the next persisted values for a `session_items` row without touching the database.
 */
export function computeLineUpdate(input: ComputeLineUpdateInput): ComputeLineUpdateResult {
  const { current, quantityText, priceOverride, targetItem } = input;

  let updatedItemId = current.item_id;
  let updatedQuantity = current.quantity;
  let updatedUnit = current.unit;
  let updatedLabel = current.spoken_quantity_label;
  let updatedPrice = current.unit_price_used;
  let isOverride = current.is_price_override;

  const isVariantSwitch = Boolean(targetItem && targetItem.id !== current.item_id);

  if (isVariantSwitch && targetItem) {
    updatedItemId = targetItem.id;
    updatedUnit = targetItem.unit_type;

    if (quantityText) {
      const parseRes = parseSpokenQuantity(quantityText, targetItem.unit_type as CatalogUnitType);
      if (!parseRes.valid) {
        return { ok: false, status: 400, error: parseRes.errorMessage || 'Invalid quantity' };
      }
      updatedQuantity = parseRes.normalizedQuantity;
      updatedLabel = parseRes.spokenLabel;
    }

    // Variant price rule:
    // Explicit priceOverride applies it; otherwise reset to new variant's catalog price.
    if (priceOverride !== undefined && priceOverride !== null && priceOverride !== '') {
      const priceParse = parsePricePhrase(String(priceOverride));
      if (priceParse.valid) {
        updatedPrice = priceParse.price!;
        isOverride = updatedPrice !== targetItem.current_price;
      }
    } else {
      updatedPrice = targetItem.current_price;
      isOverride = false;
    }
  } else {
    if (quantityText) {
      const unitType = (current.items?.unit_type || current.unit) as CatalogUnitType;
      const parseRes = parseSpokenQuantity(quantityText, unitType);
      if (!parseRes.valid) {
        return { ok: false, status: 400, error: parseRes.errorMessage || 'Invalid quantity' };
      }
      updatedQuantity = parseRes.normalizedQuantity;
      updatedUnit = parseRes.targetUnit;
      updatedLabel = parseRes.spokenLabel;
    }

    if (priceOverride !== undefined && priceOverride !== null && priceOverride !== '') {
      const priceParse = parsePricePhrase(String(priceOverride));
      if (priceParse.valid) {
        updatedPrice = priceParse.price!;
        isOverride = updatedPrice !== (current.items?.current_price ?? updatedPrice);
      }
    }
  }

  if (updatedQuantity <= 0) {
    return { ok: false, status: 400, error: 'Quantity must be greater than zero' };
  }

  const sellingMode =
    (isVariantSwitch ? targetItem?.selling_mode : current.items?.selling_mode) ||
    inferSellingMode(updatedUnit, isVariantSwitch ? targetItem?.category : current.items?.category);

  const newLineTotal = calculateLineTotal({
    sellingMode,
    unit: updatedUnit,
    quantity: updatedQuantity,
    unitPrice: updatedPrice,
    isPriceOverride: isOverride,
  });

  return {
    ok: true,
    update: {
      item_id: updatedItemId,
      quantity: updatedQuantity,
      unit: updatedUnit,
      spoken_quantity_label: updatedLabel,
      unit_price_used: updatedPrice,
      is_price_override: isOverride,
      line_total: newLineTotal,
    },
  };
}
