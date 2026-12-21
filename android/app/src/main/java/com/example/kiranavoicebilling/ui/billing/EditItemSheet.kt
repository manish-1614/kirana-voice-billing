package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat
import com.example.kiranavoicebilling.core.domain.model.BillLine

private val WEIGHT_CHIPS = listOf("1 paav", "aadha kilo", "1 kilo", "dedh kilo", "2 kilo")
private val COUNT_CHIPS = listOf("1", "2", "3", "5", "10")

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun EditItemSheet(
    line: BillLine,
    variants: List<CatalogItemEntity>,
    onSave: (lineId: String, quantityText: String?, priceOverride: String?, variantItemId: String?) -> Unit,
    onDelete: (lineId: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var quantityText by remember(line.id) { mutableStateOf(line.quantityLabel) }
    var priceOverride by remember(line.id) { mutableStateOf("") }
    var selectedVariantId by remember(line.id) { mutableStateOf(line.itemId) }
    val chips = if (line.unit == "kg") WEIGHT_CHIPS else COUNT_CHIPS.map { "$it ${line.unit}" }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Edit: ${line.name}", fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Text(
                "Current: ${line.quantityLabel} x ${MoneyFormat.rupees(line.unitPrice)}/${line.unit} = ${MoneyFormat.rupees(line.lineTotal)}",
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            Text("Quick quantity", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                chips.forEach { label ->
                    FilterChip(
                        selected = quantityText == label,
                        onClick = { quantityText = label },
                        label = { Text(label) },
                    )
                }
            }

            OutlinedTextField(
                value = quantityText,
                onValueChange = { quantityText = it },
                label = { Text("Quantity text (e.g. dedh kilo, 2 packet)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            OutlinedTextField(
                value = priceOverride,
                onValueChange = { priceOverride = it },
                label = { Text("Price override for this row only (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            if (variants.size > 1) {
                Text("Switch variant", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    variants.forEach { v ->
                        FilterChip(
                            selected = selectedVariantId == v.id,
                            onClick = { selectedVariantId = v.id },
                            label = { Text("${v.canonicalName} (${MoneyFormat.rupees(v.currentPrice)})") },
                        )
                    }
                }
            }

            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(
                    onClick = { onDelete(line.id) },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                ) {
                    Text("Delete")
                }
                OutlinedButton(onClick = onDismiss) { Text("Cancel") }
                Button(
                    modifier = Modifier.weight(1f),
                    onClick = {
                        val variantChanged = selectedVariantId != null && selectedVariantId != line.itemId
                        onSave(
                            line.id,
                            quantityText.trim().takeIf { it.isNotEmpty() && it != line.quantityLabel },
                            priceOverride.trim().takeIf { it.isNotEmpty() },
                            if (variantChanged) selectedVariantId else null,
                        )
                    },
                ) {
                    Text("Save")
                }
            }
        }
    }
}
