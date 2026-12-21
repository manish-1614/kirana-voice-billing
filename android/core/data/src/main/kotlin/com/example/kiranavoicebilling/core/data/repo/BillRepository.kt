package com.example.kiranavoicebilling.core.data.repo

import com.example.kiranavoicebilling.core.data.db.BillDao
import com.example.kiranavoicebilling.core.data.db.BillEntity
import com.example.kiranavoicebilling.core.data.db.BillLineDao
import com.example.kiranavoicebilling.core.data.db.toDomain
import com.example.kiranavoicebilling.core.data.db.toEntity
import com.example.kiranavoicebilling.core.data.net.PagedSessionsDto
import com.example.kiranavoicebilling.core.data.net.RegisterAndAddRequest
import com.example.kiranavoicebilling.core.data.net.RestApi
import com.example.kiranavoicebilling.core.data.net.SessionSummaryDto
import com.example.kiranavoicebilling.core.data.net.protocol.SessionDto
import com.example.kiranavoicebilling.core.domain.model.BillLine
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/**
 * Single source of truth for bill headers and lines: UI reads Room [Flow]s while REST calls write
 * through to the server and refresh Room on success.
 */
class BillRepository(
    private val lineDao: BillLineDao,
    private val billDao: BillDao,
) {
    fun observeLines(sessionId: String): Flow<List<BillLine>> =
        lineDao.observe(sessionId).map { rows -> rows.map { it.toDomain() } }

    fun observeBill(sessionId: String): Flow<BillEntity?> = billDao.observeBill(sessionId)

    suspend fun upsertSessionHeader(session: SessionDto, subtotal: Double = 0.0) {
        billDao.upsert(
            BillEntity(
                id = session.sessionId,
                customerNumber = session.customerNumber,
                sessionDate = session.sessionDate,
                status = session.status,
                customerName = session.customerName,
                subtotal = subtotal,
                createdAt = null,
                closedAt = null,
            ),
        )
    }

    suspend fun refreshLines(api: RestApi, sessionId: String): List<BillLine> {
        val fresh = api.sessionItems(sessionId)
        lineDao.replaceForSession(sessionId, fresh.mapIndexed { i, l -> l.toEntity(i) })
        return fresh
    }

    suspend fun addManualLine(api: RestApi, sessionId: String, itemName: String, quantityText: String) {
        api.addLineItem(sessionId, itemName, quantityText)
        refreshLines(api, sessionId)
    }

    suspend fun updateLine(
        api: RestApi,
        sessionId: String,
        lineId: String,
        quantityText: String? = null,
        priceOverride: String? = null,
        itemId: String? = null,
    ) {
        api.updateLineItem(lineId, quantityText, priceOverride, itemId)
        refreshLines(api, sessionId)
    }

    suspend fun deleteLine(api: RestApi, sessionId: String, lineId: String) {
        api.deleteLineItem(lineId)
        refreshLines(api, sessionId)
    }

    /** Mirrors web `handleUndoLastItem` (`app/page.tsx:881-885`): deletes the last line on the bill. */
    suspend fun undoLastLine(api: RestApi, sessionId: String, currentLines: List<BillLine>): Boolean {
        val last = currentLines.lastOrNull() ?: return false
        deleteLine(api, sessionId, last.id)
        return true
    }

    suspend fun registerAndAdd(api: RestApi, req: RegisterAndAddRequest) {
        api.registerAndAdd(req)
        refreshLines(api, req.sessionId)
    }

    suspend fun updateCustomerName(api: RestApi, sessionId: String, customerName: String) {
        api.sessionAction(action = "update_customer_name", sessionId = sessionId, customerName = customerName)
    }

    suspend fun listSessions(
        api: RestApi,
        search: String? = null,
        date: String? = null,
        token: Int? = null,
        cursor: String? = null,
    ): PagedSessionsDto {
        val page = api.listSessions(search = search, date = date, token = token, cursor = cursor)
        if (page.sessions.isNotEmpty()) {
            billDao.upsertAll(page.sessions.map(SessionSummaryDto::toEntity))
        }
        return page
    }
}

private fun SessionSummaryDto.toEntity() = BillEntity(
    id = id,
    customerNumber = customerNumber,
    sessionDate = sessionDate,
    status = status,
    customerName = customerName,
    subtotal = subtotal,
    createdAt = createdAt,
    closedAt = closedAt,
)
