package com.example.kiranavoicebilling.core.domain.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BillStatusTest {
    @Test
    fun parsesKnownWireValues() {
        assertEquals(BillStatus.OPEN, BillStatus.fromWire("open"))
        assertEquals(BillStatus.FINALIZED, BillStatus.fromWire("finalized"))
        assertEquals(BillStatus.RESUMED, BillStatus.fromWire("resumed"))
        assertEquals(BillStatus.CLOSED, BillStatus.fromWire("closed"))
    }

    @Test
    fun unknownOrNullFallsBackToOpen() {
        assertEquals(BillStatus.OPEN, BillStatus.fromWire("archived-v9"))
        assertEquals(BillStatus.OPEN, BillStatus.fromWire(null))
    }

    @Test
    fun onlyOpenAndResumedAreEditable() {
        assertTrue(BillStatus.OPEN.isEditable)
        assertTrue(BillStatus.RESUMED.isEditable)
        assertFalse(BillStatus.FINALIZED.isEditable)
        assertFalse(BillStatus.CLOSED.isEditable)
    }
}
