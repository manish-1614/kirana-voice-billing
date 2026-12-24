package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.net.ArchivedCatalogItem
import com.example.kiranavoicebilling.core.data.net.CatalogRatePreview
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat

/** Server dry run of a price; the callback runs only if the server accepts the input. */
typealias PreviewRate = (
    itemId: String?,
    priceText: String,
    perQty: String?,
    unitType: String?,
    category: String?,
    onResult: (CatalogRatePreview) -> Unit,
) -> Unit

private fun CatalogRatePreview.label(): String =
    "${MoneyFormat.rupees(rate)}/$unit" + (packLabel?.let { " ($it)" } ?: "")

/**
 * Catalogue management sheet (R2.2): search, list with price & unit, add (with pack price),
 * edit (rename, add alias, price change with confirmation), and archive (never hard-delete).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogSheet(
    items: List<CatalogItemEntity>,
    error: String?,
    onClearError: () -> Unit,
    onPreviewRate: PreviewRate,
    onCreateItem: (name: String, priceText: String, perQty: String?, unitType: String, category: String, onDone: () -> Unit) -> Unit,
    onChangePrice: (itemId: String, priceText: String, perQty: String?, onDone: () -> Unit) -> Unit,
    onRename: (itemId: String, newName: String, onDone: () -> Unit) -> Unit,
    onAddAlias: (itemId: String, aliasText: String, onDone: () -> Unit) -> Unit,
    onArchive: (itemId: String) -> Unit,
    onDismiss: () -> Unit,
    archivedItems: List<ArchivedCatalogItem> = emptyList(),
    onLoadArchived: () -> Unit = {},
    onRestore: (itemId: String) -> Unit = {},
) {
    var showArchived by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    var showAdd by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<CatalogItemEntity?>(null) }
    var archiving by remember { mutableStateOf<CatalogItemEntity?>(null) }

    val filtered = remember(items, search) {
        val q = search.trim().lowercase()
        if (q.isEmpty()) items
        else items.filter { it.canonicalName.lowercase().contains(q) || it.category.lowercase().contains(q) }
    }

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Catalogue (${filtered.size})",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                )
                TextButton(
                    onClick = {
                        showArchived = true
                        onLoadArchived()
                    },
                    modifier = Modifier.testTag("catalog_archived_button"),
                ) {
                    Text("Archived")
                }
                Button(
                    onClick = { showAdd = true },
                    modifier = Modifier.testTag("catalog_add_button"),
                ) {
                    Text("+ Add Item")
                }
            }

            if (!error.isNullOrBlank()) {
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = MaterialTheme.colorScheme.errorContainer,
                    modifier = Modifier.fillMaxWidth().testTag("catalog_error_banner"),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            error,
                            color = MaterialTheme.colorScheme.error,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(onClick = onClearError) { Text("Dismiss") }
                    }
                }
            }

            OutlinedTextField(
                value = search,
                onValueChange = { search = it },
                label = { Text("Search catalogue") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().testTag("catalog_search_field"),
            )

            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(filtered, key = { it.id }) { item ->
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    item.canonicalName,
                                    style = MaterialTheme.typography.bodyLarge,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    "${MoneyFormat.rupees(item.currentPrice)}/${item.unitType} • ${item.category}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            TextButton(
                                onClick = { editing = item },
                                modifier = Modifier.testTag("catalog_edit_${item.id}"),
                            ) {
                                Text("Edit")
                            }
                            TextButton(
                                onClick = { archiving = item },
                                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                                modifier = Modifier.testTag("catalog_archive_${item.id}"),
                            ) {
                                Text("Archive")
                            }
                        }
                    }
                }
            }
        }
    }

    if (showArchived) {
        AlertDialog(
            onDismissRequest = { showArchived = false },
            title = { Text("Archived items") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    DialogError(error)
                    if (archivedItems.isEmpty()) Text("Nothing is archived.")
                    archivedItems.forEach { item ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "${item.canonicalName} • ${MoneyFormat.rupees(item.currentPrice)}/${item.unitType}",
                                modifier = Modifier.weight(1f),
                            )
                            TextButton(
                                onClick = { onRestore(item.id) },
                                modifier = Modifier.testTag("catalog_restore_${item.id}"),
                            ) { Text("Restore") }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { showArchived = false }) { Text("Close") }
            },
        )
    }

    if (showAdd) {
        AddCatalogItemDialog(
            error = error,
            onPreviewRate = onPreviewRate,
            onSubmit = { name, priceText, perQty, unitType, category ->
                onCreateItem(name, priceText, perQty, unitType, category) { showAdd = false }
            },
            onDismiss = {
                showAdd = false
                onClearError()
            },
        )
    }

    editing?.let { item ->
        EditCatalogItemDialog(
            item = item,
            error = error,
            onPreviewRate = onPreviewRate,
            onChangePrice = { priceText, perQty -> onChangePrice(item.id, priceText, perQty) { editing = null } },
            onRename = { newName -> onRename(item.id, newName) { editing = null } },
            onAddAlias = { alias -> onAddAlias(item.id, alias) { editing = null } },
            onDismiss = {
                editing = null
                onClearError()
            },
        )
    }

    archiving?.let { item ->
        AlertDialog(
            onDismissRequest = { archiving = null },
            title = { Text("Archive ${item.canonicalName}?") },
            text = { Text("It will be hidden from future searches. Existing bills stay intact.") },
            confirmButton = {
                Button(
                    onClick = {
                        onArchive(item.id)
                        archiving = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error),
                    modifier = Modifier.testTag("catalog_archive_confirm"),
                ) { Text("Archive") }
            },
            dismissButton = {
                TextButton(onClick = { archiving = null }) { Text("Cancel") }
            },
        )
    }
}

@Composable
private fun DialogError(error: String?) {
    if (!error.isNullOrBlank()) {
        Text(
            error,
            color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.typography.bodySmall,
            modifier = Modifier.testTag("catalog_dialog_error"),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AddCatalogItemDialog(
    error: String?,
    onPreviewRate: PreviewRate,
    onSubmit: (name: String, priceText: String, perQty: String?, unitType: String, category: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var price by remember { mutableStateOf("") }
    var perQty by remember { mutableStateOf("") }
    var unit by remember { mutableStateOf("kg") }
    var category by remember { mutableStateOf("General") }
    val units = listOf("kg", "litre", "packet", "piece")
    var preview by remember { mutableStateOf<CatalogRatePreview?>(null) }

    preview?.let { rate ->
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text("Save new item?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${name.trim()} at ${rate.label()}")
                    DialogError(error)
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        onSubmit(name.trim(), price.trim(), perQty.trim().ifBlank { null }, unit, category.trim().ifBlank { "General" })
                    },
                    modifier = Modifier.testTag("catalog_new_confirm"),
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { preview = null }) { Text("Back") }
            },
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add catalogue item") },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Item name") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("catalog_new_name"),
                )
                OutlinedTextField(
                    value = price,
                    onValueChange = { price = it },
                    label = { Text("Price (₹)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth().testTag("catalog_new_price"),
                )
                OutlinedTextField(
                    value = perQty,
                    onValueChange = { perQty = it },
                    label = { Text("Per quantity (optional, e.g. 250g, paav)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("catalog_new_per_qty"),
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    units.forEach { u ->
                        FilterChip(
                            selected = unit == u,
                            onClick = { unit = u },
                            label = { Text(u) },
                        )
                    }
                }
                OutlinedTextField(
                    value = category,
                    onValueChange = { category = it },
                    label = { Text("Category") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                DialogError(error)
            }
        },
        confirmButton = {
            Button(
                enabled = name.isNotBlank() && price.isNotBlank(),
                onClick = {
                    onPreviewRate(null, price.trim(), perQty.trim().ifBlank { null }, unit, category.trim().ifBlank { "General" }) {
                        preview = it
                    }
                },
                modifier = Modifier.testTag("catalog_new_save"),
            ) { Text("Review") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

@Composable
private fun EditCatalogItemDialog(
    item: CatalogItemEntity,
    error: String?,
    onPreviewRate: PreviewRate,
    onChangePrice: (priceText: String, perQty: String?) -> Unit,
    onRename: (newName: String) -> Unit,
    onAddAlias: (aliasText: String) -> Unit,
    onDismiss: () -> Unit,
) {
    var price by remember { mutableStateOf(item.currentPrice.toString().removeSuffix(".0")) }
    var perQty by remember { mutableStateOf("") }
    var name by remember { mutableStateOf(item.canonicalName) }
    var alias by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<CatalogRatePreview?>(null) }

    preview?.let { rate ->
        AlertDialog(
            onDismissRequest = { preview = null },
            title = { Text("Confirm price change") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Change ${item.canonicalName} from ${MoneyFormat.rupees(item.currentPrice)}/${item.unitType} to ${rate.label()}?")
                    DialogError(error)
                }
            },
            confirmButton = {
                Button(
                    onClick = { onChangePrice(price.trim(), perQty.trim().ifBlank { null }) },
                    modifier = Modifier.testTag("catalog_price_confirm"),
                ) { Text("Confirm") }
            },
            dismissButton = {
                TextButton(onClick = { preview = null }) { Text("Back") }
            },
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(item.canonicalName) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Update price", style = MaterialTheme.typography.labelMedium)
                OutlinedTextField(
                    value = price,
                    onValueChange = { price = it },
                    label = { Text("New price (₹)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    modifier = Modifier.fillMaxWidth().testTag("catalog_edit_price"),
                )
                OutlinedTextField(
                    value = perQty,
                    onValueChange = { perQty = it },
                    label = { Text("Per quantity (optional, e.g. paav, 250g)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    enabled = price.isNotBlank(),
                    onClick = {
                        onPreviewRate(item.id, price.trim(), perQty.trim().ifBlank { null }, null, null) { preview = it }
                    },
                    modifier = Modifier.fillMaxWidth().testTag("catalog_edit_price_button"),
                ) { Text("Review & change price") }

                Spacer(Modifier.height(4.dp))
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("Rename item") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedButton(
                    enabled = name.isNotBlank() && name.trim() != item.canonicalName,
                    onClick = { onRename(name.trim()) },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Save name") }

                OutlinedTextField(
                    value = alias,
                    onValueChange = { alias = it },
                    label = { Text("Add spoken alias") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedButton(
                    enabled = alias.isNotBlank(),
                    onClick = { onAddAlias(alias.trim()) },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Add alias") }
                DialogError(error)
            }
        },
        confirmButton = {},
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Close") }
        },
    )
}
