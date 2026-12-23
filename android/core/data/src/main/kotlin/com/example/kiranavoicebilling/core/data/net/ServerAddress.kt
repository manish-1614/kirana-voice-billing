package com.example.kiranavoicebilling.core.data.net

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Normalizes a user-entered counter server address to `scheme://host[:port]`, or `null` if invalid.
 *
 * - Trims whitespace and trailing `/`.
 * - Adds `https://` when no scheme is provided, except `localhost` and `127.0.0.1` which default to `http://`.
 * - Rejects `http://` for any host other than `localhost` or `127.0.0.1`.
 * - Strips any path, query, or fragment.
 */
fun normalizeServerAddress(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null

    val hasScheme = trimmed.contains("://")
    val candidate = if (hasScheme) {
        val lower = trimmed.lowercase()
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) return null
        trimmed
    } else {
        "https://$trimmed"
    }.trimEnd('/')

    val parsed = candidate.toHttpUrlOrNull() ?: return null
    if (parsed.host.isBlank() || parsed.username.isNotEmpty() || parsed.password.isNotEmpty()) return null
    if (!parsed.host.all { it.isLetterOrDigit() || it == '.' || it == '-' || it == ':' }) return null

    val isLoopback = parsed.host.equals("localhost", ignoreCase = true) || parsed.host == "127.0.0.1"
    val scheme = if (!hasScheme && isLoopback) "http" else parsed.scheme.lowercase()
    if (scheme == "http" && !isLoopback) return null

    return buildString {
        append(scheme)
        append("://")
        append(parsed.host)
        if (parsed.port != HttpUrl.defaultPort(scheme)) {
            append(':')
            append(parsed.port)
        }
    }
}

/** Returns host[:port] without scheme, path, or credentials for display in diagnostics. */
fun serverAddressHost(raw: String): String {
    val normalized = normalizeServerAddress(raw) ?: return raw
    val url = normalized.toHttpUrlOrNull() ?: return normalized
    return if (url.port != HttpUrl.defaultPort(url.scheme)) "${url.host}:${url.port}" else url.host
}
