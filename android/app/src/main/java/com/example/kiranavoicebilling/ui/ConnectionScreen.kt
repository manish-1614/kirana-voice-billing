package com.example.kiranavoicebilling.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import kotlinx.coroutines.delay

/** Why the billing screen is not available yet. */
enum class ConnectionProblem { Connecting, NoInternet, Unreachable, TooManyAttempts, BadAddress }

fun connectionProblem(state: VoiceUiState, hasNetwork: Boolean): ConnectionProblem = when {
    state.failureCode == 429 || state.failureCode == 403 -> ConnectionProblem.TooManyAttempts
    state.connection == Connection.Failed && state.failureCode == null -> ConnectionProblem.BadAddress
    !hasNetwork -> ConnectionProblem.NoInternet
    state.serverUnreachable -> ConnectionProblem.Unreachable
    else -> ConnectionProblem.Connecting
}

private const val SLOW_AFTER_MS = 10_000L

/** Shows either the connection page or the app. Nothing from the app is composed behind the page. */
@Composable
fun ConnectionGate(
    showConnectionPage: Boolean,
    connectionPage: @Composable () -> Unit,
    content: @Composable () -> Unit,
) {
    if (showConnectionPage) connectionPage() else content()
}

@Composable
fun ConnectionScreen(
    problem: ConnectionProblem,
    serverUrl: String,
    onRetry: () -> Unit,
    onChangeServerOrPin: () -> Unit,
    onOpenDebug: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var slow by remember { mutableStateOf(false) }
    LaunchedEffect(problem) {
        slow = false
        if (problem == ConnectionProblem.Connecting) {
            delay(SLOW_AFTER_MS)
            slow = true
        }
    }

    val (title, detail) = when (problem) {
        ConnectionProblem.Connecting ->
            "Connecting to the server…" to "सर्वर से जुड़ रहे हैं…"
        ConnectionProblem.NoInternet ->
            "No internet connection" to
                "Turn on Wi-Fi or mobile data.\nवाई-फ़ाई या मोबाइल डेटा चालू करें।"
        ConnectionProblem.Unreachable ->
            "Cannot reach the server" to
                "Check the internet and that the server is running. Trying again automatically.\n" +
                "इंटरनेट और सर्वर जाँचें। दोबारा कोशिश जारी है।"
        ConnectionProblem.TooManyAttempts ->
            "The server refused this phone" to
                "Too many wrong PIN attempts. Wait 5 minutes, then retry.\n" +
                "बहुत बार गलत पिन। 5 मिनट रुककर दोबारा कोशिश करें।"
        ConnectionProblem.BadAddress ->
            "Invalid server address" to
                "Change the server address.\nसर्वर का पता बदलें।"
    }

    Box(
        modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .testTag("connection_screen"),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            if (problem == ConnectionProblem.Connecting) {
                CircularProgressIndicator(Modifier.testTag("connection_progress"))
                Spacer(Modifier.height(4.dp))
            }
            Text(
                title,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
            )
            Text(
                detail,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            if (slow) {
                Text(
                    "The server is taking longer than usual.\nसर्वर को सामान्य से ज़्यादा समय लग रहा है।",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
            Button(
                onClick = onRetry,
                modifier = Modifier.fillMaxWidth().height(52.dp).testTag("connection_retry"),
            ) { Text("Retry / दोबारा कोशिश") }
            Text(
                serverUrl,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            TextButton(onClick = onChangeServerOrPin, modifier = Modifier.testTag("connection_change")) {
                Text("Change server or PIN")
            }
            TextButton(onClick = onOpenDebug, modifier = Modifier.testTag("connection_diag")) {
                Text("Diag")
            }
        }
    }
}
