package com.example.kiranavoicebilling.voice

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.transformLatest

/** How long a dropped connection keeps the billing screen before the connection page replaces it. */
const val CONNECTION_GRACE_MS = 5_000L

/**
 * Emits `true` when the connection page should replace the billing screen.
 *
 * - Until the server has answered once for this sign-in ([identity]): the page, at once.
 * - A later drop: billing stays for [graceMs] of foreground time, then the page.
 * - In the background nothing changes; the grace starts again when the app returns.
 */
@OptIn(ExperimentalCoroutinesApi::class)
fun connectionPageFlow(
    identity: Flow<Any?>,
    connected: Flow<Boolean>,
    foreground: Flow<Boolean>,
    graceMs: Long = CONNECTION_GRACE_MS,
): Flow<Boolean> =
    identity.distinctUntilChanged().flatMapLatest {
        var everConnected = false
        combine(connected, foreground, ::Pair)
            .distinctUntilChanged()
            .transformLatest { (isConnected, isForeground) ->
                when {
                    isConnected -> {
                        everConnected = true
                        emit(false)
                    }
                    !everConnected -> emit(true)
                    isForeground -> {
                        delay(graceMs)
                        emit(true)
                    }
                }
            }
            .onStart { emit(true) }
    }.distinctUntilChanged()
