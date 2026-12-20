package com.example.kiranavoicebilling.core.domain.format

import kotlin.test.Test
import kotlin.test.assertEquals

class MoneyFormatTest {
    @Test
    fun wholeAmountsHaveNoDecimals() {
        assertEquals("₹88", MoneyFormat.rupees(88.0))
        assertEquals("₹0", MoneyFormat.rupees(0.0))
        assertEquals("₹1200", MoneyFormat.rupees(1200.0))
    }

    @Test
    fun fractionalAmountsHaveTwoDecimals() {
        assertEquals("₹12.35", MoneyFormat.rupees(12.349))
        assertEquals("₹5.05", MoneyFormat.rupees(5.05))
        assertEquals("₹0.50", MoneyFormat.rupees(0.5))
    }

    @Test
    fun roundsHalfUpLikeJavaScript() {
        assertEquals("₹0.13", MoneyFormat.rupees(0.125))
    }
}
