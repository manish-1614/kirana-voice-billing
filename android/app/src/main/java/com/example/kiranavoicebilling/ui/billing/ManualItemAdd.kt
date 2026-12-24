package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat

@Composable
fun ManualItemAdd(
    enabled: Boolean,
    suggestions: List<CatalogItemEntity>,
    onQueryChange: (String) -> Unit,
    onAdd: (itemName: String, quantityText: String) -> Unit,
    onOpenNewItem: (prefillName: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var itemQuery by remember { mutableStateOf("") }
    var quantityText by remember { mutableStateOf("1 kg") }

    LaunchedEffect(itemQuery) {
        onQueryChange(itemQuery)
    }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedContainerColor = MaterialTheme.colorScheme.surface,
        unfocusedContainerColor = MaterialTheme.colorScheme.surface,
        focusedBorderColor = MaterialTheme.colorScheme.primary,
        unfocusedBorderColor = MaterialTheme.colorScheme.outline,
    )

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = itemQuery,
                onValueChange = { itemQuery = it },
                label = { Text("Add item") },
                placeholder = { Text("e.g. Chini, Atta") },
                singleLine = true,
                enabled = enabled,
                shape = RoundedCornerShape(12.dp),
                colors = fieldColors,
                modifier = Modifier.weight(1.45f).testTag("add_item_field"),
            )
            OutlinedTextField(
                value = quantityText,
                onValueChange = { quantityText = it },
                label = { Text("Qty") },
                singleLine = true,
                enabled = enabled,
                shape = RoundedCornerShape(12.dp),
                colors = fieldColors,
                modifier = Modifier.weight(0.85f).testTag("qty_field"),
            )
            Button(
                enabled = enabled && itemQuery.isNotBlank() && quantityText.isNotBlank(),
                shape = RoundedCornerShape(12.dp),
                contentPadding = PaddingValues(horizontal = 16.dp),
                modifier = Modifier.height(52.dp).padding(top = 4.dp).testTag("add_button"),
                onClick = {
                    onAdd(itemQuery.trim(), quantityText.trim())
                    itemQuery = ""
                },
            ) {
                Text("Add")
            }
        }

        if (enabled && itemQuery.isNotBlank()) {
            if (suggestions.isNotEmpty()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column {
                        suggestions.take(5).forEachIndexed { idx, s ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        itemQuery = s.canonicalName
                                        quantityText = if (s.unitType == "kg") "1 kg" else "1 ${s.unitType}"
                                    }
                                    .background(
                                        if (idx % 2 == 0) MaterialTheme.colorScheme.surface
                                        else MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f),
                                    )
                                    .padding(horizontal = 12.dp, vertical = 9.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(s.canonicalName, style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    "${MoneyFormat.rupees(s.currentPrice)}/${s.unitType}",
                                    style = MaterialTheme.typography.labelMedium.copy(fontFeatureSettings = "tnum"),
                                    color = MaterialTheme.colorScheme.primary,
                                )
                            }
                            if (idx < suggestions.take(5).lastIndex) {
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                            }
                        }
                    }
                }
            } else {
                OutlinedButton(
                    onClick = { onOpenNewItem(itemQuery.trim()) },
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.5f)),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("+ Register new item \"${itemQuery.trim()}\"")
                }
            }
        }
    }
}
