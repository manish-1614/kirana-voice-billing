package com.example.kiranavoicebilling

import com.example.kiranavoicebilling.voice.MicPermissionState
import com.example.kiranavoicebilling.voice.MicPermissionTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicPermissionTrackerTest {

    @Test
    fun `row 1 - after rationale true means Denied and can ask again`() {
        var now = 1_000L
        val tracker = MicPermissionTracker(clock = { now })
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false))
        now += 1_500L
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = true)

        assertEquals(MicPermissionState.Denied, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = true))
    }

    @Test
    fun `row 2 - rationale true before and false after shows blocked notice immediately`() {
        var now = 1_000L
        val tracker = MicPermissionTracker(clock = { now })
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = true))
        now += 1_200L
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = false)

        assertEquals(MicPermissionState.PermanentlyDenied, tracker.state)
        assertTrue("Notice must appear immediately from the 2nd denial result", tracker.blockedNoticeVisible)
        // Always still launches on HOLD (supports Settings -> Ask every time)
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false))
    }

    @Test
    fun `row 3 - fast auto-denial after restart with false-false shows blocked notice on first HOLD`() {
        var now = 10_000L
        val tracker = MicPermissionTracker(clock = { now })
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false))
        now += 90L // under 800 ms -> OS auto-denied without showing dialog
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = false)

        assertEquals(MicPermissionState.PermanentlyDenied, tracker.state)
        assertTrue(tracker.blockedNoticeVisible)
    }

    @Test
    fun `row 4 - slow false-false means dialog was dismissed and hides notice so next HOLD asks again`() {
        var now = 20_000L
        val tracker = MicPermissionTracker(clock = { now })
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false))
        now += 1_500L // user closed dialog without answering
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = false)

        assertEquals(MicPermissionState.NotAsked, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)
        assertTrue(tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false))
    }

    @Test
    fun `blocked notice clears after permission is granted via result or foreground`() {
        var now = 30_000L
        val tracker = MicPermissionTracker(clock = { now })
        tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false)
        now += 50L
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = false)
        assertTrue(tracker.blockedNoticeVisible)

        // Grant via runtime result (e.g. after switching Settings to Ask every time)
        tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false)
        now += 1_000L
        tracker.onPermissionResult(granted = true, shouldShowRationaleAfter = false)
        assertEquals(MicPermissionState.Granted, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)

        // Or grant in Settings and return to foreground
        tracker.onForeground(granted = false)
        tracker.onHoldWithoutPermission(shouldShowRationaleBefore = false)
        now += 50L
        tracker.onPermissionResult(granted = false, shouldShowRationaleAfter = false)
        assertTrue(tracker.blockedNoticeVisible)

        tracker.onForeground(granted = true)
        assertEquals(MicPermissionState.Granted, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)
    }
}
