package com.example.kiranavoicebilling.core.data.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ServerAddressTest {
    @Test
    fun `normalizes valid hosts and strips paths and queries`() {
        assertEquals("https://kirana.example.com", normalizeServerAddress("kirana.example.com"))
        assertEquals("https://x.run.app", normalizeServerAddress("https://x.run.app/"))
        assertEquals("https://x.run.app", normalizeServerAddress("https://x.run.app/abc?q=1"))
        assertEquals("http://127.0.0.1:3000", normalizeServerAddress("http://127.0.0.1:3000"))
        assertEquals("http://127.0.0.1:3000", normalizeServerAddress("127.0.0.1:3000"))
        assertEquals("http://localhost:3000", normalizeServerAddress("localhost:3000/api"))
    }

    @Test
    fun `rejects non-loopback http, blank, and malformed addresses`() {
        assertNull(normalizeServerAddress("http://evil.com"))
        assertNull(normalizeServerAddress(""))
        assertNull(normalizeServerAddress("   "))
        assertNull(normalizeServerAddress("ht!tp://"))
        assertNull(normalizeServerAddress("not a url"))
    }
}
