package com.example.kiranavoicebilling

import org.junit.Assert.assertTrue
import org.junit.Test

class BuildConfigTest {
    @Test
    fun baseUrlIsConfigured() {
        assertTrue(BuildConfig.BASE_URL.startsWith("http"))
    }
}
