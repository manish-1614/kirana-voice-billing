package com.example.kiranavoicebilling.core.data.net.protocol

import kotlinx.serialization.json.Json

/**
 * Shared Json configuration for every wire message (docs/protocol.md section 1):
 * unknown fields are ignored so a newer server never breaks an older APK.
 */
val ProtocolJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
}
