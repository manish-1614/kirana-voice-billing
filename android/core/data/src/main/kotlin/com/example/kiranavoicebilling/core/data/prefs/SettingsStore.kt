package com.example.kiranavoicebilling.core.data.prefs

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** A/B audio capture source toggle in the debug sheet (P2.4). */
enum class AudioSourceMode {
    /** Default: VOICE_RECOGNITION with NS/AGC off for natural Hinglish transcription. */
    VOICE_RECOGNITION,

    /** Alternative: VOICE_COMMUNICATION with platform NoiseSuppressor enabled when available. */
    VOICE_COMMUNICATION_NS,
}

/** Warm microphone policy (P2.4). Android 12+ shows the green mic indicator whenever warm. */
enum class WarmMicMode {
    ALWAYS_FOREGROUND,
    ON_TOUCH_COOLDOWN_60S,
}

data class Settings(
    val pin: String? = null,
    /** Overrides BuildConfig.BASE_URL, e.g. a LAN address while testing on a real phone. */
    val serverUrl: String? = null,
    val lastSessionId: String? = null,
    val keepScreenOn: Boolean = true,
    val audioSourceMode: AudioSourceMode = AudioSourceMode.VOICE_RECOGNITION,
    val warmMicMode: WarmMicMode = WarmMicMode.ALWAYS_FOREGROUND,
    val pinInQueryFallback: Boolean = false,
    /** Stable key (`type:productName`) for preferred mic input; null or "default" = system default. */
    val preferredMicKey: String? = null,
)

private val Context.settingsDataStore by preferencesDataStore(name = "kirana_settings")

/**
 * App settings in DataStore. The PIN is encrypted at rest using an Android Keystore AES-GCM key
 * ([AndroidKeystorePinCipher], alias `kirana_pin`). Legacy plaintext `pin` entries from P1.5 are
 * migrated automatically on write/first read via [migratePlaintextPinIfNeeded].
 */
class SettingsStore(
    private val context: Context,
    private val pinCipher: PinCipher = AndroidKeystorePinCipher(),
) {

    val settings: Flow<Settings> = context.settingsDataStore.data.map { it.toSettings() }

    /** Migrates any legacy P1.5 plaintext PIN into [PIN_ENC] and removes the plaintext key. */
    suspend fun migratePlaintextPinIfNeeded() {
        context.settingsDataStore.edit { prefs ->
            val legacy = prefs[PIN_LEGACY]
            if (!legacy.isNullOrBlank()) {
                prefs[PIN_ENC] = pinCipher.encrypt(legacy)
                prefs.remove(PIN_LEGACY)
            }
        }
    }

    suspend fun savePinAndServer(pin: String, serverUrl: String?) {
        context.settingsDataStore.edit {
            it[PIN_ENC] = pinCipher.encrypt(pin)
            it.remove(PIN_LEGACY)
            if (serverUrl.isNullOrBlank()) it.remove(SERVER_URL) else it[SERVER_URL] = serverUrl.trim()
        }
    }

    suspend fun clearPin() {
        context.settingsDataStore.edit {
            it.remove(PIN_ENC)
            it.remove(PIN_LEGACY)
        }
    }

    /** Clears PIN while keeping serverUrl and lastSessionId so re-signing resumes the bill. */
    suspend fun signOut() = clearPin()

    suspend fun saveLastSession(sessionId: String) {
        context.settingsDataStore.edit { it[LAST_SESSION] = sessionId }
    }

    suspend fun clearLastSession() {
        context.settingsDataStore.edit { it.remove(LAST_SESSION) }
    }

    suspend fun setKeepScreenOn(enabled: Boolean) {
        context.settingsDataStore.edit { it[KEEP_SCREEN_ON] = enabled }
    }

    suspend fun setAudioSourceMode(mode: AudioSourceMode) {
        context.settingsDataStore.edit { it[AUDIO_SOURCE] = mode.name }
    }

    suspend fun setWarmMicMode(mode: WarmMicMode) {
        context.settingsDataStore.edit { it[WARM_MIC] = mode.name }
    }

    suspend fun setPinInQueryFallback(enabled: Boolean) {
        context.settingsDataStore.edit { it[PIN_IN_QUERY] = enabled }
    }

    suspend fun setPreferredMicKey(key: String?) {
        context.settingsDataStore.edit {
            if (key.isNullOrBlank() || key == "default") it.remove(PREFERRED_MIC_KEY)
            else it[PREFERRED_MIC_KEY] = key
        }
    }

    private fun Preferences.toSettings(): Settings {
        val decrypted = this[PIN_ENC]?.let(pinCipher::decrypt)
        val pin = decrypted ?: this[PIN_LEGACY]
        val audioMode = this[AUDIO_SOURCE]?.let { name ->
            AudioSourceMode.entries.firstOrNull { it.name == name }
        } ?: AudioSourceMode.VOICE_RECOGNITION
        val warmMode = this[WARM_MIC]?.let { name ->
            WarmMicMode.entries.firstOrNull { it.name == name }
        } ?: WarmMicMode.ALWAYS_FOREGROUND
        return Settings(
            pin = pin,
            serverUrl = this[SERVER_URL],
            lastSessionId = this[LAST_SESSION],
            keepScreenOn = this[KEEP_SCREEN_ON] ?: true,
            audioSourceMode = audioMode,
            warmMicMode = warmMode,
            pinInQueryFallback = this[PIN_IN_QUERY] ?: false,
            preferredMicKey = this[PREFERRED_MIC_KEY],
        )
    }

    private companion object {
        val PIN_LEGACY = stringPreferencesKey("pin")
        val PIN_ENC = stringPreferencesKey("pin_enc")
        val SERVER_URL = stringPreferencesKey("server_url")
        val LAST_SESSION = stringPreferencesKey("last_session_id")
        val KEEP_SCREEN_ON = booleanPreferencesKey("keep_screen_on")
        val AUDIO_SOURCE = stringPreferencesKey("audio_source_mode")
        val WARM_MIC = stringPreferencesKey("warm_mic_mode")
        val PIN_IN_QUERY = booleanPreferencesKey("pin_in_query_fallback")
        val PREFERRED_MIC_KEY = stringPreferencesKey("preferred_mic_key")
    }
}
