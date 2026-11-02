/**
 * Kirana Voice Billing — Pricing Calculator & Ceiling Rules
 * 
 * Rules:
 * 1. Loose goods ('loose_weight') use a per-kilogram rate and Math.ceil(quantityKg * rate) per line.
 * 2. Packet, piece, and oil goods ('fixed_unit') use fixed unit pricing without loose ceiling rounding.
 * 3. An explicit per-line override on loose goods also applies the ceiling rule.
 * 4. Subtotal consistency: the bill subtotal is the arithmetic sum of stored line totals.
 */

export type SellingMode = 'loose_weight' | 'fixed_unit';

export interface PricingCalculationInput {
  sellingMode: SellingMode;
  unit: string;
  quantity: number;
  unitPrice: number;
  isPriceOverride?: boolean;
}

/**
 * Infers selling mode from unit type and category when explicit selling_mode
 * is missing from legacy catalog rows or external payloads.
 */
export function inferSellingMode(unit: string, category?: string): SellingMode {
  const normUnit = unit.trim().toLowerCase();
  const normCategory = (category || '').trim().toLowerCase();

  // Oils are strictly fixed_unit
  if (normCategory === 'oils' || normUnit === 'litre') {
    return 'fixed_unit';
  }

  if (normUnit === 'kg') {
    return 'loose_weight';
  }

  return 'fixed_unit';
}

/**
 * Pure typed pricing calculator for all server-side bill line additions and mutations.
 * Returns the line total in rupees (integer rupees for loose goods via ceiling rule).
 */
export function calculateLineTotal(input: PricingCalculationInput): number {
  const { sellingMode, unit, quantity, unitPrice } = input;

  if (typeof quantity !== 'number' || isNaN(quantity) || quantity <= 0) {
    throw new Error(`Invalid quantity: ${quantity}. Quantity must be positive.`);
  }

  if (typeof unitPrice !== 'number' || isNaN(unitPrice) || unitPrice < 0) {
    throw new Error(`Invalid price: ${unitPrice}. Price must be non-negative.`);
  }

  const normUnit = unit.trim().toLowerCase();

  if (sellingMode === 'loose_weight') {
    if (normUnit !== 'kg') {
      throw new Error(`Selling mode 'loose_weight' requires 'kg' unit basis. Received: '${unit}'.`);
    }

    // Ceil to whole rupees: e.g. 0.5 kg * 115 = 57.5 -> 58; 0.25 kg * 115 = 28.75 -> 29
    return Math.ceil(quantity * unitPrice);
  }

  if (sellingMode === 'fixed_unit') {
    // Fixed unit price rounded to 2 decimal places (or whole rupees if rate is integer)
    return Math.round(quantity * unitPrice * 100) / 100;
  }

  throw new Error(`Unsupported selling mode: '${sellingMode}'. Must be 'loose_weight' or 'fixed_unit'.`);
}
