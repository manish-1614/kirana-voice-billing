package com.example.kiranavoicebilling.core.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "catalog_items", indices = [Index("canonicalName"), Index("variantGroupId")])
data class CatalogItemEntity(
    @PrimaryKey val id: String,
    val canonicalName: String,
    val unitType: String,
    val sellingMode: String,
    val currentPrice: Double,
    val category: String,
    val isActive: Boolean,
    val replacedByItemId: String?,
    val variantGroupId: String?,
)

@Entity(
    tableName = "item_aliases",
    primaryKeys = ["itemId", "aliasText"],
    indices = [Index("aliasText")],
)
data class ItemAliasEntity(
    val itemId: String,
    val aliasText: String,
)

@Entity(tableName = "variant_groups")
data class VariantGroupEntity(
    @PrimaryKey val id: String,
    val groupName: String,
    val defaultItemId: String?,
)

@Entity(
    tableName = "variant_group_aliases",
    primaryKeys = ["variantGroupId", "aliasText"],
    indices = [Index("aliasText")],
)
data class VariantGroupAliasEntity(
    val variantGroupId: String,
    val aliasText: String,
)

@Entity(tableName = "catalog_meta")
data class CatalogMetaEntity(
    @PrimaryKey val id: Int = 1,
    val etag: String?,
    val updatedAtMs: Long,
)

@Entity(tableName = "bills", indices = [Index("sessionDate")])
data class BillEntity(
    @PrimaryKey val id: String,
    val customerNumber: Int,
    val sessionDate: String,
    val status: String,
    val customerName: String?,
    val subtotal: Double,
    val createdAt: String?,
    val closedAt: String?,
)
