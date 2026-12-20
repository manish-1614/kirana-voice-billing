package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UtteranceGateTest {

    private val sent = mutableListOf<ByteArray>()
    private val completed = mutableListOf<TurnTelemetry>()
    private var accept = true

    private fun gate() = UtteranceGate(
        sink = { bytes -> if (accept) { sent += bytes; true } else false },
        onTurnComplete = { completed += it },
    )

    private fun frame(id: Int) = ByteArray(PcmFormat.FRAME_BYTES) { id.toByte() }

    private fun UtteranceGate.feed(from: Int, count: Int) = repeat(count) { onFrame(frame(from + it)) }

    @Test
    fun idleFramesAreNeverSent() {
        val g = gate()
        g.feed(0, 100)
        assertTrue(sent.isEmpty())
        assertEquals(UtteranceGate.Phase.IDLE, g.phase)
    }

    @Test
    fun pressSendsExactly300msPreRollAsOneFrame() {
        val g = gate()
        g.feed(0, 40) // ring holds frames 25..39
        val prerollMs = g.press()
        assertEquals(300, prerollMs)
        assertEquals(1, sent.size)
        assertEquals(15 * PcmFormat.FRAME_BYTES, sent[0].size)
        assertEquals(25.toByte(), sent[0][0])
        assertEquals(39.toByte(), sent[0][sent[0].size - 1])
    }

    @Test
    fun liveAudioIsRechunkedTo100msAndKeepsOrder() {
        val g = gate()
        g.press() // empty ring: no pre-roll frame
        assertTrue(sent.isEmpty())
        g.feed(1, 12) // 12 frames = 240 ms -> two full 3200-byte chunks, 40 ms pending
        assertEquals(2, sent.size)
        assertTrue(sent.all { it.size == PcmFormat.CHUNK_BYTES })
        assertEquals(1.toByte(), sent[0][0])
        assertEquals(5.toByte(), sent[0][PcmFormat.CHUNK_BYTES - 1])
        assertEquals(6.toByte(), sent[1][0])
        assertEquals(10.toByte(), sent[1][PcmFormat.CHUNK_BYTES - 1])
    }

    @Test
    fun releaseKeeps300msTailThenFlushesAndReportsTelemetry() {
        val g = gate()
        g.feed(0, 20) // ring: frames 5..19
        g.press()      // pre-roll 300 ms
        g.feed(100, 10) // 200 ms live (two full chunks)
        g.release()
        assertEquals(UtteranceGate.Phase.TAIL, g.phase)
        g.feed(200, 14)
        assertTrue("tail not finished after 14 frames", completed.isEmpty())
        g.feed(300, 1)  // 15th tail frame = 300 ms

        assertEquals(1, completed.size)
        assertEquals(TurnTelemetry(audioMsSent = 300 + 200 + 300, prerollMs = 300), completed[0])
        assertEquals(UtteranceGate.Phase.IDLE, g.phase)
        // pre-roll(9600) + live/tail chunks: total bytes on the wire must equal audioMsSent * 32
        assertEquals(800L * 32, sent.sumOf { it.size }.toLong())
    }

    @Test
    fun finalPartialChunkIsFlushedBeforeCompletion() {
        val g = gate()
        g.press()
        g.feed(1, 3)     // 60 ms pending
        g.release()
        g.feed(10, 15)   // tail 300 ms -> 360 ms total = 3 full chunks + 60 ms
        assertEquals(1, completed.size)
        assertEquals(360L, completed[0].audioMsSent)
        assertEquals(0L, completed[0].prerollMs)
        assertEquals(PcmFormat.CHUNK_BYTES, sent[0].size)
        assertEquals(60 * 32, sent.last().size)
    }

    @Test
    fun cancelDropsPendingAudioAndStaleRing() {
        val g = gate()
        g.feed(0, 15)
        g.press()
        sent.clear()
        g.feed(50, 3)
        g.cancel()
        assertEquals(UtteranceGate.Phase.IDLE, g.phase)
        assertTrue(completed.isEmpty())
        // next press must not replay audio from the cancelled turn
        g.feed(70, 2)
        val ms = g.press()
        assertEquals(40, ms)
        assertEquals(70.toByte(), sent.last()[0])
    }

    @Test
    fun nextTurnDoesNotResendAudioFromThePreviousTurn() {
        val g = gate()
        g.feed(0, 15)
        g.press()
        g.release()
        g.feed(1, 15) // tail completes
        sent.clear()
        val ms = g.press() // ring was cleared at press and tail frames never entered it
        assertEquals(0, ms)
        assertTrue(sent.isEmpty())
    }

    @Test
    fun pressWhileStreamingAndReleaseWhileIdleAreIgnored() {
        val g = gate()
        g.release() // idle: ignored
        assertEquals(UtteranceGate.Phase.IDLE, g.phase)
        g.press()
        assertEquals(0, g.press())
        assertEquals(UtteranceGate.Phase.STREAMING, g.phase)
    }

    @Test
    fun refusedFramesAreNotCountedAndFlagTheGate() {
        val g = gate()
        g.press()
        accept = false
        g.feed(1, 5) // one full chunk offered, refused
        assertTrue(g.sinkRefused)
        g.release()
        g.feed(9, 15)
        assertEquals(0L, completed.single().audioMsSent)
        assertFalse(sent.isNotEmpty())
    }
}
