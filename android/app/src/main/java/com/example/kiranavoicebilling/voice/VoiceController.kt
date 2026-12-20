package com.example.kiranavoicebilling.voice

import com.example.kiranavoicebilling.core.audio.MicCapture
import com.example.kiranavoicebilling.core.audio.UtteranceGate
import com.example.kiranavoicebilling.core.data.net.SocketConfig
import com.example.kiranavoicebilling.core.data.net.SocketState
import com.example.kiranavoicebilling.core.data.net.VoiceSocket
import com.example.kiranavoicebilling.core.data.net.protocol.ClientMessage
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.data.net.protocol.SessionDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient

enum class Connection { Disconnected, Connecting, Connected, Failed }

data class VoiceUiState(
    val connection: Connection = Connection.Disconnected,
    val geminiConfigured: Boolean = false,
    val session: SessionDto? = null,
    /** listening | processing | ready | idle, from the server's `status_change`. */
    val voiceStatus: String = "idle",
    val micRunning: Boolean = false,
    val holding: Boolean = false,
    val message: String? = null,
    /** HTTP code of a failed upgrade (401 = wrong PIN, 429 = rate limited). */
    val failureCode: Int? = null,
)

/**
 * Minimal P1.5 glue: one socket, one warm mic, one utterance gate.
 * Reconnect/backoff, the PTT state machine and earcons arrive in P2.1-P2.3.
 */
class VoiceController(
    private val okHttp: OkHttpClient,
    private val scope: CoroutineScope,
    private val clientInfo: String,
) {
    private val _state = MutableStateFlow(VoiceUiState())
    val state: StateFlow<VoiceUiState> = _state.asStateFlow()

    private val _refresh = MutableSharedFlow<String>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Emits a bill id whenever its lines must be re-fetched from `GET /api/session-items`. */
    val refreshRequests: SharedFlow<String> = _refresh.asSharedFlow()

    @Volatile
    private var socket: VoiceSocket? = null
    private var jobs = emptyList<Job>()

    // Order matters: mic_stop is sent from onTurnComplete, after the gate has sent the last audio frame.
    private val gate = UtteranceGate(
        sink = { pcm -> socket?.sendAudio(pcm) ?: false },
        onTurnComplete = { t -> socket?.send(ClientMessage.MicStop(t.audioMsSent, t.prerollMs)) },
    )
    private val mic = MicCapture(onFrame = gate::onFrame)

    fun connect(baseUrl: String, pin: String, sessionId: String?) {
        disconnect()
        _state.update { it.copy(connection = Connection.Connecting, failureCode = null, message = null) }
        val s = VoiceSocket(okHttp, scope)
        socket = s
        jobs = listOf(
            scope.launch { s.incoming.collect(::onServerMessage) },
            scope.launch { s.state.collect { onSocketState(s, it) } },
        )
        try {
            s.connect(SocketConfig(baseUrl = baseUrl, pin = pin, sessionId = sessionId, clientInfo = clientInfo))
        } catch (e: IllegalArgumentException) {
            _state.update { it.copy(connection = Connection.Failed, message = "Invalid server address") }
        }
    }

    fun disconnect() {
        jobs.forEach { it.cancel() }
        jobs = emptyList()
        gate.cancel()
        socket?.close()
        socket = null
        _state.update { it.copy(connection = Connection.Disconnected, holding = false, voiceStatus = "idle") }
    }

    fun startMic() {
        mic.start()
        _state.update { it.copy(micRunning = mic.state.value == MicCapture.MicState.Running) }
    }

    fun stopMic() {
        gate.cancel()
        mic.stop()
        _state.update { it.copy(micRunning = false, holding = false) }
    }

    /** Begins a spoken turn. Returns false if voice is not ready (offline or mic not running). */
    fun press(): Boolean {
        val s = socket
        if (s == null || !s.isOpen) {
            _state.update { it.copy(message = "Voice offline - type the item") }
            return false
        }
        if (!_state.value.micRunning) {
            _state.update { it.copy(message = "Microphone is not ready") }
            return false
        }
        s.send(ClientMessage.MicStart)
        gate.press()
        _state.update { it.copy(holding = true) }
        return true
    }

    fun release() {
        gate.release()
        _state.update { it.copy(holding = false) }
    }

    private fun onSocketState(source: VoiceSocket, st: SocketState) {
        if (source !== socket) return
        when (st) {
            SocketState.Idle, SocketState.Connecting -> Unit
            SocketState.Open -> Unit // Connected is declared on connection_ack
            is SocketState.Closed -> _state.update { it.copy(connection = Connection.Disconnected, holding = false) }
            is SocketState.Failed -> {
                gate.cancel()
                _state.update {
                    it.copy(
                        connection = Connection.Failed,
                        holding = false,
                        failureCode = st.httpCode,
                        message = when (st.httpCode) {
                            401 -> "Wrong PIN"
                            429 -> "Too many wrong PIN attempts - try again in 5 minutes"
                            else -> "Cannot reach the server"
                        },
                    )
                }
            }
        }
    }

    private fun onServerMessage(msg: ServerMessage) {
        when (msg) {
            is ServerMessage.ConnectionAck -> {
                _state.update {
                    it.copy(connection = Connection.Connected, geminiConfigured = msg.geminiConfigured, session = msg.session)
                }
                msg.session?.let { _refresh.tryEmit(it.sessionId) }
            }
            is ServerMessage.SessionUpdated -> {
                _state.update { it.copy(session = msg.session) }
                _refresh.tryEmit(msg.session.sessionId)
            }
            is ServerMessage.StatusChange -> _state.update { it.copy(voiceStatus = msg.status) }
            is ServerMessage.BillItemsChanged -> _refresh.tryEmit(msg.sessionId)
            is ServerMessage.ToolResult -> {
                _state.update { it.copy(message = msg.message ?: it.message) }
                if (msg.status == "ok") _state.value.session?.let { _refresh.tryEmit(it.sessionId) }
            }
            is ServerMessage.ItemConfirmationRequired ->
                _state.update { it.copy(message = "Unclear item \"${msg.itemName}\" - confirm on the web app for now") }
            is ServerMessage.Error -> _state.update { it.copy(message = msg.message ?: msg.code) }
            else -> Unit
        }
    }
}
