package com.example.kiranavoicebilling

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import com.example.kiranavoicebilling.ui.TalkButton
import com.example.kiranavoicebilling.ui.theme.KiranaVoiceBillingTheme
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** The button must follow the FIRST finger only and report press / release / cancel exactly once. */
class TalkButtonGestureTest {
    @get:Rule
    val rule = createComposeRule()

    private val events = mutableListOf<String>()
    private var accept = true

    @Before
    fun setUp() {
        events.clear()
        accept = true
        rule.setContent {
            KiranaVoiceBillingTheme {
                TalkButton(
                    holding = false,
                    waiting = false,
                    onPress = { id -> events += "press:$id"; accept },
                    onRelease = { id -> events += "release:$id" },
                    onPointerCancel = { id -> events += "cancel:$id" },
                )
            }
        }
    }

    private val center = Offset(50f, 50f)

    @Test
    fun holdThenRelease() {
        rule.onNodeWithTag("talk_button").performTouchInput {
            down(0, center)
            advanceEventTime(600)
            up(0)
        }
        assertEquals(listOf("press:0", "release:0"), events.map { it.replace(Regex(":[0-9]+"), ":0") })
    }

    @Test
    fun secondFingerIsIgnored() {
        val button = rule.onNodeWithTag("talk_button")
        button.performTouchInput {
            down(0, center)
            advanceEventTime(100)
            down(1, center + Offset(5f, 5f))
        }
        rule.waitForIdle()
        button.performTouchInput {
            advanceEventTime(100)
            up(1)
            advanceEventTime(400)
        }
        rule.waitForIdle()
        assertEquals(1, events.count { it.startsWith("press") })
        assertEquals("lifting the second finger must not end the turn", 0, events.count { it.startsWith("release") })
        button.performTouchInput { up(0) }
        rule.waitForIdle()
        assertEquals(1, events.count { it.startsWith("press") })
        assertEquals(1, events.count { it.startsWith("release") })
        assertEquals(0, events.count { it.startsWith("cancel") })
    }

    @Test
    fun refusedPressReportsNothingElse() {
        accept = false
        rule.onNodeWithTag("talk_button").performTouchInput {
            down(0, center)
            advanceEventTime(300)
            up(0)
        }
        assertEquals(1, events.size)
        assertEquals(true, events.single().startsWith("press"))
    }

    /** Compose delivers ACTION_CANCEL as a lift, so the contract is: exactly one terminal event, never a hang. */
    @Test
    fun systemCancelEndsTheGestureExactlyOnce() {
        rule.onNodeWithTag("talk_button").performTouchInput {
            down(0, center)
            advanceEventTime(200)
            cancel()
        }
        rule.waitForIdle()
        assertEquals(1, events.count { it.startsWith("press") })
        assertEquals(1, events.count { it.startsWith("release") || it.startsWith("cancel") })
    }
}
