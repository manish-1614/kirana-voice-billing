package com.example.kiranavoicebilling

import kotlinx.coroutines.delay
import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.kiranavoicebilling.ui.connectionProblem
import com.example.kiranavoicebilling.ui.ConnectionScreen
import com.example.kiranavoicebilling.ui.ConnectionGate
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.diag.CrashLog
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.DebugSheet
import com.example.kiranavoicebilling.ui.PinScreen
import com.example.kiranavoicebilling.ui.billing.AddUnknownItemDialog
import com.example.kiranavoicebilling.ui.billing.CatalogSheet
import com.example.kiranavoicebilling.ui.billing.EditItemSheet
import com.example.kiranavoicebilling.ui.billing.RecentBillsSheet
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme

class MainActivity : ComponentActivity() {

    private val viewModel: MainViewModel by viewModels {
        viewModelFactory { initializer { MainViewModel((application as KiranaApp).container) } }
    }

    private val micPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val rationale = if (granted) false else shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
            viewModel.onMicPermissionResult(granted, rationale)
        }

    private fun hasMicPermission() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            KiranaVoiceBillingTheme {
                val windowSize = calculateWindowSizeClass(this)
                val twoPane = windowSize.widthSizeClass != WindowWidthSizeClass.Compact
                val settings by viewModel.settings.collectAsStateWithLifecycle()
                val voiceState by viewModel.voice.state.collectAsStateWithLifecycle()
                val events by viewModel.voice.events.collectAsStateWithLifecycle()
                val lines by viewModel.lines.collectAsStateWithLifecycle()
                val micDevices by viewModel.micDevices.collectAsStateWithLifecycle()
                val suggestions by viewModel.suggestions.collectAsStateWithLifecycle()
                val editVariants by viewModel.editVariants.collectAsStateWithLifecycle()
                val recentBills by viewModel.recentBills.collectAsStateWithLifecycle()
                val loadError by viewModel.loadError.collectAsStateWithLifecycle()
                val catalogItems by viewModel.catalogItems.collectAsStateWithLifecycle()
                val catalogError by viewModel.catalogError.collectAsStateWithLifecycle()
                val archivedItems by viewModel.archivedItems.collectAsStateWithLifecycle()
                val micBlocked by viewModel.micBlockedNotice.collectAsStateWithLifecycle()

                var showDebug by remember { mutableStateOf(false) }
                var editingLine by remember { mutableStateOf<BillLine?>(null) }
                var newItemPrefill by remember { mutableStateOf<String?>(null) }
                var showHistory by remember { mutableStateOf(false) }
                var showCatalog by remember { mutableStateOf(false) }

                LaunchedEffect(settings?.keepScreenOn) {
                    if (settings?.keepScreenOn != false) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }

                LifecycleEventEffect(Lifecycle.Event.ON_START) { viewModel.onForeground(hasMicPermission()) }
                LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { viewModel.onPause() }
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.onBackground() }

                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
                    val current = settings
                    when {
                        current == null -> Unit
                        current.pin == null -> PinScreen(
                            defaultServerUrl = current.serverUrl ?: BuildConfig.BASE_URL,
                            error = voiceState.message.takeIf { voiceState.failureCode == 401 },
                            onSubmit = viewModel::submitPin,
                            modifier = Modifier.padding(innerPadding).consumeWindowInsets(innerPadding),
                        )
                        else -> {
                            val gated by viewModel.showConnectionPage.collectAsStateWithLifecycle()
                            var hasNetwork by remember { mutableStateOf(true) }
                            LaunchedEffect(gated) {
                                if (gated) {
                                    // Close what was open, so it does not reappear half-filled later.
                                    editingLine = null
                                    newItemPrefill = null
                                    showHistory = false
                                    showCatalog = false
                                }
                                while (gated) {
                                    hasNetwork = viewModel.hasNetwork()
                                    delay(2_000)
                                }
                            }
                            ConnectionGate(
                                showConnectionPage = gated,
                                connectionPage = {
                                    ConnectionScreen(
                                        problem = connectionProblem(voiceState, hasNetwork),
                                        serverUrl = current.serverUrl ?: BuildConfig.BASE_URL,
                                        onRetry = viewModel::retry,
                                        onChangeServerOrPin = viewModel::signOut,
                                        onOpenDebug = { showDebug = true },
                                        modifier = Modifier.padding(innerPadding).consumeWindowInsets(innerPadding),
                                    )
                                },
                            ) {
                                BillingScreen(
                                    state = voiceState,
                                    lines = lines,
                                    suggestions = suggestions,
                                    loadError = loadError,
                                    twoPane = twoPane,
                                    onPress = { pointerId ->
                                        if (!hasMicPermission()) {
                                            val before = shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)
                                            if (viewModel.onHoldWithoutMicPermission(before)) {
                                                micPermission.launch(Manifest.permission.RECORD_AUDIO)
                                            }
                                            false
                                        } else {
                                            viewModel.press(pointerId)
                                        }
                                    },
                                    micBlocked = micBlocked,
                                    onOpenAppSettings = {
                                        startActivity(
                                            Intent(
                                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                                Uri.fromParts("package", packageName, null),
                                            ),
                                        )
                                    },
                                    onRelease = viewModel::release,
                                    onPointerCancel = viewModel::pointerCancelled,
                                    onNoticeShown = viewModel::clearNotice,
                                    onRetry = viewModel::retry,
                                    onOpenDebug = { showDebug = true },
                                    onSuggestionQuery = viewModel::onSuggestionQuery,
                                    onManualAdd = viewModel::addManualItem,
                                    onOpenNewItem = { prefill -> newItemPrefill = prefill },
                                    onLineClick = { line ->
                                        editingLine = line
                                        viewModel.loadVariantsFor(line)
                                    },
                                    onUndo = viewModel::undoLastItem,
                                    onFinalize = viewModel::finalizeBill,
                                    onReopen = {
                                        voiceState.session?.let { s ->
                                            viewModel.reopenBill(s.customerNumber, s.sessionId)
                                        }
                                    },
                                    onNewBill = viewModel::startNewBill,
                                    onOpenHistory = {
                                        showHistory = true
                                        viewModel.loadRecentBills()
                                    },
                                    onOpenCatalog = {
                                        showCatalog = true
                                        viewModel.clearCatalogError()
                                        viewModel.refreshCatalogForce()
                                    },
                                    onSendUserText = viewModel::sendUserText,
                                    onSaveCustomerName = viewModel::updateCustomerName,
                                    onConfirmPending = viewModel::confirmPendingItem,
                                    onDismissPending = viewModel::dismissPendingItem,
                                    onConfirmCatalogPending = viewModel::confirmPendingCatalog,
                                    onDismissCatalogPending = viewModel::dismissPendingCatalog,
                                    micDevices = micDevices,
                                    selectedMicKey = current.preferredMicKey,
                                    onSelectMic = viewModel::selectMicDevice,
                                    modifier = Modifier.padding(innerPadding).consumeWindowInsets(innerPadding),
                                )

                                editingLine?.let { line ->
                                    EditItemSheet(
                                        line = line,
                                        variants = editVariants,
                                        onSave = { id, qty, price, variantId ->
                                            viewModel.updateLineItem(id, qty, price, variantId)
                                            editingLine = null
                                        },
                                        onDelete = { id ->
                                            viewModel.deleteLineItem(id)
                                            editingLine = null
                                        },
                                        onDismiss = { editingLine = null },
                                    )
                                }

                                val sid = voiceState.session?.sessionId
                                newItemPrefill?.let { prefill ->
                                    if (sid != null) {
                                        AddUnknownItemDialog(
                                            sessionId = sid,
                                            prefillName = prefill,
                                            onSubmit = { req ->
                                                viewModel.registerAndAddItem(req)
                                                newItemPrefill = null
                                            },
                                            onDismiss = { newItemPrefill = null },
                                        )
                                    }
                                }

                                if (showHistory) {
                                    RecentBillsSheet(
                                        sessions = recentBills.sessions,
                                        hasMore = recentBills.hasMore,
                                        loading = recentBills.loading,
                                        error = recentBills.error,
                                        onSearch = { q -> viewModel.loadRecentBills(q, append = false) },
                                        onLoadMore = { viewModel.loadRecentBills(recentBills.lastQuery, append = true) },
                                        onSwitch = { s ->
                                            viewModel.switchSession(s.id)
                                            showHistory = false
                                        },
                                        onReopen = { s ->
                                            viewModel.reopenBill(s.customerNumber, s.id)
                                            showHistory = false
                                        },
                                        onDismiss = { showHistory = false },
                                    )
                                }

                                if (showCatalog) {
                                    CatalogSheet(
                                        items = catalogItems,
                                        error = catalogError,
                                        onClearError = viewModel::clearCatalogError,
                                        onPreviewRate = viewModel::previewCatalogRate,
                                        onCreateItem = viewModel::createCatalogItem,
                                        onChangePrice = viewModel::changeCatalogItemPrice,
                                        onRename = viewModel::renameCatalogItem,
                                        onAddAlias = viewModel::addCatalogItemAlias,
                                        onArchive = viewModel::archiveCatalogItem,
                                        archivedItems = archivedItems,
                                        onLoadArchived = viewModel::loadArchivedCatalogItems,
                                        onRestore = viewModel::restoreCatalogItem,
                                        onDismiss = { showCatalog = false },
                                    )
                                }
                            }

                            if (showDebug) {
                                var crashText by remember { mutableStateOf(CrashLog.read(this@MainActivity)) }
                                DebugSheet(
                                    diagnostics = voiceState.diagnostics,
                                    events = events,
                                    micLevel = { viewModel.voice.micLevel },
                                    settings = current,
                                    serverUrl = current.serverUrl ?: BuildConfig.BASE_URL,
                                    crashLogText = crashText,
                                    onClearCrashLog = {
                                        CrashLog.clear(this@MainActivity)
                                        crashText = null
                                    },
                                    onSignOut = viewModel::signOut,
                                    onAudioSourceChange = viewModel::setAudioSourceMode,
                                    onWarmMicChange = viewModel::setWarmMicMode,
                                    onKeepScreenOnChange = viewModel::setKeepScreenOn,
                                    onPinInQueryChange = viewModel::setPinInQueryFallback,
                                    onClearEvents = viewModel.voice::clearEvents,
                                    onDismiss = { showDebug = false },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
