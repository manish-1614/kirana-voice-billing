package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PttStateMachineTest {

    private var now = 1_000L
    private val calls = mutableListOf<String>()

    private val host = object : PttHost {
        override fun startTurn() { calls += "start" }
        override fun endTurn() { calls += "end" }
        override fun cancelTurn() { calls += "cancel" }
        override fun haptic() { calls += "haptic" }
        override fun earcon(earcon: Earcon) { calls += "earcon:$earcon" }
    }

    private val ptt = PttStateMachine(host, clock = { now })

    private fun advance(ms: Long) {
        now += ms
        ptt.tick()
    }

    private fun pressOk(pointer: Int = 1) = ptt.press(pointer, socketOpen = true, micReady = true)

    @Test
    fun `press starts a turn with haptic and start earcon`() {
        assertTrue(pressOk())
        assertEquals(PttState.Pressed, ptt.state)
        assertEquals(listOf("haptic", "earcon:Start", "start"), calls)
    }

    @Test
    fun `a tap under 300 ms cancels and shows the hold hint`() {
        pressOk()
        advance(299)
        ptt.release(1)
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.HoldHint, ptt.snapshot.notice)
        assertEquals("cancel", calls.last())
        assertFalse("end" in calls)
    }

    @Test
    fun `a hold of exactly 300 ms streams and release begins the tail`() {
        pressOk()
        advance(300)
        assertEquals(PttState.Streaming, ptt.state)
        ptt.release(1)
        assertEquals(PttState.Tail, ptt.state)
        assertEquals(listOf("haptic", "earcon:Start", "start", "earcon:Stop", "end"), calls)
    }

    @Test
    fun `release without a tick in between still honours the minimum hold using the clock`() {
        pressOk()
        now += 450 // the driver's timer has not fired yet
        ptt.release(1)
        assertEquals("a 450 ms hold must be a real turn", PttState.Tail, ptt.state)
    }

    @Test
    fun `a short hold without a tick is still a tap`() {
        pressOk()
        now += 120
        ptt.release(1)
        assertEquals(PttState.Cancelled, ptt.state)
    }

    @Test
    fun `second pointer is ignored while the first is down`() {
        pressOk(1)
        assertFalse(ptt.press(2, socketOpen = true, micReady = true))
        ptt.release(2) // a stray lift of the second finger changes nothing
        assertEquals(PttState.Pressed, ptt.state)
        assertEquals(1, calls.count { it == "start" })
        assertNull(ptt.snapshot.notice)
    }

    @Test
    fun `press while the socket is closed is refused with the offline notice`() {
        assertFalse(ptt.press(1, socketOpen = false, micReady = true))
        assertEquals(PttState.Idle, ptt.state)
        assertEquals(PttNotice.VoiceOffline, ptt.snapshot.notice)
        assertTrue(calls.isEmpty())
    }

    @Test
    fun `press while the mic is not ready is refused`() {
        assertFalse(ptt.press(1, socketOpen = true, micReady = false))
        assertEquals(PttNotice.MicNotReady, ptt.snapshot.notice)
        assertTrue(calls.isEmpty())
    }

    @Test
    fun `slow indicator appears 2 s after release and the watchdog cancels at 8 s`() {
        pressOk()
        advance(500)
        ptt.release(1)
        ptt.onTailComplete()
        assertEquals(PttState.AwaitingResult, ptt.state)

        advance(1_999)
        assertFalse(ptt.snapshot.slow)
        advance(1)
        assertTrue(ptt.snapshot.slow)

        advance(5_999)
        assertEquals(PttState.AwaitingResult, ptt.state)
        advance(1)
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.Timeout, ptt.snapshot.notice)
        assertEquals(listOf("cancel", "earcon:Warning"), calls.takeLast(2))
    }

    @Test
    fun `the watchdog and slow timers run from release not from press`() {
        pressOk()
        advance(5_000) // a long hold must not trigger anything
        assertEquals(PttState.Streaming, ptt.state)
        assertFalse(ptt.snapshot.slow)
        ptt.release(1)
        advance(1_999)
        assertFalse(ptt.snapshot.slow)
    }

    @Test
    fun `the server result returns to idle and clears slow`() {
        pressOk()
        advance(500)
        ptt.release(1)
        ptt.onTailComplete()
        advance(2_500)
        assertTrue(ptt.snapshot.slow)
        ptt.onServerResult()
        assertEquals(PttState.Idle, ptt.state)
        assertFalse(ptt.snapshot.slow)
        assertNull(ptt.snapshot.notice)
        assertEquals(null, ptt.nextDeadline())
    }

    @Test
    fun `a result arriving during the tail also finishes the turn`() {
        pressOk()
        advance(500)
        ptt.release(1)
        ptt.onServerResult()
        assertEquals(PttState.Idle, ptt.state)
        ptt.onTailComplete() // late callback from the audio thread must not resurrect the turn
        assertEquals(PttState.Idle, ptt.state)
    }

    @Test
    fun `pause cancels during a hold`() {
        pressOk()
        advance(800)
        ptt.onPause()
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.Interrupted, ptt.snapshot.notice)
        assertEquals("cancel", calls.last())
        // the finger lifting afterwards is a no-op
        ptt.release(1)
        assertEquals(PttState.Cancelled, ptt.state)
    }

    @Test
    fun `pause while idle does nothing`() {
        ptt.onPause()
        assertEquals(PttState.Idle, ptt.state)
        assertTrue(calls.isEmpty())
    }

    @Test
    fun `socket drop mid hold cancels with a warning`() {
        pressOk()
        advance(800)
        ptt.onSocketClosed()
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.SocketDropped, ptt.snapshot.notice)
        assertEquals(listOf("cancel", "earcon:Warning"), calls.takeLast(2))
    }

    @Test
    fun `socket drop while awaiting the result cancels so the button never sticks`() {
        pressOk()
        advance(500)
        ptt.release(1)
        ptt.onTailComplete()
        ptt.onSocketClosed()
        assertEquals(PttState.Cancelled, ptt.state)
        assertTrue(ptt.canPress)
    }

    @Test
    fun `refused audio frames cancel the turn`() {
        pressOk()
        advance(800)
        ptt.onSinkRefused()
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.SocketDropped, ptt.snapshot.notice)
    }

    @Test
    fun `pointer cancel behaves like a cancel without a hint`() {
        pressOk()
        advance(800)
        ptt.pointerCancelled(1)
        assertEquals(PttState.Cancelled, ptt.state)
        assertEquals(PttNotice.Interrupted, ptt.snapshot.notice)
    }

    @Test
    fun `cannot press again until the turn is answered`() {
        pressOk()
        advance(500)
        ptt.release(1)
        assertFalse(ptt.press(1, socketOpen = true, micReady = true))
        ptt.onTailComplete()
        assertFalse(ptt.press(1, socketOpen = true, micReady = true))
        ptt.onServerResult()
        assertTrue(ptt.press(1, socketOpen = true, micReady = true))
    }

    @Test
    fun `a new press after a cancel starts cleanly and clears the old notice`() {
        pressOk()
        advance(100)
        ptt.release(1)
        assertEquals(PttNotice.HoldHint, ptt.snapshot.notice)
        calls.clear()
        assertTrue(pressOk())
        assertNull(ptt.snapshot.notice)
        assertEquals("start", calls.last())
    }

    @Test
    fun `deadlines track the current state`() {
        assertNull(ptt.nextDeadline())
        pressOk()
        assertEquals(now + 300, ptt.nextDeadline())
        advance(300)
        assertNull(ptt.nextDeadline())
        val releaseAt = now
        ptt.release(1)
        assertEquals(releaseAt + 2_000, ptt.nextDeadline())
        advance(2_000)
        assertEquals(releaseAt + 8_000, ptt.nextDeadline())
    }

    @Test
    fun `listener sees every change`() {
        val seen = mutableListOf<PttState>()
        ptt.listener = { seen += it.state }
        pressOk()
        advance(300)
        ptt.release(1)
        ptt.onTailComplete()
        ptt.onServerResult()
        assertEquals(
            listOf(PttState.Pressed, PttState.Streaming, PttState.Tail, PttState.AwaitingResult, PttState.Idle),
            seen,
        )
    }
}
