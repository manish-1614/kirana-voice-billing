/**
 * Kirana Voice Billing — Deterministic Catalog Rate & Pack-Price Calculator (R1.1)
 *
 * Converts a spoken price phrase plus an optional pack/per-quantity phrase
 * (e.g. "25" per "250g", "30" per "paav", "5" per "2 piece") into a canonical
 * catalog rate without relying on LLM arithmetic.
 *
 * Rules:
 * - Reuses parsePricePhrase and parseSpokenQuantity (no second grammar).
 * - Weight items are always stored with unit 'kg' (never 'g') and sellingMode 'loose_weight'
 *   (except category 'Oils', which stays 'fixed_unit' per inferSellingMode).
 * - Volume items use unit 'litre', 'fixed_unit'.
 * - Packet/piece items use 'packet'/'piece', 'fixed_unit'.
 * - Computed rates are ROUNDED DOWN (floored) to 2 decimal places so loose-weight
 *   line totals (ceil(qty * rate)) never overcharge the customer for the stated pack.
 * - Rejects zero/negative prices, missing/invalid units, unit mismatches, and rates
 *   outside [1, 100000].
 */

import { parsePricePhrase, isNumberWordPhrase } from '../price-parser';
import { parseSpokenQuantity, CatalogUnitType } from '../quantity-parser';
import { inferSellingMode, SellingMode } from './pricing';

export type CanonicalCatalogUnit = 'kg' | 'litre' | 'piece' | 'packet';

export const MIN_CATALOG_RATE = 1;
export const MAX_CATALOG_RATE = 100000;

export interface CatalogRateInput {
  priceText: string | number | null | undefined;
  perQuantityText?: string | null;
  unitType?: string | null;
  category?: string | null;
}

export interface CatalogRateSuccess {
  ok: true;
  rate: number;
  unit: CanonicalCatalogUnit;
  sellingMode: SellingMode;
  packLabel?: string;
}

export interface CatalogRateFailure {
  ok: false;
  code:
    | 'INVALID_PRICE'
    | 'MISSING_UNIT'
    | 'INVALID_UNIT'
    | 'MISSING_PER_QUANTITY_FOR_GRAM'
    | 'INVALID_PER_QUANTITY'
    | 'UNIT_MISMATCH'
    | 'RATE_OUT_OF_RANGE';
  error: string;
}

export type CatalogRateResult = CatalogRateSuccess | CatalogRateFailure;

const VALID_INPUT_UNITS = new Set<string>(['kg', 'g', 'litre', 'piece', 'packet']);

function floorToTwoDecimals(value: number): number {
  // Small epsilon prevents IEEE-754 representation artifacts like 29.999999999999996
  // from flooring to 29.99, without ever rounding 66.6666... up to 66.67.
  return Math.floor(value * 100 + 1e-9) / 100;
}

function formatPriceForLabel(price: number): string {
  return Number.isInteger(price) ? String(price) : price.toFixed(2).replace(/\.?0+$/, '');
}

const CURRENCY_WORDS = /₹|\b(?:rupaye|rupaya|rupay|rupya|rupiya|rupees|rupee|rs|inr)\b/g;
const FILLER_WORDS = /\b(?:ke hisab se|ke bhav se|me lagao|me laga do|me lagana|kar do|karo|dijiye|me|rate|bhav|daam|kimat|price|new|naya)\b/g;

/** "per one unit" wording that may follow a price without changing it ("120 kilo", "120/kg"). */
const PER_ONE_UNIT: Record<CanonicalCatalogUnit, string> = {
  kg: 'kg|kilo|kilogram',
  litre: 'litre|liter|ltr|l',
  piece: 'piece|pc|pcs',
  packet: 'packet|pkt|pack',
};

/**
 * A catalogue price must be an amount and nothing else. Without this check the number
 * extractor reads "25 ka 250g" as 25 and would store ₹25/kg instead of ₹100/kg.
 */
function readPriceText(text: string, unit: CanonicalCatalogUnit): { amountOnly: boolean; namedUnit: boolean } {
  const cleaned = text
    .toLowerCase()
    .replace(/[$,]|\/-/g, ' ')
    .replace(/\brs\./g, 'rs ')
    .replace(CURRENCY_WORDS, ' ')
    .replace(FILLER_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const perOne = new RegExp(`(?:\\s|\\/)(?:(?:per|ek|a|ka|ke)\\s+)*(?:1\\s*)?(?:${PER_ONE_UNIT[unit]})$`);
  const amount = cleaned.replace(perOne, '').trim();
  return {
    amountOnly: /^\d+(?:\.\d+)?$/.test(amount) || isNumberWordPhrase(amount.replace(/-/g, ' ')),
    namedUnit: amount !== cleaned,
  };
}

/**
 * Pure deterministic converter from spoken price + optional pack quantity to a canonical catalog rate.
 */
export function resolveCatalogRate(input: CatalogRateInput): CatalogRateResult {
  // 1. Validate unit type
  const rawUnit = typeof input.unitType === 'string' ? input.unitType.trim().toLowerCase() : '';
  if (!rawUnit) {
    return {
      ok: false,
      code: 'MISSING_UNIT',
      error: 'Unit type is required (kg, litre, piece, or packet).',
    };
  }
  if (!VALID_INPUT_UNITS.has(rawUnit)) {
    return {
      ok: false,
      code: 'INVALID_UNIT',
      error: `Invalid unit type "${input.unitType}". Must be one of: kg, g, litre, piece, packet.`,
    };
  }

  // 2. Validate price phrase
  const priceRes = parsePricePhrase(input.priceText);
  if (!priceRes.valid || priceRes.price === undefined || priceRes.price <= 0) {
    return {
      ok: false,
      code: 'INVALID_PRICE',
      error: `Invalid price: "${input.priceText ?? ''}". ${priceRes.error || 'Price must be greater than zero.'}`.trim(),
    };
  }
  const price = priceRes.price;

  // 3. Normalize unit: new catalog rows never use 'g' (always convert to 'kg')
  const trimmedPerQty = typeof input.perQuantityText === 'string' ? input.perQuantityText.trim() : '';
  if (rawUnit === 'g' && !trimmedPerQty) {
    return {
      ok: false,
      code: 'MISSING_PER_QUANTITY_FOR_GRAM',
      error: 'Unit "g" requires a pack weight (e.g. "250g"). New catalog items are stored per kg.',
    };
  }

  const canonicalUnit: CanonicalCatalogUnit =
    rawUnit === 'g' ? 'kg' : (rawUnit as CanonicalCatalogUnit);
  const sellingMode = inferSellingMode(canonicalUnit, input.category || undefined);

  if (typeof input.priceText === 'string') {
    const read = readPriceText(input.priceText, canonicalUnit);
    if (!read.amountOnly || (read.namedUnit && trimmedPerQty)) {
      return {
        ok: false,
        code: 'INVALID_PRICE',
        error: `Price "${input.priceText}" should be only the amount. Put a pack size such as "250g" in "Per quantity".`,
      };
    }
  }
  if (new RegExp(CURRENCY_WORDS.source).test(trimmedPerQty.toLowerCase())) {
    return {
      ok: false,
      code: 'INVALID_PER_QUANTITY',
      error: `Per quantity "${trimmedPerQty}" should be a size such as "250g", not an amount of money.`,
    };
  }

  // 4. Compute per-unit rate
  let rate: number;
  let packLabel: string | undefined;

  if (trimmedPerQty) {
    const qtyRes = parseSpokenQuantity(trimmedPerQty, canonicalUnit as CatalogUnitType);
    if (!qtyRes.valid || qtyRes.normalizedQuantity <= 0) {
      return {
        ok: false,
        code: qtyRes.error === 'UNIT_MISMATCH' ? 'UNIT_MISMATCH' : 'INVALID_PER_QUANTITY',
        error: qtyRes.errorMessage || `Could not parse pack quantity "${trimmedPerQty}" for unit "${canonicalUnit}".`,
      };
    }

    const rawRate = price / qtyRes.normalizedQuantity;
    if (!Number.isFinite(rawRate) || rawRate <= 0) {
      return {
        ok: false,
        code: 'INVALID_PRICE',
        error: `Computed rate is invalid for ₹${price} per "${trimmedPerQty}".`,
      };
    }

    rate = floorToTwoDecimals(rawRate);
    packLabel = `₹${formatPriceForLabel(price)} per ${trimmedPerQty}`;
  } else {
    rate = floorToTwoDecimals(price);
  }

  // 5. Range guard
  if (rate < MIN_CATALOG_RATE || rate > MAX_CATALOG_RATE) {
    return {
      ok: false,
      code: 'RATE_OUT_OF_RANGE',
      error: `Computed rate ₹${rate}/${canonicalUnit} is outside the allowed range (₹${MIN_CATALOG_RATE}–₹${MAX_CATALOG_RATE}).`,
    };
  }

  return {
    ok: true,
    rate,
    unit: canonicalUnit,
    sellingMode,
    ...(packLabel ? { packLabel } : {}),
  };
}
