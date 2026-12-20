package com.example.kiranavoicebilling.core.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey
import com.example.kiranavoicebilling.core.domain.model.BillLine

/**
 * Local copy of the server's bill lines. The UI reads from this table and every REST refresh
 * replaces it, so the screen has one source of truth (the P3 offline work builds on the same shape).
 */
@Entity(tableName = "bill_lines_cache", indices = [Index("sessionId")])
data class BillLineEntity(
    @PrimaryKey val id: String,
    val sessionId: String,
    /** Server order (created_at ascending). */
    val position: Int,
    val itemId: String?,
    val name: String,
    val quantity: Double,
    val unit: String,
    val quantityLabel: String,
    val unitPrice: Double,
    val lineTotal: Double,
    val isPriceOverride: Boolean,
    val variantGroupName: String?,
)

fun BillLineEntity.toDomain() = BillLine(
    id = id, sessionId = sessionId, itemId = itemId, name = name, quantity = quantity, unit = unit,
    quantityLabel = quantityLabel, unitPrice = unitPrice, lineTotal = lineTotal,
    isPriceOverride = isPriceOverride, variantGroupName = variantGroupName,
)

fun BillLine.toEntity(position: Int) = BillLineEntity(
    id = id, sessionId = sessionId, position = position, itemId = itemId, name = name, quantity = quantity,
    unit = unit, quantityLabel = quantityLabel, unitPrice = unitPrice, lineTotal = lineTotal,
    isPriceOverride = isPriceOverride, variantGroupName = variantGroupName,
)
