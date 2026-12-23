package com.example.kiranavoicebilling.core.data.net

import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference
import kotlin.random.Random
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ConnectionManagerTest {

    private lateinit var server: MockWebServer
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val delays = CopyOnWriteArrayList<Long>()
    private val now = AtomicLong(0)
    private val sessionId = AtomicReference<String?>(null)

    private fun manager(
        delayFn: suspend (Long) -> Unit = { delays += it },
        grace: Long = 30_000,
    ) = ConnectionManager(
        client = OkHttpClient(),
        scope = scope,
        delayFn = delayFn,
        random = Random(1),
        backgroundGraceMs = grace,
        clock = { now.get() },
    )

    private fun config() = SocketConfig(
        baseUrl = server.url("/").toString().trimEnd('/'),
        pin = "4821",
        sessionId = sessionId.get(),
        clientInfo = "android/test",
    )

    /** A server that accepts the upgrade and, if [closeAfterOpen], immediately hangs up. */
    private fun upgrade(closeAfterOpen: Boolean = false) = MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            if (closeAfterOpen) webSocket.close(1001, "going away")
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, reason)
        }
    })

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.shutdown()
    }

    private fun <T> await(block: suspend () -> T): T = runBlocking { withTimeout(10_000) { block() } }

    @Test
    fun `backoff schedule is 0_5 1 2 4 8 then 15 seconds with 20 percent jitter`() {
        val r = Random(7)
        val expected = listOf(500L, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000)
        expected.forEachIndexed { i, base ->
            repeat(20) {
                val v = ConnectionManager.backoffMs(i, r)
                assertTrue("attempt $i: $v vs $base", v in (base * 8 / 10)..(base * 12 / 10))
            }
        }
    }

    @Test
    fun `reconnects after the server closes and rebinds the latest session id`() {
        server.enqueue(upgrade(closeAfterOpen = true))
        server.enqueue(upgrade())
        val m = manager()
        sessionId.set("sess-1")
        m.start { config() }

        await { m.epoch.first { it >= 1 } }
        sessionId.set("sess-2") // the app learned a different bound session before the drop was noticed
        await { m.epoch.first { it >= 2 } }
        await { m.link.first { it == LinkState.Connected } }

        val first = server.takeRequest(5, TimeUnit.SECONDS)!!
        val second = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("sess-1", first.requestUrl!!.queryParameter("sessionId"))
        assertEquals("sess-2", second.requestUrl!!.queryParameter("sessionId"))
        assertEquals("4821", second.getHeader("x-shop-pin"))
        assertEquals("a short-lived connection backs off first", 1, delays.size)
        assertTrue(delays[0] in 400..600)
        m.stop()
    }

    @Test
    fun `failed dials back off 0_5 1 2 seconds then connect`() {
        repeat(3) { server.enqueue(MockResponse().setResponseCode(503)) }
        server.enqueue(upgrade())
        val m = manager()
        m.start { config() }
        await { m.link.first { it == LinkState.Connected } }
        assertEquals(3, delays.size)
        assertTrue(delays[0] in 400..600)
        assertTrue(delays[1] in 800..1_200)
        assertTrue(delays[2] in 1_600..2_400)
        m.stop()
    }

    @Test
    fun `wrong PIN stops retrying`() {
        server.enqueue(MockResponse().setResponseCode(401))
        server.enqueue(upgrade()) // must never be used
        val m = manager()
        m.start { config() }
        val st = await { m.link.first { it is LinkState.AuthFailed } }
        assertEquals(LinkState.AuthFailed(401), st)
        Thread.sleep(300)
        assertEquals(1, server.requestCount)
        assertTrue(delays.isEmpty())
        m.stop()
    }

    @Test
    fun `rate limit stops retrying too`() {
        server.enqueue(MockResponse().setResponseCode(429).addHeader("Retry-After", "300"))
        val m = manager()
        m.start { config() }
        assertEquals(LinkState.AuthFailed(429), await { m.link.first { it is LinkState.AuthFailed } })
        m.stop()
    }

    @Test
    fun `network available cuts a backoff short`() {
        server.enqueue(MockResponse().setResponseCode(503))
        server.enqueue(upgrade())
        val m = manager(delayFn = { awaitCancellation() }) // a backoff that would never end by itself
        m.start { config() }
        await { m.link.first { it is LinkState.Backoff } }
        assertEquals(1, server.requestCount)
        m.onNetworkAvailable()
        await { m.link.first { it == LinkState.Connected } }
        assertEquals(2, server.requestCount)
        m.stop()
    }

    @Test
    fun `a long-lived connection reconnects immediately with no backoff`() {
        server.enqueue(upgrade())
        server.enqueue(upgrade())
        val m = manager()
        m.start { config() }
        await { m.epoch.first { it >= 1 } }
        now.addAndGet(60 * 60 * 1000L) // an hour later Cloud Run cuts the socket
        // close the server side to simulate the cut
        server.takeRequest(5, TimeUnit.SECONDS)
        m.current!!.close(1001, "cloud run 60 min")
        await { m.epoch.first { it >= 2 } }
        assertTrue("silent reconnect must not wait: $delays", delays.isEmpty())
        m.stop()
    }

    @Test
    fun `backgrounding closes the socket after the grace period and foreground reconnects`() {
        server.enqueue(upgrade())
        server.enqueue(upgrade())
        val m = manager(grace = 30_000)
        m.start { config() }
        await { m.link.first { it == LinkState.Connected } }

        m.onBackground()
        await { m.link.first { it == LinkState.Stopped } }
        assertNull(m.current)
        assertTrue("the grace delay itself", delays.contains(30_000L))

        m.onForeground()
        await { m.link.first { it == LinkState.Connected } }
        assertEquals(2, server.requestCount)
        m.stop()
    }

    @Test
    fun `returning to the foreground inside the grace period keeps the same socket`() {
        server.enqueue(upgrade())
        server.enqueue(upgrade())
        val m = manager(delayFn = { awaitCancellation() }, grace = 30_000)
        m.start { config() }
        await { m.link.first { it == LinkState.Connected } }
        m.onBackground()
        m.onForeground()
        Thread.sleep(200)
        assertEquals(LinkState.Connected, m.link.value)
        assertEquals(1, server.requestCount)
        m.stop()
    }

    @Test
    fun `an invalid address is reported and not retried`() {
        val m = manager()
        m.start { SocketConfig(baseUrl = "not a url", pin = "1234", clientInfo = "t") }
        assertEquals(LinkState.BadAddress, await { m.link.first { it == LinkState.BadAddress } })
        m.stop()
    }

    @Test
    fun `onNetworkAvailable during Backoff triggers next dial at once with one open socket`() {
        server.enqueue(MockResponse().setResponseCode(503))
        server.enqueue(upgrade())
        val m = manager(delayFn = { awaitCancellation() })
        m.start { config() }
        await { m.link.first { it is LinkState.Backoff } }
        assertNull(m.current)

        m.onNetworkAvailable()
        await { m.link.first { it == LinkState.Connected } }
        assertEquals(2, server.requestCount)
        assertEquals(SocketState.Open, m.current?.state?.value)
        assertEquals(1, m.epoch.value)
        m.stop()
    }
}
