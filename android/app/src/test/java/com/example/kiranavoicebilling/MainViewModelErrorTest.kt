package com.example.kiranavoicebilling

import android.content.Context
import androidx.room.Room
import com.example.kiranavoicebilling.core.audio.Earcon
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.db.KiranaDatabase
import com.example.kiranavoicebilling.core.data.prefs.PinCipher
import com.example.kiranavoicebilling.core.data.prefs.SettingsStore
import com.example.kiranavoicebilling.core.data.repo.CatalogRepository
import com.example.kiranavoicebilling.voice.Feedback
import java.time.Duration
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
class MainViewModelErrorTest {

    private lateinit var db: KiranaDatabase
    private lateinit var server: MockWebServer

    private val plainCipher = object : PinCipher {
        override fun encrypt(plaintext: String): String = plaintext
        override fun decrypt(encoded: String): String = encoded
    }

    private val noopFeedback = object : Feedback {
        override fun haptic() = Unit
        override fun earcon(earcon: Earcon) = Unit
    }

    @Before
    fun setUp() {
        val ctx: Context = RuntimeEnvironment.getApplication()
        db = Room.inMemoryDatabaseBuilder(ctx, KiranaDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        db.close()
        server.shutdown()
    }

    private fun makeContainer(catalogRepo: CatalogRepository = CatalogRepository(db.catalog())): AppContainer {
        val ctx: Context = RuntimeEnvironment.getApplication()
        return AppContainer(
            context = ctx,
            settings = SettingsStore(ctx, plainCipher),
            database = db,
            catalogRepo = catalogRepo,
            feedback = noopFeedback,
        )
    }

    private fun pumpUntil(timeoutMs: Long = 3_000, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            ShadowLooper.shadowMainLooper().idleFor(Duration.ofMillis(20))
            if (predicate()) return
            Thread.sleep(20)
        }
        ShadowLooper.shadowMainLooper().idle()
    }

    @Test
    fun `malformed server address sets loadError instead of throwing`() {
        val container = makeContainer()
        runBlocking { container.settings.savePinAndServer("4821", "not a url") }
        val vm = MainViewModel(container)
        pumpUntil { vm.settings.value?.pin == "4821" }

        vm.loadRecentBills()
        pumpUntil { vm.loadError.value != null }

        assertEquals("Invalid server address", vm.loadError.value)
        assertFalse(vm.recentBills.value.loading)
    }

    @Test
    fun `500 from sessions sets loadError and resets loading flag`() {
        server.enqueue(MockResponse().setResponseCode(500).setBody("""{"error":"Database down"}"""))
        val container = makeContainer()
        runBlocking { container.settings.savePinAndServer("4821", server.url("/").toString().trimEnd('/')) }
        val vm = MainViewModel(container)
        pumpUntil { vm.settings.value?.pin == "4821" }

        vm.loadRecentBills()
        pumpUntil { !vm.recentBills.value.loading && vm.loadError.value != null }

        assertFalse(vm.recentBills.value.loading)
        assertNotNull(vm.loadError.value)
    }

    @Test
    fun `stale slower suggestion query is cancelled so newer query wins`() {
        val sugar = CatalogItemEntity("i1", "Chini (Sugar)", "kg", "loose_weight", 44.0, "Staples", true, null, null)
        val chana = CatalogItemEntity("i2", "Chana Dal", "kg", "loose_weight", 80.0, "Pulses", true, null, null)

        val slowCatalog = object : CatalogRepository(db.catalog()) {
            override suspend fun searchSuggestions(query: String, limit: Int): List<CatalogItemEntity> {
                return when (query) {
                    "c" -> {
                        delay(400)
                        listOf(chana)
                    }
                    "ch" -> {
                        delay(20)
                        listOf(sugar)
                    }
                    else -> emptyList()
                }
            }
        }

        val vm = MainViewModel(makeContainer(slowCatalog))
        vm.onSuggestionQuery("c")
        // Advance past the 120 ms debounce so "c" actually enters searchSuggestions("c") (400 ms delay),
        // then fire "ch" while "c" is still in flight.
        ShadowLooper.shadowMainLooper().idleFor(Duration.ofMillis(130))
        vm.onSuggestionQuery("ch")

        pumpUntil(2_000) { vm.suggestions.value == listOf(sugar) }
        ShadowLooper.shadowMainLooper().idleFor(Duration.ofMillis(500))

        assertEquals(listOf(sugar), vm.suggestions.value)
    }
}
