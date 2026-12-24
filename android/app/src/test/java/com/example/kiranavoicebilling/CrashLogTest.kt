package com.example.kiranavoicebilling

import com.example.kiranavoicebilling.diag.CrashLog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class CrashLogTest {
    @Test
    fun redactStripsPinsAndSecrets() {
        val raw = "GET /ws/live?pin=482193&x-shop-pin:999999&key=AIzaFake pin%3D555555 {\"pin\":\"777777\"} Authorization: Bearer secretTok"
        val redacted = CrashLog.redact(raw)
        assertFalse(redacted.contains("482193"))
        assertFalse(redacted.contains("999999"))
        assertFalse(redacted.contains("AIzaFake"))
        assertFalse(redacted.contains("555555"))
        assertFalse(redacted.contains("777777"))
        assertFalse(redacted.contains("secretTok"))
        assertTrue(redacted.contains("<redacted>"))
    }

    @Test
    fun recordReadAndClearWorkLocally() {
        val ctx = RuntimeEnvironment.getApplication()
        CrashLog.clear(ctx)
        assertNull(CrashLog.read(ctx))

        CrashLog.record(ctx, "main", IllegalStateException("boom pin=123456"))
        val saved = CrashLog.read(ctx)
        assertNotNull(saved)
        assertTrue(saved!!.contains("IllegalStateException"))
        assertFalse(saved.contains("123456"))

        CrashLog.clear(ctx)
        assertEquals(null, CrashLog.read(ctx))
    }
}
