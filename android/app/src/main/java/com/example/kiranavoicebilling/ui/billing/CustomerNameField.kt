package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
fun CustomerNameField(
    sessionId: String,
    initialName: String?,
    enabled: Boolean,
    onSave: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var name by remember(sessionId) { mutableStateOf(initialName.orEmpty()) }
    LaunchedEffect(initialName) {
        if (initialName != null) name = initialName
    }

    Row(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedTextField(
            value = name,
            onValueChange = { name = it },
            label = { Text("Customer name (optional)") },
            singleLine = true,
            enabled = enabled,
            modifier = Modifier.weight(1f),
        )
        OutlinedButton(
            enabled = enabled && name.trim() != initialName.orEmpty().trim(),
            onClick = { onSave(name.trim()) },
        ) {
            Text("Save")
        }
    }
}
