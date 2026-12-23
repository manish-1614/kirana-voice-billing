package com.example.kiranavoicebilling.voice

enum class MicPermissionState { Granted, NotAsked, Denied, PermanentlyDenied }

/**
 * Tracks RECORD_AUDIO permission status across foreground checks, ActivityResult denials,
 * and HOLD presses. Uses pre-request rationale, post-result rationale, and request duration
 * to distinguish a dismissed dialog from an OS-level permanent block (Q2.4b).
 */
class MicPermissionTracker(
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val autoDenyThresholdMs: Long = AUTO_DENY_THRESHOLD_MS,
) {
    var state: MicPermissionState = MicPermissionState.NotAsked
        private set

    var blockedNoticeVisible: Boolean = false
        private set

    var lastElapsedMs: Long? = null
        private set

    private var requestStartedAtMs: Long? = null
    private var rationaleBeforeRequest: Boolean = false

    fun onForeground(granted: Boolean) {
        if (granted) {
            state = MicPermissionState.Granted
            blockedNoticeVisible = false
        } else if (state == MicPermissionState.Granted) {
            state = MicPermissionState.NotAsked
        }
    }

    /**
     * Called when HOLD is pressed without mic permission.
     * Records the pre-request rationale and timestamp, and always returns `true` so Android
     * launches (or immediately auto-denies) the runtime permission request.
     */
    fun onHoldWithoutPermission(shouldShowRationaleBefore: Boolean = false): Boolean {
        rationaleBeforeRequest = shouldShowRationaleBefore
        requestStartedAtMs = clock()
        return true
    }

    fun onPermissionResult(granted: Boolean, shouldShowRationaleAfter: Boolean) {
        val elapsed = requestStartedAtMs?.let { (clock() - it).coerceAtLeast(0L) }
        lastElapsedMs = elapsed
        requestStartedAtMs = null

        if (granted) {
            state = MicPermissionState.Granted
            blockedNoticeVisible = false
            return
        }

        when {
            shouldShowRationaleAfter -> {
                // Any -> true -> any: denied once, can ask again
                state = MicPermissionState.Denied
                blockedNoticeVisible = false
            }
            rationaleBeforeRequest -> {
                // true -> false -> any: permanently blocked on 2nd denial
                state = MicPermissionState.PermanentlyDenied
                blockedNoticeVisible = true
            }
            elapsed != null && elapsed < autoDenyThresholdMs -> {
                // false -> false -> < threshold: permanently blocked (OS auto-denied without dialog)
                state = MicPermissionState.PermanentlyDenied
                blockedNoticeVisible = true
            }
            else -> {
                // false -> false -> longer: dialog was dismissed without answering; ask again next time
                state = MicPermissionState.NotAsked
                blockedNoticeVisible = false
            }
        }
    }

    companion object {
        const val AUTO_DENY_THRESHOLD_MS = 800L
    }
}
