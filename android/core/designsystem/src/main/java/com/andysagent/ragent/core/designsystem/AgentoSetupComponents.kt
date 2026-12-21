package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** First connection uses the same neutral field as the assistant composer. */
val RagentColors.setupFill: Color
    get() = if (paper.red < .5f) Color(0xFF1B1B1F) else Color(0xFFF4F4F6)

@Composable
fun AgentoSetupBackground(content: @Composable BoxScope.() -> Unit) {
    val colors = LocalRagentColors.current
    val dark = colors.paper.red < .5f
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
        0f to if (dark) Color(0xFF0D101B) else Color(0xFFF4F7FF), .64f to colors.paper,
    )).drawBehind {
        fun wash(x: Float, y: Float, rx: Float, ry: Float, color: Color) {
            val origin = Offset(x * size.width, y * size.height)
            val radius = rx * size.width
            scale(1f, ry * size.height / radius, origin) {
                drawCircle(Brush.radialGradient(listOf(color, color.copy(alpha = 0f)), origin, radius), radius, origin)
            }
        }
        if (size.width > 0f) {
            wash(.11f, .29f, .68f, .35f, if (dark) Color(0xAA174874) else Color(0xFFD7F0FF))
            wash(.82f, .26f, .79f, .38f, if (dark) Color(0x94383586) else Color(0x9CCED8FF))
        }
    }, content = content)
}

@Composable
fun AgentoGuideHeader(
    backLabel: String, onBack: () -> Unit, title: String? = null,
    exampleLabel: String? = null, onExample: (() -> Unit)? = null,
    exampleModifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    Box(Modifier.fillMaxWidth().padding(start = 17.dp, end = 17.dp, top = 16.dp, bottom = 8.dp)
        .heightIn(min = 48.dp)) {
        Box(Modifier.align(Alignment.CenterStart).size(48.dp)
            .shadow(10.dp, CircleShape, ambientColor = Color(0x2814223A), spotColor = Color(0x3814223A))
            .background(colors.quietSurface, CircleShape)
            .border(.6.dp, colors.primaryContent.copy(alpha = .08f), CircleShape).clip(CircleShape)
            .clickable(role = Role.Button, onClick = onBack), contentAlignment = Alignment.Center) {
            AgentoWebIcon(AgentoWebGlyph.ChevronLeft, backLabel, Modifier.size(22.dp), colors.primaryContent)
        }
        if (title != null) Text(title, Modifier.align(Alignment.Center).fillMaxWidth(.52f),
            textAlign = TextAlign.Center, color = colors.primaryContent,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = 17.sp, fontWeight = FontWeight.SemiBold))
        if (exampleLabel != null && onExample != null) Box(
            exampleModifier.align(Alignment.CenterEnd).fillMaxWidth(.24f).heightIn(min = 48.dp)
                .clip(AgentoShapes.SurfaceSmall).clickable(role = Role.Button, onClick = onExample),
            contentAlignment = Alignment.CenterEnd,
        ) {
            Text(exampleLabel, textAlign = TextAlign.End, color = colors.accentPrimary,
                style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium))
        }
    }
}

@Composable
fun AgentoGuideBackground(content: @Composable BoxScope.() -> Unit) {
    val colors = LocalRagentColors.current
    val dark = colors.paper.red < .5f
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
        0f to if (dark) Color(0xFF131721) else Color(0xFFEEF1FA),
        .48f to colors.paper,
        1f to if (dark) Color(0xFF121317) else Color(0xFFF9F9FC),
    )), contentAlignment = Alignment.TopCenter, content = content)
}

@Composable
fun AgentoDesktopPairingPreview(description: String, title: String, regular: String, temporary: String,
    create: String, compact: Boolean = false) {
    val colors = LocalRagentColors.current
    val dark = colors.paper.red < .5f
    Box(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = description }
        .clip(AgentoShapes.SquircleXL)
        .background(Brush.linearGradient(if (dark) listOf(Color(0xFF233751), Color(0xFF4A4684))
            else listOf(Color(0xFFCAE8FF), Color(0xFFA6BAFB))))
        .drawBehind {
            val waves = Size(size.width * 1.44f, size.height * 1.06f)
            fun crest(x: Float, y: Float, angle: Float, color: Color) {
                val origin = Offset(size.width * x, size.height * y)
                rotate(angle, origin + Offset(waves.width * .5f, waves.height * .5f)) {
                    drawOval(color, origin, waves)
                }
            }
            crest(-.14f, .40f, -15f, Color(0x66478AFE))
            crest(.05f, .53f, -24f, Color(0x655959D1))
        }
        .padding(horizontal = 24.dp, vertical = if (compact) 10.dp else 23.dp)) {
        Column(Modifier.fillMaxWidth().shadow(14.dp, AgentoShapes.SurfaceMedium,
            ambientColor = Color(0x5519286E), spotColor = Color(0x7819286E))
            .background(colors.quietSurface.copy(alpha = .92f), AgentoShapes.SurfaceMedium)
            .padding(start = 18.dp, end = 18.dp, top = if (compact) 6.dp else 14.dp, bottom = if (compact) 12.dp else 22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(if (compact) 6.dp else 19.dp)) {
            Box(Modifier.fillMaxWidth()) {
                Row(Modifier.offset(x = (-5).dp, y = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    listOf(0xFFF07970, 0xFFF1BF51, 0xFF57C47E).forEach {
                        Box(Modifier.size(7.dp).background(Color(it), CircleShape))
                    }
                }
                Text(title, Modifier.align(Alignment.Center).padding(horizontal = 32.dp), color = colors.primaryContent,
                    textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp))
            }
            Row(Modifier.fillMaxWidth().background(colors.primaryContent.copy(alpha = .06f), AgentoShapes.SurfaceSmall)
                .padding(3.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(regular, Modifier.weight(1f).shadow(2.dp, AgentoShapes.SquircleS)
                    .background(colors.quietSurface, AgentoShapes.SquircleS).padding(vertical = 6.dp),
                    color = colors.primaryContent, textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold))
                Text(temporary, Modifier.weight(1f), color = colors.secondaryContent, textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp))
            }
            Box(contentAlignment = Alignment.BottomEnd) {
                Text(create, Modifier.widthIn(min = 140.dp).background(Color(0xFF305BDD), AgentoShapes.SurfaceSmall)
                    .padding(horizontal = 24.dp, vertical = 10.dp), color = Color.White, textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp))
                val pointer = androidx.compose.runtime.remember {
                    PathParser().parsePathString("M3 2L23 16 14 17 10 26Z").toPath()
                }
                Canvas(Modifier.offset(x = (-8).dp, y = 10.dp).size(25.dp, 29.dp)) {
                    scale(size.width / 26f, size.height / 30f, Offset.Zero) {
                        drawPath(pointer, Color(0xFF101214))
                        drawPath(pointer, Color.White, style = Stroke(2f, join = StrokeJoin.Round))
                    }
                }
            }
        }
    }
}

@Composable
fun AgentoSetupAction(label: String, onClick: () -> Unit, enabled: Boolean = true, modifier: Modifier = Modifier,
    secondary: Boolean = false, welcome: Boolean = false, monochrome: Boolean = false,
    actionWidth: AgentoActionWidth = AgentoActionWidth.Primary,
    icon: (@Composable () -> Unit)? = null) {
    val colors = LocalRagentColors.current
    val fill = when {
        monochrome -> colors.primaryContent
        colors.paper.red < .5f -> Color(0xFF416EE1)
        else -> Color(0xFF345FCF)
    }
    val compactIcon = icon != null && LocalConfiguration.current.screenWidthDp < 360
    val inset = when {
        actionWidth == AgentoActionWidth.Short -> 40.dp
        compactIcon -> 10.dp
        else -> 16.dp
    }
    Row(modifier.agentoActionWidth(actionWidth)
        .then(if (welcome) Modifier.shadow(8.dp, AgentoShapes.Pill,
            ambientColor = Color(0x402544AC), spotColor = Color(0x632544AC)) else Modifier)
        .clip(AgentoShapes.Pill)
        .then(if (secondary) Modifier.border(1.dp, colors.primaryContent.copy(alpha = .17f), AgentoShapes.Pill)
            else Modifier.background(if (enabled) fill else fill.copy(alpha = .42f)))
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .padding(horizontal = inset, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
        icon?.invoke()
        Text(label, color = if (secondary) colors.primaryContent else if (monochrome) colors.paper else Color.White,
            style = MaterialTheme.typography.labelLarge.copy(
            fontSize = if (compactIcon) 15.sp else if (monochrome) 16.sp else 17.sp, lineHeight = 23.sp,
            fontWeight = if (monochrome && secondary) FontWeight.Medium else FontWeight.SemiBold,
            letterSpacing = (-.4).sp),
            textAlign = TextAlign.Center)
    }
}

@Composable
fun AgentoSetupClose(label: String, onClick: () -> Unit, back: Boolean = false, enabled: Boolean = true) {
    val colors = LocalRagentColors.current
    Box(Modifier.size(48.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center) {
        Box(Modifier.size(37.dp).background(colors.primaryContent.copy(alpha = .055f), CircleShape),
            contentAlignment = Alignment.Center) {
            AgentoWebIcon(if (back) AgentoWebGlyph.ChevronLeft else AgentoWebGlyph.Close, label,
                Modifier.size(19.dp), colors.primaryContent)
        }
    }
}

@Composable
fun AgentoSetupRow(
    label: String, icon: AgentoWebGlyph?, detail: String?, onClick: () -> Unit,
    modifier: Modifier = Modifier, enabled: Boolean = true, divider: Boolean = false,
    prominent: Boolean = false, value: String? = null, showChevron: Boolean = true,
) {
    val colors = LocalRagentColors.current
    val title = if (enabled) colors.primaryContent else colors.secondaryContent
    val iconWidth = if (prominent) 27.dp else 20.dp
    val horizontal = if (prominent) 18.dp else 16.dp
    val gap = if (prominent) 13.dp else 14.dp
    Column(modifier.fillMaxWidth().clickable(enabled = enabled, role = Role.Button, onClick = onClick)) {
        Row(Modifier.fillMaxWidth().heightIn(min = when {
            prominent -> 74.dp
            detail != null -> 69.dp
            else -> 50.dp
        }).padding(horizontal = horizontal, vertical = if (prominent) 14.dp else 11.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(gap)) {
            if (icon != null) Box(Modifier.width(iconWidth), contentAlignment = Alignment.Center) {
                val glyphSize = when (icon) {
                    AgentoWebGlyph.MarkCodex -> if (prominent) 31.dp else 27.dp
                    AgentoWebGlyph.MarkClaude -> if (prominent) 25.dp else 21.dp
                    else -> 19.dp
                }
                AgentoWebIcon(icon, null, Modifier.requiredSize(glyphSize), title)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(label, color = title, style = MaterialTheme.typography.titleSmall.copy(
                    fontSize = if (prominent) 17.sp else 16.sp, lineHeight = 21.sp,
                    fontWeight = FontWeight(if (prominent) 560 else 510), letterSpacing = (-.4).sp))
                if (detail != null) Text(detail, color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp, lineHeight = 17.sp))
            }
            if (value != null) Text(value, color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
            if (showChevron) AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(16.dp), colors.tertiaryContent)
        }
        if (divider) Box(Modifier.padding(start = horizontal + if (icon == null) 0.dp else iconWidth + gap)
            .fillMaxWidth().height(.65.dp).background(colors.primaryContent.copy(alpha = .09f)))
    }
}
