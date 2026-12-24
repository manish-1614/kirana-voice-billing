package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.data.net.protocol.ProtocolJson
import com.example.kiranavoicebilling.core.domain.model.BillLine
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

/** A failed REST call. [code] is the HTTP status, or null for network errors. */
class ApiException(val code: Int?, message: String, cause: Throwable? = null) : IOException(message, cause) {
    val isUnauthorized: Boolean get() = code == 401
    val isRateLimited: Boolean get() = code == 429
    val isForbidden: Boolean get() = code == 403
}

@Serializable
data class CatalogExportItemDto(
    val id: String,
    @SerialName("canonical_name") val canonicalName: String,
    @SerialName("unit_type") val unitType: String,
    @SerialName("selling_mode") val sellingMode: String = "loose_weight",
    @SerialName("current_price") val currentPrice: Double,
    val category: String = "General",
    @SerialName("is_active") val isActive: Boolean = true,
    @SerialName("replaced_by_item_id") val replacedByItemId: String? = null,
    @SerialName("variant_group_id") val variantGroupId: String? = null,
)

@Serializable
data class CatalogExportAliasDto(
    @SerialName("item_id") val itemId: String,
    @SerialName("alias_text") val aliasText: String,
)

@Serializable
data class CatalogExportVariantGroupDto(
    val id: String,
    @SerialName("group_name") val groupName: String,
    @SerialName("default_item_id") val defaultItemId: String? = null,
)

@Serializable
data class CatalogExportVariantGroupAliasDto(
    @SerialName("variant_group_id") val variantGroupId: String,
    @SerialName("alias_text") val aliasText: String,
)

@Serializable
data class CatalogExportPayloadDto(
    val items: List<CatalogExportItemDto> = emptyList(),
    val aliases: List<CatalogExportAliasDto> = emptyList(),
    val variantGroups: List<CatalogExportVariantGroupDto> = emptyList(),
    val variantGroupAliases: List<CatalogExportVariantGroupAliasDto> = emptyList(),
)

sealed interface CatalogExportResult {
    data object NotModified : CatalogExportResult
    data class Updated(val payload: CatalogExportPayloadDto, val etag: String?) : CatalogExportResult
}

data class SessionSummaryDto(
    val id: String,
    val customerNumber: Int,
    val sessionDate: String,
    val status: String,
    val customerName: String?,
    val subtotal: Double,
    val createdAt: String?,
    val closedAt: String?,
)

data class PagedSessionsDto(
    val sessions: List<SessionSummaryDto>,
    val nextCursor: String?,
    val hasMore: Boolean,
)

data class RegisterAndAddRequest(
    val sessionId: String,
    val canonicalName: String,
    val aliasText: String? = null,
    val sellingMode: String,
    val unitType: String,
    val price: Double,
    val quantity: Double,
    val spokenQuantityLabel: String? = null,
    val category: String? = null,
)

/** The rate a catalogue write would save, as computed by the server. */
@Serializable
data class CatalogRatePreview(
    val rate: Double,
    val unit: String,
    @SerialName("pack_label") val packLabel: String? = null,
)

@Serializable
private data class CatalogRatePreviewResponse(val preview: CatalogRatePreview)

@Serializable
data class ArchivedCatalogItem(
    val id: String,
    @SerialName("canonical_name") val canonicalName: String,
    @SerialName("unit_type") val unitType: String,
    @SerialName("current_price") val currentPrice: Double,
)

@Serializable
private data class ArchivedCatalogResponse(val items: List<ArchivedCatalogItem>)

/**
 * REST client for `/api/...` (docs/protocol.md section 4). Every call sends the shop PIN in
 * `x-shop-pin` and the `X-Client` identity header.
 */
class RestApi(
    private val client: OkHttpClient,
    private val baseUrl: String,
    private val pin: String,
    private val clientInfo: String,
) {
    /** `GET /api/session-items?sessionId=`; throws [ApiException]. */
    suspend fun sessionItems(sessionId: String): List<BillLine> {
        val url = baseUrl.toHttpUrl().newBuilder()
            .encodedPath("/api/session-items")
            .addQueryParameter("sessionId", sessionId)
            .build()
        val request = baseBuilder(url).get().build()
        val body = execute(request).body
        return try {
            SessionItemsMapper.parse(sessionId, body)
        } catch (e: Exception) {
            throw ApiException(null, "Unreadable session-items response: ${e.message}", e)
        }
    }

    /** `GET /api/catalog/export` with optional `If-None-Match` ETag support (P3.1/P3.3). */
    suspend fun catalogExport(etag: String?): CatalogExportResult {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/export").build()
        val builder = baseBuilder(url).get()
        if (!etag.isNullOrBlank()) builder.header("If-None-Match", etag)
        val raw = execute(builder.build(), allow304 = true)
        if (raw.code == 304) return CatalogExportResult.NotModified
        val payload = try {
            ProtocolJson.decodeFromString(CatalogExportPayloadDto.serializer(), raw.body)
        } catch (e: Exception) {
            throw ApiException(null, "Unreadable catalog export: ${e.message}", e)
        }
        return CatalogExportResult.Updated(payload, raw.etag)
    }

    /** `POST /api/session-items` — deterministic manual add. */
    suspend fun addLineItem(sessionId: String, itemName: String, quantityText: String) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/session-items").build()
        val json = buildJsonObject {
            put("sessionId", sessionId)
            put("itemName", itemName)
            put("quantityText", quantityText)
        }
        execute(baseBuilder(url).post(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `PATCH /api/session-items` — edit quantity, price override, or variant SKU. */
    suspend fun updateLineItem(
        id: String,
        quantityText: String? = null,
        priceOverride: String? = null,
        itemId: String? = null,
    ) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/session-items").build()
        val json = buildJsonObject {
            put("id", id)
            if (!quantityText.isNullOrBlank()) put("quantityText", quantityText)
            if (!priceOverride.isNullOrBlank()) put("priceOverride", priceOverride)
            if (!itemId.isNullOrBlank()) put("itemId", itemId)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `DELETE /api/session-items?id=` */
    suspend fun deleteLineItem(id: String) {
        val url = baseUrl.toHttpUrl().newBuilder()
            .encodedPath("/api/session-items")
            .addQueryParameter("id", id)
            .build()
        execute(baseBuilder(url).delete().build())
    }

    /** `GET /api/sessions` — paged bill history. */
    suspend fun listSessions(
        search: String? = null,
        date: String? = null,
        token: Int? = null,
        status: String? = null,
        cursor: String? = null,
        limit: Int = 20,
    ): PagedSessionsDto {
        val url = baseUrl.toHttpUrl().newBuilder()
            .encodedPath("/api/sessions")
            .apply {
                if (!search.isNullOrBlank()) addQueryParameter("search", search)
                if (!date.isNullOrBlank()) addQueryParameter("date", date)
                if (token != null) addQueryParameter("token", token.toString())
                if (!status.isNullOrBlank()) addQueryParameter("status", status)
                if (!cursor.isNullOrBlank()) addQueryParameter("cursor", cursor)
                addQueryParameter("limit", limit.coerceIn(1, 50).toString())
            }
            .build()
        val body = execute(baseBuilder(url).get().build()).body
        val root = ProtocolJson.parseToJsonElement(body).jsonObject
        val sessions = root["sessions"]?.jsonArray?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            SessionSummaryDto(
                id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                customerNumber = o["customer_number"]?.jsonPrimitive?.intOrNull ?: 0,
                sessionDate = o["session_date"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                status = o["status"]?.jsonPrimitive?.contentOrNull ?: "open",
                customerName = o["customer_name"]?.jsonPrimitive?.contentOrNull,
                subtotal = o["subtotal"]?.jsonPrimitive?.doubleOrNull
                    ?: o["subtotal"]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull()
                    ?: 0.0,
                createdAt = o["created_at"]?.jsonPrimitive?.contentOrNull,
                closedAt = o["closed_at"]?.jsonPrimitive?.contentOrNull,
            )
        }.orEmpty()
        return PagedSessionsDto(
            sessions = sessions,
            nextCursor = root["nextCursor"]?.jsonPrimitive?.contentOrNull,
            hasMore = root["hasMore"]?.jsonPrimitive?.contentOrNull == "true",
        )
    }

    /** `POST /api/sessions` for customer name, finalize, reopen, create, or get_active. */
    suspend fun sessionAction(
        action: String,
        sessionId: String? = null,
        customerName: String? = null,
        tokenNumber: Int? = null,
    ): JsonObject {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/sessions").build()
        val json = buildJsonObject {
            put("action", action)
            if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
            if (customerName != null) put("customerName", customerName)
            if (tokenNumber != null) put("tokenNumber", tokenNumber)
        }
        val body = execute(baseBuilder(url).post(json.toString().toRequestBody(JSON_MEDIA)).build()).body
        return runCatching { ProtocolJson.parseToJsonElement(body).jsonObject }.getOrDefault(JsonObject(emptyMap()))
    }

    /** `POST /api/catalog/register-and-add` — online only. */
    suspend fun registerAndAdd(req: RegisterAndAddRequest) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/register-and-add").build()
        val json = buildJsonObject {
            put("sessionId", req.sessionId)
            put("canonicalName", req.canonicalName)
            if (!req.aliasText.isNullOrBlank()) put("aliasText", req.aliasText)
            put("sellingMode", req.sellingMode)
            put("unitType", req.unitType)
            put("price", req.price)
            put("quantity", req.quantity)
            if (!req.spokenQuantityLabel.isNullOrBlank()) put("spokenQuantityLabel", req.spokenQuantityLabel)
            if (!req.category.isNullOrBlank()) put("category", req.category)
        }
        execute(baseBuilder(url).post(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `POST /api/catalog/items/preview` — dry run; writes nothing. Pass [itemId] for a price change. */
    suspend fun previewCatalogRate(
        itemId: String? = null,
        priceText: String,
        perQuantityText: String? = null,
        unitType: String? = null,
        category: String? = null,
    ): CatalogRatePreview {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items/preview").build()
        val json = buildJsonObject {
            if (itemId != null) put("itemId", itemId)
            put("priceText", priceText)
            if (!perQuantityText.isNullOrBlank()) put("perQuantityText", perQuantityText)
            if (unitType != null) put("unitType", unitType)
            if (category != null) put("category", category)
        }
        val body = execute(baseBuilder(url).post(json.toString().toRequestBody(JSON_MEDIA)).build()).body
        return try {
            Json { ignoreUnknownKeys = true }.decodeFromString<CatalogRatePreviewResponse>(body).preview
        } catch (e: Exception) {
            throw ApiException(null, "Unreadable price preview: ${e.message}", e)
        }
    }

    /** `POST /api/catalog/items` — create a new catalogue item (R2.1/R2.2). */
    suspend fun createCatalogItem(
        name: String,
        priceText: String,
        perQuantityText: String? = null,
        unitType: String,
        category: String = "General",
        aliasText: String? = null,
    ) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("name", name)
            put("priceText", priceText)
            if (!perQuantityText.isNullOrBlank()) put("perQuantityText", perQuantityText)
            put("unitType", unitType)
            put("category", category)
            if (!aliasText.isNullOrBlank()) put("aliasText", aliasText)
        }
        execute(baseBuilder(url).post(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `PATCH /api/catalog/items {action: "price"}` — change catalogue price (R2.1/R2.2). */
    suspend fun changeCatalogItemPrice(
        itemId: String,
        priceText: String,
        perQuantityText: String? = null,
        sessionId: String? = null,
    ) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("action", "price")
            put("itemId", itemId)
            put("priceText", priceText)
            if (!perQuantityText.isNullOrBlank()) put("perQuantityText", perQuantityText)
            if (!sessionId.isNullOrBlank()) put("sessionId", sessionId)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `PATCH /api/catalog/items {action: "rename"}` */
    suspend fun renameCatalogItem(itemId: String, newName: String) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("action", "rename")
            put("itemId", itemId)
            put("newName", newName)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `PATCH /api/catalog/items {action: "add_alias"}` */
    suspend fun addCatalogItemAlias(itemId: String, aliasText: String) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("action", "add_alias")
            put("itemId", itemId)
            put("aliasText", aliasText)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `PATCH /api/catalog/items {action: "archive"}` — soft delete only. */
    suspend fun archiveCatalogItem(itemId: String) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("action", "archive")
            put("itemId", itemId)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    /** `GET /api/catalog/items` — archived items that can be restored. */
    suspend fun archivedCatalogItems(): List<ArchivedCatalogItem> {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val body = execute(baseBuilder(url).get().build()).body
        return try {
            Json { ignoreUnknownKeys = true }.decodeFromString<ArchivedCatalogResponse>(body).items
        } catch (e: Exception) {
            throw ApiException(null, "Unreadable archived list: ${e.message}", e)
        }
    }

    /** `PATCH /api/catalog/items {action: "restore"}` */
    suspend fun restoreCatalogItem(itemId: String) {
        val url = baseUrl.toHttpUrl().newBuilder().encodedPath("/api/catalog/items").build()
        val json = buildJsonObject {
            put("action", "restore")
            put("itemId", itemId)
        }
        execute(baseBuilder(url).patch(json.toString().toRequestBody(JSON_MEDIA)).build())
    }

    private fun baseBuilder(url: okhttp3.HttpUrl): Request.Builder =
        Request.Builder().url(url)
            .header("x-shop-pin", pin)
            .header("X-Client", clientInfo)

    private data class RawResponse(val code: Int, val body: String, val etag: String?)

    private suspend fun execute(request: Request, allow304: Boolean = false): RawResponse =
        suspendCancellableCoroutine { cont ->
            val call = client.newCall(request)
            cont.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    if (cont.isActive) cont.resumeWithException(ApiException(null, e.message ?: "Network error", e))
                }

                override fun onResponse(call: Call, response: Response) {
                    response.use {
                        val etag = it.header("ETag")
                        if (allow304 && it.code == 304) {
                            if (cont.isActive) cont.resume(RawResponse(304, "", etag))
                            return
                        }
                        val text = try {
                            it.body?.string().orEmpty()
                        } catch (e: IOException) {
                            if (cont.isActive) {
                                cont.resumeWithException(ApiException(null, e.message ?: "Network error", e))
                            }
                            return
                        }
                        if (it.isSuccessful) {
                            if (cont.isActive) cont.resume(RawResponse(it.code, text, etag))
                        } else {
                            if (cont.isActive) cont.resumeWithException(ApiException(it.code, errorMessage(it.code, text)))
                        }
                    }
                }
            })
        }

    private fun errorMessage(code: Int, body: String): String {
        // Parsed, not pattern-matched: server messages quote what was typed, e.g. Price \"25 ka 250g\".
        val fromJson = runCatching {
            (Json.parseToJsonElement(body).jsonObject["error"] as? JsonPrimitive)?.contentOrNull
        }.getOrNull()
        return fromJson ?: "HTTP $code"
    }

    private companion object {
        val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    }
}
