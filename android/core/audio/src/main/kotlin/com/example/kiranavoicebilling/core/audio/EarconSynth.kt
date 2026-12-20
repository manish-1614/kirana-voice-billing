package com.example.kiranavoicebilling.core.audio

import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.pow
import kotlin.math.sin

/**
 * Procedural earcons, a sample-accurate port of `lib/audio/earcon.ts` (docs/handoff plan §2.4).
 * Pure maths so the shapes can be unit-tested; [Earcons] plays the result.
 *
 * Web Audio semantics reproduced here:
 *  - `exponentialRampToValueAtTime(v1, t1)` from the last event, then the value holds at v1.
 *  - gain ramps exponentially from its start value to 0.001 at the end of the sound.
 *  - a triangle oscillator is `2/pi * asin(sin(phase))`.
 */
object EarconSynth {
    const val SAMPLE_RATE = 44_100

    private data class Osc(
        val triangle: Boolean,
        val startSec: Double,
        /** (timeSec, hz) breakpoints; between two breakpoints the glide is exponential if [glide], else a step. */
        val freq: List<Pair<Double, Double>>,
        val glide: Boolean,
    )

    private class Spec(val durationSec: Double, val gainStart: Double, val oscs: List<Osc>)

    private val chime = Spec(
        durationSec = 0.28, gainStart = 0.18,
        oscs = listOf(
            Osc(triangle = false, startSec = 0.0, freq = listOf(0.0 to 880.0, 0.12 to 1320.0), glide = true),
            Osc(triangle = true, startSec = 0.08, freq = listOf(0.08 to 1320.0), glide = false),
        ),
    )
    private val warning = Spec(
        durationSec = 0.25, gainStart = 0.15,
        oscs = listOf(Osc(triangle = false, startSec = 0.0, freq = listOf(0.0 to 440.0, 0.12 to 330.0), glide = false)),
    )
    private val start = Spec(
        durationSec = 0.06, gainStart = 0.10,
        oscs = listOf(Osc(triangle = false, startSec = 0.0, freq = listOf(0.0 to 600.0, 0.05 to 900.0), glide = true)),
    )
    private val stop = Spec(
        durationSec = 0.06, gainStart = 0.08,
        oscs = listOf(Osc(triangle = false, startSec = 0.0, freq = listOf(0.0 to 700.0, 0.05 to 400.0), glide = true)),
    )

    private const val GAIN_END = 0.001

    fun sampleCount(earcon: Earcon): Int = (specOf(earcon).durationSec * SAMPLE_RATE).toInt()

    /** Mono PCM16 at [SAMPLE_RATE]. */
    fun render(earcon: Earcon): ShortArray {
        val spec = specOf(earcon)
        val n = sampleCount(earcon)
        val out = ShortArray(n)
        val phases = DoubleArray(spec.oscs.size)
        for (i in 0 until n) {
            val t = i.toDouble() / SAMPLE_RATE
            val gain = spec.gainStart * (GAIN_END / spec.gainStart).pow(t / spec.durationSec)
            var sum = 0.0
            spec.oscs.forEachIndexed { k, osc ->
                if (t >= osc.startSec) {
                    val hz = frequencyAt(osc, t)
                    phases[k] += 2 * PI * hz / SAMPLE_RATE
                    val s = sin(phases[k])
                    sum += if (osc.triangle) 2 / PI * asin(s) else s
                }
            }
            out[i] = (sum * gain * Short.MAX_VALUE).toInt().coerceIn(-32768, 32767).toShort()
        }
        return out
    }

    private fun frequencyAt(osc: Osc, t: Double): Double {
        val pts = osc.freq
        if (t >= pts.last().first) return pts.last().second
        for (j in 0 until pts.size - 1) {
            val (t0, f0) = pts[j]
            val (t1, f1) = pts[j + 1]
            if (t in t0..t1) {
                return if (osc.glide) f0 * (f1 / f0).pow((t - t0) / (t1 - t0)) else f0
            }
        }
        return pts.first().second
    }

    private fun specOf(e: Earcon) = when (e) {
        Earcon.Chime -> chime
        Earcon.Warning -> warning
        Earcon.Start -> start
        Earcon.Stop -> stop
    }
}
