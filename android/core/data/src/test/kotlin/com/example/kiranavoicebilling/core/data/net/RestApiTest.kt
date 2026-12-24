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

    @Test
    fun previewReturnsTheRateAndErrorsKeepQuotedText() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"preview":{"rate":100,"unit":"kg","pack_label":"Rs 25 per 250g"}}"""))
        server.enqueue(MockResponse().setResponseCode(400).setBody("""{"error":"Price \"25 ka 250g\" should be only the amount."}"""))

        val preview = api().previewCatalogRate(priceText = "25", perQuantityText = "250g", unitType = "kg")
        assertEquals(100.0, preview.rate, 0.0)
        assertEquals("Rs 25 per 250g", preview.packLabel)
        assertEquals("/api/catalog/items/preview", server.takeRequest().path)

        try {
            api().previewCatalogRate(priceText = "25 ka 250g", unitType = "kg")
            fail("expected ApiException")
        } catch (e: ApiException) {
            assertEquals("Price \"25 ka 250g\" should be only the amount.", e.message)
        }
    }

    @Test
    fun archivedItemsAreListedAndRestored() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"items":[{"id":"i1","canonical_name":"Old Dal","unit_type":"kg","current_price":90}]}"""))
        server.enqueue(MockResponse().setBody("""{"item":{"id":"i1","is_active":true}}"""))

        assertEquals("Old Dal", api().archivedCatalogItems().single().canonicalName)
        assertEquals("GET", server.takeRequest().method)

        api().restoreCatalogItem("i1")
        assertTrue(server.takeRequest().body.readUtf8().contains(""""action":"restore""""))
    }

    @Test
    fun catalogAdminEndpointsSendExpectedPayloads() = runBlocking {
        server.enqueue(MockResponse().setResponseCode(201).setBody("""{"item":{"id":"i1"}}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"item":{"id":"i1"}}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"item":{"id":"i1"}}"""))
        server.enqueue(MockResponse().setResponseCode(201).setBody("""{"item":{"id":"i1"}}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"item":{"id":"i1","is_active":false}}"""))

        api().createCatalogItem("Gota Sarso", "25", "250g", "kg", "Spices")
        val createReq = server.takeRequest()
        assertEquals("POST", createReq.method)
        assertEquals("/api/catalog/items", createReq.path)
        assertTrue(createReq.body.readUtf8().contains(""""perQuantityText":"250g""""))

        api().changeCatalogItemPrice("i1", "30", "paav", "s1")
        val priceReq = server.takeRequest()
        assertEquals("PATCH", priceReq.method)
        val priceBody = priceReq.body.readUtf8()
        assertTrue(priceBody.contains(""""action":"price""""))
        assertTrue(priceBody.contains(""""perQuantityText":"paav""""))

        api().renameCatalogItem("i1", "Black Sarso")
        assertTrue(server.takeRequest().body.readUtf8().contains(""""action":"rename""""))

        api().addCatalogItemAlias("i1", "kali sarso")
        assertTrue(server.takeRequest().body.readUtf8().contains(""""action":"add_alias""""))

        api().archiveCatalogItem("i1")
        assertTrue(server.takeRequest().body.readUtf8().contains(""""action":"archive""""))
    }
}
