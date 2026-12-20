package com.example.kiranavoicebilling.core.audio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack

/**
 * Plays the synthesized earcons. Each sound is rendered once and loaded into a static [AudioTrack],
 * so playing is a rewind + play with no allocation on the touch path.
 * Usage ASSISTANCE_SONIFICATION keeps them on the UI-sounds volume and out of the mic's way.
 */
class Earcons {
    private val tracks: Map<Earcon, AudioTrack> = Earcon.entries.associateWith { build(it) }

    fun play(earcon: Earcon) {
        val track = tracks[earcon] ?: return
        try {
            track.stop()
            track.reloadStaticData()
            track.play()
        } catch (_: IllegalStateException) {
            // A released or failed track must never break the voice path.
        }
    }

    fun release() = tracks.values.forEach { runCatching { it.release() } }

    private fun build(earcon: Earcon): AudioTrack {
        val pcm = EarconSynth.render(earcon)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(EarconSynth.SAMPLE_RATE)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setTransferMode(AudioTrack.MODE_STATIC)
            .setBufferSizeInBytes(pcm.size * 2)
            .build()
        track.write(pcm, 0, pcm.size)
        return track
    }
}
