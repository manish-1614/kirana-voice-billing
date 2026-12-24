package com.example.kiranavoicebilling

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.example.kiranavoicebilling.ui.ConnectionGate
import com.example.kiranavoicebilling.ui.ConnectionProblem
import com.example.kiranavoicebilling.ui.ConnectionScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ConnectionScreenTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun eachProblemShowsItsMessageAndTheActionsWork() {
        var problem by mutableStateOf(ConnectionProblem.Connecting)
        var retries = 0
        var changes = 0
        var diags = 0
        rule.setContent {
            KiranaVoiceBillingTheme {
                ConnectionScreen(
                    problem = problem,
                    serverUrl = "http://127.0.0.1:3000",
                    onRetry = { retries++ },
                    onChangeServerOrPin = { changes++ },
                    onOpenDebug = { diags++ },
                )
            }
        }

        val titles = mapOf(
            ConnectionProblem.Connecting to "Connecting to the server…",
            ConnectionProblem.NoInternet to "No internet connection",
            ConnectionProblem.Unreachable to "Cannot reach the server",
            ConnectionProblem.TooManyAttempts to "The server refused this phone",
            ConnectionProblem.BadAddress to "Invalid server address",
        )
        for ((p, title) in titles) {
            problem = p
            rule.onNodeWithText(title).assertIsDisplayed()
            rule.onNodeWithTag("connection_retry").assertIsDisplayed()
            rule.onNodeWithText("http://127.0.0.1:3000").assertIsDisplayed()
        }

        rule.onNodeWithTag("connection_retry").performClick()
        rule.onNodeWithTag("connection_change").performClick()
        rule.onNodeWithTag("connection_diag").performClick()
        assertEquals(listOf(1, 1, 1), listOf(retries, changes, diags))
    }

    @Test
    fun nothingFromTheAppStaysOnTopOfTheConnectionPage() {
        var gated by mutableStateOf(false)
        rule.setContent {
            KiranaVoiceBillingTheme {
                ConnectionGate(
                    showConnectionPage = gated,
                    connectionPage = { Text("connection page") },
                    content = {
                        AlertDialog(onDismissRequest = {}, confirmButton = {}, text = { Text("open dialog") })
                    },
                )
            }
        }

        rule.onNodeWithText("open dialog").assertIsDisplayed()
        gated = true
        rule.onNodeWithText("open dialog").assertDoesNotExist()
        rule.onNodeWithText("connection page").assertIsDisplayed()
    }
}
