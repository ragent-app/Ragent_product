package com.andysagent.ragent.core.agentui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.designsystem.AgentoShapes
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.agentoPressScale

@Composable
fun DraftConversationTitle(title: String, back: String, onBack: () -> Unit) {
    val colors = LocalRagentColors.current
    Box(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 9.dp).heightIn(min = 48.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.align(Alignment.CenterStart).size(44.dp).shadow(2.dp, CircleShape)
                .background(colors.paper, CircleShape).border(.7.dp, colors.subtleOutline, CircleShape)
                .agentoPressScale(pressedScale = .94f, onClick = onBack),
            contentAlignment = Alignment.Center,
        ) {
            AgentoWebIcon(AgentoWebGlyph.ChevronLeft, back, Modifier.size(20.dp), colors.primaryContent)
        }
        Text(title, Modifier.padding(horizontal = 48.dp), fontSize = 17.sp, lineHeight = 23.sp,
            fontWeight = FontWeight(630), letterSpacing = (-.52).sp, color = colors.primaryContent,
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun ConversationSetupChip(
    summary: String,
    description: String,
    onClick: (() -> Unit)?,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
) {
    val colors = LocalRagentColors.current
    val fill = if (colors.canvas.red < .5f) Color(0xff1b1b1e) else Color(0xfff4f4f6)
    Row(
        modifier.heightIn(min = if (compact) 44.dp else 40.dp)
            .then(if (compact) Modifier else Modifier.clip(AgentoShapes.PillShape).background(fill))
            .then(if (onClick != null) Modifier.agentoPressScale(pressedScale = .96f, onClick = onClick)
                .semantics(mergeDescendants = true) { contentDescription = description } else Modifier)
            .padding(horizontal = if (compact) 0.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(summary, color = if (compact) colors.secondaryContent else colors.primaryContent,
            fontSize = 14.sp, lineHeight = 20.sp, letterSpacing = (-.28).sp, fontWeight = FontWeight(470),
            maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun DraftConversationIntro(
    heading: String,
    prompts: List<String>,
    onSuggestion: (String) -> Unit,
    summary: String?,
    settingsLabel: String,
    onConfigure: () -> Unit,
    onChipBounds: (Rect) -> Unit,
    readingHeight: Dp,
) {
    val colors = LocalRagentColors.current
    BoxWithConstraints(Modifier.fillMaxWidth().heightIn(max = readingHeight.coerceAtLeast(0.dp)).clipToBounds()) {
        val titleSize = if (readingHeight < 445.dp) 23f else ((maxWidth.value + 40f) * .069f).coerceIn(23f, 30f)
        val rowHeight = (readingHeight * .09f).coerceIn(44.dp, 53.dp)
        val inset = if (readingHeight < 445.dp) 13.dp else 10.dp
        // Balance the native text baselines without shrinking the tappable rows.
        Layout(modifier = Modifier.fillMaxWidth().padding(top = inset - 2.dp, bottom = inset + 2.dp), content = {
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                if (readingHeight >= 355.dp) {
                    AgentoWebIcon(AgentoWebGlyph.RagentBrand, null,
                        Modifier.offset(x = (-4).dp, y = 3.dp).size(width = 29.dp, height = 31.dp), Color.Unspecified)
                    Spacer(Modifier.height(16.dp))
                }
                Text(heading, fontSize = titleSize.sp, lineHeight = (titleSize * 1.32f).sp,
                    fontWeight = FontWeight(650), letterSpacing = (-1).sp, color = colors.primaryContent)
            }
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                Spacer(Modifier.height(if (readingHeight < 355.dp) 9.dp else 13.dp))
                prompts.forEach { prompt ->
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = rowHeight)
                            .agentoPressScale(pressedScale = .98f, onClick = { onSuggestion(prompt) }),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(prompt, Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight(430),
                            lineHeight = 21.sp, color = colors.secondaryContent)
                        AgentoWebIcon(AgentoWebGlyph.CornerDownLeft, null, Modifier.size(15.dp),
                            colors.secondaryContent.copy(alpha = .7f))
                    }
                }
            }
            Column(Modifier.fillMaxWidth()) {
                if (summary != null) {
                    Spacer(Modifier.height((rowHeight - 40.dp) / 2f + 8.dp))
                    ConversationSetupChip(summary, settingsLabel, onConfigure,
                        Modifier.onGloballyPositioned { onChipBounds(it.boundsInRoot()) })
                }
            }
        }) { measurables, constraints ->
            // A LazyColumn item is otherwise unbounded vertically. Fit complete groups into
            // the space left by the measured composer, including wrapped text and IME insets.
            val natural = constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)
            val (title, suggestions, settings) = measurables.map { it.measure(natural) }
            val available = constraints.maxHeight
            val showSettings = settings.height <= available
            val settingsHeight = if (showSettings) settings.height else 0
            val showTitle = title.height + settingsHeight <= available
            val titleHeight = if (showTitle) title.height else 0
            val showExamples = showTitle && titleHeight + suggestions.height + settingsHeight <= available
            val exampleHeight = if (showExamples) suggestions.height else 0
            layout(constraints.maxWidth, titleHeight + exampleHeight + settingsHeight) {
                if (showTitle) title.placeRelative(0, 0)
                if (showExamples) suggestions.placeRelative(0, titleHeight)
                if (showSettings) settings.placeRelative(0, titleHeight + exampleHeight)
            }
        }
    }
}

@Composable
fun DraftConversationContext(
    device: String,
    project: String?,
    targetLabel: String,
    onTarget: (() -> Unit)?,
    compactSummary: String?,
    settingsLabel: String,
    onConfigure: () -> Unit,
    onChipBounds: (Rect) -> Unit,
) {
    val colors = LocalRagentColors.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f, fill = false).heightIn(min = 44.dp)
                .then(if (onTarget == null) Modifier else Modifier.agentoPressScale(pressedScale = .97f, onClick = onTarget))
                .padding(horizontal = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            AgentoWebIcon(if (project == null) AgentoWebGlyph.Monitor else AgentoWebGlyph.Folder,
                targetLabel, Modifier.size(16.dp), colors.secondaryContent)
            val targetStyle = androidx.compose.ui.text.TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight(470))
            if (project == null) com.andysagent.ragent.core.designsystem.MobileList.DeviceName(
                device, Modifier.weight(1f, fill = false), colors.secondaryContent, targetStyle)
            else Text(project, Modifier.weight(1f, fill = false), color = colors.secondaryContent, style = targetStyle,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (onTarget != null) AgentoWebIcon(AgentoWebGlyph.ChevronDown, null, Modifier.size(13.dp), colors.secondaryContent)
        }
        if (compactSummary != null) {
            ConversationSetupChip(compactSummary, settingsLabel, onConfigure,
                Modifier.weight(1f, fill = false).onGloballyPositioned { onChipBounds(it.boundsInRoot()) }, compact = true)
        }
    }
}

@Composable
fun ConversationSheetTitle(
    title: String,
    close: String,
    onClose: () -> Unit,
    compact: Boolean = false,
    onBack: (() -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) {
            Box(Modifier.size(44.dp).agentoPressScale(pressedScale = .94f, onClick = onBack),
                contentAlignment = Alignment.Center) {
                AgentoWebIcon(AgentoWebGlyph.ChevronLeft, stringResource(R.string.agentui_back),
                    Modifier.size(19.dp), colors.primaryContent)
            }
        }
        Text(title, Modifier.weight(1f).padding(start = 4.dp, end = if (onBack != null) 4.dp else 0.dp),
            textAlign = if (onBack != null) TextAlign.Center else TextAlign.Start,
            fontSize = if (onBack != null) 19.sp else if (compact) 18.sp else 20.sp,
            lineHeight = 26.sp, fontWeight = FontWeight(630), color = colors.primaryContent)
        Box(Modifier.size(if (compact || onBack != null) 44.dp else 36.dp)
            .agentoPressScale(pressedScale = .93f, onClick = onClose), contentAlignment = Alignment.CenterEnd) {
            val fill = if (compact) colors.primaryContent.copy(alpha = .05f) else colors.quietSurface
            Box(Modifier.size(36.dp).background(fill, CircleShape), contentAlignment = Alignment.Center) {
                AgentoWebIcon(AgentoWebGlyph.Close, close, Modifier.size(if (compact) 19.dp else 18.dp),
                    colors.primaryContent)
            }
        }
    }
}

@Composable
internal fun ConversationRuntimeChoice(
    title: String,
    subtitle: String?,
    first: Boolean,
    selected: Boolean,
    compact: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val colors = LocalRagentColors.current
    Box(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = when {
                subtitle == null -> if (compact) 52.dp else 56.dp
                compact -> 64.dp
                else -> 70.dp
            })
                .selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
                .padding(horizontal = 16.dp, vertical = if (compact) 10.dp else 13.dp),
            horizontalArrangement = Arrangement.spacedBy(11.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight(450),
                    color = colors.primaryContent)
                if (subtitle != null) Text(subtitle, fontSize = 13.sp, lineHeight = 19.sp,
                    fontWeight = FontWeight.Normal, color = colors.secondaryContent)
            }
            if (selected) AgentoWebIcon(AgentoWebGlyph.Check, null, Modifier.size(21.dp), colors.accentPrimary)
        }
        if (!first) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = .65.dp, color = colors.subtleOutline)
    }
}

@Composable
fun ConversationSheetGroup(content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalRagentColors.current
    Column(Modifier.fillMaxWidth().clip(AgentoShapes.AssistantBubble)
        .background(if (colors.canvas.red < .5f) colors.quietSurface else colors.paper), content = content)
}

@Composable
fun ConversationSheetAction(
    label: String,
    icon: AgentoWebGlyph? = null,
    detail: String? = null,
    first: Boolean = false,
    selected: Boolean? = null,
    compact: Boolean = false,
    destructive: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val tint = if (destructive) colors.stateError else colors.primaryContent
    Box(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = if (compact) 52.dp else 56.dp)
                .then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (icon != null) AgentoWebIcon(icon, null, Modifier.size(20.dp), tint)
            val stacked = !detail.isNullOrBlank() &&
                androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp /
                    androidx.compose.ui.platform.LocalDensity.current.fontScale < 330f
            Column(Modifier.weight(1f)) {
                Text(label, fontWeight = FontWeight(490), color = tint,
                    fontSize = if (compact) 15.sp else 16.sp, lineHeight = 22.sp)
                if (stacked) Text(detail.orEmpty(), fontSize = 14.sp, lineHeight = 20.sp,
                    color = colors.secondaryContent, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            if (!detail.isNullOrBlank() && !stacked) {
                Text(detail, Modifier.widthIn(max = 140.dp), fontSize = 14.sp, lineHeight = 20.sp,
                    color = colors.secondaryContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (selected == true) AgentoWebIcon(AgentoWebGlyph.Check, null, Modifier.size(18.dp), colors.accentPrimary)
            else if (selected == null && onClick != null) {
                AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(14.dp), colors.tertiaryContent)
            }
        }
        if (!first) HorizontalDivider(Modifier.padding(start = if (icon == null) 16.dp else 50.dp),
            thickness = .65.dp, color = colors.subtleOutline)
    }
}
