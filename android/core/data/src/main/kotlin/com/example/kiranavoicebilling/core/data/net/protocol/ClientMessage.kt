package com.example.kiranavoicebilling.core.data.net.protocol

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Text frames the app sends on /ws/live (docs/protocol.md section 3.2).
 * Audio is sent separately as binary PCM frames.
 */
sealed class ClientMessage(val type: String) {

    protected open fun fields(): Map<String, JsonElement> = emptyMap()

    fun toJsonObject(): JsonObject = JsonObject(mapOf("type" to JsonPrimitive(type)) + fields())

    fun toJson(): String = toJsonObject().toString()

    data object Ping : ClientMessage("ping")

    data object MicStart : ClientMessage("mic_start")

    data class MicStop(val audioMsSent: Long, val prerollMs: Long) : ClientMessage("mic_stop") {
        override fun fields() = mapOf(
            "audioMsSent" to JsonPrimitive(audioMsSent),
            "prerollMs" to JsonPrimitive(prerollMs),
        )
    }

    data object MicCancel : ClientMessage("mic_cancel")

    data class UserText(val text: String) : ClientMessage("user_text") {
        override fun fields() = mapOf("text" to JsonPrimitive(text))
    }

    data object StartNewBill : ClientMessage("start_new_bill")

    data class SwitchSession(val sessionId: String) : ClientMessage("switch_session") {
        override fun fields() = mapOf("sessionId" to JsonPrimitive(sessionId))
    }

    data class ConfirmPendingItem(val pendingId: String, val selectedCandidateId: String) :
        ClientMessage("confirm_pending_item") {
        override fun fields() = mapOf(
            "pendingId" to JsonPrimitive(pendingId),
            "selectedCandidateId" to JsonPrimitive(selectedCandidateId),
        )
    }

    data class DismissPendingItem(val pendingId: String) : ClientMessage("dismiss_pending_item") {
        override fun fields() = mapOf("pendingId" to JsonPrimitive(pendingId))
    }

    data class ConfirmPendingCatalog(val pendingId: String) : ClientMessage("confirm_pending_catalog") {
        override fun fields() = mapOf("pendingId" to JsonPrimitive(pendingId))
    }

    data class DismissPendingCatalog(val pendingId: String) : ClientMessage("dismiss_pending_catalog") {
        override fun fields() = mapOf("pendingId" to JsonPrimitive(pendingId))
    }

    data object FinalizeBill : ClientMessage("finalize_bill")

    data class ReopenBill(val tokenNumber: Int) : ClientMessage("reopen_bill") {
        override fun fields() = mapOf("tokenNumber" to JsonPrimitive(tokenNumber))
    }
}
