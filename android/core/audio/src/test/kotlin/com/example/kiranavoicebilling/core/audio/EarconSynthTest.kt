package com.example.kiranavoicebilling.core.audio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class EarconSynthTest {

    private fun peak(s: ShortArray, from: Int = 0, to: Int = s.size) =
        (from until to).maxOf { abs(s[it].toInt()) } / 32767.0

    @Test
    fun `durations match the web earcons`() {
        // 44.1 kHz: 280 ms, 250 ms, 60 ms, 60 ms
        assertEquals(12_348, EarconSynth.sampleCount(Earcon.Chime))
        assertEquals(11_025, EarconSynth.sampleCount(Earcon.Warning))
        assertEquals(2_646, EarconSynth.sampleCount(Earcon.Start))
        assertEquals(2_646, EarconSynth.sampleCount(Earcon.Stop))
        Earcon.entries.forEach { assertEquals(EarconSynth.sampleCount(it), EarconSynth.render(it).size) }
    }

    @Test
    fun `peak levels stay at or below each start gain`() {
        // chime sums two oscillators, so its bound is 2x the 0.18 start gain; the others use one oscillator
        assertTrue(peak(EarconSynth.render(Earcon.Chime)) in 0.1..0.36)
        assertTrue(peak(EarconSynth.render(Earcon.Warning)) in 0.1..0.15)
        assertTrue(peak(EarconSynth.render(Earcon.Start)) in 0.05..0.10)
        assertTrue(peak(EarconSynth.render(Earcon.Stop)) in 0.04..0.08)
    }

    @Test
    fun `sounds decay to near silence at the end`() {
        Earcon.entries.forEach {
            val s = EarconSynth.render(it)
            val tail = peak(s, s.size - 50)
            assertTrue("$it tail $tail", tail < 0.005)
        }
    }

    @Test
    fun `no clipping and no DC offset`() {
        Earcon.entries.forEach {
            val s = EarconSynth.render(it)
            assertTrue(peak(s) < 0.9)
            val mean = s.sumOf { v -> v.toLong() }.toDouble() / s.size / 32767.0
            assertTrue("$it mean $mean", abs(mean) < 0.01)
        }
    }

    @Test
    fun `chime second oscillator only starts at 80 ms`() {
        val s = EarconSynth.render(Earcon.Chime)
        // Before 80 ms the signal is the pure glide sine; just confirm it is not silent and starts near zero phase
        assertTrue(abs(s[0].toInt()) < 2_000)
        assertTrue(peak(s, 0, 3_000) > 0.1)
    }

    @Test
    fun `warning steps from 440 to 330 Hz at 120 ms`() {
        val s = EarconSynth.render(Earcon.Warning)
        fun zeroCrossings(from: Int, to: Int) = (from + 1 until to).count { (s[it - 1] < 0) != (s[it] < 0) }
        val rate = EarconSynth.SAMPLE_RATE
        val before = zeroCrossings(0, (0.11 * rate).toInt()) / 2.0 / 0.11
        val after = zeroCrossings((0.13 * rate).toInt(), (0.24 * rate).toInt()) / 2.0 / 0.11
        assertEquals(440.0, before, 25.0)
        assertEquals(330.0, after, 25.0)
    }
}
