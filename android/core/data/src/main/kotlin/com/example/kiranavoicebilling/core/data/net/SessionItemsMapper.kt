package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.data.net.protocol.ProtocolJson
import com.example.kiranavoicebilling.core.domain.model.BillLine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject

/**
 * Parses `GET /api/session-items`. The server answers in two shapes (docs/protocol.md section 4.1):
 * the database path returns raw rows (`items{canonical_name}`, `unit_price_used`) and the in-memory path
 * returns flattened lines (`canonical_name`, `unit_price`). Numbers may be JSON numbers or numeric strings.
 * Lines without an `id` are skipped; every other field has a safe fallback so one odd row never hides a bill.
 */
object SessionItemsMapper {

    fun parse(sessionId: String, body: String): List<BillLine> {
        val root = ProtocolJson.parseToJsonElement(body).jsonObject
        val rows = root["items"] as? JsonArray ?: return emptyList()
        return rows.mapNotNull { (it as? JsonObject)?.let { row -> toLine(sessionId, row) } }
    }

    private fun toLine(sessionId: String, row: JsonObject): BillLine? {
        val id = row.str("id") ?: return null
        val nested = row["items"] as? JsonObject
        val quantity = row.num("quantity") ?: 0.0
        val unit = row.str("unit") ?: nested?.str("unit_type") ?: ""
        return BillLine(
            id = id,
            sessionId = sessionId,
            itemId = row.str("item_id") ?: nested?.str("id"),
            name = nested?.str("canonical_name") ?: row.str("canonical_name") ?: "Unknown item",
            quantity = quantity,
            unit = unit,
            quantityLabel = row.str("spoken_quantity_label") ?: "${trim(quantity)} $unit".trim(),
            unitPrice = row.num("unit_price_used") ?: row.num("unit_price") ?: 0.0,
            lineTotal = row.num("line_total") ?: 0.0,
            isPriceOverride = row.bool("is_price_override"),
            variantGroupName = nested?.str("variant_group_name") ?: row.str("variant_group_name"),
        )
    }

    private fun trim(d: Double): String = if (d == d.toLong().toDouble()) d.toLong().toString() else d.toString()

    private fun JsonObject.str(key: String): String? =
        (this[key] as? JsonPrimitive)?.takeUnless { it is JsonNull }?.content

    private fun JsonObject.num(key: String): Double? = (this[key] as? JsonPrimitive)?.doubleOrNull

    private fun JsonObject.bool(key: String): Boolean {
        val p = this[key] as? JsonPrimitive ?: return false
        return p.booleanOrNull ?: (p.content == "true")
    }
}
