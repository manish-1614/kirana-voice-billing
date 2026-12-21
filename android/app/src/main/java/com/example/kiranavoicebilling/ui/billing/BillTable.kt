package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat
import com.example.kiranavoicebilling.core.domain.model.BillLine

@Composable
fun BillTable(
    lines: List<BillLine>,
    editable: Boolean,
    onLineClick: (BillLine) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (lines.isEmpty()) {
        Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text(
                "No items yet - hold the button and speak, or type below",
                color = Color.Gray,
                fontSize = 14.sp,
            )
        }
        return
    }
    LazyColumn(modifier) {
        items(lines, key = { it.id }) { line ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = editable) { onLineClick(line) }
                    .padding(vertical = 10.dp, horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(line.name, fontSize = 17.sp, fontWeight = FontWeight.Medium)
                        if (!line.variantGroupName.isNullOrBlank()) {
                            Text(
                                "[${line.variantGroupName}]",
                                fontSize = 11.sp,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                    val rate = MoneyFormat.rupees(line.unitPrice) + "/" + line.unit +
                        if (line.isPriceOverride) " (special rate)" else ""
                    Text("${line.quantityLabel} x $rate", fontSize = 13.sp, color = Color.Gray)
                }
                Text(MoneyFormat.rupees(line.lineTotal), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
            }
            HorizontalDivider()
        }
    }
}
