package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.kiranavoicebilling.core.data.net.protocol.CandidateDto
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.ui.billing.AmbiguityBanner
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class AmbiguityBannerTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun selectingCandidateDoesNotAutoSubmitUntilConfirmTapped() {
        var confirmed: Pair<String, String>? = null
        var dismissed: String? = null
        val prompt = ServerMessage.ItemConfirmationRequired(
            pendingId = "pend_1",
            itemName = "namak",
            quantityDisplay = "1 packet",
            candidates = listOf(
                CandidateDto(id = "c1", canonicalName = "Tata Salt 1kg", unitType = "packet", currentPrice = 28.0),
                CandidateDto(id = "c2", canonicalName = "Aashirvaad Salt", unitType = "packet", currentPrice = 30.0),
            ),
        )

        rule.setContent {
            KiranaVoiceBillingTheme {
                AmbiguityBanner(
                    prompt = prompt,
                    onConfirm = { pid, cid -> confirmed = pid to cid },
                    onDismiss = { dismissed = it },
                )
            }
        }

        rule.onNodeWithTag("confirm_pending_button").assertIsNotEnabled()
        rule.onNodeWithText("2. Aashirvaad Salt").performClick()
        assertNull("Selecting a candidate must NOT auto-confirm", confirmed)
        rule.onNodeWithTag("confirm_pending_button").assertIsEnabled().performClick()
        assertEquals("pend_1" to "c2", confirmed)
        assertNull(dismissed)
    }

    @Test
    fun dismissButtonInvokesCallbackWithoutConfirm() {
        var confirmed = false
        var dismissed: String? = null
        val prompt = ServerMessage.ItemConfirmationRequired(
            pendingId = "pend_2",
            itemName = "dal",
            candidates = listOf(CandidateDto(id = "c1", canonicalName = "Toor Dal", unitType = "kg", currentPrice = 160.0)),
        )

        rule.setContent {
            KiranaVoiceBillingTheme {
                AmbiguityBanner(
                    prompt = prompt,
                    onConfirm = { _, _ -> confirmed = true },
                    onDismiss = { dismissed = it },
                )
            }
        }

        rule.onNodeWithTag("dismiss_pending_button").performClick()
        assertEquals(false, confirmed)
        assertEquals("pend_2", dismissed)
    }
}
