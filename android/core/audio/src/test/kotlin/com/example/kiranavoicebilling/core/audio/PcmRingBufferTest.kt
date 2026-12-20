package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class PcmRingBufferTest {

    private fun frame(id: Int) = ByteArray(PcmFormat.FRAME_BYTES) { id.toByte() }

    @Test
    fun preRollIsExactly300ms() {
        assertEquals(15, PcmRingBuffer.PREROLL_FRAMES)
        val ring = PcmRingBuffer()
        repeat(40) { ring.push(frame(it)) }
        assertEquals(15, ring.sizeFrames)
        val snap = ring.snapshot()
        assertEquals(15 * PcmFormat.FRAME_BYTES, snap.size)
        assertEquals(300, snap.size / 32) // 32 bytes per ms at 16 kHz / 16-bit
    }

    @Test
    fun wraparoundKeepsNewestFramesOldestFirst() {
        val ring = PcmRingBuffer()
        repeat(20) { ring.push(frame(it)) } // frames 5..19 survive
        val snap = ring.snapshot()
        for (i in 0 until 15) {
            assertEquals("frame slot $i", (5 + i).toByte(), snap[i * PcmFormat.FRAME_BYTES])
        }
    }

    @Test
    fun partialFillReturnsOnlyWhatWasPushed() {
        val ring = PcmRingBuffer()
        ring.push(frame(1))
        ring.push(frame(2))
        val snap = ring.snapshot()
        assertEquals(2 * PcmFormat.FRAME_BYTES, snap.size)
        assertEquals(1.toByte(), snap[0])
        assertEquals(2.toByte(), snap[PcmFormat.FRAME_BYTES])
    }

    @Test
    fun clearEmptiesTheRing() {
        val ring = PcmRingBuffer()
        repeat(5) { ring.push(frame(it)) }
        ring.clear()
        assertEquals(0, ring.sizeFrames)
        assertArrayEquals(ByteArray(0), ring.snapshot())
        ring.push(frame(9))
        assertEquals(9.toByte(), ring.snapshot()[0])
    }

    @Test(expected = IllegalArgumentException::class)
    fun wrongFrameSizeIsRejected() {
        PcmRingBuffer().push(ByteArray(10))
    }
}
