package com.example.kiranavoicebilling.voice

import android.media.AudioDeviceInfo
import android.media.MediaRecorder
import com.example.kiranavoicebilling.core.audio.Earcon
import com.example.kiranavoicebilling.core.audio.MicCapture
import com.example.kiranavoicebilling.core.audio.PttHost
import com.example.kiranavoicebilling.core.audio.PttSnapshot
import com.example.kiranavoicebilling.core.audio.PttState
import com.example.kiranavoicebilling.core.audio.PttStateMachine
import com.example.kiranavoicebilling.core.audio.UtteranceGate
import com.example.kiranavoicebilling.core.data.net.ConnectionManager
import com.example.kiranavoicebilling.core.data.net.LinkState
import com.example.kiranavoicebilling.core.data.net.SocketConfig
import com.example.kiranavoicebilling.core.data.net.VoiceSocket
import com.example.kiranavoicebilling.core.data.net.protocol.ClientMessage
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.data.net.protocol.SessionDto
import com.example.kiranavoicebilling.core.data.prefs.AudioSourceMode
import com.example.kiranavoicebilling.core.data.prefs.WarmMicMode
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient

enum class Connection { Disconnected, Connecting, Reconnecting, Connected, Failed }

data class TurnDiagnostics(
    val turnId: Int = 0,
    val holdMs: Long = 0,
    val prerollMs: Long = 0,
    val geminiLiveMs: Long = 0,
    val dbCommitMs: Long = 0,
    val totalMs: Long = 0,
)

data class VoiceUiState(
    val connection: Connection = Connection.Disconnected,
    /** An attempt has failed since the last answer from the server or the last manual retry. */
    val serverUnreachable: Boolean = false,
    val geminiConfigured: Boolean = false,
    val session: SessionDto? = null,
    /** listening | processing | ready | idle, from the server's `status_change`. */
    val voiceStatus: String = "idle",
    val micRunning: Boolean = false,
    /** Another app has taken the microphone; ours delivers silence. */
    val micSilenced: Boolean = false,
    /** Push-to-talk lifecycle (hold rules, slow indicator, notices). */
    val ptt: PttSnapshot = PttSnapshot(),
    /** Active pending ambiguity awaiting explicit operator confirmation (cleared on reconnect, A11). */
    val pendingConfirmation: ServerMessage.ItemConfirmationRequired? = null,
    /** Active pending voice catalogue write awaiting Save/Cancel (cleared on reconnect, R1.3). */
    val pendingCatalogConfirmation: ServerMessage.CatalogConfirmationRequired? = null,
    /** Non-null when server reports `minAndroidVersionCode` newer than this APK. */
    val updateRequired: Boolean = false,
    val diagnostics: TurnDiagnostics = TurnDiagnostics(),
    val message: String? = null,
    /** HTTP code of a failed upgrade (401 = wrong PIN, 429 = rate limited). */
    val failureCode: Int? = null,
) {
    /** The finger is down and a turn is being captured. */
    val holding: Boolean get() = ptt.state == PttState.Pressed || ptt.state == PttState.Streaming
    val isFinalized: Boolean get() = session?.status == "finalized" || session?.status == "closed"
}

/** Platform feedback the controller needs; implemented by the app, no-op in tests. */
interface Feedback {
    fun haptic()
    fun earcon(earcon: Earcon)
}

/**
 * Glue: one socket, one warm mic, one utterance gate, driven by the [PttStateMachine].
 * Reconnect, backoff and the 30 s background grace live in [ConnectionManager].
 *
 * [scope] must run on the main thread: the state machine is single-threaded and audio-thread
 * events (tail finished, refused frames) are posted onto it.
 */
class VoiceController(
    private val okHttp: OkHttpClient,
    private val scope: CoroutineScope,
    private val clientInfo: String,
    private val appVersionCode: Int,
    private val feedback: Feedback,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private val _state = MutableStateFlow(VoiceUiState())
    val state: StateFlow<VoiceUiState> = _state.asStateFlow()

    private val _events = MutableStateFlow<List<String>>(emptyList())
    val events: StateFlow<List<String>> = _events.asStateFlow()

    private val _refresh = MutableSharedFlow<String>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Emits a bill id whenever its lines must be re-fetched from `GET /api/session-items`. */
    val refreshRequests: SharedFlow<String> = _refresh.asSharedFlow()

    private val _catalogRefresh = MutableSharedFlow<Unit>(extraBufferCapacity = 4, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Emits whenever the server notifies `catalog_changed`. */
    val catalogRefreshRequests: SharedFlow<Unit> = _catalogRefresh.asSharedFlow()

    private val link = ConnectionManager(okHttp, scope)
    private val socket: VoiceSocket? get() = link.current
    private var hadConnection = false
    private var initialSessionId: String? = null
    @Volatile
    private var pinInQueryFallback = false
    private var audioSourceMode = AudioSourceMode.VOICE_RECOGNITION
    private var warmMicMode = WarmMicMode.ALWAYS_FOREGROUND
    private var micGranted = false
    private var inForeground = false
    private var cooldownJob: Job? = null
    private var turnCounter = 0
    private var turnStartMs = 0L

    // Order matters: mic_stop is sent from onTurnComplete, after the gate has sent the last audio frame.
    private val gate = UtteranceGate(
        sink = { pcm ->
            val ok = socket?.sendAudio(pcm) ?: false
            if (!ok) scope.launch { ptt.onSinkRefused() }
            ok
        },
        onTurnComplete = { t ->
            val holdMs = (clock() - turnStartMs).coerceAtLeast(0L)
            socket?.send(ClientMessage.MicStop(t.audioMsSent, t.prerollMs))
            scope.launch {
                _state.update {
                    it.copy(diagnostics = it.diagnostics.copy(turnId = turnCounter, holdMs = holdMs, prerollMs = t.prerollMs))
                }
                logEvent("turn#$turnCounter stop hold=${holdMs}ms audio=${t.audioMsSent}ms preroll=${t.prerollMs}ms")
                ptt.onTailComplete()
                scheduleCooldownIfNeeded()
            }
        },
    )
    private val mic = MicCapture(onFrame = gate::onFrame)

    val micLevel: Float get() = mic.level

    private val ptt: PttStateMachine = PttStateMachine(
        host = object : PttHost {
            override fun startTurn() {
                turnCounter += 1
                turnStartMs = clock()
                cooldownJob?.cancel()
                logEvent("turn#$turnCounter start")
                socket?.send(ClientMessage.MicStart)
                gate.press()
            }

            override fun endTurn() = gate.release()

            override fun cancelTurn() {
                logEvent("turn#$turnCounter cancel")
                gate.cancel()
                socket?.send(ClientMessage.MicCancel)
                scheduleCooldownIfNeeded()
            }

            override fun haptic() = feedback.haptic()
            override fun earcon(earcon: Earcon) = feedback.earcon(earcon)
        },
        clock = clock,
    )
    private var timerJob: Job? = null

    init {
        ptt.listener = { snap ->
            _state.update { it.copy(ptt = snap) }
            restartTimer()
        }
        scope.launch { link.messages.collect(::onServerMessage) }
        scope.launch { link.link.collect(::onLink) }
        scope.launch { mic.silenced.collect { s -> _state.update { it.copy(micSilenced = s) } } }
        scope.launch {
            // A fresh socket cannot carry pending ambiguity state from the old one (plan A11).
            link.epoch.collect { ep ->
                if (ep > 0) logEvent("ws open (epoch=$ep)")
                _state.update { it.copy(voiceStatus = "idle", pendingConfirmation = null, pendingCatalogConfirmation = null) }
            }
        }
    }

    private fun restartTimer() {
        timerJob?.cancel()
        val deadline = ptt.nextDeadline() ?: return
        timerJob = scope.launch {
            delay((deadline - clock()).coerceAtLeast(0))
            ptt.tick()
        }
    }

    private fun logEvent(msg: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        val line = "$ts  $msg"
        _events.update { list -> (list + line).takeLast(MAX_EVENTS) }
    }

    fun clearEvents() {
        _events.value = emptyList()
    }

    val isStarted: Boolean get() = link.isStarted

    fun updateSettings(
        audioSource: AudioSourceMode,
        warmMode: WarmMicMode,
        pinInQuery: Boolean,
    ) {
        val sourceChanged = audioSource != audioSourceMode
        audioSourceMode = audioSource
        warmMicMode = warmMode
        pinInQueryFallback = pinInQuery
        if (sourceChanged) {
            mic.audioSource = when (audioSource) {
                AudioSourceMode.VOICE_RECOGNITION -> MediaRecorder.AudioSource.VOICE_RECOGNITION
                AudioSourceMode.VOICE_COMMUNICATION_NS -> MediaRecorder.AudioSource.VOICE_COMMUNICATION
            }
            mic.enableNoiseSuppressor = audioSource == AudioSourceMode.VOICE_COMMUNICATION_NS
            if (_state.value.micRunning) {
                mic.stop()
                mic.start()
                _state.update { it.copy(micRunning = mic.state.value == MicCapture.MicState.Running) }
            }
            logEvent("audio source -> $audioSource")
        }
        if (inForeground && micGranted) {
            if (warmMicMode == WarmMicMode.ALWAYS_FOREGROUND) {
                cooldownJob?.cancel()
                startMic()
            } else if (!_state.value.holding) {
                scheduleCooldownIfNeeded()
            }
        }
    }

    private fun scheduleCooldownIfNeeded() {
        if (warmMicMode != WarmMicMode.ON_TOUCH_COOLDOWN_60S) return
        cooldownJob?.cancel()
        cooldownJob = scope.launch {
            delay(MIC_COOLDOWN_MS)
            if (!_state.value.holding && warmMicMode == WarmMicMode.ON_TOUCH_COOLDOWN_60S) {
                stopMic()
                logEvent("mic cooled down after 60s")
            }
        }
    }

    /** Starts (or restarts) the self-healing connection. The latest bound session is re-sent on every reconnect. */
    fun connect(baseUrl: String, pin: String, sessionId: String?) {
        hadConnection = false
        initialSessionId = sessionId
        _state.update { it.copy(connection = Connection.Connecting, serverUnreachable = false, failureCode = null, message = null) }
        logEvent("connecting $baseUrl")
        link.start {
            SocketConfig(
                baseUrl = baseUrl,
                pin = pin,
                sessionId = _state.value.session?.sessionId ?: initialSessionId,
                clientInfo = clientInfo,
                pinInQuery = pinInQueryFallback,
            )
        }
    }

    fun disconnect() {
        link.reset()
        cooldownJob?.cancel()
        stopMic()
        _state.update {
            it.copy(
                connection = Connection.Disconnected,
                serverUnreachable = false,
                geminiConfigured = false,
                session = null,
                voiceStatus = "idle",
                pendingConfirmation = null,
                pendingCatalogConfirmation = null,
                message = null,
                failureCode = null,
            )
        }
    }

    fun clearSession() {
        _state.update {
            it.copy(
                session = null,
                pendingConfirmation = null,
                message = null,
            )
        }
    }

    fun ensureMicIfForeground(granted: Boolean) {
        micGranted = granted
        if (inForeground && granted && warmMicMode == WarmMicMode.ALWAYS_FOREGROUND && !_state.value.micRunning) {
            startMic()
        }
    }

    fun onAppForeground(granted: Boolean) {
        inForeground = true
        micGranted = granted
        if (granted && warmMicMode == WarmMicMode.ALWAYS_FOREGROUND) startMic()
        link.onForeground()
    }

    fun onAppBackground() {
        inForeground = false
        cooldownJob?.cancel()
        stopMic()
        link.onBackground()
    }

    fun onNetworkAvailable() {
        logEvent("network available")
        link.onNetworkAvailable()
    }

    /**
     * Cuts a running backoff short on the existing connection loop instead of starting a second loop.
     * Returns `false` when the link is stopped or failed and needs a fresh [connect] call.
     */
    fun reconnectNow(): Boolean {
        return when (link.link.value) {
            is LinkState.Backoff, is LinkState.Connecting -> {
                logEvent("manual reconnect (kick backoff)")
                _state.update { it.copy(serverUnreachable = false) }
                link.onNetworkAvailable()
                true
            }
            LinkState.Connected -> true
            is LinkState.AuthFailed, LinkState.BadAddress, LinkState.Stopped -> false
        }
    }

    fun setPreferredInputDevice(device: AudioDeviceInfo?, label: String) {
        mic.setPreferredInputDevice(device)
        logEvent("mic input -> $label")
    }

    fun startMic() {
        mic.start()
        val running = mic.state.value == MicCapture.MicState.Running
        _state.update { it.copy(micRunning = running) }
    }

    fun onPause() {
        ptt.onPause()
        gate.cancel()
    }

    fun stopMic() {
        ptt.onPause()
        gate.cancel()
        mic.stop()
        _state.update { it.copy(micRunning = false) }
    }

    /** Finger down. Returns true if a turn started; refusals publish a [PttSnapshot.notice]. */
    fun press(pointerId: Int): Boolean {
        if (warmMicMode == WarmMicMode.ON_TOUCH_COOLDOWN_60S && micGranted && !_state.value.micRunning) {
            startMic()
        }
        return ptt.press(
            pointerId,
            socketOpen = socket?.isOpen == true,
            micReady = _state.value.micRunning && !_state.value.micSilenced,
        )
    }

    fun release(pointerId: Int) = ptt.release(pointerId)
    fun pointerCancelled(pointerId: Int) = ptt.pointerCancelled(pointerId)
    fun clearNotice() = ptt.clearNotice()

    // Deterministic WS controls (P3.4 / P3.5)
    fun finalizeBill(): Boolean = (socket?.send(ClientMessage.FinalizeBill) == true).also {
        if (it) logEvent("send finalize_bill")
    }

    fun reopenBill(tokenNumber: Int): Boolean = (socket?.send(ClientMessage.ReopenBill(tokenNumber)) == true).also {
        if (it) logEvent("send reopen_bill #$tokenNumber")
    }

    fun startNewBill(): Boolean = (socket?.send(ClientMessage.StartNewBill) == true).also {
        if (it) {
            _state.update { st -> st.copy(pendingConfirmation = null, pendingCatalogConfirmation = null) }
            logEvent("send start_new_bill")
        }
    }

    fun switchSession(sessionId: String): Boolean = (socket?.send(ClientMessage.SwitchSession(sessionId)) == true).also {
        if (it) {
            _state.update { st -> st.copy(pendingConfirmation = null, pendingCatalogConfirmation = null) }
            logEvent("send switch_session")
        }
    }

    fun sendUserText(text: String): Boolean = (socket?.send(ClientMessage.UserText(text)) == true).also {
        if (it) logEvent("send user_text")
    }

    fun confirmPendingItem(pendingId: String, selectedCandidateId: String): Boolean =
        (socket?.send(ClientMessage.ConfirmPendingItem(pendingId, selectedCandidateId)) == true).also {
            if (it) logEvent("confirm pending $pendingId")
        }

    fun dismissPendingItem(pendingId: String): Boolean =
        (socket?.send(ClientMessage.DismissPendingItem(pendingId)) == true).also {
            if (it) logEvent("dismiss pending $pendingId")
        }

    fun confirmPendingCatalog(pendingId: String): Boolean =
        (socket?.send(ClientMessage.ConfirmPendingCatalog(pendingId)) == true).also {
            if (it) logEvent("confirm catalog $pendingId")
        }

    fun dismissPendingCatalog(pendingId: String): Boolean =
        (socket?.send(ClientMessage.DismissPendingCatalog(pendingId)) == true).also {
            if (it) logEvent("dismiss catalog $pendingId")
        }

    private fun onLink(st: LinkState) {
        when (st) {
            is LinkState.Connecting ->
                _state.update { it.copy(connection = if (hadConnection) Connection.Reconnecting else Connection.Connecting) }
            LinkState.Connected -> hadConnection = true
            is LinkState.Backoff -> {
                ptt.onSocketClosed()
                logEvent("ws backoff attempt=${st.attempt} delay=${st.delayMs}ms")
                _state.update { it.copy(connection = Connection.Reconnecting, serverUnreachable = true, voiceStatus = "idle", pendingConfirmation = null, pendingCatalogConfirmation = null) }
            }
            is LinkState.AuthFailed -> {
                ptt.onSocketClosed()
                logEvent("ws auth failed http=${st.httpCode}")
                _state.update {
                    it.copy(
                        connection = Connection.Failed,
                        failureCode = st.httpCode,
                        pendingConfirmation = null,
                        pendingCatalogConfirmation = null,
                        message = if (st.httpCode == 429) "Too many wrong PIN attempts - try again in 5 minutes" else "Wrong PIN",
                    )
                }
            }
            LinkState.BadAddress ->
                _state.update { it.copy(connection = Connection.Failed, message = "Invalid server address") }
            LinkState.Stopped -> {
                ptt.onSocketClosed()
                _state.update { it.copy(connection = Connection.Disconnected, voiceStatus = "idle", pendingConfirmation = null, pendingCatalogConfirmation = null) }
            }
        }
    }

    private fun onServerMessage(msg: ServerMessage) {
        when (msg) {
            is ServerMessage.ConnectionAck -> {
                val outdated = msg.minAndroidVersionCode > 0 && appVersionCode < msg.minAndroidVersionCode
                logEvent("ack proto=${msg.protocolVersion} gemini=${msg.geminiConfigured}")
                _state.update {
                    it.copy(
                        connection = Connection.Connected,
                        serverUnreachable = false,
                        geminiConfigured = msg.geminiConfigured,
                        session = msg.session,
                        updateRequired = outdated,
                        pendingConfirmation = null,
                        pendingCatalogConfirmation = null,
                    )
                }
                msg.session?.let { _refresh.tryEmit(it.sessionId) }
            }
            is ServerMessage.SessionUpdated -> {
                logEvent("session_updated #${msg.session.customerNumber} (${msg.session.status})")
                _state.update { it.copy(session = msg.session, message = msg.message) }
                _refresh.tryEmit(msg.session.sessionId)
            }
            is ServerMessage.StatusChange -> {
                _state.update { it.copy(voiceStatus = msg.status) }
                if (msg.status == "idle" || msg.status == "ready") ptt.onServerResult()
            }
            is ServerMessage.BillItemsChanged -> _refresh.tryEmit(msg.sessionId)
            is ServerMessage.CatalogChanged -> {
                logEvent("catalog_changed")
                _catalogRefresh.tryEmit(Unit)
            }
            is ServerMessage.ToolResult -> {
                ptt.onServerResult()
                msg.earcon?.let { name -> earconByName(name)?.let(feedback::earcon) }
                msg.latency?.let { lat ->
                    _state.update {
                        it.copy(
                            diagnostics = it.diagnostics.copy(
                                geminiLiveMs = lat.geminiLiveMs,
                                dbCommitMs = lat.dbCommitMs,
                                totalMs = lat.totalMs,
                            ),
                        )
                    }
                }
                logEvent("tool_result ${msg.tool}=${msg.status}")
                _state.update { it.copy(message = msg.message ?: it.message) }
                if (msg.status == "ok") _state.value.session?.let { _refresh.tryEmit(it.sessionId) }
            }
            is ServerMessage.ItemConfirmationRequired -> {
                ptt.onServerResult()
                logEvent("ambiguity ${msg.pendingId} (${msg.candidates.size} candidates)")
                _state.update { it.copy(pendingConfirmation = msg, message = null) }
            }
            is ServerMessage.CatalogConfirmationRequired -> {
                ptt.onServerResult()
                logEvent("catalog confirm ${msg.pendingId} (${msg.action})")
                _state.update { it.copy(pendingCatalogConfirmation = msg, message = null) }
            }
            is ServerMessage.CatalogConfirmationResult -> {
                logEvent("catalog_confirmation_result ${msg.status}")
                _state.update {
                    it.copy(
                        pendingCatalogConfirmation = if (it.pendingCatalogConfirmation?.pendingId == msg.pendingId) null else it.pendingCatalogConfirmation,
                        message = msg.message,
                    )
                }
                if (msg.status == "ok") _catalogRefresh.tryEmit(Unit)
            }
            is ServerMessage.ConfirmationResult -> {
                logEvent("confirmation_result ${msg.status}")
                _state.update {
                    it.copy(
                        pendingConfirmation = if (it.pendingConfirmation?.pendingId == msg.pendingId) null else it.pendingConfirmation,
                        message = msg.message,
                    )
                }
                if (msg.status == "ok") _state.value.session?.let { _refresh.tryEmit(it.sessionId) }
            }
            is ServerMessage.PendingDismissed -> {
                logEvent("pending_dismissed")
                _state.update {
                    it.copy(
                        pendingConfirmation = if (it.pendingConfirmation?.pendingId == msg.pendingId) null else it.pendingConfirmation,
                        pendingCatalogConfirmation = if (it.pendingCatalogConfirmation?.pendingId == msg.pendingId) null else it.pendingCatalogConfirmation,
                    )
                }
            }
            is ServerMessage.Error -> {
                val friendly = when (msg.code) {
                    "SESSION_NOT_FOUND" -> "Selected bill was not found / चयनित बिल नहीं मिला"
                    "VOICE_RECONNECTING" -> "Voice reconnecting — please try again in a moment"
                    else -> msg.message ?: msg.code
                }
                logEvent("error code=${msg.code ?: "none"}")
                _state.update { it.copy(message = friendly) }
            }
            else -> Unit
        }
    }

    private companion object {
        const val MAX_EVENTS = 50
        const val MIC_COOLDOWN_MS = 60_000L
    }
}

private fun earconByName(name: String): Earcon? = when (name) {
    "chime" -> Earcon.Chime
    "warning" -> Earcon.Warning
    "start" -> Earcon.Start
    "stop" -> Earcon.Stop
    else -> null
}
