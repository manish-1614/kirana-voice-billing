package com.example.kiranavoicebilling.core.audio

/**
 * Fixed-capacity ring of equally sized PCM frames. While the mic is warm and idle, the last
 * [capacityFrames] frames (15 x 20 ms = 300 ms) are kept so the first syllable is never lost
 * when the talk button is pressed (browser parity: PREROLL_BUFFER_MS in lib/audio/recorder.ts).
 *
 * Not thread-safe on its own; [UtteranceGate] serialises access.
 */
class PcmRingBuffer(
    private val frameBytes: Int = PcmFormat.FRAME_BYTES,
    val capacityFrames: Int = PREROLL_FRAMES,
) {
    private val frames = arrayOfNulls<ByteArray>(capacityFrames)
    private var next = 0
    var sizeFrames = 0
        private set

    fun push(frame: ByteArray) {
        require(frame.size == frameBytes) { "frame must be $frameBytes bytes, got ${frame.size}" }
        frames[next] = frame
        next = (next + 1) % capacityFrames
        if (sizeFrames < capacityFrames) sizeFrames++
    }

    /** All buffered frames, oldest first, concatenated. */
    fun snapshot(): ByteArray {
        val out = ByteArray(sizeFrames * frameBytes)
        val start = (next - sizeFrames + capacityFrames) % capacityFrames
        for (i in 0 until sizeFrames) {
            frames[(start + i) % capacityFrames]!!.copyInto(out, i * frameBytes)
        }
        return out
    }

    fun clear() {
        frames.fill(null)
        next = 0
        sizeFrames = 0
    }

    companion object {
        const val PREROLL_MS = 300
        const val PREROLL_FRAMES = PREROLL_MS / PcmFormat.FRAME_MS // 15
    }
}
