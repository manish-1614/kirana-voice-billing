package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ControlsBar(
    isFinalized: Boolean,
    hasLines: Boolean,
    voiceOnline: Boolean,
    canStartBill: Boolean = true,
    onUndo: () -> Unit,
    onFinalize: () -> Unit,
    onReopen: () -> Unit,
    onNewBill: () -> Unit,
    onHistory: () -> Unit,
    onOpenCatalog: () -> Unit = {},
    onSendUserText: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var voiceText by remember { mutableStateOf("") }
    val pillShape = RoundedCornerShape(10.dp)
    val outlineStroke = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (isFinalized) {
                Button(
                    onClick = onReopen,
                    shape = pillShape,
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    modifier = Modifier.testTag("finalize_button"),
                ) { Text("Reopen Bill") }
            } else {
                Button(
                    enabled = hasLines,
                    onClick = onFinalize,
                    shape = pillShape,
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                    modifier = Modifier.testTag("finalize_button"),
                ) { Text("Finalize") }
            }
            OutlinedButton(
                enabled = hasLines && !isFinalized,
                onClick = onUndo,
                shape = pillShape,
                border = outlineStroke,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                modifier = Modifier.testTag("undo_button"),
            ) { Text("Undo") }
            OutlinedButton(
                enabled = canStartBill,
                onClick = onNewBill,
                shape = pillShape,
                border = outlineStroke,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                modifier = Modifier.testTag("new_bill_button"),
            ) { Text("New Bill") }
            OutlinedButton(
                onClick = onHistory,
                shape = pillShape,
                border = outlineStroke,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                modifier = Modifier.testTag("history_button"),
            ) { Text("History") }
            OutlinedButton(
                onClick = onOpenCatalog,
                shape = pillShape,
                border = outlineStroke,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                modifier = Modifier.testTag("catalog_button"),
            ) { Text("Catalogue") }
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
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MaterialTheme.colorScheme.surface,
                    unfocusedContainerColor = MaterialTheme.colorScheme.surface,
                    focusedBorderColor = MaterialTheme.colorScheme.primary,
                    unfocusedBorderColor = MaterialTheme.colorScheme.outline,
                ),
                modifier = Modifier.weight(1f).testTag("user_text_field"),
            )
            OutlinedButton(
                enabled = voiceOnline && !isFinalized && voiceText.isNotBlank(),
                shape = RoundedCornerShape(12.dp),
                border = outlineStroke,
                modifier = Modifier.height(52.dp).testTag("send_button"),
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
