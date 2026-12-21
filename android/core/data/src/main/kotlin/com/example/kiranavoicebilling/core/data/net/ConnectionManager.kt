package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import okhttp3.OkHttpClient
import kotlin.random.Random

/** What the connection loop is doing. The socket itself reports finer detail through [VoiceSocket.state]. */
sealed interface LinkState {
    /** Not started, stopped on purpose, or backgrounded for longer than the grace period. */
    data object Stopped : LinkState

    /** Dialing. [attempt] is 0 for the first try after a stable connection or a fresh start. */
    data class Connecting(val attempt: Int) : LinkState

    /** The WebSocket is open. */
    data object Connected : LinkState

    /** Waiting [delayMs] before the next dial. */
    data class Backoff(val attempt: Int, val delayMs: Long) : LinkState

    /** The server refused us (401 wrong PIN, 403, 429 rate limited). Retrying would only burn attempts. */
    data class AuthFailed(val httpCode: Int) : LinkState

    /** The configured address is not a valid URL. */
    data object BadAddress : LinkState
}

/**
 * Keeps one [VoiceSocket] alive: reconnect with jittered exponential backoff, immediate retry when the
 * network returns, silent reconnect after a long-lived connection (the Cloud Run 60-minute cut is routine),
 * and closing the socket [backgroundGraceMs] after the app goes to the background.
 *
 * Every reconnect re-reads [SocketConfig] from the `params` lambda, so the latest `sessionId` is rebound
 * and the server resumes the same bill. [epoch] increases on each successful open; the UI clears anything
 * that cannot survive a reconnect (pending ambiguities, plan finding A11) when it changes.
 *
 * All control calls (`start`, `stop`, `onNetworkAvailable`, `onBackground`, `onForeground`) come from one
 * thread. [scope] should run on the main dispatcher.
 */
class ConnectionManager(
    private val client: OkHttpClient,
    private val scope: CoroutineScope,
    private val delayFn: suspend (Long) -> Unit = { delay(it) },
    private val random: Random = Random.Default,
    private val backgroundGraceMs: Long = BACKGROUND_GRACE_MS,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private val _link = MutableStateFlow<LinkState>(LinkState.Stopped)
    val link: StateFlow<LinkState> = _link.asStateFlow()

    private val _epoch = MutableStateFlow(0)

    /** Increments every time a socket opens (first connect and each reconnect). */
    val epoch: StateFlow<Int> = _epoch.asStateFlow()

    private val _messages = MutableSharedFlow<ServerMessage>(extraBufferCapacity = 256, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    /** Server messages from whichever socket is current, in arrival order. */
    val messages: SharedFlow<ServerMessage> = _messages.asSharedFlow()

    @Volatile
    private var socket: VoiceSocket? = null

    /** The current socket, or null while backing off. Hot path for audio frames: no allocation. */
    val current: VoiceSocket? get() = socket

    private val networkKick = Channel<Unit>(Channel.CONFLATED)
    private var loop: Job? = null
    private var graceJob: Job? = null
    private var params: (() -> SocketConfig)? = null

    /** True once [start] has been called, including while backgrounded. False after an explicit [reset]. */
    val isStarted: Boolean get() = params != null

    fun start(params: () -> SocketConfig) {
        stop()
        this.params = params
        loop = scope.launch { run(params) }
    }

    /** Stops for good (until [start]). Closes the socket. */
    fun stop() {
        graceJob?.cancel()
        graceJob = null
        loop?.cancel()
        loop = null
        socket?.close()
        socket = null
        _link.value = LinkState.Stopped
    }

    /** The OS reports a usable network. Cuts a running backoff short. */
    fun onNetworkAvailable() {
        networkKick.trySend(Unit)
    }

    /** Forgets the connection parameters as well: [onForeground] will no longer resume. */
    fun reset() {
        stop()
        params = null
    }

    fun onBackground() {
        if (loop == null) return
        graceJob?.cancel()
        graceJob = scope.launch {
            delayFn(backgroundGraceMs)
            stop() // keeps `params`, so onForeground can resume
        }
    }

    fun onForeground() {
        graceJob?.cancel()
        graceJob = null
        val p = params ?: return
        if (loop == null && _link.value is LinkState.Stopped) {
            loop = scope.launch { run(p) }
        } else {
            onNetworkAvailable() // coming back: do not sit out the rest of a backoff
        }
    }

    private suspend fun run(params: () -> SocketConfig) {
        var attempt = 0
        while (scope.isActive) {
            _link.value = LinkState.Connecting(attempt)
            val s = VoiceSocket(client, scope)
            socket = s
            val pump = scope.launch { s.incoming.collect { _messages.emit(it) } }
            try {
                s.connect(params())
            } catch (_: IllegalArgumentException) {
                pump.cancel()
                socket = null
                _link.value = LinkState.BadAddress
                return
            }

            var openedAt: Long? = null
            val end = s.state.first { st ->
                if (st == SocketState.Open && openedAt == null) {
                    openedAt = clock()
                    attempt = 0
                    networkKick.tryReceive() // a stale "network is back" must not skip the next backoff
                    _epoch.value += 1
                    _link.value = LinkState.Connected
                }
                st is SocketState.Closed || st is SocketState.Failed
            }
            pump.cancel()
            socket = null

            if (end is SocketState.Failed && end.httpCode in AUTH_CODES) {
                _link.value = LinkState.AuthFailed(end.httpCode!!)
                return
            }
            val stable = openedAt?.let { clock() - it >= STABLE_MS } == true
            val wait = if (stable) 0L else backoffMs(attempt, random)
            if (!stable) attempt += 1
            _link.value = LinkState.Backoff(attempt, wait)
            if (wait > 0) sleepOrKick(wait)
        }
    }

    private suspend fun sleepOrKick(ms: Long) = coroutineScope {
        val timer = async { delayFn(ms) }
        val kick = async { networkKick.receive() }
        select<Unit> {
            timer.onAwait { }
            kick.onAwait { }
        }
        timer.cancel()
        kick.cancel()
    }

    companion object {
        const val BACKGROUND_GRACE_MS = 30_000L

        /** A connection that lived at least this long counts as healthy: reconnect at once, silently. */
        const val STABLE_MS = 10_000L

        private val AUTH_CODES = setOf(401, 403, 429)
        private val BACKOFF_BASE_MS = longArrayOf(500, 1_000, 2_000, 4_000, 8_000, 15_000)

        /** 0.5, 1, 2, 4, 8, then 15 s, each with +-20% jitter. [attempt] is 0 for the first retry. */
        fun backoffMs(attempt: Int, random: Random): Long {
            val base = BACKOFF_BASE_MS[attempt.coerceIn(0, BACKOFF_BASE_MS.lastIndex)]
            return (base * (0.8 + 0.4 * random.nextDouble())).toLong()
        }
    }
}
