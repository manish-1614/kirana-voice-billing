package com.example.kiranavoicebilling.voice

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.kiranavoicebilling.core.audio.MicInputDevice
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Tracks available microphone input devices via [AudioManager] and [AudioDeviceCallback].
 * Always includes [MicInputDevice.SYSTEM_DEFAULT] as the first option.
 */
class MicDevicePicker(context: Context) {
    private val audioManager = context.applicationContext.getSystemService(AudioManager::class.java)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var callback: AudioDeviceCallback? = null

    private val _devices = MutableStateFlow(listOf(MicInputDevice.SYSTEM_DEFAULT))
    val devices: StateFlow<List<MicInputDevice>> = _devices.asStateFlow()

    fun start() {
        refresh()
        if (callback != null) return
        val cb = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = refresh()
            override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = refresh()
        }
        callback = cb
        audioManager?.registerAudioDeviceCallback(cb, mainHandler)
    }

    fun stop() {
        callback?.let { runCatching { audioManager?.unregisterAudioDeviceCallback(it) } }
        callback = null
    }

    fun refresh() {
        val list = mutableListOf(MicInputDevice.SYSTEM_DEFAULT)
        val inputs = audioManager?.getDevices(AudioManager.GET_DEVICES_INPUTS).orEmpty()
        for (info in inputs) {
            if (!isSelectableMic(info.type)) continue
            val typeName = typeLabel(info.type)
            val product = info.productName?.toString()
            list += MicInputDevice(
                id = info.id,
                key = "${info.type}:${product?.trim().orEmpty()}",
                label = MicInputDevice.formatLabel(typeName, product),
            )
        }
        _devices.value = list
    }

    fun findAudioDeviceByKey(key: String?): AudioDeviceInfo? {
        if (key.isNullOrBlank() || key == MicInputDevice.DEFAULT_KEY) return null
        val inputs = audioManager?.getDevices(AudioManager.GET_DEVICES_INPUTS).orEmpty()
        return inputs.firstOrNull { info ->
            isSelectableMic(info.type) && "${info.type}:${info.productName?.toString()?.trim().orEmpty()}" == key
        }
    }

    private fun isSelectableMic(type: Int): Boolean {
        if (type == AudioDeviceInfo.TYPE_BUILTIN_MIC ||
            type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
            type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP ||
            type == AudioDeviceInfo.TYPE_USB_DEVICE ||
            type == AudioDeviceInfo.TYPE_USB_HEADSET ||
            type == AudioDeviceInfo.TYPE_LINE_ANALOG ||
            type == AudioDeviceInfo.TYPE_LINE_DIGITAL
        ) return true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            type == AudioDeviceInfo.TYPE_BLE_HEADSET
        ) return true
        return false
    }

    private fun typeLabel(type: Int): String = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> "Built-in Mic"
        AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Wired Headset"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth Mic"
        AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "Bluetooth Audio"
        AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET -> "USB Mic"
        AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL -> "Line In"
        AudioDeviceInfo.TYPE_BLE_HEADSET -> "BLE Headset"
        else -> "Mic"
    }
}
