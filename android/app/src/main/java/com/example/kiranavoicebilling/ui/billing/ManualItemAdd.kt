package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = itemQuery,
                onValueChange = { itemQuery = it },
                label = { Text("Item name") },
                singleLine = true,
                enabled = enabled,
                modifier = Modifier.weight(1.4f),
            )
            OutlinedTextField(
                value = quantityText,
                onValueChange = { quantityText = it },
                label = { Text("Qty") },
                singleLine = true,
                enabled = enabled,
                modifier = Modifier.weight(0.9f),
            )
            Button(
                enabled = enabled && itemQuery.isNotBlank() && quantityText.isNotBlank(),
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
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .padding(vertical = 4.dp),
                ) {
                    suggestions.take(5).forEach { s ->
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clickable {
                                    itemQuery = s.canonicalName
                                    quantityText = if (s.unitType == "kg") "1 kg" else "1 ${s.unitType}"
                                }
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(s.canonicalName, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text("${MoneyFormat.rupees(s.currentPrice)}/${s.unitType}", fontSize = 13.sp)
                        }
                    }
                }
            } else {
                OutlinedButton(
                    onClick = { onOpenNewItem(itemQuery.trim()) },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("+ Register new item \"${itemQuery.trim()}\"")
                }
            }
        }
    }
}
