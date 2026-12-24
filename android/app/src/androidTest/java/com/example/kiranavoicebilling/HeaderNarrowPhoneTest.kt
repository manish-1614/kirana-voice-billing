package com.example.kiranavoicebilling

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.net.protocol.SessionDto
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Q2.6: ensures Header controls fit cleanly on 320 dp narrow phones. */
class HeaderNarrowPhoneTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun headerControlsStayInside320dpBounds() {
        val state = VoiceUiState(
            connection = Connection.Connected,
            geminiConfigured = true,
            voiceStatus = "thinking",
            session = SessionDto(sessionId = "s1", customerNumber = 128, sessionDate = "2026-12-24", status = "open"),
        )

        rule.setContent {
            KiranaVoiceBillingTheme {
                Box(Modifier.width(320.dp)) {
                    BillingScreen(
                        state = state,
                        lines = emptyList(),
                        suggestions = emptyList(),
                        loadError = null,
                        twoPane = false,
                        onPress = { false },
                        onRelease = {},
                        onPointerCancel = {},
                        onNoticeShown = {},
                        onRetry = {},
                        onOpenDebug = {},
                        onSuggestionQuery = {},
                        onManualAdd = { _, _ -> },
                        onOpenNewItem = {},
                        onLineClick = {},
                        onUndo = {},
                        onFinalize = {},
                        onReopen = {},
                        onNewBill = {},
                        onOpenHistory = {},
                        onSendUserText = {},
                        onSaveCustomerName = {},
                        onConfirmPending = { _, _ -> },
                        onDismissPending = {},
                    )
                }
            }
        }

        val diagBounds = rule.onNodeWithTag("diag_button").assertIsDisplayed().getBoundsInRoot()
        val micBounds = rule.onNodeWithTag("mic_picker_button").assertIsDisplayed().getBoundsInRoot()
        assertTrue("Diag right edge (${diagBounds.right}) must fit within 320.dp", diagBounds.right <= 320.dp)
        assertTrue("Mic picker right edge (${micBounds.right}) must fit within 320.dp", micBounds.right <= 320.dp)
    }
}
