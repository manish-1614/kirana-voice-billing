package com.example.kiranavoicebilling

import com.example.kiranavoicebilling.voice.MicPermissionState
import com.example.kiranavoicebilling.voice.MicPermissionTracker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MicPermissionTrackerTest {
    @Test
    fun `denying twice transitions to PermanentlyDenied and shows persistent notice on HOLD`() {
        val tracker = MicPermissionTracker()
        tracker.onForeground(granted = false)
        assertEquals(MicPermissionState.NotAsked, tracker.state)

        // First HOLD press: launch permission prompt -> user clicks Don't allow (rationale=true)
        assertTrue(tracker.onHoldWithoutPermission())
        tracker.onPermissionResult(granted = false, shouldShowRationale = true)
        assertEquals(MicPermissionState.Denied, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)

        // Second HOLD press: launch permission prompt -> user clicks Don't allow (rationale=false)
        assertTrue(tracker.onHoldWithoutPermission())
        tracker.onPermissionResult(granted = false, shouldShowRationale = false)
        assertEquals(MicPermissionState.PermanentlyDenied, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)

        // Third HOLD press: must NOT launch prompt; must show persistent blocked notice
        assertFalse(tracker.onHoldWithoutPermission())
        assertTrue(tracker.blockedNoticeVisible)

        // Returning from Settings without granting keeps PermanentlyDenied and notice
        tracker.onForeground(granted = false)
        assertEquals(MicPermissionState.PermanentlyDenied, tracker.state)
        assertTrue(tracker.blockedNoticeVisible)

        // Returning from Settings after granting clears blocked notice
        tracker.onForeground(granted = true)
        assertEquals(MicPermissionState.Granted, tracker.state)
        assertFalse(tracker.blockedNoticeVisible)
    }
}
