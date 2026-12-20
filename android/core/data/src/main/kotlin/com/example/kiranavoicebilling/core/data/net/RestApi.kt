package com.example.kiranavoicebilling.core.data.net

import com.example.kiranavoicebilling.core.domain.model.BillLine
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

/** A failed REST call. [code] is the HTTP status, or null for network errors. */
class ApiException(val code: Int?, message: String, cause: Throwable? = null) : IOException(message, cause) {
    val isUnauthorized: Boolean get() = code == 401
    val isRateLimited: Boolean get() = code == 429
}

/**
 * Minimal REST client for `/api/...` (docs/protocol.md section 4). Every call sends the shop PIN in
 * `x-shop-pin` and the `X-Client` identity header. More endpoints are added by later tasks.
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
        val request = Request.Builder().url(url)
            .header("x-shop-pin", pin)
            .header("X-Client", clientInfo)
            .get()
            .build()
        val body = execute(request)
        return try {
            SessionItemsMapper.parse(sessionId, body)
        } catch (e: Exception) {
            throw ApiException(null, "Unreadable session-items response: ${e.message}", e)
        }
    }

    private suspend fun execute(request: Request): String = suspendCancellableCoroutine { cont ->
        val call = client.newCall(request)
        cont.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (cont.isActive) cont.resumeWithException(ApiException(null, e.message ?: "Network error", e))
            }

            override fun onResponse(call: Call, response: Response) {
                response.use {
                    val text = it.body?.string().orEmpty()
                    if (it.isSuccessful) {
                        cont.resume(text)
                    } else {
                        cont.resumeWithException(ApiException(it.code, errorMessage(it.code, text)))
                    }
                }
            }
        })
    }

    private fun errorMessage(code: Int, body: String): String {
        val fromJson = Regex("\"error\"\\s*:\\s*\"([^\"]*)\"").find(body)?.groupValues?.get(1)
        return fromJson ?: "HTTP $code"
    }
}
