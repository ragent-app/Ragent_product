package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Constraints
import kotlin.math.roundToInt
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp

// Original 390 × 284 SVG, rasterized losslessly with a 96-unit transparent
// gutter for its existing CSS drop shadow. Only the SVG bounds take layout space.
@Composable
fun AgentoDevicePairArtwork(compact: Boolean, description: String, modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(R.drawable.agento_welcome_devices),
        contentDescription = description,
        modifier = modifier.widthIn(max = if (compact) 244.dp else 362.dp)
            .fillMaxWidth().aspectRatio(390f / 284f).layout { measurable, bounds ->
                val width = bounds.maxWidth
                val height = bounds.maxHeight
                val bleed = (width * 96f / 390f).roundToInt()
                val image = measurable.measure(Constraints.fixed(width + 2 * bleed, height + 2 * bleed))
                layout(width, height) { image.place(-bleed, -bleed) }
            },
    )
}

// The installation artwork uses the exact SVG paths and stops in installArt().
private val faceStops = listOf(Color(0xFFFBFCFF), Color(0xFFEFF3FF), Color(0xFFC3D2F7))
private val sideStops = listOf(Color(0xFFCDDCFF), Color(0xFF97ADE0), Color(0xFFA2B9F3))
private val boxStops = listOf(Color(0xFF789AFF), Color(0xFF4564DF), Color(0xFF4354BE))
private val litStops = listOf(Color(0xFFECF8FF), Color(0xFFB6DCFF), Color(0xFF6E8AF2))
private val flapStops = listOf(Color(0xFFF7FBFF), Color(0xFFD4E4FF), Color(0xFFABC1FC))

private fun path(data: String): Path = PathParser().parsePathString(data).toPath()

// SVG defaults to objectBoundingBox. Project the diagonal onto the gradient's
// true normal after scaling, so a wide wave has the same colors as in the SVG.
private fun diagonal(stops: List<Color>, bounds: Rect): Brush {
    val dx = 1f / bounds.width
    val dy = 1f / bounds.height
    val length = 2f / (dx * dx + dy * dy)
    return Brush.linearGradient(stops, bounds.topLeft, bounds.topLeft + Offset(dx * length, dy * length))
}

private class Layer(data: String, stops: List<Color>, val alpha: Float = 1f) {
    val outline = path(data)
    val fill: Brush

    init {
        // Control-point bounds would distort the gradient on the curved paths.
        val points = outline.asAndroidPath().approximate(.08f)
        var left = points[1]
        var right = left
        var top = points[2]
        var bottom = top
        for (index in 3 until points.size step 3) {
            left = minOf(left, points[index + 1])
            right = maxOf(right, points[index + 1])
            top = minOf(top, points[index + 2])
            bottom = maxOf(bottom, points[index + 2])
        }
        fill = diagonal(stops, Rect(left, top, right, bottom))
    }
}

private fun DrawScope.paint(layer: Layer) = drawPath(layer.outline, layer.fill, layer.alpha)

// Render the SVG ground plane once on a software canvas. This also works on
// devices whose hardware canvas ignores BlurMaskFilter for path geometry.
private val boxFootprintShadow by lazy {
    val bitmap = android.graphics.Bitmap.createBitmap(220 * 3, 100 * 3, android.graphics.Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bitmap)
    canvas.scale(3f, 3f)
    canvas.translate(-40f, -120f)
    val base = path("M65 172 146 139 226 170 151 203Z").asAndroidPath()
    fun layer(x: Float, y: Float, sigma: Float, tint: Int) {
        val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
            color = tint
            maskFilter = android.graphics.BlurMaskFilter((sigma - .5f) * 1.732f, android.graphics.BlurMaskFilter.Blur.NORMAL)
        }
        canvas.save()
        canvas.translate(x, y)
        canvas.drawPath(base, paint)
        canvas.restore()
    }
    layer(4f, 4f, 7f, 0x2B253B71)
    layer(.6f, 1.6f, 1.4f, 0x30192850)
    bitmap.asImageBitmap()
}


private val boxPanels = listOf(
    Layer("M65 81 145 56 111 31 32 54Z", litStops) to Color(0xFFB8C8EF),
    Layer("M226 81 145 56 179 31 255 55Z", flapStops) to Color(0xFFC6D6FF),
    Layer("M65 81 151 107 151 203 65 172Z", faceStops) to Color(0xFFBECDEF),
    Layer("M151 107 226 81 226 170 151 203Z", sideStops) to Color(0xFFA0B6EB),
    Layer("M151 107 65 81 39 111 126 141Z", flapStops) to Color(0xFFBFD2FE),
    Layer("M151 107 226 81 253 109 177 139Z", faceStops) to Color(0xFFD3DDF7),
)
private val opening = Layer("M65 81 145 56 226 81 151 114Z", boxStops)
private val inner = path("M145 56V113L64 81Z")
private val seams = path("M151 107 65 81M151 107 226 81M151 107v95")
private val arrowShadow = path("M143 15v62m-22-21 22 22 22-22")
private val arrow = Layer("M143 13v62m-22-21 22 22 22-22", boxStops)
private val boxMark = path("M91.71 142.17L109.49 148.05V156.95L105.07 155.49V151.03L96.17 148.09V165.87L91.71 164.39Z")
private val boxDot = path("M110.36 142.99L114.84 144.48V148.95L110.36 147.47Z")

@Composable
fun AgentoInstallArtwork(modifier: Modifier = Modifier) {
    Canvas(modifier.widthIn(max = 238.dp).fillMaxWidth().aspectRatio(290f / 218f)) {
        scale(size.width / 290f, size.height / 218f, Offset.Zero) {
            drawImage(boxFootprintShadow, dstOffset = IntOffset(40, 120), dstSize = IntSize(220, 100))
            paint(opening)
            drawPath(inner, Color(0xFF3A50BF))
            boxPanels.forEach { (layer, color) ->
                paint(layer)
                drawPath(layer.outline, color, style = Stroke(.8f))
            }
            drawPath(seams, Color.White, style = Stroke(1.2f))
            drawPath(boxMark, Color(0xFF304786))
            drawPath(boxDot, Color(0xFF7998FF))
            drawPath(arrowShadow, Color(0xFF2238A4), style = Stroke(15.5f, cap = StrokeCap.Round, join = StrokeJoin.Round))
            drawPath(arrow.outline, arrow.fill, style = Stroke(15f, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}
