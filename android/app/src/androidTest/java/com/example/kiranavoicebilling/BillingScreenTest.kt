package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.example.kiranavoicebilling.core.audio.PttNotice
import com.example.kiranavoicebilling.core.audio.PttSnapshot
import com.example.kiranavoicebilling.core.data.net.protocol.CandidateDto
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.data.net.protocol.SessionDto
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

/** Q3.1: BillingScreen control matrix across connection, bill, notice, and ambiguity states. */
class BillingScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val openSession = SessionDto("s1", 12, "2026-12-24", "open")
    private val finalizedSession = SessionDto("s1", 12, "2026-12-24", "finalized")
    private val twoLines = listOf(
        BillLine("l1", "s1", "i1", "Sugar (Chini)", 2.0, "kg", "2 kilo", 44.0, 88.0, false),
        BillLine("l2", "s1", "i2", "Atta", 1.0, "kg", "1 kilo", 38.0, 38.0, false),
    )

    private fun render(
        state: VoiceUiState,
        lines: List<BillLine> = emptyList(),
        twoPane: Boolean = false,
        onManualAdd: (String, String) -> Unit = { _, _ -> },
        onFinalize: () -> Unit = {},
        onUndo: () -> Unit = {},
        onNewBill: () -> Unit = {},
        onOpenHistory: () -> Unit = {},
        onOpenCatalog: () -> Unit = {},
        onSendUserText: (String) -> Unit = {},
        onLineClick: (BillLine) -> Unit = {},
        onNoticeShown: () -> Unit = {},
        onConfirmPending: (String, String) -> Unit = { _, _ -> },
    ) {
        rule.setContent {
            KiranaVoiceBillingTheme {
                BillingScreen(
                    state = state,
                    lines = lines,
                    suggestions = emptyList(),
                    loadError = null,
                    twoPane = twoPane,
                    onPress = { false },
                    onRelease = {},
                    onPointerCancel = {},
                    onNoticeShown = onNoticeShown,
                    onRetry = {},
                    onOpenDebug = {},
                    onSuggestionQuery = {},
                    onManualAdd = onManualAdd,
                    onOpenNewItem = {},
                    onLineClick = onLineClick,
                    onUndo = onUndo,
                    onFinalize = onFinalize,
                    onReopen = {},
                    onNewBill = onNewBill,
                    onOpenHistory = onOpenHistory,
                    onOpenCatalog = onOpenCatalog,
                    onSendUserText = onSendUserText,
                    onSaveCustomerName = {},
                    onConfirmPending = onConfirmPending,
                    onDismissPending = {},
                )
            }
        }
    }

    @Test
    fun noSessionReconnectingDisablesMutationsButKeepsHistoryAndReconnect() {
        render(VoiceUiState(connection = Connection.Reconnecting, session = null))
        rule.onNodeWithTag("add_item_field").assertIsNotEnabled()
        rule.onNodeWithTag("finalize_button").assertIsNotEnabled()
        rule.onNodeWithTag("undo_button").assertIsNotEnabled()
        rule.onNodeWithTag("new_bill_button").assertIsNotEnabled()
        rule.onNodeWithTag("user_text_field").assertIsNotEnabled()
        rule.onNodeWithTag("history_button").assertIsEnabled()
        rule.onNodeWithTag("reconnect_button").assertIsDisplayed()
        rule.onNodeWithText("Waiting for the server — bills start when connected / सर्वर से जुड़ने का इंतज़ार").assertIsDisplayed()
    }

    @Test
    fun twoLinesPhoneShowsSubtotalAndFiresCallbacksOnce() {
        var added: Pair<String, String>? = null
        var finalized = 0
        var undone = 0
        var newBill = 0
        var history = 0
        var catalog = 0
        var sentText: String? = null

        render(
            state = VoiceUiState(connection = Connection.Connected, geminiConfigured = true, session = openSession),
            lines = twoLines,
            twoPane = false,
            onManualAdd = { item, qty -> added = item to qty },
            onFinalize = { finalized++ },
            onUndo = { undone++ },
            onNewBill = { newBill++ },
            onOpenHistory = { history++ },
            onOpenCatalog = { catalog++ },
            onSendUserText = { sentText = it },
        )

        rule.onNodeWithText("₹126").assertIsDisplayed()
        rule.onNodeWithText("2 items").assertIsDisplayed()

        rule.onNodeWithTag("add_item_field").performTextInput("chini")
        rule.onNodeWithTag("add_button").assertIsEnabled().performClick()
        assertEquals("chini" to "1 kg", added)

        rule.onNodeWithTag("finalize_button").assertIsEnabled().performClick()
        rule.onNodeWithTag("undo_button").assertIsEnabled().performClick()
        rule.onNodeWithTag("new_bill_button").assertIsEnabled().performClick()
        rule.onNodeWithTag("history_button").assertIsEnabled().performClick()
        rule.onNodeWithTag("catalog_button").assertIsEnabled().performClick()

        rule.onNodeWithTag("send_button").assertIsNotEnabled()
        rule.onNodeWithTag("user_text_field").performTextInput("  ek kilo atta  ")
        rule.onNodeWithTag("send_button").assertIsEnabled().performClick()

        assertEquals(1, finalized)
        assertEquals(1, undone)
        assertEquals(1, newBill)
        assertEquals(1, history)
        assertEquals(1, catalog)
        assertEquals("ek kilo atta", sentText)
    }

    @Test
    fun finalizedTwoPaneBlocksEditsAndLineClicks() {
        var clicked = false
        render(
            state = VoiceUiState(connection = Connection.Connected, geminiConfigured = true, session = finalizedSession),
            lines = twoLines,
            twoPane = true,
            onLineClick = { clicked = true },
        )

        rule.onNodeWithText("Reopen Bill").assertIsDisplayed()
        rule.onNodeWithText("FINALIZED TOTAL").assertIsDisplayed()
        rule.onNodeWithTag("undo_button").assertIsNotEnabled()
        rule.onNodeWithTag("add_item_field").assertIsNotEnabled()
        rule.onNodeWithTag("user_text_field").assertIsNotEnabled()
        rule.onNodeWithText("Sugar (Chini)").performClick()
        assertFalse("Finalized rows must not invoke onLineClick", clicked)
    }

    @Test
    fun noticeClearsAfterDelayAndPendingDoesNotAutoConfirm() {
        var noticeCleared = false
        var confirmed: Pair<String, String>? = null
        val prompt = ServerMessage.ItemConfirmationRequired(
            pendingId = "pend_q3",
            itemName = "namak",
            candidates = listOf(CandidateDto("c1", "Tata Salt 1kg", "packet", 28.0)),
        )

        render(
            state = VoiceUiState(
                connection = Connection.Connected,
                geminiConfigured = false,
                session = openSession,
                ptt = PttSnapshot(notice = PttNotice.HoldHint),
                pendingConfirmation = prompt,
            ),
            onNoticeShown = { noticeCleared = true },
            onConfirmPending = { p, c -> confirmed = p to c },
        )

        rule.onNodeWithText("Voice offline").assertIsDisplayed()
        rule.onNodeWithTag("user_text_field").assertIsNotEnabled()
        assertNull(confirmed)
        rule.onNodeWithText("1. Tata Salt 1kg").performClick()
        assertNull(confirmed)
        rule.onNodeWithTag("confirm_pending_button").performClick()
        assertEquals("pend_q3" to "c1", confirmed)

        rule.mainClock.advanceTimeBy(3000L)
        assertTrue("onNoticeShown must fire after notice timeout", noticeCleared)
    }
}
