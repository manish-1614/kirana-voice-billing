package com.example.kiranavoicebilling

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import com.example.kiranavoicebilling.ui.PinScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Rule
import org.junit.Test

class PinScreenAddressTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun connectButtonIsDisabledForInvalidServerAddressEvenWithFourDigitPin() {
        rule.setContent {
            KiranaVoiceBillingTheme {
                PinScreen(
                    defaultServerUrl = "http://127.0.0.1:3000",
                    error = null,
                    onSubmit = { _, _ -> },
                )
            }
        }

        rule.onNodeWithText("Shop PIN").performTextInput("4821")
        rule.onNodeWithText("Server address").performTextReplacement("not a url")
        rule.onNodeWithText("Connect to Counter").assertIsNotEnabled()
    }
}
