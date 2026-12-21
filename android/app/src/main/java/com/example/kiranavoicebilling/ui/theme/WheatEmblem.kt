package com.example.kiranavoicebilling.ui.theme

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate

/**
 * Minimal, authentic wheat-stalk emblem drawn with Compose Canvas (no bitmap assets needed).
 * Used sparingly in the header, PinScreen, and empty bill state.
 */
@Composable
fun WheatStalkEmblem(
    modifier: Modifier = Modifier,
    color: Color = WheatGold,
    alpha: Float = 1f,
) {
    val tint = color.copy(alpha = alpha)
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val stroke = Stroke(width = (w * 0.065f).coerceAtLeast(1.5f), cap = StrokeCap.Round)

        // Gentle curved central stem
        val stem = Path().apply {
            moveTo(w * 0.5f, h * 0.96f)
            quadraticTo(w * 0.46f, h * 0.52f, w * 0.52f, h * 0.08f)
        }
        drawPath(stem, color = tint, style = stroke)

        // Helper to draw one plump wheat kernel angled off the stem
        fun kernel(cx: Float, cy: Float, angle: Float, kw: Float, kh: Float) {
            rotate(degrees = angle, pivot = Offset(cx, cy)) {
                val p = Path().apply {
                    moveTo(cx, cy - kh * 0.5f)
                    quadraticTo(cx + kw * 0.72f, cy, cx, cy + kh * 0.5f)
                    quadraticTo(cx - kw * 0.72f, cy, cx, cy - kh * 0.5f)
                    close()
                }
                drawPath(p, color = tint)
            }
        }

        // Top tip grain
        kernel(w * 0.52f, h * 0.14f, 4f, w * 0.13f, h * 0.14f)

        // Paired symmetrical wheat ears descending the stalk
        val rows = listOf(0.28f, 0.43f, 0.58f, 0.72f)
        rows.forEachIndexed { idx, ry ->
            val spread = w * (0.17f + idx * 0.015f)
            val kw = w * (0.14f - idx * 0.006f)
            val kh = h * (0.15f - idx * 0.006f)
            kernel(w * 0.5f - spread, h * ry, -34f, kw, kh)
            kernel(w * 0.5f + spread, h * ry, 34f, kw, kh)
        }
    }
}

/**
 * Very soft ambient flour-grain speckles painted behind the canvas background for subtle texture.
 */
@Composable
fun FlourGrainBackdrop(
    modifier: Modifier = Modifier,
    dotColor: Color = WheatGold,
) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val seeds = listOf(
            Triple(0.08f, 0.12f, 2.2f), Triple(0.91f, 0.09f, 1.8f),
            Triple(0.24f, 0.22f, 1.4f), Triple(0.76f, 0.18f, 2.5f),
            Triple(0.14f, 0.41f, 1.6f), Triple(0.84f, 0.36f, 1.9f),
            Triple(0.62f, 0.48f, 1.3f), Triple(0.35f, 0.56f, 2.0f),
            Triple(0.06f, 0.71f, 2.4f), Triple(0.93f, 0.68f, 1.7f),
            Triple(0.21f, 0.85f, 1.8f), Triple(0.79f, 0.83f, 2.1f),
        )
        seeds.forEach { (fx, fy, r) ->
            drawCircle(
                color = dotColor.copy(alpha = 0.09f),
                radius = r * density,
                center = Offset(w * fx, h * fy),
            )
        }
    }
}
