package com.example.kiranavoicebilling.core.domain.format

import kotlin.math.abs

/** Rupee display: whole amounts without decimals ("₹88"), otherwise two decimals ("₹12.35"). */
object MoneyFormat {
    fun rupees(amount: Double): String {
        val cents = Math.round(abs(amount) * 100)
        val sign = if (amount < 0 && cents != 0L) "-" else ""
        return if (cents % 100 == 0L) "$sign₹${cents / 100}"
        else "$sign₹${cents / 100}.${(cents % 100).toString().padStart(2, '0')}"
    }
}
