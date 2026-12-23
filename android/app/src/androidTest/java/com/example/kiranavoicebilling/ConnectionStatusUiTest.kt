package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import org.junit.Rule
import org.junit.Test

class ConnectionStatusUiTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun reconnectingWithoutSessionShowsReconnectAndWaitingHintAndDisablesNewBill() {
        rule.setContent {
            KiranaVoiceBillingTheme {
                BillingScreen(
                    state = VoiceUiState(connection = Connection.Reconnecting, session = null),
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

        rule.onNodeWithText("Reconnecting").assertIsDisplayed()
        rule.onNodeWithText("Reconnect").assertIsDisplayed()
        rule.onNodeWithText("New Bill").assertIsNotEnabled()
        rule.onNodeWithText("History").assertIsEnabled()
        rule.onNodeWithText("Waiting for the server — bills start when connected / सर्वर से जुड़ने का इंतज़ार")
            .assertIsDisplayed()
    }
}
