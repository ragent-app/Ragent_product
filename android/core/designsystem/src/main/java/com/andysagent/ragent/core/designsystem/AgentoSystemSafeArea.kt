package com.andysagent.ragent.core.designsystem

import android.os.Build
import android.view.WindowManager.LayoutParams
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.window.DialogWindowProvider
import kotlin.math.roundToInt

private val LocalSystemBarsReserved = staticCompositionLocalOf { false }

/** Origin of full-page backdrop recordings inside the protected app viewport. */
val LocalAgentoPageBackdropOrigin = compositionLocalOf { IntOffset.Zero }

@Immutable
data class HorizonEdgeAuraSpec(
    val ownerKey: String,
    val phase: AgentoAuraPhase,
    val heightFraction: Float = 0.17f,
    val renderInEdgeStrip: Boolean = true,
)

@Stable
class HorizonEdgeAuraController {
    private val registrations = mutableStateMapOf<String, HorizonEdgeAuraSpec>()

    val activeSpec: HorizonEdgeAuraSpec?
        get() = registrations["chat"] ?: registrations["home"]

    fun register(spec: HorizonEdgeAuraSpec) {
        registrations[spec.ownerKey] = spec
    }

    fun clear(ownerKey: String) {
        registrations.remove(ownerKey)
    }
}

val LocalHorizonEdgeAuraController = compositionLocalOf<HorizonEdgeAuraController?> { null }
val LocalSystemBottomInsetPx = compositionLocalOf { 0f }

/** Raw padding reads do not observe Compose inset consumption. Use this for page geometry. */
@Composable
fun remainingAppSystemBars(): WindowInsets =
    if (LocalSystemBarsReserved.current) WindowInsets(0, 0, 0, 0) else WindowInsets.systemBars

/** Give Compose the full dialog viewport, including the status and navigation bars. */
@Composable
fun AgentoEdgeToEdgeDialogWindow() {
    // Full-screen Compose dialogs measure to the display even when Android fits
    // their floating window between the bars. Let this layout own both insets.
    val hostView = LocalView.current
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        SideEffect {
            val dialogWindow = (hostView.parent as? DialogWindowProvider)?.window ?: return@SideEffect
            val attributes = dialogWindow.attributes
            // A floating window can still be shifted down by the camera cutout
            // after fitInsetsTypes is cleared, clipping its bottom by the same amount.
            val cutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            else LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            if (attributes.layoutInDisplayCutoutMode != cutoutMode ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && attributes.fitInsetsTypes != 0)) {
                attributes.layoutInDisplayCutoutMode = cutoutMode
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) attributes.fitInsetsTypes = 0
                dialogWindow.attributes = attributes
            }
        }
    }
}

/** Only the theme canvas and opted-in horizon aura extend behind system bars; foreground and hit targets stay inside. */
@Composable
fun AgentoSystemSafeArea(content: @Composable () -> Unit) {
    AgentoEdgeToEdgeDialogWindow()
    var origin by remember { mutableStateOf(IntOffset.Zero) }
    var safeViewportHeightPx by remember { mutableFloatStateOf(0f) }
    val controller = remember { HorizonEdgeAuraController() }
    val colors = LocalRagentColors.current
    val density = LocalDensity.current
    val safeInsets = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    val bottomInsetPx = safeInsets.getBottom(density).toFloat()
    val activeSpec = controller.activeSpec
    val canvas = if (activeSpec != null) colors.paper else colors.canvas

    // Paint only reserved bands: a separate Dialog must keep its interior transparent.
    Box(Modifier.fillMaxSize().drawBehind {
        val top = safeInsets.getTop(this).toFloat().coerceAtMost(size.height)
        val bottom = safeInsets.getBottom(this).toFloat().coerceAtMost(size.height)
        val left = safeInsets.getLeft(this, layoutDirection).toFloat().coerceAtMost(size.width)
        val right = safeInsets.getRight(this, layoutDirection).toFloat().coerceAtMost(size.width)
        drawRect(canvas, size = Size(size.width, top))
        drawRect(canvas, topLeft = Offset(0f, size.height - bottom), size = Size(size.width, bottom))
        drawRect(canvas, size = Size(left, size.height))
        drawRect(canvas, topLeft = Offset(size.width - right, 0f), size = Size(right, size.height))
    }) {
        if (activeSpec != null && activeSpec.renderInEdgeStrip && bottomInsetPx > 0.5f && safeViewportHeightPx > 0f) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(with(density) { bottomInsetPx.toDp() })
                    .clipToBounds(),
            ) {
                StaticHorizonAura(
                    spec = activeSpec,
                    viewportHeightPx = safeViewportHeightPx + bottomInsetPx,
                )
            }
        }
        // Leave IME to descendants: imePadding subtracts the navigation inset consumed here.
        Box(Modifier.fillMaxSize()
            .windowInsetsPadding(safeInsets)) {
            Box(Modifier.fillMaxSize().clipToBounds()
                .testTag("app-system-safe-content")
                .onSizeChanged { safeViewportHeightPx = it.height.toFloat() }
                .onGloballyPositioned {
                    val position = it.positionInRoot()
                    origin = IntOffset(position.x.roundToInt(), position.y.roundToInt())
                }) {
                CompositionLocalProvider(
                    LocalSystemBarsReserved provides true,
                    LocalAgentoPageBackdropOrigin provides origin,
                    LocalHorizonEdgeAuraController provides controller,
                    LocalSystemBottomInsetPx provides bottomInsetPx,
                    content = content,
                )
            }
        }
    }
}
