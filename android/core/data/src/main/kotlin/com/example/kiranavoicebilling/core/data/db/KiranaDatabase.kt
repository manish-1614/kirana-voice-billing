package com.example.kiranavoicebilling.core.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

/**
 * Local database. Schema JSON is exported to core/data/schemas/ and committed.
 * Never call `fallbackToDestructiveMigration()`: a destructive upgrade would wipe unsynced bills (P5).
 */
@Database(
    entities = [
        BillLineEntity::class,
        CatalogItemEntity::class,
        ItemAliasEntity::class,
        VariantGroupEntity::class,
        VariantGroupAliasEntity::class,
        CatalogMetaEntity::class,
        BillEntity::class,
    ],
    version = 2,
    exportSchema = true,
)
abstract class KiranaDatabase : RoomDatabase() {
    abstract fun billLines(): BillLineDao
    abstract fun catalog(): CatalogDao
    abstract fun bills(): BillDao

    companion object {
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `catalog_items` (
                        `id` TEXT NOT NULL,
                        `canonicalName` TEXT NOT NULL,
                        `unitType` TEXT NOT NULL,
                        `sellingMode` TEXT NOT NULL,
                        `currentPrice` REAL NOT NULL,
                        `category` TEXT NOT NULL,
                        `isActive` INTEGER NOT NULL,
                        `replacedByItemId` TEXT,
                        `variantGroupId` TEXT,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent(),
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_catalog_items_canonicalName` ON `catalog_items` (`canonicalName`)")
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_catalog_items_variantGroupId` ON `catalog_items` (`variantGroupId`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `item_aliases` (
                        `itemId` TEXT NOT NULL,
                        `aliasText` TEXT NOT NULL,
                        PRIMARY KEY(`itemId`, `aliasText`)
                    )
                    """.trimIndent(),
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_item_aliases_aliasText` ON `item_aliases` (`aliasText`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `variant_groups` (
                        `id` TEXT NOT NULL,
                        `groupName` TEXT NOT NULL,
                        `defaultItemId` TEXT,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent(),
                )

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `variant_group_aliases` (
                        `variantGroupId` TEXT NOT NULL,
                        `aliasText` TEXT NOT NULL,
                        PRIMARY KEY(`variantGroupId`, `aliasText`)
                    )
                    """.trimIndent(),
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_variant_group_aliases_aliasText` ON `variant_group_aliases` (`aliasText`)")

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `catalog_meta` (
                        `id` INTEGER NOT NULL,
                        `etag` TEXT,
                        `updatedAtMs` INTEGER NOT NULL,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent(),
                )

                db.execSQL(
                    """
                    CREATE TABLE IF NOT EXISTS `bills` (
                        `id` TEXT NOT NULL,
                        `customerNumber` INTEGER NOT NULL,
                        `sessionDate` TEXT NOT NULL,
                        `status` TEXT NOT NULL,
                        `customerName` TEXT,
                        `subtotal` REAL NOT NULL,
                        `createdAt` TEXT,
                        `closedAt` TEXT,
                        PRIMARY KEY(`id`)
                    )
                    """.trimIndent(),
                )
                db.execSQL("CREATE INDEX IF NOT EXISTS `index_bills_sessionDate` ON `bills` (`sessionDate`)")
            }
        }

        fun create(context: Context): KiranaDatabase =
            Room.databaseBuilder(context.applicationContext, KiranaDatabase::class.java, "kirana.db")
                .addMigrations(MIGRATION_1_2)
                .build()
    }
}
