package com.example.kiranavoicebilling.core.data.prefs

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

data class Settings(
    val pin: String? = null,
    /** Overrides BuildConfig.BASE_URL, e.g. a LAN address while testing on a real phone. */
    val serverUrl: String? = null,
    val lastSessionId: String? = null,
)

private val Context.settingsDataStore by preferencesDataStore(name = "kirana_settings")

/**
 * App settings in DataStore. The PIN is stored in plain text for now; P2.4 moves it behind an
 * Android Keystore AES-GCM wrapper (the deprecated security-crypto library is deliberately not used).
 */
class SettingsStore(private val context: Context) {

    val settings: Flow<Settings> = context.settingsDataStore.data.map { it.toSettings() }

    suspend fun savePinAndServer(pin: String, serverUrl: String?) {
        context.settingsDataStore.edit {
            it[PIN] = pin
            if (serverUrl.isNullOrBlank()) it.remove(SERVER_URL) else it[SERVER_URL] = serverUrl.trim()
        }
    }

    suspend fun clearPin() {
        context.settingsDataStore.edit { it.remove(PIN) }
    }

    suspend fun saveLastSession(sessionId: String) {
        context.settingsDataStore.edit { it[LAST_SESSION] = sessionId }
    }

    private fun Preferences.toSettings() = Settings(this[PIN], this[SERVER_URL], this[LAST_SESSION])

    private companion object {
        val PIN = stringPreferencesKey("pin")
        val SERVER_URL = stringPreferencesKey("server_url")
        val LAST_SESSION = stringPreferencesKey("last_session_id")
    }
}
