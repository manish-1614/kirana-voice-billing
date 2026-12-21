package com.example.kiranavoicebilling.core.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

@Dao
abstract class CatalogDao {
    @Query("SELECT * FROM catalog_meta WHERE id = 1 LIMIT 1")
    abstract suspend fun getMeta(): CatalogMetaEntity?

    @Query("SELECT * FROM catalog_items WHERE isActive = 1 ORDER BY canonicalName ASC")
    abstract fun observeActiveItems(): Flow<List<CatalogItemEntity>>

    @Query("SELECT * FROM catalog_items WHERE id = :id LIMIT 1")
    abstract suspend fun getItem(id: String): CatalogItemEntity?

    @Query("SELECT * FROM catalog_items WHERE variantGroupId = :groupId AND isActive = 1 ORDER BY canonicalName ASC")
    abstract suspend fun getVariantsInGroup(groupId: String): List<CatalogItemEntity>

    @Query("SELECT * FROM variant_groups WHERE id = :id LIMIT 1")
    abstract suspend fun getVariantGroup(id: String): VariantGroupEntity?

    @Query(
        """
        SELECT DISTINCT ci.* FROM catalog_items ci
        LEFT JOIN item_aliases ia ON ia.itemId = ci.id
        WHERE ci.isActive = 1 AND (
            LOWER(ci.canonicalName) LIKE '%' || LOWER(:query) || '%'
            OR LOWER(ia.aliasText) LIKE '%' || LOWER(:query) || '%'
        )
        ORDER BY
            CASE WHEN LOWER(ci.canonicalName) LIKE LOWER(:query) || '%' THEN 0 ELSE 1 END,
            ci.canonicalName ASC
        LIMIT :limit
        """,
    )
    abstract suspend fun searchItems(query: String, limit: Int = 8): List<CatalogItemEntity>

    @Query("DELETE FROM catalog_items")
    protected abstract suspend fun clearItems()

    @Query("DELETE FROM item_aliases")
    protected abstract suspend fun clearAliases()

    @Query("DELETE FROM variant_groups")
    protected abstract suspend fun clearVariantGroups()

    @Query("DELETE FROM variant_group_aliases")
    protected abstract suspend fun clearVariantGroupAliases()

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun insertItems(items: List<CatalogItemEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun insertAliases(aliases: List<ItemAliasEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun insertVariantGroups(groups: List<VariantGroupEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun insertVariantGroupAliases(aliases: List<VariantGroupAliasEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun upsertMeta(meta: CatalogMetaEntity)

    @Transaction
    open suspend fun replaceAll(
        items: List<CatalogItemEntity>,
        aliases: List<ItemAliasEntity>,
        groups: List<VariantGroupEntity>,
        groupAliases: List<VariantGroupAliasEntity>,
        etag: String?,
        updatedAtMs: Long,
    ) {
        clearItems()
        clearAliases()
        clearVariantGroups()
        clearVariantGroupAliases()
        insertItems(items)
        insertAliases(aliases)
        insertVariantGroups(groups)
        insertVariantGroupAliases(groupAliases)
        upsertMeta(CatalogMetaEntity(id = 1, etag = etag, updatedAtMs = updatedAtMs))
    }
}

@Dao
abstract class BillDao {
    @Query("SELECT * FROM bills WHERE id = :id LIMIT 1")
    abstract fun observeBill(id: String): Flow<BillEntity?>

    @Query("SELECT * FROM bills ORDER BY sessionDate DESC, customerNumber DESC LIMIT :limit")
    abstract fun observeRecentBills(limit: Int = 50): Flow<List<BillEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun upsert(bill: BillEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun upsertAll(bills: List<BillEntity>)
}
