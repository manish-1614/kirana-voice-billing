package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.data.net.protocol.ClientMessage
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessageDecoder
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString

/** Lifecycle of one [VoiceSocket]. A socket is single-use: reconnecting means creating a new one. */
sealed interface SocketState {
    data object Idle : SocketState
    data object Connecting : SocketState
    data object Open : SocketState
    data class Closed(val code: Int, val reason: String) : SocketState
    data class Failed(val error: Throwable, val httpCode: Int? = null) : SocketState
}

/** Connection parameters for /ws/live (docs/protocol.md section 3). */
data class SocketConfig(
    /** `http(s)://host[:port]`; OkHttp upgrades it to ws(s). */
    val baseUrl: String,
    val pin: String,
    val sessionId: String? = null,
    /** Sent as `X-Client: android/<versionName>(<versionCode>); proto=<n>`. */
    val clientInfo: String,
    /**
     * Query strings end up in Cloud Run request logs, so the PIN travels in the `x-shop-pin` header.
     * Enable only as a fallback for a server that predates P0.4.
     */
    val pinInQuery: Boolean = false,
)

/**
 * One WebSocket connection to /ws/live.
 *
 * ORDERING: every outgoing frame, text and binary, goes through ONE unlimited [Channel] that a single
 * coroutine drains in order. Pre-roll, live audio, `mic_start` and `mic_stop` therefore can never be
 * reordered, whichever thread produced them (audio thread vs main thread).
 */
class VoiceSocket(
    private val client: OkHttpClient,
    private val scope: CoroutineScope,
) {
    private sealed interface Outgoing {
        data class Text(val text: String) : Outgoing
        data class Binary(val bytes: ByteString) : Outgoing
    }

    private val outgoing = Channel<Outgoing>(Channel.UNLIMITED)
    private val incomingChannel = Channel<ServerMessage>(Channel.UNLIMITED)
    private val _state = MutableStateFlow<SocketState>(SocketState.Idle)

    @Volatile
    private var webSocket: WebSocket? = null

    val state: StateFlow<SocketState> = _state.asStateFlow()

    /** Decoded server messages, in arrival order. Single collector; completes when the socket ends. */
    val incoming: Flow<ServerMessage> = incomingChannel.receiveAsFlow()

    val isOpen: Boolean get() = _state.value == SocketState.Open

    fun connect(config: SocketConfig) {
        check(_state.value == SocketState.Idle) { "VoiceSocket is single-use" }
        _state.value = SocketState.Connecting
        val ws = client.newBuilder()
            .pingInterval(PING_INTERVAL_SECONDS, TimeUnit.SECONDS)
            .build()
            .newWebSocket(buildRequest(config), Listener())
        webSocket = ws
        scope.launch {
            for (frame in outgoing) {
                val ok = when (frame) {
                    is Outgoing.Text -> ws.send(frame.text)
                    is Outgoing.Binary -> ws.send(frame.bytes)
                }
                if (!ok) break // socket closing or queue full: stop draining, state flow reports the rest
            }
        }
    }

    /** Queues a control message. Returns false (and drops it) unless the socket is open. */
    fun send(message: ClientMessage): Boolean = enqueue(Outgoing.Text(message.toJson()))

    /** Queues one binary PCM frame (16 kHz, 16-bit LE, mono). Returns false unless the socket is open. */
    fun sendAudio(pcm: ByteArray): Boolean = enqueue(Outgoing.Binary(pcm.toByteString()))

    private fun enqueue(frame: Outgoing): Boolean {
        if (_state.value != SocketState.Open) return false
        return outgoing.trySend(frame).isSuccess
    }

    fun close(code: Int = NORMAL_CLOSURE, reason: String = "client closing") {
        outgoing.close()
        webSocket?.close(code, reason)
    }

    private fun finish(state: SocketState) {
        _state.value = state
        outgoing.close()
        incomingChannel.close()
    }

    private inner class Listener : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            _state.value = SocketState.Open
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            incomingChannel.trySend(ServerMessageDecoder.decode(text))
        }

        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            // The server never sends binary frames (no model audio is played). Ignore them.
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(code, reason)
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            finish(SocketState.Closed(code, reason))
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            finish(SocketState.Failed(t, response?.code))
        }
    }

    companion object {
        const val PING_INTERVAL_SECONDS = 20L
        const val NORMAL_CLOSURE = 1000

        /** Builds the upgrade request. Pure, so it is unit-tested without a server. */
        fun buildRequest(config: SocketConfig): Request {
            val base: HttpUrl = config.baseUrl.toHttpUrl()
            val url = base.newBuilder()
                .encodedPath("/ws/live")
                .apply {
                    config.sessionId?.takeIf { it.isNotBlank() }?.let { addQueryParameter("sessionId", it) }
                    if (config.pinInQuery) addQueryParameter("pin", config.pin)
                }
                .build()
            return Request.Builder()
                .url(url)
                .header("x-shop-pin", config.pin)
                .header("X-Client", config.clientInfo)
                .build()
        }
    }
}
