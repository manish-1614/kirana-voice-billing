package com.example.kiranavoicebilling.voice

import com.example.kiranavoicebilling.core.audio.Earcon
import com.example.kiranavoicebilling.core.audio.MicCapture
import com.example.kiranavoicebilling.core.audio.PttHost
import com.example.kiranavoicebilling.core.audio.PttSnapshot
import com.example.kiranavoicebilling.core.audio.PttState
import com.example.kiranavoicebilling.core.audio.PttStateMachine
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

enum class Connection { Disconnected, Connecting, Connected, Failed }

data class VoiceUiState(
    val connection: Connection = Connection.Disconnected,
    val geminiConfigured: Boolean = false,
    val session: SessionDto? = null,
    /** listening | processing | ready | idle, from the server's `status_change`. */
    val voiceStatus: String = "idle",
    val micRunning: Boolean = false,
    /** Push-to-talk lifecycle (hold rules, slow indicator, notices). */
    val ptt: PttSnapshot = PttSnapshot(),
    val message: String? = null,
    /** HTTP code of a failed upgrade (401 = wrong PIN, 429 = rate limited). */
    val failureCode: Int? = null,
) {
    /** The finger is down and a turn is being captured. */
    val holding: Boolean get() = ptt.state == PttState.Pressed || ptt.state == PttState.Streaming
}

/** Platform feedback the controller needs; implemented by the app, no-op in tests. */
interface Feedback {
    fun haptic()
    fun earcon(earcon: Earcon)
}

/**
 * Glue: one socket, one warm mic, one utterance gate, driven by the [PttStateMachine].
 * Reconnect/backoff arrives in P2.3.
 *
 * [scope] must run on the main thread: the state machine is single-threaded and audio-thread
 * events (tail finished, refused frames) are posted onto it.
 */
class VoiceController(
    private val okHttp: OkHttpClient,
    private val scope: CoroutineScope,
    private val clientInfo: String,
    private val feedback: Feedback,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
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
        sink = { pcm ->
            val ok = socket?.sendAudio(pcm) ?: false
            if (!ok) scope.launch { ptt.onSinkRefused() }
            ok
        },
        onTurnComplete = { t ->
            socket?.send(ClientMessage.MicStop(t.audioMsSent, t.prerollMs))
            scope.launch { ptt.onTailComplete() }
        },
    )
    private val mic = MicCapture(onFrame = gate::onFrame)

    private val ptt: PttStateMachine = PttStateMachine(
        host = object : PttHost {
            override fun startTurn() {
                socket?.send(ClientMessage.MicStart)
                gate.press()
            }

            override fun endTurn() = gate.release()

            override fun cancelTurn() {
                gate.cancel()
                socket?.send(ClientMessage.MicCancel)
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
    }

    /** One timer for the machine: sleep until its next deadline, tick, repeat. */
    private fun restartTimer() {
        timerJob?.cancel()
        val deadline = ptt.nextDeadline() ?: return
        timerJob = scope.launch {
            delay((deadline - clock()).coerceAtLeast(0))
            ptt.tick()
        }
    }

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
        ptt.onSocketClosed()
        gate.cancel()
        socket?.close()
        socket = null
        _state.update { it.copy(connection = Connection.Disconnected, voiceStatus = "idle") }
    }

    fun startMic() {
        mic.start()
        _state.update { it.copy(micRunning = mic.state.value == MicCapture.MicState.Running) }
    }

    fun stopMic() {
        ptt.onPause()
        gate.cancel()
        mic.stop()
        _state.update { it.copy(micRunning = false) }
    }

    /** Finger down. Returns true if a turn started; refusals publish a [PttSnapshot.notice]. */
    fun press(pointerId: Int): Boolean =
        ptt.press(pointerId, socketOpen = socket?.isOpen == true, micReady = _state.value.micRunning)

    fun release(pointerId: Int) = ptt.release(pointerId)

    fun pointerCancelled(pointerId: Int) = ptt.pointerCancelled(pointerId)

    fun clearNotice() = ptt.clearNotice()

    private fun onSocketState(source: VoiceSocket, st: SocketState) {
        if (source !== socket) return
        when (st) {
            SocketState.Idle, SocketState.Connecting -> Unit
            SocketState.Open -> Unit // Connected is declared on connection_ack
            is SocketState.Closed -> {
                ptt.onSocketClosed()
                _state.update { it.copy(connection = Connection.Disconnected) }
            }
            is SocketState.Failed -> {
                ptt.onSocketClosed()
                _state.update {
                    it.copy(
                        connection = Connection.Failed,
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
            is ServerMessage.StatusChange -> {
                _state.update { it.copy(voiceStatus = msg.status) }
                if (msg.status == "idle" || msg.status == "ready") ptt.onServerResult()
            }
            is ServerMessage.BillItemsChanged -> _refresh.tryEmit(msg.sessionId)
            is ServerMessage.ToolResult -> {
                ptt.onServerResult()
                msg.earcon?.let { name -> earconByName(name)?.let(feedback::earcon) }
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

private fun earconByName(name: String): Earcon? = when (name) {
    "chime" -> Earcon.Chime
    "warning" -> Earcon.Warning
    "start" -> Earcon.Start
    "stop" -> Earcon.Stop
    else -> null
}
