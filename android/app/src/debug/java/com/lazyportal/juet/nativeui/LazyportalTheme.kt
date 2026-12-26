package com.lazyportal.juet.nativeui

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

@Immutable
data class SemanticColors(
    val success: Color,
    val successContainer: Color,
    val onSuccessContainer: Color,
    val warning: Color,
    val error: Color,
    val errorContainer: Color,
    val onErrorContainer: Color,
)

private val LightColors = lightColorScheme(
    primary = Color(0xFF4A4459),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFE6E0F0),
    onPrimaryContainer = Color(0xFF1A1626),
    secondary = Color(0xFF5F5D65),
    secondaryContainer = Color(0xFFE6E1E6),
    onSecondaryContainer = Color(0xFF1B1B1F),
    tertiary = Color(0xFF7A4F6D),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFE9E0EA),
    onTertiaryContainer = Color(0xFF1E1A22),
    background = Color(0xFFFCF8FD),
    onBackground = Color(0xFF1C1B1F),
    surface = Color(0xFFFCF8FD),
    onSurface = Color(0xFF1C1B1F),
    surfaceVariant = Color(0xFFECE6F0),
    onSurfaceVariant = Color(0xFF48454E),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF5F1F6),
    surfaceContainer = Color(0xFFEFEBF0),
    surfaceContainerHigh = Color(0xFFE9E5EA),
    surfaceContainerHighest = Color(0xFFE4E0E5),
    outline = Color(0xFF79747E),
    outlineVariant = Color(0xFFCAC4D0),
    error = Color(0xFFB3261E),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFF9DEDC),
    onErrorContainer = Color(0xFF410E0B),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFCFC3E0),
    onPrimary = Color(0xFF352E44),
    primaryContainer = Color(0xFF4A4459),
    onPrimaryContainer = Color(0xFFE6E0F0),
    secondary = Color(0xFFC9C5CE),
    secondaryContainer = Color(0xFF48454E),
    onSecondaryContainer = Color(0xFFE6E1E6),
    tertiary = Color(0xFFE8B9DA),
    onTertiary = Color(0xFF46263E),
    tertiaryContainer = Color(0xFF5C3B51),
    onTertiaryContainer = Color(0xFFF7D9EE),
    background = Color(0xFF141316),
    onBackground = Color(0xFFE6E1E6),
    surface = Color(0xFF141316),
    onSurface = Color(0xFFE6E1E6),
    surfaceVariant = Color(0xFF2B292E),
    onSurfaceVariant = Color(0xFFCAC4D0),
    surfaceContainerLowest = Color(0xFF0F0E11),
    surfaceContainerLow = Color(0xFF1C1B1F),
    surfaceContainer = Color(0xFF201F23),
    surfaceContainerHigh = Color(0xFF2B292E),
    surfaceContainerHighest = Color(0xFF363438),
    outline = Color(0xFF938F99),
    outlineVariant = Color(0xFF49454F),
    error = Color(0xFFF2B8B5),
    onError = Color(0xFF601410),
    errorContainer = Color(0xFF8C1D18),
    onErrorContainer = Color(0xFFF9DEDC),
)

private val LightSemantic = SemanticColors(
    success = Color(0xFF137333),
    successContainer = Color(0xFFE1F3E6),
    onSuccessContainer = Color(0xFF0B3D1C),
    warning = Color(0xFFB06000),
    error = Color(0xFFB3261E),
    errorContainer = Color(0xFFF9DEDC),
    onErrorContainer = Color(0xFF410E0B),
)

private val DarkSemantic = SemanticColors(
    success = Color(0xFF7DD99A),
    successContainer = Color(0xFF14391F),
    onSuccessContainer = Color(0xFFC5EBD0),
    warning = Color(0xFFFFB74D),
    error = Color(0xFFF2B8B5),
    errorContainer = Color(0xFF8C1D18),
    onErrorContainer = Color(0xFFF9DEDC),
)

val LocalSemanticColors = staticCompositionLocalOf { LightSemantic }

@Composable
fun LazyportalTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val scheme = when {
        dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
            if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        }
        darkTheme -> DarkColors
        else -> LightColors
    }
    val semantics = if (darkTheme) DarkSemantic else LightSemantic
    CompositionLocalProvider(LocalSemanticColors provides semantics) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
