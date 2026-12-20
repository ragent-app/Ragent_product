package com.andysagent.ragent.core.agentui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.andysagent.ragent.core.designsystem.AgentoModalBackgroundDim
import com.andysagent.ragent.core.designsystem.AgentoSystemSafeArea
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.LocalMotionPolicy
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.MotionPreference
import kotlin.math.roundToInt

data class ChatRuntimeMenuSpec(
    val bounds: Rect,
    val title: String,
    val tool: String,
    val inference: String,
    val permission: String,
    val provider: String,
    val close: String,
)

private enum class RunPage { Overview, Inference, Effort, Permission, Catalog }

private fun runtimeGlyph(id: String) = when (id) {
    "codex", "codex-cli" -> AgentoWebGlyph.MarkCodex
    "claude", "claude-bidi", "claude-code" -> AgentoWebGlyph.MarkClaude
    else -> AgentoWebGlyph.Terminal
}

private fun runtimeTitle(id: String, label: String) =
    if (id == "codex" && label.equals("Codex", ignoreCase = true)) "Codex" else label

private data class EffortCopy(val title: String, val subtitle: String?)

@Composable
fun runtimeEffortLabel(id: String): String = effortCopy(id).title

// Providers can add levels and omit intermediate ones. Never derive a name from the index.
@Composable
private fun effortCopy(id: String): EffortCopy {
    val (title, subtitle) = when (id.trim().lowercase()) {
        "none" -> R.string.agentui_effort_none to R.string.agentui_effort_none_desc
        "minimal" -> R.string.agentui_effort_minimal to R.string.agentui_effort_minimal_desc
        "low" -> R.string.agentui_effort_low to R.string.agentui_effort_low_desc
        "medium" -> R.string.agentui_effort_medium to R.string.agentui_effort_medium_desc
        "standard" -> R.string.agentui_effort_standard to R.string.agentui_effort_medium_desc
        "high" -> R.string.agentui_effort_high to R.string.agentui_effort_high_desc
        "xhigh" -> R.string.agentui_effort_xhigh to R.string.agentui_effort_xhigh_desc
        "max" -> R.string.agentui_effort_maximum to R.string.agentui_effort_maximum_desc
        "ultra" -> R.string.agentui_effort_ultra to R.string.agentui_effort_ultra_desc
        "persistent" -> R.string.agentui_effort_persistent to R.string.agentui_effort_persistent_desc
        else -> return EffortCopy(id, null)
    }
    return EffortCopy(stringResource(title), stringResource(subtitle))
}

/** One anchored surface. The VM still owns selection, rollback and catalog loading. */
@Composable
internal fun ChatRuntimePanel(
    spec: ChatRuntimeMenuSpec,
    open: Boolean,
    catalogOpen: Boolean,
    identity: ComposerRuntimeIdentity,
    providerLabel: String?,
    providersRequired: Boolean,
    page: ComposerRuntimePickerPage,
    riskMode: String?,
    locked: Boolean,
    levels: List<String>,
    effort: Float,
    tier: String,
    onEffort: (Float) -> Unit,
    onTier: (String) -> Unit,
    onRisk: ((String) -> Unit)?,
    onCatalog: (RuntimePickerLevel) -> Unit,
    onChoice: (RuntimePickerLevel, String) -> Unit,
    onLevel: (RuntimePickerLevel) -> Unit,
    onReturn: () -> Unit,
    onDismiss: () -> Unit,
) {
    val policy = LocalMotionPolicy.current
    val presence = remember { Animatable(0f) }
    var route by remember { mutableStateOf(RunPage.Overview) }
    var parent by remember { mutableStateOf(RunPage.Overview) }
    var initialLevel by remember { mutableStateOf(RuntimePickerLevel.Tools) }
    var origin by remember { mutableStateOf(Rect.Zero) }
    val colors = LocalRagentColors.current
    LaunchedEffect(open) {
        if (open) {
            origin = spec.bounds
            route = if (catalogOpen) RunPage.Catalog else RunPage.Overview
        }
        presence.animateTo(if (open) 1f else 0f,
            tween(policy.duration(if (open) 365 else 235), easing = FastOutSlowInEasing))
    }
    if (!open && presence.value == 0f) return

    fun catalog(level: RuntimePickerLevel) {
        initialLevel = level
        parent = route
        route = RunPage.Catalog
        onCatalog(level)
    }
    fun up() {
        when (route) {
            RunPage.Overview -> onDismiss()
            RunPage.Catalog -> {
                if (page.route.level == initialLevel || page.navigateUp == null) {
                    route = parent
                    onReturn()
                } else onLevel(page.navigateUp)
            }
            RunPage.Effort -> route = RunPage.Inference
            else -> route = RunPage.Overview
        }
    }
    val modes = listOf(
        "recommended" to stringResource(R.string.agentui_risk_mode_recommended),
        "safe" to stringResource(R.string.agentui_risk_mode_safe),
        "conservative-auto" to stringResource(R.string.agentui_risk_mode_conservative_auto),
        "full-auto" to stringResource(R.string.agentui_risk_mode_full_auto),
    )
    val selectedMode = riskMode ?: "recommended"
    val stop = (effort.coerceIn(0f,1f) * levels.lastIndex.coerceAtLeast(0)).roundToInt()
    val motion = policy.preference == MotionPreference.Full
    val effortTitle = stringResource(R.string.agentui_thinking_effort)
    Dialog(onDismissRequest = { if (open) up() },
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // A focusable Popup can measure at display height while Android clips its
        // window to the app area. Give the sheet and its scrim the same safe frame.
        AgentoModalBackgroundDim(0f)
        val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
        AgentoSystemSafeArea {
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = presence.value }
                .background(colors.glassScrim)
                .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null,
                    enabled = open, onClick = onDismiss))
            Box(Modifier.fillMaxSize().imePadding().padding(14.dp)) {
                val shape = RoundedCornerShape(24.dp)
                Column(
                    Modifier.layout { measurable, bounds ->
                        val child = measurable.measure(bounds.copy(minWidth = 0, minHeight = 0))
                        val x = (bounds.maxWidth - child.width) / 2
                        val insetX = bars.getLeft(this, layoutDirection) + 14.dp.roundToPx()
                        val insetY = bars.getTop(this) + 14.dp.roundToPx()
                        val y = (origin.center.y.roundToInt() - insetY - child.height / 2)
                            .coerceIn(0, (bounds.maxHeight - child.height).coerceAtLeast(0))
                        layout(bounds.maxWidth, bounds.maxHeight) {
                            child.placeWithLayer(x, y) {
                                val progress = presence.value
                                val t = if (motion) 1f - progress else 0f
                                transformOrigin = TransformOrigin(0f, 0f)
                                translationX = (origin.left - insetX - x) * t
                                translationY = (origin.top - insetY - y) * t
                                scaleX = 1f + (origin.width / child.width.coerceAtLeast(1) - 1f) * t
                                scaleY = 1f + (origin.height / child.height.coerceAtLeast(1) - 1f) * t
                                alpha = (progress * 3f).coerceIn(0f, 1f)
                            }
                        }
                    }.widthIn(max = 362.dp).fillMaxWidth().clip(shape).background(colors.canvas)
                        .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { }
                        .testTag("composer-runtime-picker")
                        .padding(start = 12.dp, top = 8.dp, end = 12.dp, bottom = 19.dp),
                ) {
                    AnimatedContent(targetState = route, transitionSpec = {
                        fadeIn(tween(policy.duration(170))) togetherWith fadeOut(tween(policy.duration(120)))
                    }, label = "conversation-settings") { view ->
                        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
                            val title = when (view) {
                                RunPage.Overview -> spec.title
                                RunPage.Inference -> spec.inference
                                RunPage.Effort -> effortTitle
                                RunPage.Permission -> spec.permission
                                RunPage.Catalog -> page.title
                            }
                            ConversationSheetTitle(title, spec.close, onDismiss, compact = true,
                                onBack = if (view == RunPage.Overview) null else ::up)
                            Spacer(Modifier.height(11.dp))
                            ConversationSheetGroup {
                                when (view) {
                                    RunPage.Overview -> {
                                        ConversationSheetAction(spec.tool, runtimeGlyph(identity.toolId), runtimeTitle(identity.toolId, identity.toolLabel),
                                            first = true, compact = true) { catalog(RuntimePickerLevel.Tools) }
                                        ConversationSheetAction(spec.inference, AgentoWebGlyph.Layer, identity.compactModelLabel,
                                            compact = true) { route = RunPage.Inference }
                                        ConversationSheetAction(spec.permission, AgentoWebGlyph.Shield,
                                            modes.firstOrNull { it.first == selectedMode }?.second,
                                            compact = true) { route = RunPage.Permission }
                                    }
                                    RunPage.Inference -> {
                                        if (providersRequired) ConversationSheetAction(spec.provider, AgentoWebGlyph.Layer,
                                            providerLabel, first = true, compact = true) { catalog(RuntimePickerLevel.Providers) }
                                        ConversationSheetAction(stringResource(R.string.agentui_model), AgentoWebGlyph.Cpu,
                                            identity.compactModelLabel, first = !providersRequired, compact = true) {
                                            catalog(if (providersRequired && identity.providerId == null) RuntimePickerLevel.Providers else RuntimePickerLevel.Models)
                                        }
                                        if (levels.isNotEmpty()) ConversationSheetAction(effortTitle, AgentoWebGlyph.Brain,
                                            effortCopy(levels[stop]).title, compact = true) { route = RunPage.Effort }
                                        if (identity.supportsFast) ConversationSheetAction(stringResource(R.string.agentui_fast_responses),
                                            AgentoWebGlyph.Bolt, selected = tier == "fast", compact = true) {
                                            onTier(if (tier == "fast") "standard" else "fast")
                                        }
                                    }
                                    RunPage.Effort -> levels.forEachIndexed { i, id ->
                                        val copy = effortCopy(id)
                                        ConversationEffortChoice(copy.title, copy.subtitle, first = i == 0, selected = i == stop) {
                                            onEffort(i.toFloat() / levels.lastIndex.coerceAtLeast(1))
                                            route = RunPage.Inference
                                        }
                                    }
                                    RunPage.Permission -> modes.forEachIndexed { index, (id, label) ->
                                        ConversationSheetAction(label, first = index == 0, selected = id == selectedMode,
                                            compact = true, onClick = if (locked || onRisk == null) null else ({
                                                onRisk(id)
                                                route = RunPage.Overview
                                            }))
                                    }
                                    RunPage.Catalog -> {
                                        page.status?.let { Text(it, Modifier.padding(16.dp), color = if (page.statusIsError) colors.error else colors.secondaryContent) }
                                        page.choices.forEachIndexed { i, option ->
                                            val isTool = page.route.level == RuntimePickerLevel.Tools
                                            ConversationSheetAction(
                                                if (isTool) runtimeTitle(option.id, option.label) else option.label,
                                                if (isTool) runtimeGlyph(option.id) else null, first = i == 0,
                                                selected = if (option.disclosure) null else option.selected, compact = true) {
                                                if (open && catalogOpen) onChoice(page.route.level, option.id)
                                            }
                                        }
                                    }
                                }
                            }
                            if (view == RunPage.Permission) {
                                Text(stringResource(if (locked) R.string.agentui_approval_mode_locked_hint
                                    else R.string.agentui_approval_mode_next_message_hint), Modifier.padding(12.dp),
                                    color = colors.secondaryContent, fontWeight = FontWeight.Normal, fontSize = 13.sp)
                                Text(stringResource(when (selectedMode) {
                                    "safe" -> R.string.agentui_risk_mode_safe_desc
                                    "conservative-auto" -> R.string.agentui_risk_mode_conservative_auto_desc
                                    "full-auto" -> R.string.agentui_risk_mode_full_auto_desc
                                    else -> R.string.agentui_risk_mode_recommended_desc
                                }), Modifier.padding(horizontal = 12.dp), color = colors.secondaryContent, fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}
