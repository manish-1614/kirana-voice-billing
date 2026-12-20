package com.example.kiranavoicebilling

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.kiranavoicebilling.ui.BillingScreen
import com.example.kiranavoicebilling.ui.PinScreen
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme

class MainActivity : ComponentActivity() {

    private val viewModel: MainViewModel by viewModels {
        viewModelFactory { initializer { MainViewModel((application as KiranaApp).container) } }
    }

    private val micPermission =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            viewModel.onMicPermissionResult(granted)
        }

    private fun hasMicPermission() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // a setting to turn this off comes later
        setContent {
            KiranaVoiceBillingTheme {
                val settings by viewModel.settings.collectAsStateWithLifecycle()
                val voiceState by viewModel.voice.state.collectAsStateWithLifecycle()
                val lines by viewModel.lines.collectAsStateWithLifecycle()
                val loadError by viewModel.loadError.collectAsStateWithLifecycle()

                // Warm mic and socket live exactly while the app is in the foreground.
                LifecycleEventEffect(Lifecycle.Event.ON_START) { viewModel.onForeground(hasMicPermission()) }
                LifecycleEventEffect(Lifecycle.Event.ON_STOP) { viewModel.onBackground() }

                Scaffold(modifier = Modifier.fillMaxSize()) { innerPadding ->
                    val current = settings
                    when {
                        current == null -> Unit // DataStore still loading
                        current.pin == null -> PinScreen(
                            defaultServerUrl = current.serverUrl ?: BuildConfig.BASE_URL,
                            error = voiceState.message.takeIf { voiceState.failureCode == 401 },
                            onSubmit = viewModel::submitPin,
                            modifier = Modifier.padding(innerPadding),
                        )
                        else -> BillingScreen(
                            state = voiceState,
                            lines = lines,
                            loadError = loadError,
                            onPress = { pointerId ->
                                if (!hasMicPermission()) {
                                    micPermission.launch(Manifest.permission.RECORD_AUDIO)
                                    false
                                } else {
                                    viewModel.press(pointerId)
                                }
                            },
                            onRelease = viewModel::release,
                            onPointerCancel = viewModel::pointerCancelled,
                            onNoticeShown = viewModel::clearNotice,
                            onRetry = viewModel::retry,
                            modifier = Modifier.padding(innerPadding),
                        )
                    }
                }
            }
        }
    }
}
