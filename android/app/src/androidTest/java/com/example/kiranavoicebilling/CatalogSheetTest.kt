package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.net.ArchivedCatalogItem
import com.example.kiranavoicebilling.core.data.net.CatalogRatePreview
import com.example.kiranavoicebilling.ui.billing.CatalogSheet
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class CatalogSheetTest {
    @get:Rule
    val rule = createComposeRule()

    private val sampleItems = listOf(
        CatalogItemEntity("item-1", "Sugar (Chini)", "kg", "loose_weight", 44.0, "Staples", true, null, null),
        CatalogItemEntity("item-2", "Tata Salt 1kg", "packet", "fixed_unit", 28.0, "Staples", true, null, null),
    )

    @Test
    fun searchFiltersListAndPriceChangeRequiresConfirm() {
        var priceChange: Triple<String, String, String?>? = null
        var archived: String? = null
        var restored: String? = null

        rule.setContent {
            KiranaVoiceBillingTheme {
                CatalogSheet(
                    items = sampleItems,
                    error = null,
                    onClearError = {},
                    onPreviewRate = { _, _, _, _, _, onResult -> onResult(CatalogRatePreview(30.0, "packet")) },
                    onCreateItem = { _, _, _, _, _, _ -> },
                    onChangePrice = { id, price, per, onDone ->
                        priceChange = Triple(id, price, per)
                        onDone()
                    },
                    onRename = { _, _, _ -> },
                    onAddAlias = { _, _, _ -> },
                    onArchive = { archived = it },
                    onDismiss = {},
                    archivedItems = listOf(ArchivedCatalogItem("old-1", "Old Dal", "kg", 90.0)),
                    onRestore = { restored = it },
                )
            }
        }

        rule.onNodeWithText("Sugar (Chini)").assertIsDisplayed()
        rule.onNodeWithTag("catalog_search_field").performTextInput("salt")
        rule.onNodeWithText("Tata Salt 1kg").assertIsDisplayed()

        rule.onNodeWithTag("catalog_edit_item-2").performClick()
        rule.onNodeWithTag("catalog_edit_price_button").performClick()
        assertNull("Price must not be submitted before confirmation", priceChange)
        rule.onNodeWithText("/packet?", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("catalog_price_confirm").performClick()
        assertEquals("item-2", priceChange?.first)

        rule.onNodeWithTag("catalog_archive_item-2").performClick()
        assertNull("Archive must require dialog confirmation", archived)
        rule.onNodeWithTag("catalog_archive_confirm").performClick()
        assertEquals("item-2", archived)

        rule.onNodeWithTag("catalog_archived_button").performClick()
        rule.onNodeWithTag("catalog_restore_old-1").performClick()
        assertEquals("old-1", restored)
    }
}
