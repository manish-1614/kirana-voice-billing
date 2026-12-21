package com.example.kiranavoicebilling.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.data.prefs.AudioSourceMode
import com.example.kiranavoicebilling.core.data.prefs.Settings
import com.example.kiranavoicebilling.core.data.prefs.WarmMicMode
import com.example.kiranavoicebilling.voice.TurnDiagnostics

/**
 * Operator diagnostic panel (equivalent to web VoiceActivityConsole, plan P2.4).
 * Displays turn timing, RMS mic level, last 50 voice/socket events, and audio/power toggles.
 * Never displays raw audio bytes or the shop PIN.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DebugSheet(
    diagnostics: TurnDiagnostics,
    events: List<String>,
    micLevel: Float,
    settings: Settings,
    onAudioSourceChange: (AudioSourceMode) -> Unit,
    onWarmMicChange: (WarmMicMode) -> Unit,
    onKeepScreenOnChange: (Boolean) -> Unit,
    onPinInQueryChange: (Boolean) -> Unit,
    onClearEvents: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Voice Diagnostics", fontSize = 20.sp, fontWeight = FontWeight.Bold)
                TextButton(onClick = onDismiss) { Text("Close") }
            }

            // Mic RMS meter
            Text("Mic RMS level: ${(micLevel * 100).toInt()}%", fontSize = 13.sp)
            LinearProgressIndicator(
                progress = { micLevel.coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(8.dp),
            )

            // Latest turn metrics
            Text(
                "Turn #${diagnostics.turnId}  |  hold=${diagnostics.holdMs}ms  preroll=${diagnostics.prerollMs}ms  " +
                    "gemini=${diagnostics.geminiLiveMs}ms  db=${diagnostics.dbCommitMs}ms  total=${diagnostics.totalMs}ms",
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
            )

            HorizontalDivider()

            // A/B audio source toggle
            Text("Audio Source (A/B test)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = settings.audioSourceMode == AudioSourceMode.VOICE_RECOGNITION,
                    onClick = { onAudioSourceChange(AudioSourceMode.VOICE_RECOGNITION) },
                    label = { Text("VOICE_RECOGNITION") },
                )
                FilterChip(
                    selected = settings.audioSourceMode == AudioSourceMode.VOICE_COMMUNICATION_NS,
                    onClick = { onAudioSourceChange(AudioSourceMode.VOICE_COMMUNICATION_NS) },
                    label = { Text("VOICE_COMM + NS") },
                )
            }

            // Warm mic mode
            Text("Keep mic ready (note: Android 12+ dot stays visible while warm)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = settings.warmMicMode == WarmMicMode.ALWAYS_FOREGROUND,
                    onClick = { onWarmMicChange(WarmMicMode.ALWAYS_FOREGROUND) },
                    label = { Text("Always (foreground)") },
                )
                FilterChip(
                    selected = settings.warmMicMode == WarmMicMode.ON_TOUCH_COOLDOWN_60S,
                    onClick = { onWarmMicChange(WarmMicMode.ON_TOUCH_COOLDOWN_60S) },
                    label = { Text("On touch (60s)") },
                )
            }

            ToggleRow("Keep screen on", settings.keepScreenOn, onKeepScreenOnChange)
            ToggleRow("Legacy ?pin query fallback", settings.pinInQueryFallback, onPinInQueryChange)

            HorizontalDivider()

            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Recent events (${events.size}/50)", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                TextButton(onClick = onClearEvents) { Text("Clear") }
            }

            LazyColumn(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 200.dp),
            ) {
                items(events.asReversed()) { line ->
                    Text(
                        line,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            Spacer(Modifier.height(4.dp))
        }
    }
}

@Composable
private fun ToggleRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, fontSize = 14.sp)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
