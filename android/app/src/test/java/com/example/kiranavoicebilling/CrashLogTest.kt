package com.example.kiranavoicebilling

import androidx.test.core.app.ApplicationProvider
import com.example.kiranavoicebilling.diag.CrashLog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CrashLogTest {
    @Test
    fun redactStripsPinsAndSecrets() {
        val raw = "GET /ws/live?pin=482193&x-shop-pin:999999&key=AIzaFake"
        val redacted = CrashLog.redact(raw)
        assertFalse(redacted.contains("482193"))
        assertFalse(redacted.contains("999999"))
        assertFalse(redacted.contains("AIzaFake"))
        assertTrue(redacted.contains("pin=<redacted>"))
    }

    @Test
    fun recordReadAndClearWorkLocally() {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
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
