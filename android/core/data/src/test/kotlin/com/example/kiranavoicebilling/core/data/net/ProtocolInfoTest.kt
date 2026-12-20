package com.example.kiranavoicebilling.core.data.net

import org.junit.Assert.assertEquals
import org.junit.Test

class ProtocolInfoTest {
    @Test
    fun speaksProtocolV1() {
        assertEquals(1, ProtocolInfo.PROTOCOL_VERSION)
    }
}
