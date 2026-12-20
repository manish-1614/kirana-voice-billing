package com.example.kiranavoicebilling.core.data.net

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionItemsMapperTest {

    private val dir = File(requireNotNull(System.getProperty("contracts.dir")), "rest/v1")
    private fun fixture(name: String) = File(dir, name).readText()

    @Test
    fun databaseShapeIsParsed() {
        val lines = SessionItemsMapper.parse("s1", fixture("session-items.db.json"))
        assertEquals(2, lines.size)
        val chini = lines[0]
        assertEquals("0e2f1c7a-0000-4000-8000-000000000002", chini.id)
        assertEquals("Chini", chini.name)
        assertEquals(2.0, chini.quantity, 0.0)
        assertEquals("kg", chini.unit)
        assertEquals("2 kg", chini.quantityLabel)
        assertEquals(44.0, chini.unitPrice, 0.0)
        assertEquals(88.0, chini.lineTotal, 0.0)
        assertFalse(chini.isPriceOverride)
        assertEquals("s1", chini.sessionId)
        assertEquals("b1f0a5c2-0000-4000-8000-0000000000aa", chini.itemId)

        val salt = lines[1]
        assertTrue(salt.isPriceOverride)
        assertEquals("aadha kilo", salt.quantityLabel)
        assertEquals(0.5, salt.quantity, 0.0)
        assertEquals("Namak", salt.variantGroupName)
        assertEquals(35.0, salt.lineTotal, 0.0)
    }

    @Test
    fun inMemoryShapeIsParsed() {
        val lines = SessionItemsMapper.parse("s2", fixture("session-items.memory.json"))
        assertEquals(1, lines.size)
        assertEquals("Chini", lines[0].name)
        assertEquals(44.0, lines[0].unitPrice, 0.0)
        assertEquals(88.0, lines[0].lineTotal, 0.0)
        assertNull(lines[0].variantGroupName)
    }

    @Test
    fun numericStringsAndMissingFieldsAreTolerated() {
        val body = """{"items":[{"id":"x","quantity":"1.5","unit_price_used":"40.25","line_total":"60.375","items":{"canonical_name":"Dal"}}]}"""
        val line = SessionItemsMapper.parse("s", body).single()
        assertEquals(1.5, line.quantity, 0.0)
        assertEquals(40.25, line.unitPrice, 0.0)
        assertEquals(60.375, line.lineTotal, 0.0)
        assertEquals("1.5", line.quantityLabel.substringBefore(' '))
    }

    @Test
    fun rowsWithoutIdAreSkippedAndEmptyBodiesAreEmpty() {
        assertEquals(0, SessionItemsMapper.parse("s", """{"items":[{"quantity":1}]}""").size)
        assertEquals(0, SessionItemsMapper.parse("s", """{"items":[]}""").size)
        assertEquals(0, SessionItemsMapper.parse("s", """{}""").size)
    }
}
