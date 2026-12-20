package com.andysagent.ragent.core.designsystem

import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp

/** Width of a standalone action. Paired actions and list controls own their row geometry. */
enum class AgentoActionWidth { Primary, Short }

/**
 * Center the interactive surface in its available row. Fractions refer to the
 * app window, so a form or card's insets never apply the percentage twice.
 * Use before the background, clip and input modifiers of a custom control.
 * Short actions wrap their label including the control's own horizontal padding.
 */
fun Modifier.agentoActionWidth(width: AgentoActionWidth = AgentoActionWidth.Primary): Modifier = composed {
    val windowWidth = LocalConfiguration.current.screenWidthDp.dp
    val preferred = minOf(windowWidth * .625f, 288.dp)
    this.layout { measurable, constraints ->
        val available = if (constraints.hasBoundedWidth) constraints.maxWidth
            else maxOf(constraints.minWidth, windowWidth.roundToPx())
        val target = minOf(available, preferred.roundToPx().takeIf { it > 0 } ?: available)
        val minimumHeight = 50.dp.roundToPx().coerceIn(constraints.minHeight, constraints.maxHeight)
        val button = measurable.measure(constraints.copy(
            minWidth = if (width == AgentoActionWidth.Short) 0 else target,
            maxWidth = target,
            minHeight = minimumHeight,
        ))
        val row = if (constraints.hasBoundedWidth) available else maxOf(constraints.minWidth, button.width)
        layout(row, button.height) { button.placeRelative((row - button.width) / 2, 0) }
    }
}
