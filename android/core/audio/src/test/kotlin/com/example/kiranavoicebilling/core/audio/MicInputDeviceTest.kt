package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertEquals
import org.junit.Test

class MicInputDeviceTest {
    @Test
    fun `formatLabel includes product name when distinct`() {
        assertEquals("USB Mic (HyperX SoloCast)", MicInputDevice.formatLabel("USB Mic", "HyperX SoloCast"))
        assertEquals("Built-in Mic", MicInputDevice.formatLabel("Built-in Mic", "Built-in Mic"))
        assertEquals("Wired Headset", MicInputDevice.formatLabel("Wired Headset", "   "))
        assertEquals("Bluetooth Mic", MicInputDevice.formatLabel("Bluetooth Mic", null))
    }
}
