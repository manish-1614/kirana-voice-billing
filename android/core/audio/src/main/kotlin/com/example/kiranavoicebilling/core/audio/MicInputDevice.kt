package com.example.kiranavoicebilling.core.audio

/**
 * Platform-independent representation of a selectable microphone input device.
 * [id] is Android's runtime `AudioDeviceInfo.id` (null means "System default").
 * [key] is stable across restarts (`type:productName`) so the user's pick can be remembered.
 */
data class MicInputDevice(
    val id: Int?,
    val key: String,
    val label: String,
) {
    companion object {
        const val DEFAULT_KEY = "default"
        val SYSTEM_DEFAULT = MicInputDevice(id = null, key = DEFAULT_KEY, label = "System default")

        /** Formats a clean, short label for the header dropdown menu. */
        fun formatLabel(typeName: String, productName: String?): String {
            val cleaned = productName?.trim().orEmpty()
            return if (cleaned.isNotEmpty() && !cleaned.equals(typeName, ignoreCase = true)) {
                "$typeName ($cleaned)"
            } else {
                typeName
            }
        }
    }
}
