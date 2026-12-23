package com.example.kiranavoicebilling

import android.content.Context
import androidx.room.Room
import com.example.kiranavoicebilling.core.audio.Earcon
import com.example.kiranavoicebilling.core.data.db.KiranaDatabase
import com.example.kiranavoicebilling.core.data.prefs.PinCipher
import com.example.kiranavoicebilling.core.data.prefs.SettingsStore
import com.example.kiranavoicebilling.voice.Feedback
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
class MainViewModelSignOutTest {

    private lateinit var db: KiranaDatabase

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
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun makeContainer(): AppContainer {
        val ctx: Context = RuntimeEnvironment.getApplication()
        return AppContainer(
            context = ctx,
            settings = SettingsStore(ctx, plainCipher),
            database = db,
            feedback = noopFeedback,
        )
    }

    private fun pumpUntil(timeoutMs: Long = 3_000, predicate: () -> Boolean) {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            ShadowLooper.idleMainLooper()
            if (predicate()) return
            Thread.sleep(20)
        }
        ShadowLooper.idleMainLooper()
    }

    @Test
    fun `401 and sign-in preserve custom server address and lastSessionId, changing server clears lastSessionId`() {
        val container = makeContainer()
        val customUrl = "https://custom-kirana.run.app"
        runBlocking {
            container.settings.savePinAndServer("4821", customUrl)
            container.settings.saveLastSession("sess-42")
        }

        val vm = MainViewModel(container)
        pumpUntil { vm.settings.value?.pin == "4821" }

        // Simulate PinScreen submitting the unchanged address (in old code PinScreen passed null)
        // After Q2.3, PinScreen passes the normalized address, and signing in to the same server keeps lastSessionId.
        runBlocking { container.settings.clearPin() }
        vm.submitPin("4821", customUrl)
        pumpUntil { vm.settings.value?.pin == "4821" }
        val afterSameServer = runBlocking { container.settings.settings.first() }
        assertEquals(customUrl, afterSameServer.serverUrl)
        assertEquals("sess-42", afterSameServer.lastSessionId)

        // Changing to a different server clears lastSessionId
        vm.submitPin("4821", "https://other-kirana.run.app")
        pumpUntil { vm.settings.value?.serverUrl == "https://other-kirana.run.app" }
        val afterChangedServer = runBlocking { container.settings.settings.first() }
        assertNull("Switching servers must clear lastSessionId", afterChangedServer.lastSessionId)
    }

    @Test
    fun `signOut clears pin and in-memory voice session while keeping serverUrl and lastSessionId`() {
        val container = makeContainer()
        val customUrl = "https://custom-kirana.run.app"
        runBlocking {
            container.settings.savePinAndServer("4821", customUrl)
            container.settings.saveLastSession("sess-77")
        }

        val vm = MainViewModel(container)
        pumpUntil { vm.settings.value?.pin == "4821" }

        vm.signOut()
        pumpUntil { vm.settings.value?.pin == null }

        val afterSignOut = runBlocking { container.settings.settings.first() }
        assertNull(afterSignOut.pin)
        assertEquals(customUrl, afterSignOut.serverUrl)
        assertEquals("sess-77", afterSignOut.lastSessionId)
        assertNull(vm.voice.state.value.session)
        assertNull(vm.voice.state.value.failureCode)
        assertNull(vm.voice.state.value.message)
    }
}
