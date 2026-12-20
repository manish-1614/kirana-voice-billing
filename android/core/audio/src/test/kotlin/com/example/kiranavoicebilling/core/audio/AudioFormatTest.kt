package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertEquals
import org.junit.Test

class AudioFormatTest {
    @Test
    fun frameAndChunkSizesMatchProtocol() {
        assertEquals(640, PcmFormat.FRAME_BYTES)
        assertEquals(3200, PcmFormat.CHUNK_BYTES)
    }
}
