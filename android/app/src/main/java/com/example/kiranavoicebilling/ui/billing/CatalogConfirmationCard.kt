package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.ui.theme.TurmericWarn

/**
 * Confirmation card shown before any voice-initiated catalogue write (R1.3).
 * Nothing is written until the operator explicitly taps Save.
 */
@Composable
fun CatalogConfirmationCard(
    prompt: ServerMessage.CatalogConfirmationRequired,
    onSave: (pendingId: String) -> Unit,
    onCancel: (pendingId: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val heading = if (prompt.action == "update_catalog_price") {
        "Confirm rate change"
    } else {
        "Confirm new catalogue item"
    }

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.tertiaryContainer,
        border = BorderStroke(1.dp, TurmericWarn.copy(alpha = 0.55f)),
        modifier = modifier.fillMaxWidth().testTag("catalog_confirm_card"),
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = heading.uppercase(),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.Bold,
                color = TurmericWarn,
            )
            Text(
                text = prompt.displayLabel.ifBlank { "${prompt.itemName} — ₹${prompt.rate}/${prompt.unitType}" },
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            ) {
                OutlinedButton(
                    onClick = { onCancel(prompt.pendingId) },
                    modifier = Modifier.testTag("catalog_confirm_cancel"),
                ) {
                    Text("Cancel")
                }
                Button(
                    onClick = { onSave(prompt.pendingId) },
                    modifier = Modifier.testTag("catalog_confirm_save"),
                ) {
                    Text("Save")
                }
            }
        }
    }
}
