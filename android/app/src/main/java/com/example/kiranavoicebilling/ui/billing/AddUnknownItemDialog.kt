package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.net.RegisterAndAddRequest

private val UNITS = listOf("kg", "litre", "packet", "piece")

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AddUnknownItemDialog(
    sessionId: String,
    prefillName: String,
    onSubmit: (RegisterAndAddRequest) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember { mutableStateOf(prefillName) }
    var alias by remember { mutableStateOf(prefillName.lowercase()) }
    var unitType by remember { mutableStateOf("kg") }
    var price by remember { mutableStateOf("") }
    var quantity by remember { mutableStateOf("1") }
    var category by remember { mutableStateOf("General") }

    val parsedPrice = price.toDoubleOrNull()
    val parsedQty = quantity.toDoubleOrNull()
    val valid = name.isNotBlank() && parsedPrice != null && parsedPrice >= 0 && parsedQty != null && parsedQty > 0

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Register & Add New Item") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Item name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = alias,
                    onValueChange = { alias = it },
                    label = { Text("Spoken alias") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    UNITS.forEach { u ->
                        FilterChip(selected = unitType == u, onClick = { unitType = u }, label = { Text(u) })
                    }
                }
                OutlinedTextField(
                    value = price,
                    onValueChange = { price = it },
                    label = { Text("Price (₹/$unitType)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = quantity,
                    onValueChange = { quantity = it },
                    label = { Text("Quantity ($unitType)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = category,
                    onValueChange = { category = it },
                    label = { Text("Category") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            Button(
                enabled = valid,
                onClick = {
                    val sellingMode = if (unitType == "kg" && !category.equals("Oils", ignoreCase = true)) {
                        "loose_weight"
                    } else {
                        "fixed_unit"
                    }
                    onSubmit(
                        RegisterAndAddRequest(
                            sessionId = sessionId,
                            canonicalName = name.trim(),
                            aliasText = alias.trim().takeIf { it.isNotEmpty() },
                            sellingMode = sellingMode,
                            unitType = unitType,
                            price = parsedPrice!!,
                            quantity = parsedQty!!,
                            spokenQuantityLabel = "$parsedQty $unitType",
                            category = category.trim().ifEmpty { "General" },
                        ),
                    )
                },
            ) {
                Text("Register & Add")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}
