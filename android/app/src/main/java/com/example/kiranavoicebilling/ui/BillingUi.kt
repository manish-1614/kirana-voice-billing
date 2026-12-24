package com.example.kiranavoicebilling.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.audio.MicInputDevice
import com.example.kiranavoicebilling.core.audio.PttNotice
import com.example.kiranavoicebilling.core.audio.PttState
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.net.normalizeServerAddress
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.ui.billing.AmbiguityBanner
import com.example.kiranavoicebilling.ui.billing.CatalogConfirmationCard
import com.example.kiranavoicebilling.ui.billing.BillTable
import com.example.kiranavoicebilling.ui.billing.ControlsBar
import com.example.kiranavoicebilling.ui.billing.CustomerNameField
import com.example.kiranavoicebilling.ui.billing.ManualItemAdd
import com.example.kiranavoicebilling.ui.theme.FieldSage
import com.example.kiranavoicebilling.ui.theme.FieldSageTint
import com.example.kiranavoicebilling.ui.theme.FlourGrainBackdrop
import com.example.kiranavoicebilling.ui.theme.HoldPinkActive
import com.example.kiranavoicebilling.ui.theme.HoldWaitingBlue
import com.example.kiranavoicebilling.ui.theme.TurmericWarn
import com.example.kiranavoicebilling.ui.theme.WheatStalkEmblem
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
    val normalizedServer = normalizeServerAddress(server)
    val invalidServer = server.isNotBlank() && normalizedServer == null

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = MaterialTheme.colorScheme.surface,
        unfocusedContainerColor = MaterialTheme.colorScheme.surface,
        focusedBorderColor = MaterialTheme.colorScheme.primary,
        unfocusedBorderColor = MaterialTheme.colorScheme.outline,
    )

    Box(
        modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .imePadding(),
    ) {
        FlourGrainBackdrop(
            modifier = Modifier.fillMaxSize(),
            dotColor = MaterialTheme.colorScheme.tertiary,
        )
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Surface(
                shape = CircleShape,
                color = MaterialTheme.colorScheme.primaryContainer,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.size(84.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    WheatStalkEmblem(
                        modifier = Modifier.size(46.dp),
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            Spacer(Modifier.height(18.dp))
            Text(
                "Kirana Billing",
                style = MaterialTheme.typography.displaySmall,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "Chakki-fresh voice counter",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.height(28.dp))

            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    OutlinedTextField(
                        value = pin,
                        onValueChange = { v -> pin = v.filter(Char::isDigit).take(8) },
                        label = { Text("Shop PIN") },
                        singleLine = true,
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = server,
                        onValueChange = { server = it },
                        label = { Text("Server address") },
                        singleLine = true,
                        isError = invalidServer,
                        supportingText = if (invalidServer) {
                            { Text("Enter a full address, e.g. https://kirana-xyz.a.run.app") }
                        } else {
                            null
                        },
                        shape = RoundedCornerShape(12.dp),
                        colors = fieldColors,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (error != null) {
                        Text(
                            error,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                    Button(
                        enabled = pin.length >= 4 && normalizedServer != null,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp),
                        onClick = { onSubmit(pin, normalizedServer) },
                    ) {
                        Text("Connect to Counter", style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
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
    onOpenCatalog: () -> Unit = {},
    onSendUserText: (String) -> Unit,
    onSaveCustomerName: (String) -> Unit,
    onConfirmPending: (pendingId: String, candidateId: String) -> Unit,
    onDismissPending: (pendingId: String) -> Unit,
    onConfirmCatalogPending: (pendingId: String) -> Unit = {},
    onDismissCatalogPending: (pendingId: String) -> Unit = {},
    micDevices: List<MicInputDevice> = listOf(MicInputDevice.SYSTEM_DEFAULT),
    selectedMicKey: String? = null,
    onSelectMic: (MicInputDevice) -> Unit = {},
    micBlocked: Boolean = false,
    onOpenAppSettings: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val subtotal = lines.sumOf { it.lineTotal }
    val isFinalized = state.isFinalized
    val voiceOnline = state.connection == Connection.Connected && state.geminiConfigured
    val imeVisible = WindowInsets.isImeVisible
    val compactHeightIme = imeVisible && LocalConfiguration.current.screenHeightDp < 550
    val showTalkDock = !imeVisible || state.holding
    val notice = state.ptt.notice
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(NOTICE_MS)
            onNoticeShown()
        }
    }

    Box(modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        FlourGrainBackdrop(
            modifier = Modifier.fillMaxSize(),
            dotColor = MaterialTheme.colorScheme.tertiary,
        )

        Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).imePadding()) {
            if (!compactHeightIme) {
                Header(
                    state = state,
                    compact = !twoPane,
                    micDevices = micDevices,
                    selectedMicKey = selectedMicKey,
                    onSelectMic = onSelectMic,
                    onOpenDebug = onOpenDebug,
                )
            }

            if (state.updateRequired) {
                Surface(
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.tertiaryContainer,
                    border = BorderStroke(1.dp, TurmericWarn.copy(alpha = 0.35f)),
                    modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                ) {
                    Text(
                        "Update required for full voice support — manual billing still works.",
                        color = TurmericWarn,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }

            val bannersContent: @Composable () -> Unit = {
                state.pendingConfirmation?.let { prompt ->
                    AmbiguityBanner(
                        prompt = prompt,
                        onConfirm = onConfirmPending,
                        onDismiss = onDismissPending,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }
                state.pendingCatalogConfirmation?.let { prompt ->
                    CatalogConfirmationCard(
                        prompt = prompt,
                        onSave = onConfirmCatalogPending,
                        onCancel = onDismissCatalogPending,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }
                if (micBlocked) {
                    NoticeStrip(
                        text = "Microphone blocked. Allow it in Settings / माइक की अनुमति दें",
                        tint = MaterialTheme.colorScheme.error,
                        actionLabel = "Open settings",
                        onAction = onOpenAppSettings,
                    )
                }
                if (state.micSilenced) {
                    NoticeStrip(
                        text = "Mic in use by another app / माइक दूसरे ऐप में है",
                        tint = MaterialTheme.colorScheme.error,
                    )
                }
                if (state.ptt.slow) {
                    NoticeStrip(
                        text = "Slow network — taking longer / थोड़ा समय लग रहा है",
                        tint = TurmericWarn,
                    )
                }
                val note = notice?.let(::noticeText) ?: loadError ?: state.message
                if (note != null) {
                    NoticeStrip(text = note, tint = MaterialTheme.colorScheme.error)
                }
            }

            val subtotalBand: @Composable () -> Unit = {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.primaryContainer,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text(
                                if (isFinalized) "FINALIZED TOTAL" else "CURRENT SUBTOTAL",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.8f),
                                letterSpacing = 0.9.sp,
                            )
                            Text(
                                if (lines.size == 1) "1 item" else "${lines.size} items",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.72f),
                            )
                        }
                        Text(
                            MoneyFormat.rupees(subtotal),
                            style = MaterialTheme.typography.headlineMedium.copy(
                                fontFeatureSettings = "tnum",
                            ),
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                    }
                }
            }

            val ledgerCard: @Composable (Modifier) -> Unit = { mod ->
                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = mod.fillMaxWidth(),
                ) {
                    BillTable(
                        lines = lines,
                        editable = !isFinalized,
                        onLineClick = onLineClick,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }

            val talkDock: @Composable () -> Unit = {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (
                        state.connection == Connection.Reconnecting ||
                        state.connection == Connection.Failed ||
                        state.connection == Connection.Disconnected
                    ) {
                        TextButton(onClick = onRetry, modifier = Modifier.testTag("reconnect_button")) { Text("Reconnect") }
                    }
                    TalkButton(
                        holding = state.holding,
                        waiting = state.ptt.state == PttState.Tail || state.ptt.state == PttState.AwaitingResult,
                        onPress = onPress,
                        onRelease = onRelease,
                        onPointerCancel = onPointerCancel,
                    )
                    Spacer(Modifier.height(10.dp))
                }
            }

            if (twoPane) {
                Row(
                    Modifier.weight(1f).fillMaxWidth().padding(top = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Column(
                        Modifier.weight(1.25f).fillMaxHeight(),
                        verticalArrangement = Arrangement.spacedBy(if (compactHeightIme) 4.dp else 10.dp),
                    ) {
                        state.session?.let { s ->
                            CustomerNameField(
                                sessionId = s.sessionId,
                                initialName = s.customerName,
                                enabled = !isFinalized,
                                onSave = onSaveCustomerName,
                            )
                        }
                        bannersContent()
                        ledgerCard(Modifier.weight(1f).heightIn(min = 0.dp))
                        if (!compactHeightIme) {
                            subtotalBand()
                            Spacer(Modifier.height(8.dp))
                        }
                    }
                    VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    Column(
                        Modifier.weight(1f).fillMaxHeight(),
                        verticalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Surface(
                            shape = RoundedCornerShape(18.dp),
                            color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            modifier = Modifier
                                .weight(1f, fill = false)
                                .fillMaxWidth(),
                        ) {
                            Column(
                                Modifier
                                    .verticalScroll(rememberScrollState())
                                    .padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                if (state.session == null) {
                                    WaitingForServerHint()
                                }
                                ManualItemAdd(
                                    enabled = !isFinalized && state.session != null,
                                    suggestions = suggestions,
                                    onQueryChange = onSuggestionQuery,
                                    onAdd = onManualAdd,
                                    onOpenNewItem = onOpenNewItem,
                                )
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                                ControlsBar(
                                    isFinalized = isFinalized,
                                    hasLines = lines.isNotEmpty(),
                                    voiceOnline = voiceOnline,
                                    canStartBill = state.connection == Connection.Connected,
                                    onUndo = onUndo,
                                    onFinalize = onFinalize,
                                    onReopen = onReopen,
                                    onNewBill = onNewBill,
                                    onHistory = onOpenHistory,
                                    onOpenCatalog = onOpenCatalog,
                                    onSendUserText = onSendUserText,
                                )
                            }
                        }
                        if (showTalkDock) {
                            talkDock()
                        }
                    }
                }
            } else {
                Column(
                    Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    bannersContent()
                    ledgerCard(Modifier.weight(1f).heightIn(min = 0.dp))
                    subtotalBand()

                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.52f),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            Modifier
                                .verticalScroll(rememberScrollState())
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            state.session?.let { s ->
                                CustomerNameField(
                                    sessionId = s.sessionId,
                                    initialName = s.customerName,
                                    enabled = !isFinalized,
                                    onSave = onSaveCustomerName,
                                )
                            }
                            if (state.session == null) {
                                WaitingForServerHint()
                            }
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
                                canStartBill = state.connection == Connection.Connected,
                                onUndo = onUndo,
                                onFinalize = onFinalize,
                                onReopen = onReopen,
                                onNewBill = onNewBill,
                                onHistory = onOpenHistory,
                                onOpenCatalog = onOpenCatalog,
                                onSendUserText = onSendUserText,
                            )
                        }
                    }

                    if (showTalkDock) {
                        talkDock()
                    }
                }
            }
        }
    }
}

@Composable
private fun NoticeStrip(
    text: String,
    tint: Color,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = tint.copy(alpha = 0.1f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.35f)),
        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 7.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text,
                color = tint,
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.Medium),
                modifier = Modifier.weight(1f),
            )
            if (actionLabel != null && onAction != null) {
                TextButton(
                    onClick = onAction,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    modifier = Modifier.testTag("notice_action_button"),
                ) {
                    Text(actionLabel, color = tint, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun Header(
    state: VoiceUiState,
    compact: Boolean = true,
    micDevices: List<MicInputDevice>,
    selectedMicKey: String?,
    onSelectMic: (MicInputDevice) -> Unit,
    onOpenDebug: () -> Unit,
) {
    var micMenuExpanded by remember { mutableStateOf(false) }
    val activeKey = selectedMicKey ?: MicInputDevice.DEFAULT_KEY
    val isHealthy = state.connection == Connection.Connected && state.geminiConfigured

    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Left: Wheat emblem + Serif bill heading
        Row(
            modifier = Modifier.weight(1f, fill = false).padding(end = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                shape = CircleShape,
                color = MaterialTheme.colorScheme.primaryContainer,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.size(36.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    WheatStalkEmblem(
                        modifier = Modifier.size(21.dp),
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
            Column(Modifier.weight(1f, fill = false)) {
                Text(
                    state.session?.let { "Bill #${it.customerNumber}" } ?: "No bill",
                    style = MaterialTheme.typography.headlineSmall.copy(
                        fontFeatureSettings = "tnum",
                    ),
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    state.session?.sessionDate ?: "Kirana Counter",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        // Right: status pill + Diag + top-right Mic dropdown (kept in original position)
        Row(
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            StatusPill(
                text = when (state.connection) {
                    Connection.Connected -> if (state.geminiConfigured) "Online" else "No voice"
                    Connection.Connecting -> "Connecting"
                    Connection.Reconnecting -> "Reconnecting"
                    Connection.Failed -> "Offline"
                    Connection.Disconnected -> "Offline"
                },
                active = isHealthy,
            )
            if (state.voiceStatus != "idle" && state.voiceStatus != "ready") {
                if (compact) {
                    Box(
                        modifier = Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(HoldWaitingBlue)
                            .semantics { contentDescription = "Voice status: ${state.voiceStatus}" }
                            .testTag("voice_status_dot"),
                    )
                } else {
                    Text(
                        state.voiceStatus,
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White,
                        maxLines = 1,
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .background(HoldWaitingBlue)
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }
            TextButton(
                onClick = onOpenDebug,
                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 2.dp),
                modifier = Modifier.testTag("diag_button"),
            ) {
                Text(
                    "Diag",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                )
            }

            Box {
                Surface(
                    onClick = { micMenuExpanded = true },
                    shape = RoundedCornerShape(10.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.height(32.dp).testTag("mic_picker_button"),
                ) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.padding(horizontal = 10.dp),
                    ) {
                        Text(
                            "Mic ▾",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                    }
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
                                    style = MaterialTheme.typography.bodyMedium.copy(
                                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                    ),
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
private fun WaitingForServerHint() {
    Text(
        "Waiting for the server — bills start when connected / सर्वर से जुड़ने का इंतज़ार",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun StatusPill(text: String, active: Boolean) {
    val bg = if (active) FieldSageTint else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (active) FieldSage else MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(bg)
            .padding(horizontal = 9.dp, vertical = 4.dp),
    ) {
        Box(
            Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(fg),
        )
        Text(text, color = fg, style = MaterialTheme.typography.labelSmall)
    }
}

private const val NOTICE_MS = 2_500L

private fun noticeText(n: PttNotice): String = when (n) {
    PttNotice.HoldHint -> "Keep holding while you speak / दबाकर रखें"
    PttNotice.VoiceOffline -> "Voice offline — type the item / आवाज़ बंद है"
    PttNotice.MicNotReady -> "Microphone is not ready"
    PttNotice.SocketDropped -> "Connection lost — say it again / कनेक्शन टूट गया"
    PttNotice.Timeout -> "Voice decoding timed out / आवाज़ डिकोड नहीं हो सकी. Please speak again."
    PttNotice.Interrupted -> "Cancelled"
}

/**
 * Hold-to-talk at bottom center. Tracks the FIRST pointer only; a second finger is ignored.
 * Smoothly expands into a pink rounded-corner rectangle while held and returns to its original
 * wheat-gold circle immediately upon release. The label stays static.
 */
@Composable
internal fun TalkButton(
    holding: Boolean,
    waiting: Boolean,
    onPress: (Int) -> Boolean,
    onRelease: (Int) -> Unit,
    onPointerCancel: (Int) -> Unit,
) {
    val currentOnPress by rememberUpdatedState(onPress)
    val currentOnRelease by rememberUpdatedState(onRelease)
    val currentOnPointerCancel by rememberUpdatedState(onPointerCancel)
    val targetWidth = if (holding) 232.dp else 96.dp
    val targetHeight = if (holding) 74.dp else 96.dp
    val targetCorner = if (holding) 20.dp else 48.dp
    val targetColor = when {
        holding -> HoldPinkActive
        waiting -> HoldWaitingBlue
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
        Modifier.fillMaxWidth().height(108.dp),
        contentAlignment = Alignment.Center,
    ) {
        // Subtle warm halo ring behind the button
        if (!holding) {
            Box(
                Modifier
                    .size(106.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.72f)),
            )
        }
        Box(
            Modifier
                .width(width)
                .height(height)
                .shadow(
                    elevation = if (holding) 8.dp else 4.dp,
                    shape = RoundedCornerShape(cornerRadius),
                    clip = false,
                )
                .clip(RoundedCornerShape(cornerRadius))
                .background(bgColor)
                .testTag("talk_button")
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        down.consume()
                        val id = down.id.value.toInt()
                        if (!currentOnPress(id)) {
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
                                        currentOnPointerCancel(id)
                                    }
                                    change.changedToUpIgnoreConsumed() -> {
                                        ended = true
                                        if (change.isConsumed) currentOnPointerCancel(id) else currentOnRelease(id)
                                    }
                                    else -> change.consume()
                                }
                            }
                        } finally {
                            if (!ended) currentOnPointerCancel(id)
                        }
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Text(
                when {
                    holding -> "Release"
                    waiting -> "..."
                    else -> "HOLD"
                },
                color = Color.White,
                style = MaterialTheme.typography.titleMedium.copy(
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.2.sp,
                ),
            )
        }
    }
}
