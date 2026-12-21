package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Shared account, catalog and device hierarchy from the mobile design. */
object MobileList {
    private val deviceSuffix = Regex("[-_ ]?[A-Za-z0-9]{1,6}$")

    /** Keep device identifiers visible when several computers share a prefix. */
    @Composable
    fun DeviceName(name: String, modifier: Modifier, color: Color, style: androidx.compose.ui.text.TextStyle) {
        val suffix = deviceSuffix.find(name)?.value.orEmpty()
        Row(modifier.semantics(mergeDescendants = true) { contentDescription = name }) {
            Text(name.removeSuffix(suffix), Modifier.weight(1f, fill = false), color = color, style = style,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (suffix.isNotEmpty()) Text(suffix, color = color, style = style, maxLines = 1)
        }
    }

    val gutter: Dp @Composable get() =
        (LocalConfiguration.current.screenWidthDp * .051f).dp.coerceIn(16.dp, 24.dp)
    val accentGreen: Color @Composable get() =
        if (LocalRagentColors.current.canvas.red < .5f) Color(0xFF56CE9F) else Color(0xFF188258)

    @Composable
    fun Header(
        title: String,
        modifier: Modifier = Modifier,
        accessory: @Composable RowScope.() -> Unit = {},
        actions: @Composable RowScope.() -> Unit = {},
    ) {
        val colors = LocalRagentColors.current
        val size = (LocalConfiguration.current.screenWidthDp * .07f).coerceIn(25f, 28f)
        Row(modifier.fillMaxWidth().padding(top = 7.dp, bottom = 1.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(title, color = colors.primaryContent, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.headlineLarge.copy(fontSize = size.sp,
                        lineHeight = (size * 1.2f).sp, letterSpacing = (-1).sp, fontWeight = FontWeight(620)))
                accessory()
            }
            Row(verticalAlignment = Alignment.CenterVertically, content = actions)
        }
    }

    @Composable
    fun Action(
        icon: AgentoWebGlyph, description: String, onClick: () -> Unit,
        modifier: Modifier = Modifier, detail: Boolean = false, enabled: Boolean = true,
        loading: Boolean = false,
    ) {
        val colors = LocalRagentColors.current
        Box(modifier.size(48.dp).agentoPressScale(pressedScale = .93f, onClick = onClick.takeIf { enabled })
            .semantics { role = Role.Button; contentDescription = description; if (!enabled) disabled() },
            contentAlignment = Alignment.Center) {
            Box(Modifier.size(if (detail) 44.dp else 40.dp)
                .then(if (detail) Modifier.agentoAmbientShadow(6.dp, CircleShape) else Modifier)
                .background(colors.quietSurface.copy(alpha = if (detail) 1f else .80f), CircleShape),
                contentAlignment = Alignment.Center) {
                if (loading) AgentoProgress(modifier = Modifier.size(20.dp))
                else AgentoWebIcon(icon, null, Modifier.size(if (detail) 22.dp else 20.dp),
                    if (enabled) colors.primaryContent else colors.disabledContent)
            }
        }
    }

    @Composable
    fun Heading(
        title: String, modifier: Modifier = Modifier, link: String? = null,
        onClick: (() -> Unit)? = null, add: Boolean = false,
    ) {
        val colors = LocalRagentColors.current
        Row(modifier.fillMaxWidth().heightIn(min = 38.dp).padding(horizontal = 2.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), color = colors.primaryContent,
                style = MaterialTheme.typography.titleLarge.copy(fontSize = 18.sp, lineHeight = 26.sp,
                    fontWeight = FontWeight(580), letterSpacing = (-.5).sp))
            if (link != null && onClick != null) {
                Row(Modifier.heightIn(min = 30.dp).widthIn(min = 48.dp)
                    .agentoPressScale(pressedScale = .96f, onClick = onClick),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.End) {
                    if (add) {
                        AgentoWebIcon(AgentoWebGlyph.Plus, null, Modifier.size(19.dp), colors.accentPrimary)
                        Spacer(Modifier.width(6.dp))
                    }
                    Text(link, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp,
                        fontWeight = FontWeight(470)), color = colors.accentPrimary)
                }
            }
        }
    }

    @Composable
    fun Label(text: String, modifier: Modifier = Modifier) {
        Text(text, modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp),
            color = LocalRagentColors.current.secondaryContent,
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 21.sp,
                fontWeight = FontWeight.Normal, letterSpacing = (-.28).sp))
    }

    @Composable
    fun Profile(
        title: String, subtitle: String, onClick: () -> Unit, modifier: Modifier = Modifier,
        avatar: (@Composable () -> Unit)? = null,
    ) {
        val colors = LocalRagentColors.current
        Row(modifier.fillMaxWidth().heightIn(min = 78.dp).clip(AgentoShapes.CardLarge)
            .background(colors.quietSurface).agentoPressScale(pressedScale = .985f, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(13.dp)) {
            Box(Modifier.size(44.dp).background(lerp(colors.quietSurface, colors.accentPrimary, .13f), CircleShape),
                contentAlignment = Alignment.Center) {
                if (avatar != null) avatar() else AgentoWebIcon(AgentoWebGlyph.User, null, Modifier.size(23.dp),
                    lerp(colors.primaryContent, colors.accentPrimary, .75f))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, color = colors.primaryContent, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp, lineHeight = 24.sp,
                        fontWeight = FontWeight(580), letterSpacing = (-.4).sp))
                Text(subtitle, color = colors.secondaryContent, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 20.sp))
            }
            AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(18.dp), colors.secondaryContent)
        }
    }

    @Composable
    fun Hero(glyph: AgentoWebGlyph, title: String, note: String?, modifier: Modifier = Modifier) {
        val colors = LocalRagentColors.current
        Column(modifier.fillMaxWidth().padding(top = 18.dp, bottom = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(68.dp).background(Brush.linearGradient(
                listOf(Color(0x2179C8FF), Color(0x4AB7BBFF))), RoundedCornerShape(23.dp)),
                contentAlignment = Alignment.Center) {
                AgentoWebIcon(glyph, null, Modifier.size(28.dp), colors.accentPrimary)
            }
            Text(title, Modifier.widthIn(max = 330.dp).padding(top = 17.dp),
                color = colors.primaryContent, textAlign = TextAlign.Center,
                style = MaterialTheme.typography.headlineMedium.copy(fontSize = 25.sp, lineHeight = 30.sp,
                    fontWeight = FontWeight(630), letterSpacing = (-1.1).sp))
            if (!note.isNullOrBlank()) Text(note, Modifier.widthIn(max = 330.dp).padding(top = 10.dp),
                color = colors.secondaryContent, textAlign = TextAlign.Center,
                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 24.sp))
        }
    }

    /** Adjacent lazy items can share a single rounded group without eager composition. */
    @Composable
    fun Item(
        glyph: AgentoWebGlyph?, title: String,
        modifier: Modifier = Modifier, subtitle: String? = null, value: String? = null,
        index: Int = 0, count: Int = 1, catalog: Boolean = false, settings: Boolean = false,
        workspace: Boolean = false, chevron: Boolean = true, positive: Boolean = false,
        enabled: Boolean = true, selected: Boolean = false,
        destructive: Boolean = false, assistant: Boolean = false,
        onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null,
        trailing: (@Composable () -> Unit)? = null,
    ) {
        val colors = LocalRagentColors.current
        val stackValue = assistant && !value.isNullOrBlank() && subtitle == null &&
            (glyph != null || LocalConfiguration.current.screenWidthDp / androidx.compose.ui.platform.LocalDensity.current.fontScale < 330f)
        val radius = if (catalog) 24.dp else 22.dp
        val top = if (index == 0) radius else 0.dp
        val bottom = if (index == count - 1) radius else 0.dp
        val shape = RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)
        val tint = when {
            destructive -> colors.stateError
            assistant -> colors.primaryContent
            catalog -> colors.secondaryContent
            workspace -> lerp(colors.primaryContent, colors.accentPrimary, .65f)
            else -> lerp(colors.quietSurface, colors.primaryContent, .84f)
        }
        val rowHeight = when {
            assistant -> 58.dp
            catalog -> 69.dp
            subtitle != null -> 70.dp
            settings -> 53.dp
            else -> 56.dp
        }
        Box(modifier.fillMaxWidth().clip(shape).background(colors.quietSurface)) {
            if (index > 0) Box(Modifier.fillMaxWidth().padding(start = when {
                glyph == null -> 16.dp
                catalog -> 57.dp
                else -> 50.dp
            })
                .height(.65.dp).background(colors.subtleOutline))
            Row(Modifier.fillMaxWidth().heightIn(min = rowHeight)
                .agentoPressScale(pressedScale = .985f, onClick = onClick.takeIf { enabled },
                    onLongClick = onLongClick.takeIf { enabled })
                .semantics(mergeDescendants = true) { if (!enabled) disabled() }
                .padding(horizontal = 16.dp, vertical = if (catalog) 12.dp else 13.dp),
                verticalAlignment = Alignment.CenterVertically) {
                if (glyph != null) {
                    Box(Modifier.width(if (catalog) 29.dp else 23.dp), contentAlignment = Alignment.Center) {
                        AgentoWebIcon(glyph, null, Modifier.requiredSize(if (glyph == AgentoWebGlyph.Folder) 32.dp else 20.dp), tint)
                    }
                    Spacer(Modifier.width(if (catalog) 14.dp else 11.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(if (catalog) 3.dp else 2.dp)) {
                    Text(title, color = when {
                        !enabled -> colors.disabledContent
                        destructive -> colors.stateError
                        else -> colors.primaryContent
                    },
                        maxLines = if (catalog) 1 else 2, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, lineHeight = 23.sp,
                            letterSpacing = if (catalog) (-.46).sp else (-.28).sp,
                            fontWeight = if (catalog) FontWeight(580) else FontWeight(450)))
                    if (stackValue) Text(value.orEmpty(), color = colors.secondaryContent,
                        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 20.sp))
                    if (!subtitle.isNullOrBlank()) Text(subtitle, color = colors.secondaryContent,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 19.sp,
                            letterSpacing = (-.28).sp, fontWeight = FontWeight.Normal))
                }
                if (!value.isNullOrBlank() && !stackValue) {
                    Spacer(Modifier.width(10.dp))
                    Text(value, Modifier.widthIn(max = (LocalConfiguration.current.screenWidthDp * .38f).dp),
                        maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End,
                        color = if (positive) accentGreen else colors.secondaryContent,
                        style = MaterialTheme.typography.bodyMedium.copy(
                            fontSize = if (assistant && LocalConfiguration.current.screenWidthDp >= 355) 15.sp else 14.sp,
                            lineHeight = if (assistant) 22.sp else 20.sp,
                            fontWeight = FontWeight.Normal, letterSpacing = (-.28).sp))
                }
                trailing?.invoke()
                if (selected || chevron) {
                    Spacer(Modifier.width(5.dp))
                    AgentoWebIcon(if (selected) AgentoWebGlyph.Check else AgentoWebGlyph.ChevronRight, null,
                        Modifier.size(if (selected) 20.dp else 16.dp),
                        if (selected) colors.accentPrimary else colors.secondaryContent.copy(alpha = .6f))
                } else if (assistant) Spacer(Modifier.width(21.dp))
            }
        }
    }
}

/** Edge masks belong to the scroll layer, below all headers and floating controls. */
@Composable
fun Modifier.mobileListEdges(root: Boolean = false): Modifier {
    val canvas = LocalRagentColors.current.canvas
    return drawWithCache {
        val start = (if (root) 8.dp else 12.dp).toPx()
        val end = (if (root) 58.dp else 16.dp).toPx()
        val top = Brush.verticalGradient(0f to canvas, .52f to canvas.copy(alpha = .955f),
            .79f to canvas.copy(alpha = .78f), 1f to canvas.copy(alpha = 0f), endY = start)
        val bottom = Brush.verticalGradient(0f to canvas.copy(alpha = 0f), .22f to canvas.copy(alpha = .58f),
            .54f to canvas.copy(alpha = .91f), 1f to canvas, startY = size.height - end, endY = size.height)
        onDrawWithContent {
            drawContent()
            drawRect(top)
            drawRect(bottom)
        }
    }
}
