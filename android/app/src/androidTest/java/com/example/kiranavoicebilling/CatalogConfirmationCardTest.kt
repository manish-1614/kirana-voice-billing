package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.ui.billing.CatalogConfirmationCard
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class CatalogConfirmationCardTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun displaysPackRateAndRequiresExplicitSaveOrCancel() {
        var saved: String? = null
        var cancelled: String? = null
        val prompt = ServerMessage.CatalogConfirmationRequired(
            pendingId = "catpend_1",
            action = "register_catalog_item",
            itemName = "Gota Sarso",
            rate = 100.0,
            unitType = "kg",
            packLabel = "₹25 per 250g",
            displayLabel = "Gota Sarso — ₹100/kg (₹25 per 250g)",
        )

        rule.setContent {
            KiranaVoiceBillingTheme {
                CatalogConfirmationCard(
                    prompt = prompt,
                    onSave = { saved = it },
                    onCancel = { cancelled = it },
                )
            }
        }

        rule.onNodeWithText("Gota Sarso — ₹100/kg (₹25 per 250g)").assertIsDisplayed()
        assertNull(saved)
        assertNull(cancelled)

        rule.onNodeWithTag("catalog_confirm_save").performClick()
        assertEquals("catpend_1", saved)

        rule.onNodeWithTag("catalog_confirm_cancel").performClick()
        assertEquals("catpend_1", cancelled)
    }
}
