package com.example.kiranavoicebilling.core.data.net.protocol

import java.io.File
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Decodes every fixture in contracts/ws/v1 (the same files the TypeScript contract test checks
 * against the real server). The directory arrives through the `contracts.dir` system property.
 */
class ProtocolContractTest {

    private val root = File(requireNotNull(System.getProperty("contracts.dir")) { "contracts.dir not set" }, "ws/v1")

    private fun fixtures(side: String): List<File> =
        (root.resolve(side).listFiles { f -> f.extension == "json" } ?: emptyArray()).sortedBy { it.name }

    private fun obj(file: File): JsonObject = ProtocolJson.parseToJsonElement(file.readText()).jsonObject

    @Test
    fun everyServerFixtureDecodesToAKnownType() {
        val files = fixtures("server")
        assertEquals("expected 15 server fixtures", 15, files.size)
        for (file in files) {
            val msg = ServerMessageDecoder.decode(file.readText())
            assertFalse("${file.name} decoded as Unknown", msg is ServerMessage.Unknown)
        }
    }

    @Test
    fun connectionAckCarriesVersionFields() {
        val ack = ServerMessageDecoder.decode(root.resolve("server/connection_ack.json").readText())
            as ServerMessage.ConnectionAck
        assertEquals(1, ack.protocolVersion)
        assertEquals("0.1.0", ack.serverVersion)
        assertEquals(0, ack.minAndroidVersionCode)
        assertTrue(ack.geminiConfigured)
        assertEquals(17, ack.session?.customerNumber)
        assertEquals("open", ack.session?.status)
    }

    @Test
    fun toolResultKeepsDataAsRawJson() {
        val res = ServerMessageDecoder.decode(root.resolve("server/tool_result.json").readText())
            as ServerMessage.ToolResult
        assertEquals("add_line_item", res.tool)
        assertEquals("ok", res.status)
        assertEquals("chime", res.earcon)
        assertEquals(88, res.data?.jsonObject?.get("line_total")?.jsonPrimitive?.content?.toInt())
        assertEquals(640L, res.latency?.geminiLiveMs)
        assertEquals(300L, res.telemetry?.prerollMs)
    }

    @Test
    fun toolResultAcceptsArrayData() {
        // Some server paths return `data: [candidates...]` (tool-dispatcher resolve failures).
        val msg = ServerMessageDecoder.decode("""{"type":"tool_result","status":"ambiguous","data":[{"id":"a"}]}""")
        assertTrue(msg is ServerMessage.ToolResult)
        assertNotNull((msg as ServerMessage.ToolResult).data)
    }

    @Test
    fun ambiguityPromptCarriesCandidateIds() {
        val msg = ServerMessageDecoder.decode(root.resolve("server/item_confirmation_required.json").readText())
            as ServerMessage.ItemConfirmationRequired
        assertEquals("pend_1734700000000_ab12cd", msg.pendingId)
        assertEquals(1, msg.candidates.size)
        assertEquals("b1f0a5c2-0000-4000-8000-000000000001", msg.candidates[0].id)
        assertEquals("Tata Salt 1kg", msg.candidates[0].canonicalName)
        assertEquals(28.0, msg.candidates[0].currentPrice!!, 0.0)
    }

    @Test
    fun errorCodeSessionNotFound() {
        val err = ServerMessageDecoder.decode(root.resolve("server/error.json").readText()) as ServerMessage.Error
        assertEquals("SESSION_NOT_FOUND", err.code)
        assertEquals("unknown-id", err.sessionId)
    }

    @Test
    fun unknownTypeAndUnknownFieldsAreTolerated() {
        val future = ServerMessageDecoder.decode("""{"type":"some_future_event","etag":"abc"}""")
        assertTrue(future is ServerMessage.Unknown)
        assertEquals("some_future_event", (future as ServerMessage.Unknown).type)

        val catalogChanged = ServerMessageDecoder.decode("""{"type":"catalog_changed","etag":"sha256-abc"}""")
        assertEquals(ServerMessage.CatalogChanged("sha256-abc"), catalogChanged)

        val extra = ServerMessageDecoder.decode("""{"type":"status_change","status":"ready","brandNewField":42}""")
        assertEquals(ServerMessage.StatusChange("ready"), extra)
    }

    @Test
    fun malformedFramesNeverThrow() {
        assertTrue(ServerMessageDecoder.decode("not json at all") is ServerMessage.Unknown)
        assertTrue(ServerMessageDecoder.decode("[1,2,3]") is ServerMessage.Unknown)
        // Known type with a wrong shape falls back to Unknown instead of crashing the socket loop.
        assertTrue(ServerMessageDecoder.decode("""{"type":"session_updated"}""") is ServerMessage.Unknown)
    }

    @Test
    fun everyClientFixtureMatchesTheEncoder() {
        val expected: Map<String, ClientMessage> = mapOf(
            "ping" to ClientMessage.Ping,
            "mic_start" to ClientMessage.MicStart,
            "mic_stop" to ClientMessage.MicStop(audioMsSent = 1500, prerollMs = 300),
            "mic_cancel" to ClientMessage.MicCancel,
            "user_text" to ClientMessage.UserText("do kilo chini"),
            "start_new_bill" to ClientMessage.StartNewBill,
            "switch_session" to ClientMessage.SwitchSession("7c9e6679-7425-40de-944b-e07fc1f90ae7"),
            "confirm_pending_item" to ClientMessage.ConfirmPendingItem(
                "pend_1734700000000_ab12cd", "b1f0a5c2-0000-4000-8000-000000000001",
            ),
            "dismiss_pending_item" to ClientMessage.DismissPendingItem("pend_1734700000000_ab12cd"),
            "confirm_pending_catalog" to ClientMessage.ConfirmPendingCatalog("catpend_0123456789abcdef"),
            "dismiss_pending_catalog" to ClientMessage.DismissPendingCatalog("catpend_0123456789abcdef"),
            "finalize_bill" to ClientMessage.FinalizeBill,
            "reopen_bill" to ClientMessage.ReopenBill(17),
        )
        val files = fixtures("client")
        assertEquals(expected.keys, files.map { it.nameWithoutExtension }.toSet())
        for (file in files) {
            val message = expected.getValue(file.nameWithoutExtension)
            assertEquals("encoder output for ${file.name}", obj(file), message.toJsonObject())
        }
    }
}
