package com.example.kiranavoicebilling.core.domain.model

/** One priced line on a bill, as the UI shows it. Money stays `Double` to match the TS server (JS numbers). */
data class BillLine(
    val id: String,
    val sessionId: String,
    val itemId: String?,
    val name: String,
    val quantity: Double,
    val unit: String,
    /** What the operator said or the server rendered, e.g. "aadha kilo" or "2 kg". */
    val quantityLabel: String,
    val unitPrice: Double,
    val lineTotal: Double,
    val isPriceOverride: Boolean,
    val variantGroupName: String? = null,
)
