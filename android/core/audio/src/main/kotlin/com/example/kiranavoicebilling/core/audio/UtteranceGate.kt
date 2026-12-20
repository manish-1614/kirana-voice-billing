package com.example.kiranavoicebilling.core.audio

/** What the server is told on `mic_stop` (docs/protocol.md section 3.2). */
data class TurnTelemetry(val audioMsSent: Long, val prerollMs: Long)

/**
 * Gates the always-on 20 ms frame stream into one spoken turn, exactly like the browser recorder:
 *
 *  - IDLE: frames only feed the 300 ms pre-roll ring (nothing is sent).
 *  - [press]: the ring is sent as ONE binary frame, then cleared; frames now stream.
 *  - STREAMING: frames are re-chunked to 100 ms (3200 bytes) and sent.
 *  - [release]: keep recording for [tailMs] (300 ms), flush the partial chunk, then call [onTurnComplete]
 *    with the telemetry. The caller sends `mic_stop` there, so it always follows the last audio frame.
 *  - [cancel]: drop everything, clear the ring (stale audio must not leak into the next turn).
 *
 * `sink` returns false when the socket refuses a frame; those bytes are not counted and
 * [sinkRefused] turns true so the PTT state machine can cancel the turn.
 *
 * Thread-safe: frames arrive on the audio thread, press/release/cancel on the UI thread.
 */
class UtteranceGate(
    private val sink: (ByteArray) -> Boolean,
    private val onTurnComplete: (TurnTelemetry) -> Unit,
    private val frameBytes: Int = PcmFormat.FRAME_BYTES,
    private val chunkBytes: Int = PcmFormat.CHUNK_BYTES,
    private val tailMs: Int = RELEASE_TAIL_MS,
    private val ring: PcmRingBuffer = PcmRingBuffer(frameBytes),
) {
    enum class Phase { IDLE, STREAMING, TAIL }

    private val pending = ByteArray(chunkBytes)
    private var pendingLen = 0
    private var tailFramesLeft = 0
    private var totalBytes = 0L
    private var prerollBytes = 0L

    var phase: Phase = Phase.IDLE
        private set
    var sinkRefused: Boolean = false
        private set

    @Synchronized
    fun onFrame(frame: ByteArray) {
        when (phase) {
            Phase.IDLE -> ring.push(frame)
            Phase.STREAMING -> append(frame)
            Phase.TAIL -> {
                append(frame)
                if (--tailFramesLeft <= 0) completeTurn()
            }
        }
    }

    /** Starts a turn. Ignored unless idle. Returns the pre-roll length in ms (0 if the ring was empty). */
    @Synchronized
    fun press(): Int {
        if (phase != Phase.IDLE) return 0
        totalBytes = 0
        prerollBytes = 0
        pendingLen = 0
        sinkRefused = false
        val preroll = ring.snapshot()
        ring.clear()
        if (preroll.isNotEmpty()) {
            if (send(preroll)) prerollBytes = preroll.size.toLong()
        }
        phase = Phase.STREAMING
        return bytesToMs(prerollBytes)
    }

    /** Starts the release tail. Ignored unless streaming. */
    @Synchronized
    fun release() {
        if (phase != Phase.STREAMING) return
        tailFramesLeft = tailMs / PcmFormat.FRAME_MS
        phase = Phase.TAIL
    }

    @Synchronized
    fun cancel() {
        pendingLen = 0
        ring.clear()
        phase = Phase.IDLE
    }

    private fun append(frame: ByteArray) {
        var offset = 0
        while (offset < frame.size) {
            val n = minOf(frame.size - offset, chunkBytes - pendingLen)
            frame.copyInto(pending, pendingLen, offset, offset + n)
            pendingLen += n
            offset += n
            if (pendingLen == chunkBytes) {
                send(pending.copyOf(chunkBytes))
                pendingLen = 0
            }
        }
    }

    private fun completeTurn() {
        if (pendingLen > 0) {
            send(pending.copyOf(pendingLen))
            pendingLen = 0
        }
        phase = Phase.IDLE
        onTurnComplete(TurnTelemetry(audioMsSent = bytesToMs(totalBytes).toLong(), prerollMs = bytesToMs(prerollBytes).toLong()))
    }

    private fun send(bytes: ByteArray): Boolean {
        val ok = sink(bytes)
        if (ok) totalBytes += bytes.size else sinkRefused = true
        return ok
    }

    private fun bytesToMs(bytes: Long): Int = (bytes / BYTES_PER_MS).toInt()

    companion object {
        const val RELEASE_TAIL_MS = 300
        private const val BYTES_PER_MS = PcmFormat.SAMPLE_RATE_HZ / 1000 * PcmFormat.BYTES_PER_SAMPLE // 32
    }
}
