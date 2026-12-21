package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ControlsBar(
    isFinalized: Boolean,
    hasLines: Boolean,
    voiceOnline: Boolean,
    onUndo: () -> Unit,
    onFinalize: () -> Unit,
    onReopen: () -> Unit,
    onNewBill: () -> Unit,
    onHistory: () -> Unit,
    onSendUserText: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var voiceText by remember { mutableStateOf("") }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedButton(enabled = !isFinalized && hasLines, onClick = onUndo) {
                Text("Undo Last")
            }
            if (isFinalized) {
                Button(onClick = onReopen) { Text("Reopen Bill") }
            } else {
                Button(enabled = hasLines, onClick = onFinalize) { Text("Finalize") }
            }
            OutlinedButton(onClick = onNewBill) { Text("New Bill") }
            OutlinedButton(onClick = onHistory) { Text("Recent Bills") }
        }

        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = voiceText,
                onValueChange = { voiceText = it },
                label = { Text(if (voiceOnline) "Type voice command" else "Voice offline") },
                singleLine = true,
                enabled = voiceOnline && !isFinalized,
                modifier = Modifier.weight(1f),
            )
            OutlinedButton(
                enabled = voiceOnline && !isFinalized && voiceText.isNotBlank(),
                onClick = {
                    onSendUserText(voiceText.trim())
                    voiceText = ""
                },
            ) {
                Text("Send")
            }
        }
    }
}
