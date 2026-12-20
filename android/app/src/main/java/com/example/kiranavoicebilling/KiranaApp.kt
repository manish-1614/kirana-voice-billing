package com.example.kiranavoicebilling

import android.app.Application
import android.content.Context
import com.example.kiranavoicebilling.core.data.db.KiranaDatabase
import com.example.kiranavoicebilling.core.data.net.ProtocolInfo
import com.example.kiranavoicebilling.core.data.prefs.SettingsStore
import com.example.kiranavoicebilling.voice.AndroidFeedback
import okhttp3.OkHttpClient

/** Manual dependency container (no Hilt, see IMPLEMENTATION_PLAN section 5.2). */
class AppContainer(context: Context) {
    val okHttp: OkHttpClient = OkHttpClient.Builder().build()
    val settings = SettingsStore(context)
    val database: KiranaDatabase = KiranaDatabase.create(context)
    val feedback = AndroidFeedback(context)

    /** Sent as the `X-Client` header: android/<versionName>(<versionCode>); proto=<n>. */
    val clientInfo = "android/${BuildConfig.VERSION_NAME}(${BuildConfig.VERSION_CODE}); proto=${ProtocolInfo.PROTOCOL_VERSION}"
}

class KiranaApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }
}
