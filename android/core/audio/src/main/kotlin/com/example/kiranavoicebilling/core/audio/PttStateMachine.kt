package com.example.kiranavoicebilling.core.audio

enum class PttState { Idle, Pressed, Streaming, Tail, AwaitingResult, Cancelled }

/** Why the UI should show a message. The UI owns the (bilingual) wording. */
enum class PttNotice { HoldHint, VoiceOffline, MicNotReady, SocketDropped, Timeout, Interrupted }

enum class Earcon { Chime, Warning, Start, Stop }

/** Side effects the machine asks for. Implemented by the app; faked in tests. */
interface PttHost {
    /** Send `mic_start` and open the utterance gate (pre-roll goes out first). */
    fun startTurn()

    /** Start the release tail (the gate sends `mic_stop` itself once the tail is flushed). */
    fun endTurn()

    /** Drop the turn: close the gate, clear the ring and send `mic_cancel`. */
    fun cancelTurn()

    fun haptic()
    fun earcon(earcon: Earcon)
}

data class PttSnapshot(
    val state: PttState = PttState.Idle,
    /** True from 2 s after release while still waiting for the server ("Slow network"). */
    val slow: Boolean = false,
    val notice: PttNotice? = null,
)

/**
 * Push-to-talk gesture and turn lifecycle, ported from `components/BillingControls.tsx`
 * (hold rules) and `app/page.tsx` (slow indicator, watchdog).
 *
 *  Idle -> Pressed (held < [minHoldMs]) -> Streaming -> Tail -> AwaitingResult -> Idle
 *  and Cancelled (resting state after any cancel; behaves like Idle for the next press).
 *
 * Pure Kotlin: no Android types, time comes from [clock]. All calls must come from one thread
 * (the UI thread). Timers are polled: the driver calls [tick] at or after [nextDeadline].
 * Audio-thread events (tail finished, sink refused) must be posted to that thread first.
 */
class PttStateMachine(
    private val host: PttHost,
    private val clock: () -> Long,
    private val minHoldMs: Long = MIN_HOLD_MS,
    private val slowAfterMs: Long = SLOW_AFTER_MS,
    private val watchdogMs: Long = WATCHDOG_MS,
) {
    var snapshot: PttSnapshot = PttSnapshot()
        private set

    /** Called after every change of [snapshot]. */
    var listener: ((PttSnapshot) -> Unit)? = null

    private var activePointer: Int? = null
    private var pressedAt = 0L
    private var releasedAt = 0L

    val state: PttState get() = snapshot.state

    /** Whether a new press can start a turn. */
    val canPress: Boolean get() = state == PttState.Idle || state == PttState.Cancelled

    /**
     * Returns true if the press started a turn. A refusal publishes a [PttNotice] and leaves the
     * machine where it was; a second pointer is ignored without any notice.
     */
    fun press(pointerId: Int, socketOpen: Boolean, micReady: Boolean): Boolean {
        if (activePointer != null) return false // ignore every pointer after the first
        if (!canPress) return false
        if (!socketOpen) return refuse(PttNotice.VoiceOffline)
        if (!micReady) return refuse(PttNotice.MicNotReady)
        activePointer = pointerId
        pressedAt = clock()
        host.haptic()
        host.earcon(Earcon.Start)
        host.startTurn()
        publish(PttSnapshot(PttState.Pressed))
        return true
    }

    fun release(pointerId: Int) {
        if (pointerId != activePointer) return
        activePointer = null
        // Judge the hold by the clock, not by whether the driver's timer has fired yet.
        val heldLongEnough = clock() - pressedAt >= minHoldMs
        when {
            state == PttState.Pressed && !heldLongEnough -> {
                // Accidental tap: discard instead of sending a near-empty turn.
                host.cancelTurn()
                publish(PttSnapshot(PttState.Cancelled, notice = PttNotice.HoldHint))
            }
            state == PttState.Pressed || state == PttState.Streaming -> beginTail()
            else -> Unit
        }
    }

    /** The pointer was taken away (system gesture, scroll steal): same as cancel. */
    fun pointerCancelled(pointerId: Int) {
        if (pointerId != activePointer) return
        activePointer = null
        cancel(PttNotice.Interrupted)
    }

    /** ON_PAUSE / screen lock / lost focus. */
    fun onPause() = cancelIfActive(PttNotice.Interrupted)

    /** The WebSocket closed or failed. Mid-hold this cancels with a warning. */
    fun onSocketClosed() = cancelIfActive(PttNotice.SocketDropped)

    /** The gate refused audio frames because the socket is no longer writable. */
    fun onSinkRefused() = cancelIfActive(PttNotice.SocketDropped)

    /** The gate finished the tail and `mic_stop` has been sent. */
    fun onTailComplete() {
        if (state == PttState.Tail) publish(snapshot.copy(state = PttState.AwaitingResult))
    }

    /** The server answered the turn (status_change to ready/idle, or a tool_result). */
    fun onServerResult() {
        if (state == PttState.Tail || state == PttState.AwaitingResult) {
            activePointer = null
            publish(PttSnapshot(PttState.Idle))
        }
    }

    /** Clears a shown notice (the UI hides the hint after its display time). */
    fun clearNotice() {
        if (snapshot.notice != null) publish(snapshot.copy(notice = null))
    }

    /** The time at which [tick] next has something to do, or null. */
    fun nextDeadline(): Long? = when (state) {
        PttState.Pressed -> pressedAt + minHoldMs
        PttState.Tail, PttState.AwaitingResult ->
            if (snapshot.slow) releasedAt + watchdogMs else releasedAt + minOf(slowAfterMs, watchdogMs)
        else -> null
    }

    fun tick() {
        val now = clock()
        when (state) {
            PttState.Pressed -> if (now - pressedAt >= minHoldMs) publish(snapshot.copy(state = PttState.Streaming))
            PttState.Tail, PttState.AwaitingResult -> {
                val sinceRelease = now - releasedAt
                if (sinceRelease >= watchdogMs) {
                    cancel(PttNotice.Timeout)
                } else if (sinceRelease >= slowAfterMs && !snapshot.slow) {
                    publish(snapshot.copy(slow = true))
                }
            }
            else -> Unit
        }
    }

    private fun beginTail() {
        releasedAt = clock()
        host.earcon(Earcon.Stop)
        host.endTurn()
        publish(PttSnapshot(PttState.Tail))
    }

    private fun cancelIfActive(notice: PttNotice) {
        when (state) {
            PttState.Pressed, PttState.Streaming, PttState.Tail, PttState.AwaitingResult -> cancel(notice)
            else -> Unit
        }
    }

    private fun cancel(notice: PttNotice) {
        activePointer = null
        host.cancelTurn()
        if (notice == PttNotice.Timeout || notice == PttNotice.SocketDropped) host.earcon(Earcon.Warning)
        publish(PttSnapshot(PttState.Cancelled, notice = notice))
    }

    private fun refuse(notice: PttNotice): Boolean {
        publish(snapshot.copy(notice = notice))
        return false
    }

    private fun publish(next: PttSnapshot) {
        snapshot = next
        listener?.invoke(next)
    }

    companion object {
        const val MIN_HOLD_MS = 300L
        const val SLOW_AFTER_MS = 2_000L
        const val WATCHDOG_MS = 8_000L
    }
}
