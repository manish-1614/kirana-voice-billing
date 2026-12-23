package com.example.kiranavoicebilling.voice

enum class MicPermissionState { Granted, NotAsked, Denied, PermanentlyDenied }

/**
 * Tracks RECORD_AUDIO permission status across foreground checks, ActivityResult denials,
 * and HOLD presses when Android will no longer show the runtime prompt.
 */
class MicPermissionTracker {
    var state: MicPermissionState = MicPermissionState.NotAsked
        private set

    var blockedNoticeVisible: Boolean = false
        private set

    fun onForeground(granted: Boolean) {
        if (granted) {
            state = MicPermissionState.Granted
            blockedNoticeVisible = false
        } else if (state == MicPermissionState.Granted) {
            state = MicPermissionState.NotAsked
        }
    }

    fun onPermissionResult(granted: Boolean, shouldShowRationale: Boolean) {
        if (granted) {
            state = MicPermissionState.Granted
            blockedNoticeVisible = false
        } else {
            state = if (shouldShowRationale) {
                MicPermissionState.Denied
            } else {
                MicPermissionState.PermanentlyDenied
            }
        }
    }

    /**
     * Called when HOLD is pressed without mic permission.
     * Returns `true` if the runtime permission dialog should be launched,
     * or `false` if permission is permanently denied and the persistent blocked notice should be shown.
     */
    fun onHoldWithoutPermission(): Boolean {
        return if (state == MicPermissionState.PermanentlyDenied) {
            blockedNoticeVisible = true
            false
        } else {
            true
        }
    }
}
