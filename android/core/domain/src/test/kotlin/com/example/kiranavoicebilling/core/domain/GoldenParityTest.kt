package com.example.kiranavoicebilling.core.domain

import com.example.kiranavoicebilling.core.domain.price.parsePricePhrase
import com.example.kiranavoicebilling.core.domain.pricing.PricingInput
import com.example.kiranavoicebilling.core.domain.pricing.calculateLineTotal
import com.example.kiranavoicebilling.core.domain.pricing.inferSellingMode
import com.example.kiranavoicebilling.core.domain.quantity.parseSpokenQuantity
import com.example.kiranavoicebilling.core.domain.resolver.CatalogItemEntry
import com.example.kiranavoicebilling.core.domain.resolver.VariantGroupEntry
import com.example.kiranavoicebilling.core.domain.resolver.normalizeHinglish
import com.example.kiranavoicebilling.core.domain.resolver.resolveInMemory
import com.example.kiranavoicebilling.core.domain.resolver.trigramSimilarity
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.MethodSource

/**
 * Shared TS<->Kotlin parity tests backed by `contracts/golden/ *.golden.json` (P4.2/P4.3).
 */
class GoldenParityTest {

    @ParameterizedTest(name = "quantity[{0}]")
    @MethodSource("quantityCases")
    fun quantityMatchesGolden(label: String, row: JsonObject) {
        val inp = row["input"]!!.jsonObject
        val exp = row["output"]!!.jsonObject
        val rawText = inp["rawText"]!!.jsonPrimitive.content
        val unit = inp["unit"]!!.jsonPrimitive.content
        val actual = parseSpokenQuantity(rawText, unit)

        assertEquals(exp["valid"]!!.jsonPrimitive.boolean, actual.valid, "valid for $label")
        assertEquals(exp["normalizedQuantity"]!!.jsonPrimitive.double, actual.normalizedQuantity, 1e-9, "qty for $label")
        assertEquals(exp["targetUnit"]!!.jsonPrimitive.content, actual.targetUnit, "targetUnit for $label")
        assertEquals(exp["spokenLabel"]!!.jsonPrimitive.content, actual.spokenLabel, "spokenLabel for $label")
        assertEquals(exp["category"]!!.jsonPrimitive.content, actual.category, "category for $label")
        assertEquals(exp["error"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull, actual.error, "error for $label")
        assertEquals(exp["errorMessage"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull, actual.errorMessage, "errorMessage for $label")
    }

    @ParameterizedTest(name = "price[{0}]")
    @MethodSource("priceCases")
    fun priceMatchesGolden(label: String, row: JsonObject) {
        val inpEl = row["input"]
        val inp: Any? = when {
            inpEl == null || inpEl is JsonNull -> null
            inpEl is JsonPrimitive && inpEl.isString -> inpEl.content
            inpEl is JsonPrimitive -> inpEl.double
            else -> inpEl.toString()
        }
        val exp = row["output"]!!.jsonObject
        val actual = parsePricePhrase(inp)

        assertEquals(exp["valid"]!!.jsonPrimitive.boolean, actual.valid, "valid for $label")
        val expPrice = exp["price"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull
        if (expPrice == null) {
            assertEquals(null, actual.price, "price for $label")
        } else {
            assertEquals(expPrice, actual.price!!, 1e-9, "price for $label")
        }
    }

    @ParameterizedTest(name = "inferSellingMode[{0}]")
    @MethodSource("inferModeCases")
    fun inferSellingModeMatchesGolden(label: String, row: JsonObject) {
        val inp = row["input"]!!.jsonObject
        val unit = inp["unit"]!!.jsonPrimitive.content
        val cat = inp["category"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull
        val exp = row["output"]!!.jsonPrimitive.content
        assertEquals(exp, inferSellingMode(unit, cat), label)
    }

    @ParameterizedTest(name = "calculateLineTotal[{0}]")
    @MethodSource("lineTotalCases")
    fun calculateLineTotalMatchesGolden(label: String, row: JsonObject) {
        val inp = row["input"]!!.jsonObject
        val input = PricingInput(
            sellingMode = inp["sellingMode"]!!.jsonPrimitive.content,
            unit = inp["unit"]!!.jsonPrimitive.content,
            quantity = inp["quantity"]!!.jsonPrimitive.double,
            unitPrice = inp["unitPrice"]!!.jsonPrimitive.double,
            isPriceOverride = inp["isPriceOverride"]?.jsonPrimitive?.booleanOrNull ?: false,
        )
        val ok = row["ok"]!!.jsonPrimitive.boolean
        if (ok) {
            assertEquals(row["output"]!!.jsonPrimitive.double, calculateLineTotal(input), 1e-9, label)
        } else {
            val threw = try {
                calculateLineTotal(input)
                false
            } catch (_: IllegalArgumentException) {
                true
            }
            assertTrue(threw, "Expected exception for $label")
        }
    }

    @ParameterizedTest(name = "normalizeHinglish[{0}]")
    @MethodSource("normalizeCases")
    fun normalizeMatchesGolden(label: String, row: JsonObject) {
        val inp = row["input"]!!.jsonPrimitive.content
        val exp = row["output"]!!.jsonPrimitive.content
        assertEquals(exp, normalizeHinglish(inp), label)
    }

    @ParameterizedTest(name = "trigram[{0}]")
    @MethodSource("trigramCases")
    fun trigramMatchesGolden(label: String, row: JsonObject) {
        val a = row["a"]!!.jsonPrimitive.content
        val b = row["b"]!!.jsonPrimitive.content
        val exp = row["output"]!!.jsonPrimitive.double
        assertEquals(exp, trigramSimilarity(a, b), 1e-9, label)
    }

    @ParameterizedTest(name = "resolve[{0}]")
    @MethodSource("resolveCases")
    fun resolveMatchesGolden(label: String, row: JsonObject) {
        val query = row["query"]!!.jsonPrimitive.content
        val actual = resolveInMemory(query, catalogItems, variantGroups)
        assertEquals(row["status"]!!.jsonPrimitive.content, actual.status, "status for $label")
        assertEquals(row["itemId"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull, actual.item?.id, "itemId for $label")
        assertEquals(row["canonicalName"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull, actual.item?.canonicalName, "name for $label")
        val expSim = row["similarity"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull
        if (expSim == null) {
            assertEquals(null, actual.item?.similarity, "sim for $label")
        } else {
            assertEquals(expSim, actual.item?.similarity!!, 1e-9, "sim for $label")
        }
        assertEquals(row["variantGroupId"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull, actual.item?.variantGroupId, "variantGroupId for $label")
        val expCands = row["candidateIds"]?.takeUnless { it is JsonNull }?.jsonArray?.map { it.jsonPrimitive.content }
        val actCands = actual.candidates?.map { it.id }
        assertEquals(expCands, actCands, "candidateIds for $label")
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val goldenDir: File by lazy {
            File(requireNotNull(System.getProperty("golden.dir")) { "golden.dir system property not set" })
        }

        private val catalogItems: List<CatalogItemEntry> by lazy {
            val root = json.parseToJsonElement(goldenDir.resolve("catalog.fixture.json").readText()).jsonObject
            root["items"]!!.jsonArray.map { el ->
                val o = el.jsonObject
                CatalogItemEntry(
                    id = o["id"]!!.jsonPrimitive.content,
                    canonicalName = o["canonical_name"]!!.jsonPrimitive.content,
                    unitType = o["unit_type"]!!.jsonPrimitive.content,
                    currentPrice = o["current_price"]!!.jsonPrimitive.double,
                    aliases = o["aliases"]!!.jsonArray.map { it.jsonPrimitive.content },
                    isActive = o["is_active"]?.jsonPrimitive?.booleanOrNull ?: true,
                    replacedByItemId = o["replaced_by_item_id"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull,
                    variantGroupId = o["variant_group_id"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.contentOrNull,
                )
            }
        }

        private val variantGroups: List<VariantGroupEntry> by lazy {
            val root = json.parseToJsonElement(goldenDir.resolve("catalog.fixture.json").readText()).jsonObject
            root["variantGroups"]!!.jsonArray.map { el ->
                val o = el.jsonObject
                VariantGroupEntry(
                    id = o["id"]!!.jsonPrimitive.content,
                    groupName = o["group_name"]!!.jsonPrimitive.content,
                    defaultItemId = o["default_item_id"]!!.jsonPrimitive.content,
                    aliases = o["aliases"]!!.jsonArray.map { it.jsonPrimitive.content },
                )
            }
        }

        private fun arrayCases(file: String, key: String? = null, labeler: (JsonObject) -> String): List<Array<Any>> {
            val el = json.parseToJsonElement(goldenDir.resolve(file).readText())
            val arr = if (key == null) el.jsonArray else el.jsonObject[key]!!.jsonArray
            assertFalse(arr.isEmpty(), "$file must not be empty")
            return arr.map { item ->
                val o = item.jsonObject
                arrayOf(labeler(o), o)
            }
        }

        @JvmStatic fun quantityCases() = arrayCases("quantity.golden.json") {
            val inp = it["input"]!!.jsonObject
            "${inp["rawText"]!!.jsonPrimitive.content}|${inp["unit"]!!.jsonPrimitive.content}"
        }

        @JvmStatic fun priceCases() = arrayCases("price.golden.json") {
            it["input"]?.toString() ?: "null"
        }

        @JvmStatic fun inferModeCases() = arrayCases("pricing.golden.json", "inferSellingMode") {
            val inp = it["input"]!!.jsonObject
            "${inp["unit"]!!.jsonPrimitive.content}|${inp["category"]}"
        }

        @JvmStatic fun lineTotalCases() = arrayCases("pricing.golden.json", "calculateLineTotal") {
            val inp = it["input"]!!.jsonObject
            "${inp["sellingMode"]!!.jsonPrimitive.content}|${inp["quantity"]}|${inp["unit"]}|${inp["unitPrice"]}"
        }

        @JvmStatic fun normalizeCases() = arrayCases("resolver.golden.json", "normalizeHinglish") {
            it["input"]!!.jsonPrimitive.content
        }

        @JvmStatic fun trigramCases() = arrayCases("resolver.golden.json", "trigramSimilarity") {
            "${it["a"]!!.jsonPrimitive.content}~${it["b"]!!.jsonPrimitive.content}"
        }

        @JvmStatic fun resolveCases() = arrayCases("resolver.golden.json", "resolve") {
            it["query"]!!.jsonPrimitive.content
        }
    }
}
