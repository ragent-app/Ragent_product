package com.andysagent.ragent.core.designsystem

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

// Same capsule distance field as the web tray. Only the last 10dp of the
// lens bends incoming light. The center does not magnify stationary glyphs.
private const val DockLensShader = """
    uniform shader pixels;
    uniform float4 lens;
    uniform float2 optics;
    half4 main(float2 pos) {
        float2 p = pos - lens.xy;
        p.x -= clamp(p.x, -lens.z, lens.z);
        float distanceToAxis = length(p);
        float edge = lens.w - distanceToAxis;
        if (edge < 0.0 || edge > optics.x) return pixels.eval(pos);
        float bend = (1.0 - smoothstep(0.0, optics.x, edge)) * optics.y;
        return pixels.eval(pos - p * (bend / max(distanceToAxis, 0.001)));
    }
"""

/** The glyph layer and sampled page use the same physical lens geometry. */
@Composable
fun Modifier.agentoDockRefraction(
    slot: () -> Float,
    lift: () -> Float,
    glyphs: Boolean,
): Modifier {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        LocalMotionPolicy.current.preference != MotionPreference.Full
    ) return this
    return refractDockLayer(slot, lift, glyphs)
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
@Composable
private fun Modifier.refractDockLayer(
    slot: () -> Float,
    lift: () -> Float,
    glyphs: Boolean,
): Modifier {
    val shader = remember { runCatching { RuntimeShader(DockLensShader) }.getOrNull() } ?: return this
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    return graphicsLayer {
        val inset = 4.dp.toPx()
        val pitch = (size.width - inset * 2f) / 3f
        val rise = lift().coerceIn(0f, 1f) * inset * .42f
        val radius = size.height * .5f - inset + rise
        val x = slot().coerceIn(0f, 2f)
        if (radius > 0f && pitch > 0f) {
            shader.setFloatUniform("lens", inset + ((if (rtl) 2f - x else x) + .5f) * pitch,
                size.height * .5f, (pitch * .5f + rise - radius).coerceAtLeast(0f), radius)
            // Web displacement textures encode a signed half-amplitude.
            shader.setFloatUniform("optics", 10.dp.toPx(), (if (glyphs) 2.dp else 4.dp).toPx())
            renderEffect = RenderEffect.createRuntimeShaderEffect(shader, "pixels").asComposeRenderEffect()
        } else renderEffect = null
    }
}

/**
 * Frost only the captured page. Overscan lets the blur sample real neighbours
 * beyond the rounded clip. Older devices use the same untextured base color.
 */
@Composable
fun AgentoNavigationGlass(
    backdropLayer: GraphicsLayer?,
    backdropOffset: () -> IntOffset,
    home: Boolean,
    slot: () -> Float,
    lift: () -> Float,
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit,
) {
    val colors = LocalRagentColors.current
    val revision = LocalAgentoBackdropRevision.current
    val density = LocalDensity.current
    val glass = if (home) colors.paper else colors.navigationSurface
    val sample = backdropLayer != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
    Box(modifier.clip(AgentoShapes.PillShape)) {
        if (sample && backdropLayer != null) {
            val blur = remember(density) {
                val radius = with(density) { 15.dp.toPx() }
                BlurEffect(radius, radius, TileMode.Clamp)
            }
            Box(
                Modifier.matchParentSize()
                    .agentoDockRefraction(slot, lift, glyphs = false)
                    .layout { measurable, constraints ->
                        val margin = 30.dp.roundToPx()
                        val child = measurable.measure(Constraints.fixed(
                            constraints.maxWidth + 2 * margin, constraints.maxHeight + 2 * margin,
                        ))
                        layout(constraints.maxWidth, constraints.maxHeight) { child.place(-margin, -margin) }
                    }
                    .graphicsLayer { renderEffect = blur }
                    .drawBehind {
                        drawRect(if (home) colors.paper else colors.canvas)
                        if (revision.value >= 0) {
                            val offset = backdropOffset()
                            val margin = 30.dp.roundToPx().toFloat()
                            translate(offset.x + margin, offset.y + margin) { drawLayer(backdropLayer) }
                        }
                    },
            )
        }
        Box(Modifier.matchParentSize().background(when {
            !sample -> if (home) colors.paper else colors.quietSurface
            home -> glass.copy(alpha = .68f)
            else -> glass
        }))
        content()
    }
}
