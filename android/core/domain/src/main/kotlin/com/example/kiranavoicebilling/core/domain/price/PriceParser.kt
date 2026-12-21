package com.example.kiranavoicebilling.core.domain.price

import com.example.kiranavoicebilling.core.domain.quantity.jsRound

data class PriceParseResult(
    val valid: Boolean,
    val price: Double? = null,
    val error: String? = null,
)

private val HINDI_PRICE_WORDS: Map<String, Double> = mapOf(
    "ek" to 1.0, "do" to 2.0, "teen" to 3.0, "chaar" to 4.0, "char" to 4.0, "paanch" to 5.0, "panch" to 5.0,
    "chhah" to 6.0, "chhe" to 6.0, "saat" to 7.0, "aath" to 8.0, "nau" to 9.0, "das" to 10.0,
    "gyarah" to 11.0, "gyara" to 11.0, "barah" to 12.0, "bara" to 12.0, "terah" to 13.0, "tera" to 13.0,
    "chaudah" to 14.0, "chauda" to 14.0, "pandrah" to 15.0, "pandra" to 15.0, "solah" to 16.0, "sola" to 16.0,
    "satrah" to 17.0, "satra" to 17.0, "atharah" to 18.0, "athara" to 18.0, "unnees" to 19.0, "unnis" to 19.0, "bees" to 20.0,
    "ikkees" to 21.0, "ikkis" to 21.0, "baees" to 22.0, "bais" to 22.0, "teyees" to 23.0, "teis" to 23.0, "teyis" to 23.0,
    "chaubees" to 24.0, "chaubis" to 24.0, "pachees" to 25.0, "pachis" to 25.0, "chhabees" to 26.0, "chhabis" to 26.0,
    "sattaees" to 27.0, "sattais" to 27.0, "atthaees" to 28.0, "atthais" to 28.0, "untees" to 29.0, "untis" to 29.0, "tees" to 30.0,
    "iktees" to 31.0, "iktis" to 31.0, "battees" to 32.0, "battis" to 32.0, "tentees" to 33.0, "tentis" to 33.0,
    "chauntees" to 34.0, "chauntis" to 34.0, "chautis" to 34.0, "paintees" to 35.0, "paintis" to 35.0,
    "chhattees" to 36.0, "chhattis" to 36.0, "saintees" to 37.0, "saintis" to 37.0, "adhtees" to 38.0, "adhtis" to 38.0, "artees" to 38.0,
    "untaalees" to 39.0, "untalis" to 39.0, "chaalees" to 40.0, "chaalis" to 40.0, "chalis" to 40.0,
    "iktaalees" to 41.0, "iktalis" to 41.0, "bayalees" to 42.0, "bayalis" to 42.0, "tantaalees" to 43.0, "tantalis" to 43.0,
    "chauvaalees" to 44.0, "chauvalis" to 44.0, "paintaalees" to 45.0, "paintalis" to 45.0,
    "chhiyaalees" to 46.0, "chhiyalis" to 46.0, "saintaalees" to 47.0, "saintalis" to 47.0,
    "adhtaalees" to 48.0, "adhtalis" to 48.0, "unchaas" to 49.0, "unchas" to 49.0, "pachaas" to 50.0, "pachas" to 50.0,
    "ikyavan" to 51.0, "ikkyavan" to 51.0, "baavan" to 52.0, "bawan" to 52.0, "tirpan" to 53.0, "chauvan" to 54.0,
    "pachpan" to 55.0, "chhappan" to 56.0, "sattaavan" to 57.0, "sattavan" to 57.0, "atthaavan" to 58.0, "atthavan" to 58.0,
    "unsath" to 59.0, "saath" to 60.0, "sath" to 60.0,
    "iksath" to 61.0, "baasath" to 62.0, "basath" to 62.0, "tirsath" to 63.0, "chausath" to 64.0, "painsath" to 65.0,
    "chhiyaasath" to 66.0, "sadsath" to 67.0, "arsath" to 68.0, "arhasath" to 68.0, "unhattar" to 69.0, "sattar" to 70.0,
    "ikhattar" to 71.0, "bahattar" to 72.0, "tihattar" to 73.0, "chauhattar" to 74.0, "pachhattar" to 75.0,
    "chhihattar" to 76.0, "sathattar" to 77.0, "athhattar" to 78.0,
    "unyasi" to 79.0, "unnasi" to 79.0, "unasi" to 79.0, "assi" to 80.0,
    "ikyasi" to 81.0, "ikiyasi" to 81.0, "bayasi" to 82.0, "tirasi" to 83.0, "chaurasi" to 84.0, "pachasi" to 85.0,
    "chhiyasi" to 86.0, "sattasi" to 87.0, "atthasi" to 88.0,
    "navasi" to 89.0, "nawasi" to 89.0, "nauvasi" to 89.0,
    "nabbe" to 90.0, "nabbey" to 90.0, "nave" to 90.0,
    "ikyanve" to 91.0, "baanve" to 92.0, "tiranve" to 93.0, "chauranve" to 94.0, "pachanve" to 95.0,
    "chhiyanve" to 96.0, "sattanve" to 97.0, "atthanve" to 98.0, "ninyanve" to 99.0, "sau" to 100.0,
    "dedh sau" to 150.0, "derh sau" to 150.0, "dhai sau" to 250.0, "dhayi sau" to 250.0,
    "hazaar" to 1000.0, "hazar" to 1000.0,
)

private val ENGLISH_ONES: Map<String, Double> = mapOf(
    "zero" to 0.0, "one" to 1.0, "two" to 2.0, "three" to 3.0, "four" to 4.0, "five" to 5.0,
    "six" to 6.0, "seven" to 7.0, "eight" to 8.0, "nine" to 9.0, "ten" to 10.0,
    "eleven" to 11.0, "twelve" to 12.0, "thirteen" to 13.0, "fourteen" to 14.0, "fifteen" to 15.0,
    "sixteen" to 16.0, "seventeen" to 17.0, "eighteen" to 18.0, "nineteen" to 19.0,
)

private val ENGLISH_TENS: Map<String, Double> = mapOf(
    "twenty" to 20.0, "thirty" to 30.0, "forty" to 40.0, "fifty" to 50.0,
    "sixty" to 60.0, "seventy" to 70.0, "eighty" to 80.0, "ninety" to 90.0,
)

private fun parseEnglishNumber(text: String): Double? {
    val clean = text.lowercase().replace(Regex("""[-_]"""), " ").replace(Regex("""\s+"""), " ").trim()
    ENGLISH_ONES[clean]?.let { return it }
    ENGLISH_TENS[clean]?.let { return it }
    val parts = clean.split(' ').filter { it.isNotEmpty() }
    if (parts.size == 2) {
        val t = ENGLISH_TENS[parts[0]]
        val o = ENGLISH_ONES[parts[1]]
        if (t != null && o != null) return t + o
    }
    if (clean == "hundred" || clean == "one hundred") return 100.0
    return null
}

/** Exact port of `parsePricePhrase` in `lib/price-parser.ts`. */
fun parsePricePhrase(raw: Any?): PriceParseResult {
    if (raw == null || raw == "") {
        return PriceParseResult(valid = false, error = "Price input is empty")
    }

    if (raw is Number) {
        val d = raw.toDouble()
        if (!d.isFinite() || d.isNaN()) {
            return PriceParseResult(valid = false, error = "Price must be a finite number")
        }
        if (d <= 0.0) {
            return PriceParseResult(valid = false, error = "Price must be greater than zero")
        }
        return PriceParseResult(valid = true, price = jsRound(d * 100.0) / 100.0)
    }

    val rawStr = raw.toString().trim()
    if (rawStr.isEmpty()) {
        return PriceParseResult(valid = false, error = "Price input is empty")
    }

    var text = rawStr
        .lowercase()
        .replace(Regex("""[₹$,]"""), " ")
        .replace(Regex("""[-_]"""), " ")
        .replace(Regex("""\s+"""), " ")
        .trim()

    text = text
        .replace(Regex("""\b(rupaye|rupaya|rupees|rupee|rs|inr|re)\b"""), " ")
        .replace(Regex("""\b(rate|bhav|daam|kimat|ke hisab se|ke bhav se|me lagao|me laga do|me lagana|me|karo|kar do|dijiye)\b"""), " ")
        .replace(Regex("""\s+"""), " ")
        .trim()

    if (text.isEmpty()) {
        return PriceParseResult(valid = false, error = "Could not extract numeric price from \"$rawStr\"")
    }

    Regex("""^(\d+(?:\.\d+)?)$""").find(text)?.let { m ->
        val value = m.groupValues[1].toDoubleOrNull()
        if (value == null || !value.isFinite() || value.isNaN() || value <= 0.0) {
            return PriceParseResult(valid = false, error = "Invalid numeric price: $value")
        }
        return PriceParseResult(valid = true, price = jsRound(value * 100.0) / 100.0)
    }

    Regex("""\b(\d+(?:\.\d+)?)\b""").find(text)?.let { m ->
        val value = m.groupValues[1].toDoubleOrNull()
        if (value != null && value.isFinite() && !value.isNaN() && value > 0.0) {
            return PriceParseResult(valid = true, price = jsRound(value * 100.0) / 100.0)
        }
    }

    HINDI_PRICE_WORDS[text]?.let { return PriceParseResult(valid = true, price = it) }

    val words = text.split(' ').filter { it.isNotEmpty() }
    if (words.size > 1) {
        val phrase = words.joinToString(" ")
        HINDI_PRICE_WORDS[phrase]?.let { return PriceParseResult(valid = true, price = it) }

        val sauIdx = words.indexOf("sau")
        if (sauIdx >= 0) {
            val multiplierWord = if (sauIdx > 0) words[sauIdx - 1] else "ek"
            val multiplier = HINDI_PRICE_WORDS[multiplierWord] ?: ENGLISH_ONES[multiplierWord] ?: 1.0
            var total = multiplier * 100.0
            val remainderWords = words.subList(sauIdx + 1, words.size)
            if (remainderWords.isNotEmpty()) {
                val remainderText = remainderWords.joinToString(" ")
                val remainderVal = HINDI_PRICE_WORDS[remainderText] ?: parseEnglishNumber(remainderText)
                if (remainderVal != null) total += remainderVal
            }
            return PriceParseResult(valid = true, price = total)
        }
    }

    parseEnglishNumber(text)?.let { v ->
        if (v > 0.0) return PriceParseResult(valid = true, price = v)
    }

    return PriceParseResult(valid = false, error = "Unsupported or unparseable price phrase: \"$rawStr\"")
}

fun coercePriceOverride(raw: Any?): Double? {
    if (raw !is String && raw !is Number) return null
    val parsed = parsePricePhrase(raw)
    return if (parsed.valid) parsed.price else null
}
