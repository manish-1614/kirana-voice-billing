package com.example.kiranavoicebilling.core.domain.pricing

import com.example.kiranavoicebilling.core.domain.quantity.jsRound
import kotlin.math.ceil

data class PricingInput(
    val sellingMode: String,
    val unit: String,
    val quantity: Double,
    val unitPrice: Double,
    val isPriceOverride: Boolean = false,
)

/** Exact port of `inferSellingMode` in `lib/billing/pricing.ts`. */
fun inferSellingMode(unit: String, category: String? = null): String {
    val normUnit = unit.trim().lowercase()
    val normCategory = (category ?: "").trim().lowercase()
    if (normCategory == "oils" || normUnit == "litre") return "fixed_unit"
    if (normUnit == "kg") return "loose_weight"
    return "fixed_unit"
}

/** Exact port of `calculateLineTotal` in `lib/billing/pricing.ts`. */
fun calculateLineTotal(input: PricingInput): Double {
    if (input.quantity.isNaN() || input.quantity <= 0.0) {
        throw IllegalArgumentException("Invalid quantity: ${input.quantity}. Quantity must be positive.")
    }
    if (input.unitPrice.isNaN() || input.unitPrice < 0.0) {
        throw IllegalArgumentException("Invalid price: ${input.unitPrice}. Price must be non-negative.")
    }
    val normUnit = input.unit.trim().lowercase()
    return when (input.sellingMode) {
        "loose_weight" -> {
            if (normUnit != "kg") {
                throw IllegalArgumentException("Selling mode 'loose_weight' requires 'kg' unit basis. Received: '${input.unit}'.")
            }
            ceil(input.quantity * input.unitPrice)
        }
        "fixed_unit" -> jsRound(input.quantity * input.unitPrice * 100.0) / 100.0
        else -> throw IllegalArgumentException("Unsupported selling mode: '${input.sellingMode}'. Must be 'loose_weight' or 'fixed_unit'.")
    }
}
