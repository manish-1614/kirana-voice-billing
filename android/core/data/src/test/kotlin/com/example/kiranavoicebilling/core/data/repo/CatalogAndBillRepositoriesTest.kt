package com.example.kiranavoicebilling.core.data.repo

import android.content.Context
import androidx.room.Room
import com.example.kiranavoicebilling.core.data.db.KiranaDatabase
import com.example.kiranavoicebilling.core.data.net.RestApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class CatalogAndBillRepositoriesTest {
    private lateinit var server: MockWebServer
    private lateinit var db: KiranaDatabase
    private lateinit var api: RestApi
    private lateinit var catalogRepo: CatalogRepository
    private lateinit var billRepo: BillRepository

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        val ctx: Context = RuntimeEnvironment.getApplication()
        db = Room.inMemoryDatabaseBuilder(ctx, KiranaDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        api = RestApi(OkHttpClient(), server.url("/").toString(), "4821", "android/0.2.0(1); proto=1")
        catalogRepo = CatalogRepository(db.catalog()) { 1000L }
        billRepo = BillRepository(db.billLines(), db.bills())
    }

    @After
    fun tearDown() {
        db.close()
        server.shutdown()
    }

    @Test
    fun `catalog refresh stores items, handles 304 ETag, searches aliases, and resolves variants`() = runTest {
        val body = """
            {
              "items": [
                {"id":"i1","canonical_name":"Tata Salt 1kg","unit_type":"packet","selling_mode":"fixed_unit","current_price":28,"category":"Staples","is_active":true,"variant_group_id":"vg-namak"},
                {"id":"i2","canonical_name":"Aashirvaad Salt","unit_type":"packet","selling_mode":"fixed_unit","current_price":30,"category":"Staples","is_active":true,"variant_group_id":"vg-namak"},
                {"id":"i3","canonical_name":"Old Salt","unit_type":"packet","selling_mode":"fixed_unit","current_price":20,"category":"Staples","is_active":false,"variant_group_id":"vg-namak"}
              ],
              "aliases": [
                {"item_id":"i1","alias_text":"namak"},
                {"item_id":"i2","alias_text":"aashirvaad namak"}
              ],
              "variantGroups": [
                {"id":"vg-namak","group_name":"Namak","default_item_id":"i1"}
              ],
              "variantGroupAliases": [
                {"variant_group_id":"vg-namak","alias_text":"salt"}
              ]
            }
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(200).addHeader("ETag", "\"sha256-v1\"").setBody(body))
        server.enqueue(MockResponse().setResponseCode(304).addHeader("ETag", "\"sha256-v1\""))

        assertTrue(catalogRepo.refresh(api))
        assertEquals(2, catalogRepo.searchSuggestions("namak").size)
        val variants = catalogRepo.variantsForItem("i1")
        assertEquals(listOf("Aashirvaad Salt", "Tata Salt 1kg"), variants.map { it.canonicalName })

        // Second call sends If-None-Match and treats 304 as no-op
        assertFalse(catalogRepo.refresh(api))
        server.takeRequest()
        val second = server.takeRequest()
        assertEquals("\"sha256-v1\"", second.getHeader("If-None-Match"))
    }

    @Test
    fun `bill repository refreshes lines and undoLastLine deletes the final row`() = runTest {
        val twoLines = """
            {"items":[
              {"id":"l1","canonical_name":"Sugar","quantity":1,"unit":"kg","spoken_quantity_label":"1 kg","unit_price":44,"line_total":44,"is_price_override":false},
              {"id":"l2","canonical_name":"Atta","quantity":2,"unit":"kg","spoken_quantity_label":"2 kg","unit_price":38,"line_total":76,"is_price_override":false}
            ]}
        """.trimIndent()
        val oneLine = """
            {"items":[
              {"id":"l1","canonical_name":"Sugar","quantity":1,"unit":"kg","spoken_quantity_label":"1 kg","unit_price":44,"line_total":44,"is_price_override":false}
            ]}
        """.trimIndent()
        server.enqueue(MockResponse().setResponseCode(200).setBody(twoLines))
        server.enqueue(MockResponse().setResponseCode(200).setBody("""{"success":true,"id":"l2"}"""))
        server.enqueue(MockResponse().setResponseCode(200).setBody(oneLine))

        val loaded = billRepo.refreshLines(api, "sess-1")
        assertEquals(2, loaded.size)
        assertTrue(billRepo.undoLastLine(api, "sess-1", loaded))
        val remaining = billRepo.observeLines("sess-1").first()
        assertEquals(listOf("l1"), remaining.map { it.id })

        server.takeRequest() // GET
        val delReq = server.takeRequest()
        assertEquals("DELETE", delReq.method)
        assertTrue(delReq.path!!.contains("id=l2"))
    }
}
