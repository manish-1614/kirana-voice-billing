package com.example.kiranavoicebilling.core.audio

/**
 * PCM format the server expects on /ws/live: 16 kHz, 16-bit signed little-endian, mono.
 * Frames sent to the socket are 100 ms (3200 bytes). See docs/protocol.md section 3.1.
 */
object PcmFormat {
    const val SAMPLE_RATE_HZ = 16_000
    const val BYTES_PER_SAMPLE = 2
    const val FRAME_MS = 20
    const val CHUNK_MS = 100

    const val FRAME_BYTES = SAMPLE_RATE_HZ / 1000 * FRAME_MS * BYTES_PER_SAMPLE   // 640
    const val CHUNK_BYTES = SAMPLE_RATE_HZ / 1000 * CHUNK_MS * BYTES_PER_SAMPLE   // 3200
}
