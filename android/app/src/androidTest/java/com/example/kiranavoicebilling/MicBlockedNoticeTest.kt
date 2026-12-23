package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import com.example.kiranavoicebilling.voice.VoiceUiState
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class MicBlockedNoticeTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun micBlockedBannerShowsPersistentMessageAndOpenSettingsAction() {
        var openSettingsCalls = 0
        rule.setContent {
            KiranaVoiceBillingTheme {
                BillingScreen(
                    state = VoiceUiState(),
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
                    micBlocked = true,
                    onOpenAppSettings = { openSettingsCalls += 1 },
                )
            }
        }

        rule.onNodeWithText("Microphone blocked. Allow it in Settings / माइक की अनुमति दें").assertIsDisplayed()
        rule.onNodeWithText("Open settings").assertIsDisplayed().performClick()
        assertEquals(1, openSettingsCalls)
    }
}
