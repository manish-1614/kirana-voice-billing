package com.example.kiranavoicebilling.ui.billing

import androidx.compose.foundation.background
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
import androidx.compose.ui.unit.sp
import com.example.kiranavoicebilling.core.data.net.protocol.ServerMessage
import com.example.kiranavoicebilling.core.domain.format.MoneyFormat

/**
 * Ambiguity deferral banner (plan A11, P3.5).
 * Selecting a candidate NEVER submits automatically — operator must tap "Confirm & Add" (or Enter).
 * Supports hardware keyboard keys 1-9 for selection and Enter to confirm.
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

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.tertiaryContainer)
            .padding(12.dp)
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
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            "Confirm item: \"${prompt.itemName ?: prompt.utteranceQuery.orEmpty()}\"" +
                (prompt.quantityDisplay?.let { " ($it)" } ?: ""),
            fontWeight = FontWeight.Bold,
            fontSize = 15.sp,
        )
        prompt.candidates.forEachIndexed { idx, candidate ->
            val cid = candidate.id
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .clickable(enabled = !cid.isNullOrBlank()) { selectedId = cid }
                    .padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(
                    selected = cid != null && selectedId == cid,
                    onClick = { if (!cid.isNullOrBlank()) selectedId = cid },
                )
                Column(Modifier.weight(1f)) {
                    Text("${idx + 1}. ${candidate.canonicalName}", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    val priceText = candidate.currentPrice?.let { "${MoneyFormat.rupees(it)}/${candidate.unitType ?: ""}" } ?: ""
                    if (priceText.isNotBlank()) Text(priceText, fontSize = 12.sp)
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                enabled = !selectedId.isNullOrBlank(),
                onClick = { onConfirm(prompt.pendingId, selectedId!!) },
                modifier = Modifier.testTag("confirm_pending_button"),
            ) {
                Text("Confirm & Add")
            }
            OutlinedButton(
                onClick = { onDismiss(prompt.pendingId) },
                modifier = Modifier.testTag("dismiss_pending_button"),
            ) {
                Text("Dismiss")
            }
        }
    }
}
