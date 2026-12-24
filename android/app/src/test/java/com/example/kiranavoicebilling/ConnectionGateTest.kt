package com.example.kiranavoicebilling

import com.example.kiranavoicebilling.voice.CONNECTION_GRACE_MS
import com.example.kiranavoicebilling.voice.connectionPageFlow
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConnectionGateTest {
    private val identity = MutableStateFlow("pin-a")
    private val connected = MutableStateFlow(false)
    private val foreground = MutableStateFlow(true)
    private var page: Boolean? = null

    private fun TestScope.start() {
        backgroundScope.launch { connectionPageFlow(identity, connected, foreground).collect { page = it } }
        runCurrent()
    }

    private fun TestScope.set(flow: MutableStateFlow<Boolean>, value: Boolean) {
        flow.value = value
        runCurrent()
    }

    private fun TestScope.pass(ms: Long) {
        advanceTimeBy(ms)
        runCurrent()
    }

    @Test
    fun pageShowsUntilTheFirstConnection() = runTest {
        start()
        assertEquals(true, page)
        pass(60_000)
        assertEquals(true, page)
        set(connected, true)
        assertEquals(false, page)
    }

    @Test
    fun shortDropKeepsBillingAndLongDropShowsThePage() = runTest {
        start()
        set(connected, true)

        set(connected, false)
        pass(CONNECTION_GRACE_MS - 1)
        assertEquals(false, page)
        set(connected, true)
        pass(CONNECTION_GRACE_MS * 2)
        assertEquals(false, page)

        set(connected, false)
        pass(CONNECTION_GRACE_MS + 1)
        assertEquals(true, page)
        set(connected, true)
        assertEquals(false, page)
    }

    @Test
    fun timeInTheBackgroundDoesNotCountTowardsTheGrace() = runTest {
        start()
        set(connected, true)
        set(foreground, false)
        set(connected, false)
        pass(10 * 60_000L)
        assertEquals(false, page)

        set(foreground, true)
        pass(CONNECTION_GRACE_MS - 1)
        assertEquals(false, page)
        pass(2)
        assertEquals(true, page)
    }

    @Test
    fun aNewSignInStartsOnThePageAgain() = runTest {
        start()
        set(connected, true)
        set(connected, false)
        identity.value = "pin-b"
        runCurrent()
        assertEquals(true, page)
    }
}
