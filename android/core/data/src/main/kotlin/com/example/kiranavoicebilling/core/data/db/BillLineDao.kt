package com.example.kiranavoicebilling.core.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

@Dao
abstract class BillLineDao {
    @Query("SELECT * FROM bill_lines_cache WHERE sessionId = :sessionId ORDER BY position")
    abstract fun observe(sessionId: String): Flow<List<BillLineEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract suspend fun insertAll(lines: List<BillLineEntity>)

    @Query("DELETE FROM bill_lines_cache WHERE sessionId = :sessionId")
    protected abstract suspend fun deleteForSession(sessionId: String)

    /** Atomically swaps a bill's cached lines for the server's latest answer. */
    @Transaction
    open suspend fun replaceForSession(sessionId: String, lines: List<BillLineEntity>) {
        deleteForSession(sessionId)
        insertAll(lines)
    }
}
