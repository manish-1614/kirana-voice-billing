package com.example.kiranavoicebilling.core.data.net

import java.io.File
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class RestApiTest {
    private lateinit var server: MockWebServer
    private val dbFixture = File(requireNotNull(System.getProperty("contracts.dir")), "rest/v1/session-items.db.json").readText()

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() = server.shutdown()

    private fun api(pin: String = "4821") =
        RestApi(OkHttpClient(), server.url("/").toString().trimEnd('/'), pin, "android/0.1.0(1); proto=1")

    @Test
    fun sessionItemsSendsPinAndClientHeadersAndParsesBody() {
        server.enqueue(MockResponse().setBody(dbFixture))
        val lines = runBlocking { api().sessionItems("sess 1") }
        assertEquals(2, lines.size)
        val req = server.takeRequest(5, TimeUnit.SECONDS)!!
        assertEquals("4821", req.getHeader("x-shop-pin"))
        assertEquals("android/0.1.0(1); proto=1", req.getHeader("X-Client"))
        assertEquals("/api/session-items?sessionId=sess%201", req.path)
    }

    @Test
    fun wrongPinSurfacesAsUnauthorized() {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"error":"Unauthorized: Invalid Shop PIN"}"""))
        try {
            runBlocking { api("0000").sessionItems("s") }
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertTrue(e.isUnauthorized)
            assertFalse(e.isRateLimited)
            assertEquals("Unauthorized: Invalid Shop PIN", e.message)
        }
    }

    @Test
    fun rateLimitSurfacesAs429() {
        server.enqueue(MockResponse().setResponseCode(429).setBody("""{"error":"Too many failed attempts. Try again later."}"""))
        try {
            runBlocking { api().sessionItems("s") }
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertTrue(e.isRateLimited)
        }
    }

    @Test
    fun garbageBodyBecomesApiExceptionNotACrash() {
        server.enqueue(MockResponse().setBody("<html>proxy error</html>"))
        try {
            runBlocking { api().sessionItems("s") }
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals(null, e.code)
        }
    }

    @Test
    fun disconnectDuringResponseBodyBecomesApiExceptionInsteadOfHanging() {
        server.enqueue(
            MockResponse()
                .setBody("""{"items":[{"id":"1","canonical_name":"Sugar","unit_type":"kg","quantity":1,"unit_price":44,"line_total":44}]}""")
                .setSocketPolicy(SocketPolicy.DISCONNECT_DURING_RESPONSE_BODY),
        )
        try {
            runBlocking { withTimeout(2_000) { api().sessionItems("s") } }
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals(null, e.code)
        }
    }
}
