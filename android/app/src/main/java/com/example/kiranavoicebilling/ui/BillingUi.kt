package com.example.kiranavoicebilling.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import com.example.kiranavoicebilling.core.audio.MicInputDevice
import com.example.kiranavoicebilling.core.audio.PttNotice
import com.example.kiranavoicebilling.core.audio.PttState
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.ui.billing.AmbiguityBanner
import com.example.kiranavoicebilling.ui.billing.BillTable
import com.example.kiranavoicebilling.ui.billing.ControlsBar
import com.example.kiranavoicebilling.ui.billing.CustomerNameField
import com.example.kiranavoicebilling.ui.billing.ManualItemAdd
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
    suggestions: List<CatalogItemEntity>,
    loadError: String?,
    twoPane: Boolean,
    onPress: (pointerId: Int) -> Boolean,
    onRelease: (pointerId: Int) -> Unit,
    onPointerCancel: (pointerId: Int) -> Unit,
    onNoticeShown: () -> Unit,
    onRetry: () -> Unit,
    onOpenDebug: () -> Unit,
    onSuggestionQuery: (String) -> Unit,
    onManualAdd: (itemName: String, quantityText: String) -> Unit,
    onOpenNewItem: (prefillName: String) -> Unit,
    onLineClick: (BillLine) -> Unit,
    onUndo: () -> Unit,
    onFinalize: () -> Unit,
    onReopen: () -> Unit,
    onNewBill: () -> Unit,
    onOpenHistory: () -> Unit,
    onSendUserText: (String) -> Unit,
    onSaveCustomerName: (String) -> Unit,
    onConfirmPending: (pendingId: String, candidateId: String) -> Unit,
    onDismissPending: (pendingId: String) -> Unit,
    micDevices: List<MicInputDevice> = listOf(MicInputDevice.SYSTEM_DEFAULT),
    selectedMicKey: String? = null,
    onSelectMic: (MicInputDevice) -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val subtotal = lines.sumOf { it.lineTotal }
    val isFinalized = state.isFinalized
    val voiceOnline = state.connection == Connection.Connected && state.geminiConfigured
    val notice = state.ptt.notice
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(NOTICE_MS)
            onNoticeShown()
        }
    }

    Column(modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Header(
            state = state,
            micDevices = micDevices,
            selectedMicKey = selectedMicKey,
            onSelectMic = onSelectMic,
            onOpenDebug = onOpenDebug,
        )
        if (state.updateRequired) {
            Text(
                "Update required for full voice support — manual billing still works.",
                color = Color(0xFFEF6C00),
                fontSize = 13.sp,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }
        HorizontalDivider()

        val bannersContent: @Composable () -> Unit = {
            state.pendingConfirmation?.let { prompt ->
                Spacer(Modifier.height(6.dp))
                AmbiguityBanner(
                    prompt = prompt,
                    onConfirm = onConfirmPending,
                    onDismiss = onDismissPending,
                )
            }
            if (state.micSilenced) {
                Text(
                    "Mic in use by another app / माइक दूसरे ऐप में है",
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            }
            if (state.ptt.slow) {
                Text(
                    "Slow network - taking longer than expected / थोड़ा समय लग रहा है",
                    color = Color(0xFFEF6C00),
                    fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            }
            val note = notice?.let(::noticeText) ?: loadError ?: state.message
            if (note != null) {
                Text(
                    note,
                    color = MaterialTheme.colorScheme.error,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            }
        }

        val subtotalRow: @Composable () -> Unit = {
            Row(
                Modifier.fillMaxWidth().padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    if (isFinalized) "Total (Finalized)" else "Subtotal",
                    fontSize = 19.sp,
                )
                Text(MoneyFormat.rupees(subtotal), fontSize = 22.sp, fontWeight = FontWeight.Bold)
            }
        }

        if (twoPane) {
            Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1.25f).fillMaxHeight().padding(top = 8.dp)) {
                    state.session?.let { s ->
                        CustomerNameField(
                            sessionId = s.sessionId,
                            initialName = s.customerName,
                            enabled = !isFinalized,
                            onSave = onSaveCustomerName,
                        )
                        Spacer(Modifier.height(6.dp))
                    }
                    bannersContent()
                    BillTable(
                        lines = lines,
                        editable = !isFinalized,
                        onLineClick = onLineClick,
                        modifier = Modifier.weight(1f),
                    )
                    HorizontalDivider()
                    subtotalRow()
                }
                VerticalDivider()
                Column(
                    Modifier.weight(1f).fillMaxHeight().padding(top = 8.dp),
                    verticalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        ManualItemAdd(
                            enabled = !isFinalized && state.session != null,
                            suggestions = suggestions,
                            onQueryChange = onSuggestionQuery,
                            onAdd = onManualAdd,
                            onOpenNewItem = onOpenNewItem,
                        )
                        ControlsBar(
                            isFinalized = isFinalized,
                            hasLines = lines.isNotEmpty(),
                            voiceOnline = voiceOnline,
                            onUndo = onUndo,
                            onFinalize = onFinalize,
                            onReopen = onReopen,
                            onNewBill = onNewBill,
                            onHistory = onOpenHistory,
                            onSendUserText = onSendUserText,
                        )
                    }
                    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                        if (state.connection == Connection.Failed || state.connection == Connection.Disconnected) {
                            TextButton(onClick = onRetry) { Text("Reconnect") }
                        }
                        TalkButton(
                            holding = state.holding,
                            waiting = state.ptt.state == PttState.Tail || state.ptt.state == PttState.AwaitingResult,
                            onPress = onPress,
                            onRelease = onRelease,
                            onPointerCancel = onPointerCancel,
                        )
                        Spacer(Modifier.height(12.dp))
                    }
                }
            }
        } else {
            Column(Modifier.weight(1f).fillMaxWidth()) {
                bannersContent()
                BillTable(
                    lines = lines,
                    editable = !isFinalized,
                    onLineClick = onLineClick,
                    modifier = Modifier.weight(1f),
                )
                HorizontalDivider()
                state.session?.let { s ->
                    Spacer(Modifier.height(4.dp))
                    CustomerNameField(
                        sessionId = s.sessionId,
                        initialName = s.customerName,
                        enabled = !isFinalized,
                        onSave = onSaveCustomerName,
                    )
                }
                Spacer(Modifier.height(4.dp))
                ManualItemAdd(
                    enabled = !isFinalized && state.session != null,
                    suggestions = suggestions,
                    onQueryChange = onSuggestionQuery,
                    onAdd = onManualAdd,
                    onOpenNewItem = onOpenNewItem,
                )
                Spacer(Modifier.height(4.dp))
                ControlsBar(
                    isFinalized = isFinalized,
                    hasLines = lines.isNotEmpty(),
                    voiceOnline = voiceOnline,
                    onUndo = onUndo,
                    onFinalize = onFinalize,
                    onReopen = onReopen,
                    onNewBill = onNewBill,
                    onHistory = onOpenHistory,
                    onSendUserText = onSendUserText,
                )
                subtotalRow()
                if (state.connection == Connection.Failed || state.connection == Connection.Disconnected) {
                    TextButton(onClick = onRetry, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                        Text("Reconnect")
                    }
                }
                TalkButton(
                    holding = state.holding,
                    waiting = state.ptt.state == PttState.Tail || state.ptt.state == PttState.AwaitingResult,
                    onPress = onPress,
                    onRelease = onRelease,
                    onPointerCancel = onPointerCancel,
                )
                Spacer(Modifier.height(12.dp))
            }
        }
    }
}

@Composable
private fun Header(
    state: VoiceUiState,
    micDevices: List<MicInputDevice>,
    selectedMicKey: String?,
    onSelectMic: (MicInputDevice) -> Unit,
    onOpenDebug: () -> Unit,
) {
    var micMenuExpanded by remember { mutableStateOf(false) }
    val activeKey = selectedMicKey ?: MicInputDevice.DEFAULT_KEY

    Row(
        Modifier.fillMaxWidth().padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            state.session?.let { "Bill #${it.customerNumber}" } ?: "No bill",
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Pill(
                when (state.connection) {
                    Connection.Connected -> if (state.geminiConfigured) "Online" else "No voice"
                    Connection.Connecting -> "Connecting"
                    Connection.Reconnecting -> "Reconnecting"
                    Connection.Failed -> "Offline"
                    Connection.Disconnected -> "Offline"
                },
                if (state.connection == Connection.Connected && state.geminiConfigured) Color(0xFF2E7D32) else Color(0xFF9E9E9E),
            )
            if (state.voiceStatus != "idle" && state.voiceStatus != "ready") {
                Pill(state.voiceStatus, Color(0xFF1565C0))
            }
            TextButton(
                onClick = onOpenDebug,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
            ) { Text("Diag", fontSize = 12.sp) }

            Box {
                OutlinedButton(
                    onClick = { micMenuExpanded = true },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
                    modifier = Modifier.height(32.dp).testTag("mic_picker_button"),
                ) {
                    Text("Mic ▾", fontSize = 12.sp)
                }
                DropdownMenu(
                    expanded = micMenuExpanded,
                    onDismissRequest = { micMenuExpanded = false },
                ) {
                    micDevices.forEach { device ->
                        val selected = device.key == activeKey
                        DropdownMenuItem(
                            text = {
                                Text(
                                    if (selected) "✓ ${device.label}" else device.label,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                )
                            },
                            onClick = {
                                micMenuExpanded = false
                                onSelectMic(device)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun Pill(text: String, color: Color) {
    Text(
        text,
        color = Color.White,
        fontSize = 12.sp,
        modifier = Modifier.clip(RoundedCornerShape(50)).background(color).padding(horizontal = 9.dp, vertical = 3.dp),
    )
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
    val targetWidth = if (holding) 232.dp else 104.dp
    val targetHeight = if (holding) 76.dp else 104.dp
    val targetCorner = if (holding) 20.dp else 52.dp
    val targetColor = when {
        holding -> Color(0xFFEC407A) // Expanded pink rounded rectangle while held
        waiting -> Color(0xFF1565C0)
        else -> MaterialTheme.colorScheme.primary
    }

    val width by animateDpAsState(
        targetValue = targetWidth,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow, dampingRatio = Spring.DampingRatioNoBouncy),
        label = "talk_button_width",
    )
    val height by animateDpAsState(
        targetValue = targetHeight,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow, dampingRatio = Spring.DampingRatioNoBouncy),
        label = "talk_button_height",
    )
    val cornerRadius by animateDpAsState(
        targetValue = targetCorner,
        animationSpec = spring(stiffness = Spring.StiffnessMediumLow, dampingRatio = Spring.DampingRatioNoBouncy),
        label = "talk_button_corner",
    )
    val bgColor by animateColorAsState(
        targetValue = targetColor,
        animationSpec = tween(durationMillis = 150),
        label = "talk_button_color",
    )

    Box(
        Modifier.fillMaxWidth().height(112.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier
                .width(width)
                .height(height)
                .clip(RoundedCornerShape(cornerRadius))
                .background(bgColor)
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
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
            )
        }
    }
}
