package com.example.kiranavoicebilling

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.kiranavoicebilling.voice.connectionPageFlow
import com.example.kiranavoicebilling.core.audio.MicInputDevice
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.net.ArchivedCatalogItem
import com.example.kiranavoicebilling.core.data.net.CatalogRatePreview
import com.example.kiranavoicebilling.core.data.net.ApiException
import com.example.kiranavoicebilling.core.data.net.RegisterAndAddRequest
import com.example.kiranavoicebilling.core.data.net.RestApi
import com.example.kiranavoicebilling.core.data.net.SessionSummaryDto
import com.example.kiranavoicebilling.core.data.net.normalizeServerAddress
import com.example.kiranavoicebilling.core.data.prefs.AudioSourceMode
import com.example.kiranavoicebilling.core.data.prefs.Settings
import com.example.kiranavoicebilling.core.data.prefs.WarmMicMode
import com.example.kiranavoicebilling.core.domain.model.BillLine
import com.example.kiranavoicebilling.voice.Connection
import com.example.kiranavoicebilling.voice.MicDevicePicker
import com.example.kiranavoicebilling.voice.MicPermissionState
import com.example.kiranavoicebilling.voice.MicPermissionTracker
import com.example.kiranavoicebilling.voice.NetworkWatcher
import com.example.kiranavoicebilling.voice.VoiceController
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class RecentBillsState(
    val sessions: List<SessionSummaryDto> = emptyList(),
    val nextCursor: String? = null,
    val hasMore: Boolean = false,
    val loading: Boolean = false,
    val lastQuery: String = "",
    val error: String? = null,
)

class MainViewModel(private val container: AppContainer) : ViewModel() {

    val voice = VoiceController(
        okHttp = container.okHttp,
        scope = viewModelScope,
        clientInfo = container.clientInfo,
        appVersionCode = BuildConfig.VERSION_CODE,
        feedback = container.feedback,
    )

    /** Null until DataStore has been read once. */
    val settings: StateFlow<Settings?> =
        container.settings.settings
            .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    private val _loadError = MutableStateFlow<String?>(null)
    val loadError: StateFlow<String?> = _loadError

    private val _suggestions = MutableStateFlow<List<CatalogItemEntity>>(emptyList())
    val suggestions: StateFlow<List<CatalogItemEntity>> = _suggestions

    private val _editVariants = MutableStateFlow<List<CatalogItemEntity>>(emptyList())
    val editVariants: StateFlow<List<CatalogItemEntity>> = _editVariants

    private val foregroundState = MutableStateFlow(false)

    /** True while the connection page must replace the billing screen. */
    val showConnectionPage: StateFlow<Boolean> =
        connectionPageFlow(
            identity = container.settings.settings.map { it.pin to it.serverUrl },
            connected = voice.state.map { it.connection == Connection.Connected },
            foreground = foregroundState,
        ).stateIn(viewModelScope, SharingStarted.Eagerly, true)

    fun hasNetwork(): Boolean = network.hasNetwork()

    private val _recentBills = MutableStateFlow(RecentBillsState())
    val recentBills: StateFlow<RecentBillsState> = _recentBills

    private val _catalogError = MutableStateFlow<String?>(null)
    val catalogError: StateFlow<String?> = _catalogError

    val catalogItems: StateFlow<List<CatalogItemEntity>> =
        container.catalogRepo.activeItems
            .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    @OptIn(ExperimentalCoroutinesApi::class)
    val lines: StateFlow<List<BillLine>> = voice.state
        .flatMapLatest { st ->
            val id = st.session?.sessionId
            if (id == null) flowOf(emptyList())
            else container.billRepo.observeLines(id)
        }
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    private var foreground = false
    private var micGranted = false
    private var suggestionJob: Job? = null
    private val micPermissionTracker = MicPermissionTracker()

    private val _micPermissionState = MutableStateFlow(micPermissionTracker.state)
    val micPermissionState: StateFlow<MicPermissionState> = _micPermissionState

    private val _micBlockedNotice = MutableStateFlow(micPermissionTracker.blockedNoticeVisible)
    val micBlockedNotice: StateFlow<Boolean> = _micBlockedNotice

    private val network = NetworkWatcher(container.appContext) { voice.onNetworkAvailable() }
    private val micPicker = MicDevicePicker(container.appContext)
    val micDevices: StateFlow<List<MicInputDevice>> = micPicker.devices

    init {
        viewModelScope.launch { container.settings.migratePlaintextPinIfNeeded() }
        viewModelScope.launch {
            settings.collect { s ->
                if (s != null) {
                    voice.updateSettings(s.audioSourceMode, s.warmMicMode, s.pinInQueryFallback)
                    val dev = micPicker.findAudioDeviceByKey(s.preferredMicKey)
                    voice.setPreferredInputDevice(dev, s.preferredMicKey ?: MicInputDevice.DEFAULT_KEY)
                }
            }
        }
        viewModelScope.launch { voice.refreshRequests.collect(::refreshLines) }
        viewModelScope.launch { voice.catalogRefreshRequests.collect { refreshCatalog() } }
        viewModelScope.launch {
            voice.state.collect { st ->
                val sess = st.session ?: return@collect
                container.billRepo.upsertSessionHeader(sess)
            }
        }
        viewModelScope.launch {
            var lastId: String? = null
            voice.state.collect { st ->
                val id = st.session?.sessionId
                if (id == null) {
                    lastId = null
                } else if (id != lastId) {
                    lastId = id
                    container.settings.saveLastSession(id)
                }
            }
        }
        viewModelScope.launch {
            var lastCode: Int? = null
            voice.state.collect { st ->
                if (st.failureCode != lastCode) {
                    lastCode = st.failureCode
                    if (st.failureCode == 401) container.settings.clearPin()
                }
            }
        }
    }

    private suspend fun buildApi(): RestApi? {
        val s = container.settings.settings.first()
        val pin = s.pin ?: return null
        return RestApi(container.okHttp, s.serverUrl ?: BuildConfig.BASE_URL, pin, container.clientInfo)
    }

    fun submitPin(pin: String, serverUrl: String?) {
        viewModelScope.launch {
            val prev = container.settings.settings.first()
            val defaultNormalized = normalizeServerAddress(BuildConfig.BASE_URL) ?: BuildConfig.BASE_URL
            val prevEffective = prev.serverUrl?.let(::normalizeServerAddress) ?: defaultNormalized
            val normalized = serverUrl?.let(::normalizeServerAddress) ?: defaultNormalized
            if (normalized != prevEffective) {
                container.settings.clearLastSession()
                voice.clearSession()
            }
            val toStore = normalized.takeIf { it != defaultNormalized }
            container.settings.savePinAndServer(pin.trim(), toStore)
            connectIfReady(force = true)
            voice.ensureMicIfForeground(micGranted)
            refreshCatalog()
        }
    }

    fun signOut() {
        voice.disconnect()
        viewModelScope.launch {
            container.settings.signOut()
        }
    }

    fun onForeground(micPermissionGranted: Boolean) {
        foreground = true
        foregroundState.value = true
        micGranted = micPermissionGranted
        micPermissionTracker.onForeground(micPermissionGranted)
        syncMicPermissionFlows()
        micPicker.start()
        network.start()
        viewModelScope.launch {
            connectIfReady()
            voice.onAppForeground(micPermissionGranted)
            refreshCatalog()
        }
    }

    fun onPause() {
        voice.onPause()
    }

    fun onBackground() {
        foreground = false
        foregroundState.value = false
        micPicker.stop()
        network.stop()
        voice.onAppBackground()
    }

    fun selectMicDevice(device: MicInputDevice) {
        val info = micPicker.findAudioDeviceByKey(device.key)
        voice.setPreferredInputDevice(info, device.label)
        viewModelScope.launch {
            container.settings.setPreferredMicKey(device.key.takeUnless { it == MicInputDevice.DEFAULT_KEY })
        }
    }

    fun onMicPermissionResult(granted: Boolean, shouldShowRationale: Boolean = false) {
        micGranted = granted
        micPermissionTracker.onPermissionResult(granted, shouldShowRationale)
        Log.i(
            "KiranaMicPerm",
            "result granted=$granted rationaleAfter=$shouldShowRationale elapsedMs=${micPermissionTracker.lastElapsedMs} state=${micPermissionTracker.state} notice=${micPermissionTracker.blockedNoticeVisible}",
        )
        syncMicPermissionFlows()
        if (granted && foreground) voice.startMic()
    }

    fun onHoldWithoutMicPermission(shouldShowRationaleBefore: Boolean = false): Boolean {
        val shouldLaunch = micPermissionTracker.onHoldWithoutPermission(shouldShowRationaleBefore)
        syncMicPermissionFlows()
        return shouldLaunch
    }

    private fun syncMicPermissionFlows() {
        _micPermissionState.value = micPermissionTracker.state
        _micBlockedNotice.value = micPermissionTracker.blockedNoticeVisible
    }

    fun press(pointerId: Int): Boolean = voice.press(pointerId)
    fun release(pointerId: Int) = voice.release(pointerId)
    fun pointerCancelled(pointerId: Int) = voice.pointerCancelled(pointerId)
    fun clearNotice() = voice.clearNotice()
    fun retry() {
        viewModelScope.launch {
            if (!voice.reconnectNow()) {
                connectIfReady(force = true)
            }
            refreshCatalog()
        }
    }

    // Settings toggles (DebugSheet, P2.4)
    fun setAudioSourceMode(mode: AudioSourceMode) {
        viewModelScope.launch { container.settings.setAudioSourceMode(mode) }
    }

    fun setWarmMicMode(mode: WarmMicMode) {
        viewModelScope.launch { container.settings.setWarmMicMode(mode) }
    }

    fun setKeepScreenOn(enabled: Boolean) {
        viewModelScope.launch { container.settings.setKeepScreenOn(enabled) }
    }

    fun setPinInQueryFallback(enabled: Boolean) {
        viewModelScope.launch { container.settings.setPinInQueryFallback(enabled) }
    }

    private fun friendly(e: ApiException): String = when (e.code) {
        null -> "No connection to server / सर्वर से कनेक्शन नहीं"
        401 -> "Wrong PIN"
        429 -> "Too many attempts, wait a minute"
        else -> e.message ?: "Request failed"
    }

    private suspend fun runApi(
        onError: (String) -> Unit = { _loadError.value = it },
        block: suspend (RestApi) -> Unit,
    ) {
        val api = buildApi() ?: return
        try {
            block(api)
        } catch (e: CancellationException) {
            throw e
        } catch (e: ApiException) {
            onError(friendly(e))
        } catch (_: IllegalArgumentException) {
            onError("Invalid server address")
        } catch (_: Exception) {
            onError("Something went wrong")
        }
    }

    private fun launchApi(
        onError: (String) -> Unit = { _loadError.value = it },
        block: suspend (RestApi) -> Unit,
    ) = viewModelScope.launch {
        runApi(onError, block)
    }

    // Catalog autocomplete & variants (Room, P3.3)
    fun onSuggestionQuery(query: String) {
        suggestionJob?.cancel()
        if (query.trim().isEmpty()) {
            _suggestions.value = emptyList()
            return
        }
        suggestionJob = viewModelScope.launch {
            delay(120)
            _suggestions.value = container.catalogRepo.searchSuggestions(query)
        }
    }

    fun loadVariantsFor(line: BillLine) {
        viewModelScope.launch {
            _editVariants.value = container.catalogRepo.variantsForItem(line.itemId)
        }
    }

    fun refreshCatalog(force: Boolean = false) {
        launchApi(onError = {}) { api ->
            container.catalogRepo.refresh(api, force)
        }
    }

    // Billing actions (P3.4 / P3.5)
    fun addManualItem(itemName: String, quantityText: String) {
        val sid = voice.state.value.session?.sessionId ?: return
        launchApi { api ->
            container.billRepo.addManualLine(api, sid, itemName, quantityText)
            _loadError.value = null
        }
    }

    fun updateLineItem(lineId: String, quantityText: String?, priceOverride: String?, variantItemId: String?) {
        val sid = voice.state.value.session?.sessionId ?: return
        launchApi { api ->
            container.billRepo.updateLine(api, sid, lineId, quantityText, priceOverride, variantItemId)
            _loadError.value = null
        }
    }

    fun deleteLineItem(lineId: String) {
        val sid = voice.state.value.session?.sessionId ?: return
        launchApi { api ->
            container.billRepo.deleteLine(api, sid, lineId)
            _loadError.value = null
        }
    }

    fun undoLastItem() {
        val sid = voice.state.value.session?.sessionId ?: return
        val current = lines.value
        launchApi { api ->
            container.billRepo.undoLastLine(api, sid, current)
            _loadError.value = null
        }
    }

    fun registerAndAddItem(req: RegisterAndAddRequest) {
        launchApi { api ->
            container.billRepo.registerAndAdd(api, req)
            container.catalogRepo.refresh(api, force = true)
            _loadError.value = null
        }
    }

    fun updateCustomerName(name: String) {
        val sid = voice.state.value.session?.sessionId ?: return
        launchApi { api ->
            container.billRepo.updateCustomerName(api, sid, name)
            _loadError.value = null
        }
    }

    fun finalizeBill() {
        if (!voice.finalizeBill()) {
            val sid = voice.state.value.session?.sessionId ?: return
            launchApi { api ->
                api.sessionAction("finalize", sessionId = sid)
            }
        }
    }

    fun reopenBill(tokenNumber: Int, sessionId: String? = null) {
        if (!voice.reopenBill(tokenNumber)) {
            val sid = sessionId ?: voice.state.value.session?.sessionId
            launchApi { api ->
                api.sessionAction("reopen", sessionId = sid, tokenNumber = tokenNumber)
            }
        }
    }

    fun startNewBill() {
        if (!voice.startNewBill()) _loadError.value = "Reconnect to start a new bill"
    }

    fun switchSession(sessionId: String) {
        if (!voice.switchSession(sessionId)) _loadError.value = "Reconnect to switch bills"
    }

    fun sendUserText(text: String) {
        voice.sendUserText(text)
    }

    fun confirmPendingItem(pendingId: String, candidateId: String) {
        voice.confirmPendingItem(pendingId, candidateId)
    }

    fun dismissPendingItem(pendingId: String) {
        voice.dismissPendingItem(pendingId)
    }

    fun confirmPendingCatalog(pendingId: String) {
        voice.confirmPendingCatalog(pendingId)
    }

    fun dismissPendingCatalog(pendingId: String) {
        voice.dismissPendingCatalog(pendingId)
    }

    // Catalogue management (R2.2)
    private val _archivedItems = MutableStateFlow<List<ArchivedCatalogItem>>(emptyList())
    val archivedItems: StateFlow<List<ArchivedCatalogItem>> = _archivedItems

    fun loadArchivedCatalogItems() {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            _archivedItems.value = api.archivedCatalogItems()
        }
    }

    fun restoreCatalogItem(itemId: String) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.restoreCatalogItem(itemId)
            _archivedItems.value = api.archivedCatalogItems()
            container.catalogRepo.refresh(api, force = true)
        }
    }

    fun clearCatalogError() {
        _catalogError.value = null
    }

    fun refreshCatalogForce() {
        launchApi(onError = { _catalogError.value = it }) { api ->
            container.catalogRepo.refresh(api, force = true)
        }
    }

    /** Asks the server what would be saved; [onResult] is not called if it refuses (see [catalogError]). */
    fun previewCatalogRate(
        itemId: String?,
        priceText: String,
        perQuantityText: String?,
        unitType: String?,
        category: String?,
        onResult: (CatalogRatePreview) -> Unit,
    ) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            onResult(api.previewCatalogRate(itemId, priceText, perQuantityText, unitType, category))
        }
    }

    fun createCatalogItem(
        name: String,
        priceText: String,
        perQuantityText: String?,
        unitType: String,
        category: String,
        onDone: () -> Unit,
    ) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.createCatalogItem(name, priceText, perQuantityText, unitType, category)
            onDone()
            container.catalogRepo.refresh(api, force = true)
        }
    }

    fun changeCatalogItemPrice(itemId: String, priceText: String, perQuantityText: String?, onDone: () -> Unit) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.changeCatalogItemPrice(itemId, priceText, perQuantityText, voice.state.value.session?.sessionId)
            onDone()
            container.catalogRepo.refresh(api, force = true)
            voice.state.value.session?.sessionId?.let { refreshLines(it) }
        }
    }

    fun renameCatalogItem(itemId: String, newName: String, onDone: () -> Unit) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.renameCatalogItem(itemId, newName)
            onDone()
            container.catalogRepo.refresh(api, force = true)
        }
    }

    fun addCatalogItemAlias(itemId: String, aliasText: String, onDone: () -> Unit) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.addCatalogItemAlias(itemId, aliasText)
            onDone()
            container.catalogRepo.refresh(api, force = true)
        }
    }

    fun archiveCatalogItem(itemId: String) {
        launchApi(onError = { _catalogError.value = it }) { api ->
            _catalogError.value = null
            api.archiveCatalogItem(itemId)
            container.catalogRepo.refresh(api, force = true)
        }
    }

    // Recent bills paging (P3.5)
    fun loadRecentBills(query: String = "", append: Boolean = false) {
        val cursor = if (append) _recentBills.value.nextCursor else null
        viewModelScope.launch {
            _recentBills.value = _recentBills.value.copy(loading = true, lastQuery = query, error = null)
            var succeeded = false
            runApi(onError = { msg ->
                _loadError.value = msg
                _recentBills.value = _recentBills.value.copy(error = msg)
            }) { api ->
                val tokenNum = query.toIntOrNull()
                val page = container.billRepo.listSessions(
                    api = api,
                    search = if (tokenNum == null) query.takeIf { it.isNotBlank() } else null,
                    token = tokenNum,
                    cursor = cursor,
                )
                val merged = if (append) _recentBills.value.sessions + page.sessions else page.sessions
                _recentBills.value = RecentBillsState(
                    sessions = merged,
                    nextCursor = page.nextCursor,
                    hasMore = page.hasMore,
                    loading = false,
                    lastQuery = query,
                )
                succeeded = true
            }
            if (!succeeded) {
                _recentBills.value = _recentBills.value.copy(loading = false)
            }
        }
    }

    private suspend fun connectIfReady(force: Boolean = false) {
        if (!foreground) return
        val s = container.settings.settings.first()
        val pin = s.pin ?: return
        val failed = voice.state.value.connection == Connection.Failed
        if (!force && voice.isStarted && !failed) {
            voice.onAppForeground(micGranted)
            return
        }
        voice.connect(s.serverUrl ?: BuildConfig.BASE_URL, pin, s.lastSessionId)
    }

    private suspend fun refreshLines(sessionId: String) {
        runApi(onError = { msg -> _loadError.value = "Could not load bill: $msg" }) { api ->
            container.billRepo.refreshLines(api, sessionId)
            _loadError.value = null
        }
    }
}
