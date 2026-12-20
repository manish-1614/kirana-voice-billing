package com.example.kiranavoicebilling.core.domain.model

/**
 * Lifecycle of a bill (`sessions.status` on the server): open -> finalized -> resumed -> finalized.
 * `closed` is a legacy status still reported by older rows.
 */
enum class BillStatus(val wire: String) {
    OPEN("open"),
    CLOSED("closed"),
    RESUMED("resumed"),
    FINALIZED("finalized");

    /** Finalized bills are read-only on the server (enforced by a DB trigger). */
    val isEditable: Boolean get() = this == OPEN || this == RESUMED

    companion object {
        /** Unknown values map to [OPEN] so a newer server never crashes an older app. */
        fun fromWire(value: String?): BillStatus = entries.firstOrNull { it.wire == value } ?: OPEN
    }
}
