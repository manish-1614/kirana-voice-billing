package com.example.kiranavoicebilling

import android.app.Application
import android.content.Context
import com.example.kiranavoicebilling.core.data.db.KiranaDatabase
import com.example.kiranavoicebilling.core.data.net.ProtocolInfo
import com.example.kiranavoicebilling.core.data.prefs.SettingsStore
import com.example.kiranavoicebilling.core.data.repo.BillRepository
import com.example.kiranavoicebilling.core.data.repo.CatalogRepository
import com.example.kiranavoicebilling.diag.CrashLog
import com.example.kiranavoicebilling.voice.AndroidFeedback
import com.example.kiranavoicebilling.voice.Feedback
import okhttp3.OkHttpClient

/** Manual dependency container (no Hilt, see IMPLEMENTATION_PLAN section 5.2). */
class AppContainer(
    context: Context,
    val settings: SettingsStore = SettingsStore(context),
    val database: KiranaDatabase = KiranaDatabase.create(context),
    val catalogRepo: CatalogRepository = CatalogRepository(database.catalog()),
    val billRepo: BillRepository = BillRepository(database.billLines(), database.bills()),
    val feedback: Feedback = AndroidFeedback(context),
) {
    val appContext: Context = context.applicationContext
    // OkHttp-only transport; deliberately unpinned (Cloud Run certs rotate). Do not add CertificatePinner until OkHttp > 5.5.1 (CVE-2026-129482).
    val okHttp: OkHttpClient = OkHttpClient.Builder().build()

    /** Sent as the `X-Client` header: android/<versionName>(<versionCode>); proto=<n>; caps=<caps>. */
    val clientInfo = "android/${BuildConfig.VERSION_NAME}(${BuildConfig.VERSION_CODE}); proto=${ProtocolInfo.PROTOCOL_VERSION}; caps=${ProtocolInfo.CAPABILITIES}"
}

class KiranaApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        CrashLog.install(this)
        container = AppContainer(this)
    }
}
