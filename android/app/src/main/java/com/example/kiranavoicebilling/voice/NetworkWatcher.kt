package com.example.kiranavoicebilling.voice

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper

/** Tells the connection manager when the OS reports a usable network, so a backoff is cut short. */
class NetworkWatcher(context: Context, private val onAvailable: () -> Unit) {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var callback: ConnectivityManager.NetworkCallback? = null

    /** False when the phone has no active network at all. */
    fun hasNetwork(): Boolean = cm.activeNetwork != null

    fun start() {
        if (callback != null) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                main.post(onAvailable)
            }
        }
        callback = cb
        cm.registerDefaultNetworkCallback(cb)
    }

    fun stop() {
        callback?.let { runCatching { cm.unregisterNetworkCallback(it) } }
        callback = null
    }
}
