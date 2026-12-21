package com.example.kiranavoicebilling.core.domain.quantity

import kotlin.math.floor
import kotlin.math.pow

private const val JS_NUMBER_EPSILON = 2.220446049250313E-16

/** Mirrors JS `Math.round(x)` (half toward +Infinity), NOT Kotlin's half-even `round()`. */
internal fun jsRound(x: Double): Double = floor(x + 0.5)

/** Exact port of `round(value, decimals)` in `lib/quantity-parser.ts:570-573`. */
fun round(value: Double, decimals: Int = 2): Double {
    val factor = 10.0.pow(decimals.toDouble())
    return jsRound((value + JS_NUMBER_EPSILON) * factor) / factor
}

data class ParseResult(
    val valid: Boolean,
    val normalizedQuantity: Double,
    val targetUnit: String,
    val spokenLabel: String,
    val category: String,
    val error: String? = null,
    val errorMessage: String? = null,
)

private val HINDI_NUMBER_WORDS: LinkedHashMap<String, Double> = linkedMapOf(
    "zero" to 0.0, "shunya" to 0.0, "sunya" to 0.0,
    "aadha" to 0.5, "adha" to 0.5, "half" to 0.5,
    "paav" to 0.25, "dedh" to 1.5, "derh" to 1.5,
    "dhai" to 2.5, "dhayi" to 2.5,
    "ek" to 1.0, "one" to 1.0, "do" to 2.0, "two" to 2.0,
    "teen" to 3.0, "three" to 3.0, "chaar" to 4.0, "char" to 4.0, "four" to 4.0,
    "paanch" to 5.0, "panch" to 5.0, "five" to 5.0,
    "chhah" to 6.0, "chhe" to 6.0, "six" to 6.0,
    "saat" to 7.0, "seven" to 7.0, "aath" to 8.0, "eight" to 8.0,
    "nau" to 9.0, "nine" to 9.0, "das" to 10.0, "ten" to 10.0,
    "gyarah" to 11.0, "barah" to 12.0, "terah" to 13.0, "chaudah" to 14.0,
    "pandrah" to 15.0, "solah" to 16.0, "satrah" to 17.0, "atharah" to 18.0,
    "unnees" to 19.0, "bees" to 20.0, "pachees" to 25.0,
    "pachas" to 50.0, "pachaas" to 50.0, "sau" to 100.0,
    "hazaar" to 1000.0, "hazar" to 1000.0,
)

fun getUnitCategory(unit: String): String = when (unit) {
    "kg", "g" -> "weight"
    "litre" -> "liquid"
    "piece", "packet" -> "count"
    else -> throw IllegalArgumentException("Unsupported catalog unit: $unit")
}

private fun invalidQuantityResult(
    rawText: String,
    category: String,
    targetUnit: String,
    code: String,
    message: String,
) = ParseResult(
    valid = false,
    normalizedQuantity = 0.0,
    targetUnit = targetUnit,
    spokenLabel = rawText,
    category = category,
    error = code,
    errorMessage = message,
)

private fun mismatchResult(
    rawText: String,
    spokenCategory: String,
    targetCategory: String,
    catalogUnit: String,
) = ParseResult(
    valid = false,
    normalizedQuantity = 0.0,
    targetUnit = catalogUnit,
    spokenLabel = rawText,
    category = spokenCategory,
    error = "UNIT_MISMATCH",
    errorMessage = "Unit mismatch: Spoken quantity \"$rawText\" is for $spokenCategory, but item is sold in $catalogUnit ($targetCategory).",
)

private fun detectCategoryFromText(text: String, defaultCategory: String): String {
    if ("kilo" in text || "kg" in text || "gram" in text || "gm" in text || "paav" in text) return "weight"
    if ("litre" in text || "liter" in text || "ltr" in text || "ml" in text) return "liquid"
    if ("packet" in text || "pkt" in text || "piece" in text || "pc" in text || "dibba" in text || "darjan" in text) return "count"
    return defaultCategory
}

private val LEADING_DIGIT_RE = Regex("""([-+]?\d+(?:\.\d+)?)""")

private fun extractLeadingNumber(text: String): Double? {
    LEADING_DIGIT_RE.find(text)?.let { m ->
        return m.groupValues[1].toDoubleOrNull()
    }
    for ((word, value) in HINDI_NUMBER_WORDS) {
        if (Regex("""\b${Regex.escape(word)}\b""").containsMatchIn(text)) {
            return value
        }
    }
    return null
}

/** Exact port of `parseSpokenQuantity` in `lib/quantity-parser.ts`. */
fun parseSpokenQuantity(rawText: String, catalogUnitType: String): ParseResult {
    val targetCategory = getUnitCategory(catalogUnitType)
    if (rawText.trim().isEmpty()) {
        return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "EMPTY_QUANTITY", "Quantity phrase cannot be empty")
    }

    val text = rawText
        .lowercase()
        .trim()
        .replace('_', ' ')
        .replace(Regex("""(?<=[a-z0-9])\s*-\s*(?=[a-z])""", RegexOption.IGNORE_CASE), " ")
        .replace(Regex("""([a-z])-([a-z0-9])""", RegexOption.IGNORE_CASE), "$1 $2")
        .replace(Regex("""(^|\s)-\s*(\d+)"""), "$1-$2")

    val leadingNum = extractLeadingNumber(text)
    if (leadingNum != null && leadingNum <= 0.0) {
        return invalidQuantityResult(
            rawText, targetCategory, catalogUnitType,
            "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"",
        )
    }

    // 1. Dozen phrases
    if ("darjan" in text || "dozen" in text) {
        if (targetCategory != "count") return mismatchResult(rawText, "count", targetCategory, catalogUnitType)
        val count: Double = if ("aadha" in text || "adha" in text || "half" in text) {
            6.0
        } else {
            val extracted = extractLeadingNumber(text)
            if (extracted != null) {
                if (extracted <= 0.0) {
                    return invalidQuantityResult(rawText, "count", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
                }
                extracted * 12.0
            } else {
                val cleanWords = text.trim().split(Regex("""\s+"""))
                if (cleanWords.size == 1 && (cleanWords[0] == "darjan" || cleanWords[0] == "dozen")) 12.0
                else return invalidQuantityResult(rawText, "count", catalogUnitType, "UNRECOGNIZED_QUANTITY", "Could not recognize dozen quantity in \"$rawText\"")
            }
        }
        return ParseResult(true, count, catalogUnitType, rawText, "count")
    }

    // 2. Paav variants
    Regex("""(?:(\S+)\s*)?paav""").find(text)?.let { paavMatch ->
        if (targetCategory != "weight") return mismatchResult(rawText, "weight", targetCategory, catalogUnitType)
        val prefix = paavMatch.groupValues[1]
        val multiplier = if (prefix.isNotEmpty()) {
            val extracted = extractLeadingNumber(prefix)
                ?: return invalidQuantityResult(rawText, "weight", catalogUnitType, "UNRECOGNIZED_QUANTITY", "Could not recognize paav multiplier in \"$rawText\"")
            if (extracted <= 0.0) {
                return invalidQuantityResult(rawText, "weight", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
            }
            extracted
        } else 1.0
        val kgAmount = round(multiplier * 0.25, 3)
        val normalized = if (catalogUnitType == "kg") kgAmount else kgAmount * 1000.0
        return ParseResult(true, normalized, catalogUnitType, rawText, "weight")
    }

    // 3. Explicit gram phrases
    if ("gram" in text || "gm" in text || "grm" in text || Regex("""\b\d+\s*g\b""").containsMatchIn(text)) {
        if (targetCategory != "weight") return mismatchResult(rawText, "weight", targetCategory, catalogUnitType)
        val grams: Double = when {
            "dhai sau" in text || "dhaisau" in text -> 250.0
            "dedh sau" in text || "derh sau" in text -> 150.0
            "paanch sau" in text || "panch sau" in text -> 500.0
            "char sau" in text || "chaar sau" in text -> 400.0
            "teen sau" in text -> 300.0
            "do sau" in text -> 200.0
            Regex("""\bsau\b""").containsMatchIn(text) && !Regex("""\d""").containsMatchIn(text) -> 100.0
            else -> {
                val extracted = extractLeadingNumber(text)
                if (extracted == null || extracted <= 0.0) {
                    val code = if (extracted != null && extracted <= 0.0) "NON_POSITIVE_QUANTITY" else "UNRECOGNIZED_QUANTITY"
                    return invalidQuantityResult(rawText, "weight", catalogUnitType, code, "Invalid gram quantity in \"$rawText\"")
                }
                extracted
            }
        }
        if (grams <= 0.0) {
            return invalidQuantityResult(rawText, "weight", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
        }
        val normalized = if (catalogUnitType == "kg") round(grams / 1000.0, 3) else grams
        return ParseResult(true, normalized, catalogUnitType, rawText, "weight")
    }

    // 4. Standalone paun/pauna
    val paunMatch = Regex("""(?:(\S+)\s*)?(?:\bpaun\b|\bpauna\b)""").find(text)
    if (paunMatch != null && "paune" !in text) {
        if (targetCategory != "weight") return mismatchResult(rawText, "weight", targetCategory, catalogUnitType)
        val prefix = paunMatch.groupValues[1]
        var multiplier = 1.0
        if (prefix.isNotEmpty()) {
            val extracted = extractLeadingNumber(prefix)
            if (extracted != null) {
                if (extracted <= 0.0) {
                    return invalidQuantityResult(rawText, "weight", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
                }
                multiplier = extracted
            }
        }
        val kgAmount = round(multiplier * 0.75, 3)
        val normalized = if (catalogUnitType == "kg") kgAmount else kgAmount * 1000.0
        return ParseResult(true, normalized, catalogUnitType, rawText, "weight")
    }

    // 5. Compound quantities
    Regex("""(sawa|sadhe|paune|dedh|derh|dhai)\s*(\d+|ek|do|teen|char|paanch|chhah|saat|aath|nau|das)?""").find(text)?.let { cm ->
        val prefix = cm.groupValues[1]
        val baseWord = cm.groupValues[2]
        val value: Double = when (prefix) {
            "dedh", "derh" -> 1.5
            "dhai" -> 2.5
            else -> {
                val baseNum = if (baseWord.isNotEmpty()) {
                    HINDI_NUMBER_WORDS[baseWord] ?: baseWord.toDoubleOrNull() ?: 1.0
                } else 1.0
                if (baseNum <= 0.0) {
                    return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
                }
                when (prefix) {
                    "sawa" -> baseNum + 0.25
                    "sadhe" -> baseNum + 0.5
                    "paune" -> baseNum - 0.25
                    else -> 0.0
                }
            }
        }
        if (value <= 0.0) {
            return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
        }
        val detectedCategory = detectCategoryFromText(text, targetCategory)
        if (detectedCategory != targetCategory) return mismatchResult(rawText, detectedCategory, targetCategory, catalogUnitType)
        val normalized = if (targetCategory == "weight" && catalogUnitType == "g") value * 1000.0 else value
        return ParseResult(true, round(normalized, 3), catalogUnitType, rawText, targetCategory)
    }

    // 6. Explicit liquid phrases
    if ("litre" in text || "liter" in text || "ltr" in text || "ml" in text) {
        if (targetCategory != "liquid") return mismatchResult(rawText, "liquid", targetCategory, catalogUnitType)
        val litres: Double = when {
            "ml" in text -> {
                val extracted = extractLeadingNumber(text)
                if (extracted == null || extracted <= 0.0) {
                    val code = if (extracted != null && extracted <= 0.0) "NON_POSITIVE_QUANTITY" else "UNRECOGNIZED_QUANTITY"
                    return invalidQuantityResult(rawText, "liquid", catalogUnitType, code, "Invalid ml quantity in \"$rawText\"")
                }
                extracted / 1000.0
            }
            "aadha" in text || "adha" in text || "half" in text -> 0.5
            else -> {
                val extracted = extractLeadingNumber(text)
                if (extracted != null) {
                    if (extracted <= 0.0) {
                        return invalidQuantityResult(rawText, "liquid", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
                    }
                    extracted
                } else {
                    val cleanWords = text.trim().split(Regex("""\s+"""))
                    if (cleanWords.size == 1 && cleanWords[0] in setOf("litre", "liter", "ltr")) 1.0
                    else return invalidQuantityResult(rawText, "liquid", catalogUnitType, "UNRECOGNIZED_QUANTITY", "Could not recognize liquid quantity in \"$rawText\"")
                }
            }
        }
        if (litres <= 0.0) {
            return invalidQuantityResult(rawText, "liquid", catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
        }
        return ParseResult(true, round(litres, 3), catalogUnitType, rawText, "liquid")
    }

    // 7. General standard forms
    val detectedCat = detectCategoryFromText(text, targetCategory)
    if (detectedCat != targetCategory) return mismatchResult(rawText, detectedCat, targetCategory, catalogUnitType)

    var quantity: Double = if ("aadha" in text || "adha" in text || "half" in text) {
        0.5
    } else {
        val extracted = extractLeadingNumber(text)
        if (extracted != null) {
            if (extracted <= 0.0) {
                return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
            }
            extracted
        } else {
            val cleanWords = text.trim().split(Regex("""\s+"""))
            val isCleanUnitOnly = cleanWords.size == 1 &&
                cleanWords[0] in setOf("kilo", "kg", "packet", "pkt", "piece", "pc", "litre", "liter")
            if (isCleanUnitOnly) 1.0
            else return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "UNRECOGNIZED_QUANTITY", "Could not recognize quantity from \"$rawText\"")
        }
    }

    if (quantity <= 0.0 || quantity.isNaN()) {
        return invalidQuantityResult(rawText, targetCategory, catalogUnitType, "NON_POSITIVE_QUANTITY", "Quantity must be greater than zero. Received: \"$rawText\"")
    }
    if (targetCategory == "weight" && catalogUnitType == "g") {
        quantity *= 1000.0
    }
    val roundedQty = round(quantity, 3)
    if (roundedQty <= 0.0) {
        return invalidQuantityResult(
            rawText, targetCategory, catalogUnitType,
            "NON_POSITIVE_QUANTITY",
            "Quantity is below minimum supported precision (0.001) or non-positive: \"$rawText\"",
        )
    }
    return ParseResult(true, roundedQty, catalogUnitType, rawText, targetCategory)
}
