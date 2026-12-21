package com.andysagent.ragent.feature.workbench

import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.withStyle
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.MotionPreference
import com.andysagent.ragent.core.designsystem.RagentMotion
import com.andysagent.ragent.core.designsystem.RagentSpacing
import com.andysagent.ragent.core.designsystem.motionPolicy
import kotlin.math.abs
import kotlin.math.ceil

// Older desktop versions included an unmatched Markdown delimiter in
// the generated list of file deliveries. Keep ordinary replies and user text intact.
private val fileDeliveryHeaders = setOf(
    "Recent file deliveries", "最近交付的文件", "最近交付的檔案", "最近の納品ファイル",
    "최근 전달된 파일", "Fichiers récemment livrés", "Archivos entregados recientemente",
)

private fun fileDeliveryDisplayText(response: String): String {
    if ('`' !in response || response.substringBefore('\n').trim() !in fileDeliveryHeaders) return response
    val lines = response.lines()
    return lines.mapIndexed { index, line ->
        if (index in 1 until lines.lastIndex) agentDeliveryDisplayName(line) else line
    }.joinToString("\n")
}

private val assistantInline = Regex("""(`+).*?\1|`+.*|(?<![\\*A-Za-z0-9_/.])\*\*([^\s*`](?:[^*`]*[^\s*`])?)\*\*(?![*A-Za-z0-9_/]|\.[A-Za-z0-9])""")

// Leave filenames, indented code, fenced blocks and inline backtick spans literal.
// An incomplete emphasis marker remains text until its closing pair arrives.
private fun assistantReplyText(value: String): AnnotatedString {
    val text = fileDeliveryDisplayText(value)
    if (text.substringBefore('\n').trim() in fileDeliveryHeaders || ("**" !in text && "- " !in text))
        return AnnotatedString(text)
    return buildAnnotatedString {
        var fence: String? = null
        text.lineSequence().forEachIndexed { index, line ->
            if (index > 0) append('\n')
            val body = line.trimStart()
            val indent = line.length - body.length
            val closing = fence
            if (closing != null) {
                if (body.startsWith(closing) && body.dropWhile { it == closing.first() }.isBlank()) fence = null
                append(line)
            } else if (indent >= 4 || line.startsWith('\t')) {
                append(line)
            } else if (body.startsWith("```") || body.startsWith("~~~")) {
                fence = body.takeWhile { it == body.first() }
                append(line)
            } else {
                var start = 0
                if (body.startsWith("- ")) {
                    append(line.take(indent))
                    append("• ")
                    start = indent + 2
                }
                for (match in assistantInline.findAll(line, start)) {
                    append(line.substring(start, match.range.first))
                    val bold = match.groups[2]
                    if (bold == null) append(match.value)
                    else withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(bold.value) }
                    start = match.range.last + 1
                }
                append(line.substring(start))
            }
        }
    }
}

// This node is mounted only once a real answer has arrived. The POST can finish
// the last preview's sweep, but a full answer without previews is always immediate.
@Composable
internal fun AssistantReplyText(reply: String, streaming: Boolean) {
    val display = remember(reply) { assistantReplyText(reply) }
    val motion = motionPolicy().preference
    val reveal = remember(motion) { if (streaming && motion == MotionPreference.Full) ReplyReveal() else null }
    if (reveal != null) {
        LaunchedEffect(display.length, streaming) {
            reveal.advance(display.length, final = !streaming)
        }
    }
    Text(display, color = LocalRagentColors.current.primaryContent,
        modifier = if (reveal != null && !reveal.finished) Modifier.revealReply(reveal) else Modifier,
        onTextLayout = { reveal?.layout = it })
}

private class ReplyReveal {
    var layout by mutableStateOf<TextLayoutResult?>(null)
    var position by mutableFloatStateOf(0f)
    var finished by mutableStateOf(false)
    private var previousFrame = 0L
    private var parkedAt = 0f
    val ramp get() = ((position - parkedAt) / 4.5f).coerceIn(0f, 1f)

    // Preserve fractional progress between packets. A large backlog shortens its
    // own catch-up time. No work runs while waiting for another server revision.
    suspend fun advance(length: Int, final: Boolean) {
        val tailSpeed = (length - position) * 1000f / RagentMotion.Feedback
        while (position < length) {
            withFrameNanos { now ->
                val seconds = if (previousFrame == 0L) 0f else
                    ((now - previousFrame) / 1_000_000_000f).coerceIn(0f, .04f)
                previousFrame = now
                val backlog = length - position
                val speed = maxOf(32f + backlog * 5f, if (final) tailSpeed else 0f)
                position = (position + seconds * speed).coerceAtMost(length.toFloat())
            }
        }
        parkedAt = position
        previousFrame = 0L
        if (final) finished = true
    }

    // Only crossing a line changes measurement. Fractional changes invalidate
    // the mask alone, never the composer, transcript or text layout.
    val visibleBottom by derivedStateOf {
        layout?.let { result ->
            val offset = position.toInt().coerceAtMost(result.layoutInput.text.length)
            ceil(result.getLineBottom(result.getLineForOffset(offset))).toInt()
        }
    }
}

private fun Modifier.revealReply(reveal: ReplyReveal) = this
    .layout { measurable, constraints ->
        val body = measurable.measure(constraints)
        val height = reveal.visibleBottom?.coerceIn(constraints.minHeight, body.height) ?: body.height
        layout(body.width, height) { body.placeRelative(0, 0) }
    }
    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
    .drawWithContent {
        val layout = reveal.layout ?: return@drawWithContent
        val cursor = reveal.position
        if (cursor <= 0f) return@drawWithContent
        drawContent()
        if (cursor >= layout.layoutInput.text.length) return@drawWithContent
        val offset = cursor.toInt()
        val line = layout.getLineForOffset(offset)
        val top = layout.getLineTop(line)
        val bottom = layout.getLineBottom(line)
        if (bottom < size.height) {
            drawRect(Color.Transparent, Offset(0f, bottom), Size(size.width, size.height - bottom), blendMode = BlendMode.Clear)
        }
        val rtl = layout.getParagraphDirection(offset) == ResolvedTextDirection.Rtl
        val start = if (rtl) layout.getLineRight(line) else layout.getLineLeft(line)
        val end = if (rtl) layout.getLineLeft(line) else layout.getLineRight(line)
        val last = layout.getLineEnd(line, visibleEnd = true)
        if (offset >= last) return@drawWithContent
        val x0 = layout.getHorizontalPosition(offset, usePrimaryDirection = true)
        val x1 = if (offset + 1 >= last) end else layout.getHorizontalPosition(offset + 1, usePrimaryDirection = true)
        val edge = x0 + (x1 - x0) * (cursor - offset)
        val font = layout.layoutInput.style.fontSize
        val em = if (font.isSp) font.toPx() else RagentSpacing.Gutter.toPx()
        val feather = minOf(4.5f * em * reveal.ramp, abs(end - start), abs(edge - start)).coerceAtLeast(1f)
        val mask = if (rtl)
            Brush.horizontalGradient(listOf(Color.Black, Color.Transparent), edge - feather, edge)
        else Brush.horizontalGradient(listOf(Color.Transparent, Color.Black), edge, edge + feather)
        drawRect(mask, Offset(0f, top), Size(size.width, bottom - top), blendMode = BlendMode.DstOut)
    }
    .graphicsLayer {}
