package com.example.kiranavoicebilling.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.audio.PttNotice
import com.example.kiranavoicebilling.core.audio.PttState
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.VoiceUiState
import kotlinx.coroutines.delay

@Composable
fun PinScreen(
    defaultServerUrl: String,
    error: String?,
    onSubmit: (pin: String, serverUrl: String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    var pin by remember { mutableStateOf("") }
    var server by remember { mutableStateOf(defaultServerUrl) }
    Column(
        modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Kirana Billing", fontSize = 28.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(24.dp))
        OutlinedTextField(
            value = pin,
            onValueChange = { v -> pin = v.filter(Char::isDigit).take(8) },
            label = { Text("Shop PIN") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
        )
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = server,
            onValueChange = { server = it },
            label = { Text("Server address") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        )
        if (error != null) {
            Spacer(Modifier.height(8.dp))
            Text(error, color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.height(16.dp))
        Button(
            enabled = pin.length >= 4,
            onClick = { onSubmit(pin, server.takeIf { it != defaultServerUrl }) },
        ) { Text("Connect") }
    }
}

@Composable
fun BillingScreen(
    state: VoiceUiState,
    lines: List<BillLine>,
    loadError: String?,
    onPress: (pointerId: Int) -> Boolean,
    onRelease: (pointerId: Int) -> Unit,
    onPointerCancel: (pointerId: Int) -> Unit,
    onNoticeShown: () -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val subtotal = lines.sumOf { it.lineTotal }
    Column(modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Header(state)
        HorizontalDivider()
        if (lines.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text("No items yet - hold the button and speak", color = Color.Gray)
            }
        } else {
            LazyColumn(Modifier.weight(1f)) {
                items(lines, key = { it.id }) { line ->
                    LineRow(line)
                    HorizontalDivider()
                }
            }
        }
        val notice = state.ptt.notice
        LaunchedEffect(notice) {
            if (notice != null) {
                delay(NOTICE_MS)
                onNoticeShown()
            }
        }
        if (state.ptt.slow) Text("Slow network - taking longer than expected / थोड़ा समय लग रहा है", color = Color(0xFFEF6C00), modifier = Modifier.padding(vertical = 4.dp))
        val note = notice?.let(::noticeText) ?: loadError ?: state.message
        if (note != null) Text(note, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 4.dp))
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Subtotal", fontSize = 20.sp)
            Text(MoneyFormat.rupees(subtotal), fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        if (state.connection == Connection.Failed || state.connection == Connection.Disconnected) {
            TextButton(onClick = onRetry, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("Reconnect") }
        }
        TalkButton(
            holding = state.holding,
            waiting = state.ptt.state == PttState.Tail || state.ptt.state == PttState.AwaitingResult,
            onPress = onPress,
            onRelease = onRelease,
            onPointerCancel = onPointerCancel,
        )
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun Header(state: VoiceUiState) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            state.session?.let { "Bill #${it.customerNumber}" } ?: "No bill",
            fontSize = 26.sp,
            fontWeight = FontWeight.Bold,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Pill(
                when (state.connection) {
                    Connection.Connected -> if (state.geminiConfigured) "Online" else "No voice"
                    Connection.Connecting -> "Connecting"
                    Connection.Failed -> "Offline"
                    Connection.Disconnected -> "Offline"
                },
                if (state.connection == Connection.Connected && state.geminiConfigured) Color(0xFF2E7D32) else Color(0xFF9E9E9E),
            )
            if (state.voiceStatus != "idle" && state.voiceStatus != "ready") Pill(state.voiceStatus, Color(0xFF1565C0))
        }
    }
}

@Composable
private fun Pill(text: String, color: Color) {
    Text(
        text,
        color = Color.White,
        fontSize = 13.sp,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(color).padding(horizontal = 10.dp, vertical = 4.dp),
    )
}

@Composable
private fun LineRow(line: BillLine) {
    Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Column(Modifier.weight(1f)) {
            Text(line.name, fontSize = 18.sp, fontWeight = FontWeight.Medium)
            val rate = MoneyFormat.rupees(line.unitPrice) + "/" + line.unit + if (line.isPriceOverride) " (special rate)" else ""
            Text("${line.quantityLabel} x $rate", fontSize = 13.sp, color = Color.Gray)
        }
        Text(MoneyFormat.rupees(line.lineTotal), fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
    }
}

private const val NOTICE_MS = 2_500L

private fun noticeText(n: PttNotice): String = when (n) {
    PttNotice.HoldHint -> "Keep holding while you speak / दबाकर रखें"
    PttNotice.VoiceOffline -> "Voice offline - type the item / आवाज़ बंद है"
    PttNotice.MicNotReady -> "Microphone is not ready"
    PttNotice.SocketDropped -> "Connection lost - say it again / कनेक्शन टूट गया"
    PttNotice.Timeout -> "Voice decoding timed out / आवाज़ डिकोड नहीं हो सकी. Please speak again."
    PttNotice.Interrupted -> "Cancelled"
}

/**
 * Hold-to-talk. Tracks the FIRST pointer only; a second finger is ignored. [onPress] returns false
 * when voice is not ready, in which case nothing starts and we just wait for the finger to lift.
 */
@Composable
internal fun TalkButton(
    holding: Boolean,
    waiting: Boolean,
    onPress: (Int) -> Boolean,
    onRelease: (Int) -> Unit,
    onPointerCancel: (Int) -> Unit,
) {
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .size(112.dp)
                .clip(CircleShape)
                .background(
                    when {
                        holding -> Color(0xFFC62828)
                        waiting -> Color(0xFF1565C0)
                        else -> MaterialTheme.colorScheme.primary
                    },
                )
                .testTag("talk_button")
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        down.consume()
                        val id = down.id.value.toInt()
                        if (!onPress(id)) {
                            waitForUpOrCancellation()
                            return@awaitEachGesture
                        }
                        var ended = false
                        try {
                            while (!ended) {
                                val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id }
                                when {
                                    change == null || !change.pressed && !change.changedToUpIgnoreConsumed() -> {
                                        ended = true
                                        onPointerCancel(id)
                                    }
                                    change.changedToUpIgnoreConsumed() -> {
                                        ended = true
                                        // An up that someone else already consumed means the gesture was taken over.
                                        if (change.isConsumed) onPointerCancel(id) else onRelease(id)
                                    }
                                    else -> change.consume()
                                }
                            }
                        } finally {
                            if (!ended) onPointerCancel(id) // gesture coroutine cancelled (screen off, recomposition)
                        }
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Text(
                when {
                    holding -> "Release"
                    waiting -> "..."
                    else -> "Hold"
                },
                color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold,
            )
        }
    }
}
