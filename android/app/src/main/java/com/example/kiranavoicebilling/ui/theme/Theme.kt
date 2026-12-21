package com.example.kiranavoicebilling.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

private val WheatLightColorScheme = lightColorScheme(
    primary = WheatGoldDark,
    onPrimary = Color.White,
    primaryContainer = HarvestGlow,
    onPrimaryContainer = HarvestInk,
    secondary = GrainAmber,
    onSecondary = Color.White,
    secondaryContainer = SemolinaTint,
    onSecondaryContainer = RoastedGrain,
    tertiary = WheatGold,
    onTertiary = Color.White,
    tertiaryContainer = SaffronTint,
    onTertiaryContainer = HarvestInk,
    background = FlourIvory,
    onBackground = RoastedGrain,
    surface = ChaffCream,
    onSurface = RoastedGrain,
    surfaceVariant = SemolinaTint,
    onSurfaceVariant = MilledBran,
    outline = BranBorder,
    outlineVariant = BranBorder,
    error = ClayRed,
    onError = Color.White,
)

private val WheatDarkColorScheme = darkColorScheme(
    primary = DarkWheatPrimary,
    onPrimary = DarkHuskBg,
    primaryContainer = DarkWheatContainer,
    onPrimaryContainer = DarkFlourInk,
    secondary = WheatGold,
    onSecondary = DarkHuskBg,
    secondaryContainer = DarkHuskVariant,
    onSecondaryContainer = DarkFlourInk,
    tertiary = DarkWheatPrimary,
    onTertiary = DarkHuskBg,
    tertiaryContainer = DarkWheatContainer,
    onTertiaryContainer = DarkFlourInk,
    background = DarkHuskBg,
    onBackground = DarkFlourInk,
    surface = DarkHuskSurface,
    onSurface = DarkFlourInk,
    surfaceVariant = DarkHuskVariant,
    onSurfaceVariant = DarkBranMuted,
    outline = DarkBranBorder,
    outlineVariant = DarkBranBorder,
    error = Color(0xFFE07A6E),
    onError = DarkHuskBg,
)

val WheatShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(18.dp),
    extraLarge = RoundedCornerShape(24.dp),
)

/**
 * Custom Wheat Grain / Chakki-Fresh Atta theme. Dynamic wallpaper colors are disabled by default
 * so the warm flour-and-grain identity stays authentic on Android 12+ devices.
 */
@Composable
fun KiranaVoiceBillingTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colorScheme = if (darkTheme) WheatDarkColorScheme else WheatLightColorScheme

    MaterialTheme(
        colorScheme = colorScheme,
        typography = WheatTypography,
        shapes = WheatShapes,
        content = content,
    )
}
