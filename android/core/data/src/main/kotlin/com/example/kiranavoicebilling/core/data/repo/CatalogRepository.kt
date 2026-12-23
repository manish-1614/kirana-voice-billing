package com.example.kiranavoicebilling.core.data.repo

import com.example.kiranavoicebilling.core.data.db.CatalogDao
import com.example.kiranavoicebilling.core.data.db.CatalogItemEntity
import com.example.kiranavoicebilling.core.data.db.ItemAliasEntity
import com.example.kiranavoicebilling.core.data.db.VariantGroupAliasEntity
import com.example.kiranavoicebilling.core.data.db.VariantGroupEntity
import com.example.kiranavoicebilling.core.data.net.CatalogExportResult
import com.example.kiranavoicebilling.core.data.net.RestApi
import kotlinx.coroutines.flow.Flow

/**
 * Local Room catalog cache backed by `GET /api/catalog/export` with ETag (`If-None-Match` / `304`).
 * Also provides variant group lookups directly from Room (plan finding A12).
 */
open class CatalogRepository(
    private val dao: CatalogDao,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    val activeItems: Flow<List<CatalogItemEntity>> = dao.observeActiveItems()

    suspend fun refresh(api: RestApi, force: Boolean = false): Boolean {
        val currentEtag = if (force) null else dao.getMeta()?.etag
        return when (val res = api.catalogExport(currentEtag)) {
            CatalogExportResult.NotModified -> false
            is CatalogExportResult.Updated -> {
                val p = res.payload
                dao.replaceAll(
                    items = p.items.map {
                        CatalogItemEntity(
                            id = it.id,
                            canonicalName = it.canonicalName,
                            unitType = it.unitType,
                            sellingMode = it.sellingMode,
                            currentPrice = it.currentPrice,
                            category = it.category,
                            isActive = it.isActive,
                            replacedByItemId = it.replacedByItemId,
                            variantGroupId = it.variantGroupId,
                        )
                    },
                    aliases = p.aliases.map { ItemAliasEntity(it.itemId, it.aliasText) },
                    groups = p.variantGroups.map { VariantGroupEntity(it.id, it.groupName, it.defaultItemId) },
                    groupAliases = p.variantGroupAliases.map { VariantGroupAliasEntity(it.variantGroupId, it.aliasText) },
                    etag = res.etag,
                    updatedAtMs = clock(),
                )
                true
            }
        }
    }

    open suspend fun searchSuggestions(query: String, limit: Int = 8): List<CatalogItemEntity> {
        val q = query.trim()
        if (q.isEmpty()) return emptyList()
        return dao.searchItems(q, limit)
    }

    /** Returns sibling active SKUs for a line's item from the Room catalog cache (plan finding A12). */
    suspend fun variantsForItem(itemId: String?): List<CatalogItemEntity> {
        if (itemId.isNullOrBlank()) return emptyList()
        val item = dao.getItem(itemId) ?: return emptyList()
        val groupId = item.variantGroupId ?: return emptyList()
        return dao.getVariantsInGroup(groupId)
    }
}
