package com.andysagent.ragent.core.designsystem

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.*

@Composable
private fun smoothedLevel(level: Float): State<Float> {
    val policy = motionPolicy()
    return animateFloatAsState(
        targetValue = level.coerceIn(0f, 1f),
        animationSpec = tween(policy.duration(if (level > .28f) 65 else 190)),
        label = "voice envelope",
    )
}

/** Draw both sides of the ribbon in a single even-odd path. Every layer
 * uses the same moving control points so its highlights cannot drift off the edge. */
@Composable
fun AssistantRing(
    voice: Boolean, level: Float, modifier: Modifier = Modifier, activity: Float = 0f,
    docked: Boolean = false,
) {
    val dark = LocalRagentColors.current.paper.red < .5f
    val policy = motionPolicy()
    val motion = policy.preference == MotionPreference.Full
    val phase = if (motion) rememberInfiniteTransition(label = "assistant").animateFloat(
        initialValue = 0f, targetValue = (2 * PI).toFloat(),
        animationSpec = infiniteRepeatable(tween(11200, easing = LinearEasing)),
        label = "silk",
    ) else remember { mutableFloatStateOf(0f) }
    val diameter by animateDpAsState(if (voice && !docked) 152.dp else 68.dp,
        tween(if (motion) AgentoMotion.Navigation else 0), label = "assistant stage")
    val energy = animateFloatAsState(if (motion && (!voice || docked)) activity else 0f,
        tween(320), label = "assistant presence")
    val envelope = smoothedLevel(level)
    val base = remember(dark) {
        Brush.linearGradient(
            if (dark) listOf(Color(0xffdae1e9), Color(0xff63748b), Color(0xffd5dde8))
            else listOf(Color(0xff8095bf), Color(0xff4d659c), Color(0xff394e80), Color(0xff6283bc),
                Color(0xffb5c8e4), Color(0xff8ea8d2), Color(0xff5874aa), Color(0xff3a5388)),
            start = Offset(19f, 13f), end = Offset(72f, 88f))
    }
    val crown = remember {
        Brush.radialGradient(listOf(Color(0xff2e416c), Color(0xff3d5687), Color(0xff5b76ae),
            Color(0xff8cabe0), Color(0xffb5c9e6)), center = Offset(47f,55f), radius = 57f)
    }
    val face = remember { Brush.linearGradient(
        listOf(Color(0xff6283bc), Color(0xffb5c8e4), Color(0xff5874aa)),
        start = Offset(15f,46f), end = Offset(81f,87f)) }
    Canvas(modifier.size(diameter)) {
        val t = phase.value
        val volume = if (motion && voice) envelope.value else 0f
        // Reuse the ribbon clock. Changing state never restarts its phase.
        val breath = sin(3f * t) * (.009f + .022f * energy.value)
        val k = sin(t) * .84f + sin(4f * t) * .18f * energy.value
        val unit = size.minDimension / 100f
        if (voice && !docked) drawCircle(Brush.radialGradient(listOf(
            Color(0xff7f9ecb).copy(alpha = .15f + .1f * envelope.value), Color.Transparent),
            radius = size.width * .88f), radius = size.width * .88f)
        rotate(10f * sin(t) + 8f * volume * cos(t*3), center) {
            scale(unit * (1f + breath + .13f * volume), pivot = center) {
                fun p(x: Float, y: Float): Offset {
                    val u = (x - 50) / 46f
                    val v = (y - 50) / 46f
                    val ripple = volume * (.06f * sin(atan2(v, u) * 3 + t * 5) -
                        .09f * (1f - hypot(u, v)).coerceIn(0f, 1f))
                    return Offset(x + k * (3.4f*(v*v-u*u)+1.7f*v) + 46*u*ripple,
                        y + k * (4.8f*u*v+1.4f*u) + 46*v*ripple)
                }
                fun Path.start(x: Int, y: Int) {
                    val a = p(x.toFloat(), y.toFloat()); moveTo(a.x, a.y)
                }
                fun Path.curve(x: Int, y: Int, cx: Int, cy: Int, ex: Int, ey: Int) {
                    val a = p(x.toFloat(), y.toFloat())
                    val b = p(cx.toFloat(), cy.toFloat())
                    val c = p(ex.toFloat(), ey.toFloat())
                    cubicTo(a.x,a.y,b.x,b.y,c.x,c.y)
                }
                val ring = Path().apply {
                    fillType = PathFillType.EvenOdd
                    start(47,5); curve(65,3,79,21,88,39); curve(99,61,83,78,61,88)
                    curve(39,98,12,83,9,60); curve(6,39,27,8,47,5); close()
                    start(41,24); curve(20,33,18,53,30,66); curve(41,79,63,79,74,60)
                    curve(85,39,62,15,41,24); close()
                }
                val top = Path().apply {
                    start(0,0); lineTo(47f,0f); curve(68,0,86,32,74,60)
                    curve(81,37,60,17,41,24); curve(28,26,14,39,8,57); lineTo(0f,57f); close()
                }
                val front = Path().apply {
                    start(8,54); curve(11,42,24,29,41,24); curve(20,33,18,53,30,66)
                    curve(44,83,79,87,94,59); lineTo(100f,100f); lineTo(0f,100f); close()
                }
                withTransform({ translate(center.x - 50f, center.y - 50f) }) {
                    drawPath(ring, base)
                    clipPath(ring) {
                        drawPath(top, if (dark) base else crown, alpha = if (dark) .7f else 1f)
                        drawPath(front, if (dark) base else face, alpha = if (dark) .65f else .86f)
                    }
                }
            }
        }
    }
}

@Composable
fun AssistantWave(level: Float, modifier: Modifier) {
    val envelope = smoothedLevel(level)
    val color = LocalRagentColors.current.accentPrimary
    val policy = motionPolicy()
    val history = remember { FloatArray(7) }
    var sample by remember { mutableIntStateOf(0) }
    LaunchedEffect(level) {
        history.copyInto(history, 1, 0, history.lastIndex)
        history[0] = level.coerceIn(0f, 1f)
        sample++
    }
    Canvas(modifier.height(36.dp).widthIn(max = 92.dp)) {
        val w = min(size.width / 23, 3.dp.toPx())
        repeat(13) { i ->
            val distance = abs(i-6)
            val energy = .64f * envelope.value + .36f * history[distance]
            val h = w + size.height * energy * (.84f - distance*.07f) *
                (if (policy.preference == MotionPreference.Full) .87f+.13f*sin(i*2f+sample*.9f) else 1f)
            drawRoundRect(color.copy(alpha = .4f + energy*.6f),
                Offset(center.x + (i-6)*2*w - w/2, center.y - h/2),
                Size(w, h), CornerRadius(w))
        }
    }
}

@Composable
private fun AssistantAction(
    glyph: AgentoWebGlyph, label: String, enabled: Boolean = true,
    filled: Boolean = false, onClick: () -> Unit,
) {
    val colors = LocalRagentColors.current
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(
        onClickLabel = label, role = Role.Button, enabled = enabled, onClick = onClick,
    ), contentAlignment = Alignment.Center) {
        Box(Modifier.size(36.dp).background(
            if (filled) colors.primaryContent else Color.Transparent, CircleShape
        ), contentAlignment = Alignment.Center) {
            AgentoWebIcon(glyph, label, Modifier.size(21.dp), when {
                !enabled -> colors.tertiaryContent
                filled -> colors.paper
                else -> colors.primaryContent
            })
        }
    }
}

@Immutable
data class AssistantInputLabels(
    val ask: String, val send: String, val speak: String, val pause: String,
    val restart: String, val keyboard: String, val close: String,
    val expand: String, val collapse: String,
)

@Composable
fun AssistantComposer(
    text: String, onChange: (String) -> Unit, onSend: () -> Unit, onFocus: (Boolean) -> Unit,
    voice: Boolean, listening: Boolean, busy: Boolean, voiceFeedback: @Composable () -> Unit,
    onVoice: () -> Unit, onPause: () -> Unit, onClose: () -> Unit,
    expanded: Boolean, onExpand: (Boolean) -> Unit, labels: AssistantInputLabels, modifier: Modifier = Modifier,
    onInputPosition: (Offset) -> Unit = {},
    canSend: Boolean = !busy,
    hasAttachments: Boolean = false,
    attachmentAction: (@Composable () -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val focus = remember { FocusRequester() }
    val policy = motionPolicy()
    var focusText by remember { mutableStateOf(false) }
    val duration = policy.duration(RagentMotion.Disclosure)
    val style = MaterialTheme.typography.bodyLarge.copy(
        fontSize = 16.sp, lineHeight = 24.sp, color = colors.primaryContent,
    )
    val measurer = rememberTextMeasurer()
    BoxWithConstraints(modifier.widthIn(max = 760.dp).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
        val narrow = maxWidth * .8f
        val narrowTextPx = with(LocalDensity.current) {
            (narrow - if (attachmentAction == null) 74.dp else 106.dp).roundToPx().coerceAtLeast(1)
        }
        val needsWidth = voice || expanded || remember(text, style, narrowTextPx) {
            text.contains('\n') || measurer.measure(AnnotatedString(text), style, maxLines = 2,
                constraints = Constraints(maxWidth = narrowTextPx)).lineCount > 1
        }
        val wide = maxWidth - 28.dp
        val width by animateDpAsState(when {
            expanded -> maxWidth
            needsWidth -> wide
            else -> narrow
        }, tween(duration), label = "composer width")
        val grow = expanded || (needsWidth && width >= wide - 1.dp)
        val fill = if (expanded) colors.paper else if (colors.paper.red < .5f) Color(0xff1c1d20) else Color(0xfff4f4f6)
        val radius = if (grow && !voice) 22.dp else 27.dp
        AnimatedContent(
            targetState = voice,
            modifier = Modifier.width(width).background(fill, RoundedCornerShape(radius))
                .animateContentSize(tween(duration)),
            transitionSpec = { fadeIn(tween(duration)) togetherWith fadeOut(tween(duration)) },
            label = "assistant input",
        ) { showVoice ->
            if (showVoice) {
                Row(Modifier.fillMaxWidth().heightIn(min = 54.dp).padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    AssistantAction(AgentoWebGlyph.Keyboard, labels.keyboard) { focusText = true; onClose() }
                    Box(Modifier.weight(1f).height(54.dp), contentAlignment = Alignment.Center) { voiceFeedback() }
                    AssistantAction(if (listening) AgentoWebGlyph.Pause else AgentoWebGlyph.Microphone,
                        if (listening) labels.pause else labels.restart, enabled = !busy,
                        onClick = if (listening) onPause else onVoice)
                    AssistantAction(AgentoWebGlyph.Close, labels.close, filled = true, onClick = onClose)
                }
            } else {
                val add = if (expanded) null else attachmentAction
                Row(Modifier.then(if (expanded) Modifier.fillMaxSize() else Modifier.fillMaxWidth())
                    .heightIn(min = 54.dp).padding(start = if (add == null) 20.dp else 4.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    if (add != null) Box(Modifier.align(Alignment.Bottom).padding(bottom = 3.dp)) { add() }
                    BasicTextField(
                        text, onValueChange = { if (it.length <= 4000) onChange(it) },
                        modifier = Modifier.weight(1f).then(if (expanded) Modifier.fillMaxHeight() else Modifier)
                            .padding(vertical = 12.dp).onGloballyPositioned { onInputPosition(it.positionInRoot()) }
                            .focusRequester(focus).onFocusChanged { onFocus(it.isFocused) },
                        textStyle = style, maxLines = when { expanded -> Int.MAX_VALUE; grow -> 7; else -> 1 },
                        cursorBrush = SolidColor(colors.actionPrimary),
                        decorationBox = { input ->
                            Box {
                                if (text.isEmpty()) Text(labels.ask, style = style, color = colors.secondaryContent)
                                input()
                            }
                        },
                    )
                    Column(Modifier.then(if (expanded) Modifier.fillMaxHeight() else Modifier),
                        verticalArrangement = Arrangement.SpaceBetween) {
                        if (grow) AssistantAction(
                            if (expanded) AgentoWebGlyph.Minimize else AgentoWebGlyph.Maximize,
                            if (expanded) labels.collapse else labels.expand,
                        ) { onExpand(!expanded) }
                        if (text.isNotBlank() || hasAttachments) {
                            AssistantAction(AgentoWebGlyph.ArrowUp, labels.send, canSend, filled = true, onClick = onSend)
                        } else AssistantAction(AgentoWebGlyph.AudioLines, labels.speak, !busy, onClick = onVoice)
                    }
                }
                LaunchedEffect(focusText) {
                    if (focusText) {
                        focus.requestFocus()
                        focusText = false
                    }
                }
            }
        }
    }
}
