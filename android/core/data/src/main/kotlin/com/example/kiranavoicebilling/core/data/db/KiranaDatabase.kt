package com.example.kiranavoicebilling.core.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

/**
 * Local database. Schema JSON is exported to core/data/schemas/ and committed.
 * Never call `fallbackToDestructiveMigration()`: a destructive upgrade would wipe unsynced bills (P5).
 */
@Database(entities = [BillLineEntity::class], version = 1, exportSchema = true)
abstract class KiranaDatabase : RoomDatabase() {
    abstract fun billLines(): BillLineDao

    companion object {
        fun create(context: Context): KiranaDatabase =
            Room.databaseBuilder(context.applicationContext, KiranaDatabase::class.java, "kirana.db").build()
    }
}
