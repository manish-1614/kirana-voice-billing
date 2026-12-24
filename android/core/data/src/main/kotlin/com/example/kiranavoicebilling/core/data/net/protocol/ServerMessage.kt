package com.example.kiranavoicebilling.core.data.net.protocol

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Bill header as sent by the server (`session` objects in docs/protocol.md section 3.3). */
@Serializable
data class SessionDto(
    val sessionId: String,
    val customerNumber: Int = 0,
    val sessionDate: String = "",
    val status: String = "open",
    val customerName: String? = null,
)

@Serializable
data class CandidateDto(
    val id: String? = null,
    @SerialName("canonical_name") val canonicalName: String = "",
    @SerialName("unit_type") val unitType: String? = null,
    @SerialName("current_price") val currentPrice: Double? = null,
    val similarity: Double? = null,
)

@Serializable
data class LatencyDto(
    val geminiLiveMs: Long = 0,
    val dbCommitMs: Long = 0,
    val totalMs: Long = 0,
)

@Serializable
data class TelemetryDto(
    val audioMsSent: Long? = null,
    val prerollMs: Long? = null,
)

/**
 * Every message the server can send on /ws/live. Anything the app does not recognise decodes to
 * [Unknown] instead of throwing (additive-only protocol rule).
 */
sealed interface ServerMessage {

    @Serializable
    data class ConnectionAck(
        val message: String? = null,
        /** Null is allowed: protocol v2 will not create a bill on connect. */
        val session: SessionDto? = null,
        val geminiConfigured: Boolean = false,
        val timestamp: String? = null,
        val protocolVersion: Int = 1,
        val serverVersion: String? = null,
        val minAndroidVersionCode: Int = 0,
    ) : ServerMessage

    @Serializable
    data class GeminiReady(
        val status: String? = null,
        val model: String? = null,
        val session: SessionDto? = null,
    ) : ServerMessage

    /** `status` is listening | processing | ready | idle. */
    @Serializable
    data class StatusChange(val status: String) : ServerMessage

    @Serializable
    data class VoiceDetected(
        val tool: String? = null,
        val detectedSpeech: String? = null,
        val args: JsonObject? = null,
    ) : ServerMessage

    /**
     * `data` stays a raw [JsonElement]: its shape differs per tool and is sometimes an array.
     * `earcon` is chime | warning | start | stop.
     */
    @Serializable
    data class ToolResult(
        val tool: String? = null,
        val status: String? = null,
        val earcon: String? = null,
        val message: String? = null,
        val data: JsonElement? = null,
        val detectedSpeech: String? = null,
        val args: JsonObject? = null,
        val session: SessionDto? = null,
        val latency: LatencyDto? = null,
        val telemetry: TelemetryDto? = null,
    ) : ServerMessage

    @Serializable
    data class ItemConfirmationRequired(
        val pendingId: String,
        val originalCallId: String? = null,
        val utteranceQuery: String? = null,
        val itemName: String? = null,
        val quantityDisplay: String? = null,
        val candidates: List<CandidateDto> = emptyList(),
        val session: SessionDto? = null,
    ) : ServerMessage

    @Serializable
    data class CatalogConfirmationRequired(
        val pendingId: String,
        val originalCallId: String? = null,
        val action: String = "register_catalog_item",
        val itemName: String = "",
        val rate: Double = 0.0,
        val unitType: String = "kg",
        val sellingMode: String = "loose_weight",
        val packLabel: String? = null,
        val oldPrice: Double? = null,
        val displayLabel: String = "",
        val session: SessionDto? = null,
    ) : ServerMessage

    @Serializable
    data class CatalogConfirmationResult(
        val status: String? = null,
        val pendingId: String? = null,
        val action: String? = null,
        val message: String? = null,
        val data: JsonElement? = null,
    ) : ServerMessage

    @Serializable
    data class ConfirmationResult(
        val status: String? = null,
        val pendingId: String? = null,
        val message: String? = null,
        val data: JsonElement? = null,
    ) : ServerMessage

    @Serializable
    data class PendingDismissed(val pendingId: String? = null) : ServerMessage

    @Serializable
    data class SessionUpdated(
        val session: SessionDto,
        val message: String? = null,
    ) : ServerMessage

    /** The client must re-fetch GET /api/session-items?sessionId=... */
    @Serializable
    data class BillItemsChanged(val sessionId: String) : ServerMessage

    /** Catalog updated (price change, registration, or merge). Client re-fetches GET /api/catalog/export with If-None-Match. */
    @Serializable
    data class CatalogChanged(val etag: String? = null) : ServerMessage

    @Serializable
    data class Error(
        val code: String? = null,
        val message: String? = null,
        val sessionId: String? = null,
    ) : ServerMessage

    data object Pong : ServerMessage

    /** A message type this build does not know (or a known type that failed to decode). */
    data class Unknown(val type: String, val raw: JsonObject) : ServerMessage
}

/** Decodes a text frame from the server. Never throws. */
object ServerMessageDecoder {

    fun decode(text: String): ServerMessage {
        val obj: JsonObject = try {
            ProtocolJson.parseToJsonElement(text).jsonObject
        } catch (e: Exception) {
            return ServerMessage.Unknown(type = "", raw = JsonObject(emptyMap()))
        }
        val type = (obj["type"] as? JsonPrimitive)?.contentOrNull ?: ""
        return try {
            when (type) {
                "connection_ack" -> ProtocolJson.decodeFromJsonElement(ServerMessage.ConnectionAck.serializer(), obj)
                "gemini_ready" -> ProtocolJson.decodeFromJsonElement(ServerMessage.GeminiReady.serializer(), obj)
                "status_change" -> ProtocolJson.decodeFromJsonElement(ServerMessage.StatusChange.serializer(), obj)
                "voice_detected" -> ProtocolJson.decodeFromJsonElement(ServerMessage.VoiceDetected.serializer(), obj)
                "tool_result" -> ProtocolJson.decodeFromJsonElement(ServerMessage.ToolResult.serializer(), obj)
                "item_confirmation_required" ->
                    ProtocolJson.decodeFromJsonElement(ServerMessage.ItemConfirmationRequired.serializer(), obj)
                "catalog_confirmation_required" ->
                    ProtocolJson.decodeFromJsonElement(ServerMessage.CatalogConfirmationRequired.serializer(), obj)
                "catalog_confirmation_result" ->
                    ProtocolJson.decodeFromJsonElement(ServerMessage.CatalogConfirmationResult.serializer(), obj)
                "confirmation_result" ->
                    ProtocolJson.decodeFromJsonElement(ServerMessage.ConfirmationResult.serializer(), obj)
                "pending_dismissed" -> ProtocolJson.decodeFromJsonElement(ServerMessage.PendingDismissed.serializer(), obj)
                "session_updated" -> ProtocolJson.decodeFromJsonElement(ServerMessage.SessionUpdated.serializer(), obj)
                "bill_items_changed" -> ProtocolJson.decodeFromJsonElement(ServerMessage.BillItemsChanged.serializer(), obj)
                "catalog_changed" -> ProtocolJson.decodeFromJsonElement(ServerMessage.CatalogChanged.serializer(), obj)
                "error" -> ProtocolJson.decodeFromJsonElement(ServerMessage.Error.serializer(), obj)
                "pong" -> ServerMessage.Pong
                else -> ServerMessage.Unknown(type, obj)
            }
        } catch (e: Exception) {
            // A known type with an unexpected shape must not crash the socket loop.
            ServerMessage.Unknown(type, obj)
        }
    }

    /** Convenience for tests and logs. */
    internal fun typeOf(obj: JsonObject): String = obj["type"]?.jsonPrimitive?.contentOrNull ?: ""
}
