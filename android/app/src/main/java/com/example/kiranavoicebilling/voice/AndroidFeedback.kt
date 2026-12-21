package com.example.kiranavoicebilling.voice

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.example.kiranavoicebilling.core.audio.Earcon
import com.example.kiranavoicebilling.core.audio.Earcons

/** 15 ms haptic on press and the synthesized earcons (plan section 2.4). */
class AndroidFeedback(context: Context) : Feedback {
    private val vibrator: Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    private val earcons = Earcons()

    override fun haptic() {
        vibrator?.vibrate(VibrationEffect.createOneShot(HAPTIC_MS, VibrationEffect.DEFAULT_AMPLITUDE))
    }

    override fun earcon(earcon: Earcon) = earcons.play(earcon)

    private companion object {
        const val HAPTIC_MS = 15L
    }
}
