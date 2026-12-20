package com.example.kiranavoicebilling

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.kiranavoicebilling.core.data.db.toDomain
import com.example.kiranavoicebilling.core.data.db.toEntity
import com.example.kiranavoicebilling.core.data.net.ApiException
import com.example.kiranavoicebilling.core.data.net.RestApi
import com.example.kiranavoicebilling.core.data.prefs.Settings
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceController
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class MainViewModel(private val container: AppContainer) : ViewModel() {

    val voice = VoiceController(container.okHttp, viewModelScope, container.clientInfo, container.feedback)

    /** Null until DataStore has been read once. */
    val settings: StateFlow<Settings?> =
        container.settings.settings.map<Settings, Settings?> { it }
            .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private val _loadError = MutableStateFlow<String?>(null)
    val loadError: StateFlow<String?> = _loadError

    @OptIn(ExperimentalCoroutinesApi::class)
    val lines: StateFlow<List<BillLine>> = voice.state
        .map { it.session?.sessionId }
        .distinctUntilChanged()
        .flatMapLatest { id ->
            if (id == null) flowOf(emptyList())
            else container.database.billLines().observe(id).map { rows -> rows.map { it.toDomain() } }
        }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    private var foreground = false
    private var micGranted = false

    init {
        viewModelScope.launch { voice.refreshRequests.collect(::refreshLines) }
        viewModelScope.launch {
            // Remember the bill so a restart reconnects to it instead of opening another one.
            voice.state.map { it.session?.sessionId }.distinctUntilChanged().collect { id ->
                if (id != null) container.settings.saveLastSession(id)
            }
        }
        viewModelScope.launch {
            // A wrong PIN sends the operator back to the PIN screen.
            voice.state.map { it.failureCode }.distinctUntilChanged().collect { code ->
                if (code == 401) container.settings.clearPin()
            }
        }
    }

    fun submitPin(pin: String, serverUrl: String?) {
        viewModelScope.launch {
            container.settings.savePinAndServer(pin.trim(), serverUrl)
            connectIfReady()
        }
    }

    fun onForeground(micPermissionGranted: Boolean) {
        foreground = true
        micGranted = micPermissionGranted
        if (micGranted) voice.startMic()
        viewModelScope.launch { connectIfReady() }
    }

    fun onBackground() {
        foreground = false
        voice.stopMic()
        voice.disconnect()
    }

    fun onMicPermissionResult(granted: Boolean) {
        micGranted = granted
        if (granted && foreground) voice.startMic()
    }

    fun press(pointerId: Int): Boolean = voice.press(pointerId)
    fun release(pointerId: Int) = voice.release(pointerId)
    fun pointerCancelled(pointerId: Int) = voice.pointerCancelled(pointerId)
    fun clearNotice() = voice.clearNotice()

    fun retry() {
        viewModelScope.launch { connectIfReady() }
    }

    private suspend fun connectIfReady() {
        if (!foreground) return
        val s = container.settings.settings.first()
        val pin = s.pin ?: return
        if (voice.state.value.connection == Connection.Connecting || voice.state.value.connection == Connection.Connected) return
        voice.connect(s.serverUrl ?: BuildConfig.BASE_URL, pin, s.lastSessionId)
    }

    private suspend fun refreshLines(sessionId: String) {
        val s = container.settings.settings.first()
        val pin = s.pin ?: return
        val api = RestApi(container.okHttp, s.serverUrl ?: BuildConfig.BASE_URL, pin, container.clientInfo)
        try {
            val fresh = api.sessionItems(sessionId)
            container.database.billLines().replaceForSession(sessionId, fresh.mapIndexed { i, l -> l.toEntity(i) })
            _loadError.value = null
        } catch (e: ApiException) {
            _loadError.value = "Could not load bill: ${e.message}"
        }
    }
}
