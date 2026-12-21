package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat

/**
 * Ambiguity deferral banner (plan A11, P3.5) styled as warm saffron parchment.
 * Selecting a candidate NEVER submits automatically — operator must tap "Confirm & Add" (or Enter).
 */
@Composable
fun AmbiguityBanner(
    prompt: ServerMessage.ItemConfirmationRequired,
    onConfirm: (pendingId: String, selectedCandidateId: String) -> Unit,
    onDismiss: (pendingId: String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var selectedId by remember(prompt.pendingId) { mutableStateOf<String?>(null) }
    LaunchedEffect(prompt.pendingId) { selectedId = null }

    Surface(
        modifier = modifier
            .fillMaxWidth()
            .focusable()
            .onPreviewKeyEvent { ev ->
                if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val digit = when (ev.key) {
                    Key.One -> 1
                    Key.Two -> 2
                    Key.Three -> 3
                    Key.Four -> 4
                    Key.Five -> 5
                    Key.Six -> 6
                    Key.Seven -> 7
                    Key.Eight -> 8
                    Key.Nine -> 9
                    else -> null
                }
                if (digit != null && digit <= prompt.candidates.size) {
                    selectedId = prompt.candidates[digit - 1].id
                    return@onPreviewKeyEvent true
                }
                if (ev.key == Key.Enter && !selectedId.isNullOrBlank()) {
                    onConfirm(prompt.pendingId, selectedId!!)
                    return@onPreviewKeyEvent true
                }
                false
            }
            .testTag("ambiguity_banner"),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.tertiaryContainer,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.tertiary.copy(alpha = 0.45f)),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                "Confirm item: \"${prompt.itemName ?: prompt.utteranceQuery.orEmpty()}\"" +
                    (prompt.quantityDisplay?.let { " ($it)" } ?: ""),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onTertiaryContainer,
            )
            prompt.candidates.forEachIndexed { idx, candidate ->
                val cid = candidate.id
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = !cid.isNullOrBlank()) { selectedId = cid }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = cid != null && selectedId == cid,
                        onClick = { if (!cid.isNullOrBlank()) selectedId = cid },
                    )
                    Column(Modifier.weight(1f)) {
                        Text(
                            "${idx + 1}. ${candidate.canonicalName}",
                            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium),
                            color = MaterialTheme.colorScheme.onTertiaryContainer,
                        )
                        val priceText = candidate.currentPrice?.let { "${MoneyFormat.rupees(it)}/${candidate.unitType ?: ""}" } ?: ""
                        if (priceText.isNotBlank()) {
                            Text(
                                priceText,
                                style = MaterialTheme.typography.bodySmall.copy(fontFeatureSettings = "tnum"),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    enabled = !selectedId.isNullOrBlank(),
                    shape = RoundedCornerShape(10.dp),
                    onClick = { onConfirm(prompt.pendingId, selectedId!!) },
                    modifier = Modifier.testTag("confirm_pending_button"),
                ) {
                    Text("Confirm & Add")
                }
                OutlinedButton(
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    onClick = { onDismiss(prompt.pendingId) },
                    modifier = Modifier.testTag("dismiss_pending_button"),
                ) {
                    Text("Dismiss")
                }
            }
        }
    }
}
