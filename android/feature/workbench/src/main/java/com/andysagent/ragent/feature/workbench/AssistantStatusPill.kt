package com.andysagent.ragent.feature.workbench

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.*
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.util.lerp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.feature.organization.presentation.ButlerUiState
import com.andysagent.ragent.feature.organization.presentation.ButlerVoicePhase
import kotlin.math.PI
import kotlin.math.roundToInt
import kotlin.math.sin

/** null hides the pill, an empty string shows the nonverbal waiting indicator. */
@Composable
internal fun assistantStatus(ui: ButlerUiState, voice: Boolean, denied: Boolean, noSpeechService: Boolean): String? {
    val turn = ui.pendingHomeTurn
    if (turn != null) {
        val activity by key(turn) { turn.activity.collectAsStateWithLifecycle() }
        return when (activity) {
            null -> null
            "overview" -> stringResource(R.string.ragent_home_activity_overview)
            "sessions" -> stringResource(R.string.ragent_home_activity_sessions)
            "runtime" -> stringResource(R.string.ragent_home_activity_runtime)
            "approval" -> stringResource(R.string.ragent_home_activity_approval)
            else -> ""
        }
    }
    return when {
        !voice -> null
        denied -> stringResource(R.string.ragent_home_mic_access)
        noSpeechService -> stringResource(R.string.ragent_home_speech_unavailable)
        ui.voicePhase == ButlerVoicePhase.LISTENING -> stringResource(R.string.ragent_home_listen)
        ui.voicePhase == ButlerVoicePhase.INTERRUPTED -> stringResource(R.string.ragent_home_paused)
        ui.voicePhase == ButlerVoicePhase.SPEAKING -> stringResource(R.string.ragent_home_speaking)
        ui.voicePhase == ButlerVoicePhase.ASR_ERROR -> ui.clarificationPrompt ?: stringResource(R.string.ragent_home_repeat)
        ui.voicePhase == ButlerVoicePhase.THINKING || ui.voicePhase == ButlerVoicePhase.CREATING_SESSION -> ""
        else -> ui.voiceError
    }
}

@Composable
internal fun AssistantStatusPill(
    status: String?, visibility: MutableTransitionState<Boolean>, backdrop: GraphicsLayer,
    backdropOrigin: () -> Offset, onPermission: (() -> Unit)?, modifier: Modifier,
) {
    val colors = LocalRagentColors.current
    val motion = motionPolicy()
    val full = motion.preference == MotionPreference.Full
    val duration = motion.duration(RagentMotion.Feedback)
    var previous by remember { mutableStateOf("" to false) }
    val caption = if (status == null) previous else status to (onPermission != null)
    if (status != null) SideEffect { previous = caption }
    AnimatedVisibility(visibleState = visibility, modifier = modifier.offset(y = (-3).dp),
        enter = fadeIn(tween(if (full) 84 else duration)),
        exit = fadeOut(tween(if (full) 74 else duration, delayMillis = if (full) 156 else 0))) {
        // One reversible path. Interrupting an exit resumes at the current bead size.
        val phase = transition.animateFloat(transitionSpec = {
            if (!full) snap() else tween(if (targetState == EnterExitState.Visible) 380 else 230,
                easing = LinearEasing)
        }, label = "status bead") { if (it == EnterExitState.Visible || !full) 1f else 0f }
        val glassWidth = remember { mutableIntStateOf(0) }
        var position by remember { mutableStateOf(Offset.Zero) }
        val veil = remember(colors.paper) {
            Brush.verticalGradient(listOf(colors.paper, colors.paper.copy(alpha = .64f), colors.paper.copy(alpha = 0f)))
        }
        // Overlay only. Neither a temporary status nor its fade changes the
        // transcript's viewport or scroll anchor. The badge clears on scroll.
        Box(Modifier.fillMaxWidth().drawBehind { drawRect(veil) }.padding(bottom = 10.dp),
            contentAlignment = Alignment.TopCenter) {
            val action = if (onPermission == null) Modifier else
                Modifier.clickable(role = Role.Button, onClick = onPermission)
            Box(Modifier.widthIn(max = 274.dp).heightIn(min = 30.dp).then(action),
                contentAlignment = Alignment.Center) {
                Box(Modifier.matchParentSize().beadFrame(phase)) {
                    AgentoFrostedGlassBox(
                        modifier = Modifier.fillMaxSize().onSizeChanged { glassWidth.intValue = it.width }
                            .onGloballyPositioned { position = it.positionInRoot() },
                        shape = AgentoShapes.Pill, material = AgentoGlassMaterial.ContentRegular,
                        surface = AgentoGlassSurface.Tinted(colors.surfaceHigh.copy(alpha = .72f)),
                        blurRadius = 12.dp, backdropTone = AgentoBackdropTone.QuietHeader,
                        backdropLayer = backdrop, backdropOffsetProvider = { (backdropOrigin() - position).round() },
                        shadowElevation = 4.dp, shadowAlpha = .06f, textureAlpha = .45f,
                    ) {}
                }
                AnimatedContent(caption, contentAlignment = Alignment.Center, label = "status caption",
                    transitionSpec = {
                        // Keep dots until the wider label fits. In reverse the dots
                        // can take over before the larger glass starts to contract.
                        val widening = targetState.first.length > initialState.first.length
                        val handoff = if (full && widening) 116 else 0
                        (fadeIn(tween(if (full) 104 else duration, handoff)) togetherWith
                            fadeOut(tween(if (full) 84 else duration, handoff))).using(
                            SizeTransform(clip = false) { _, _ ->
                                if (full) tween(205, if (widening) 0 else 44) else snap()
                            })
                    }) { (label, permission) ->
                    Box(Modifier.graphicsLayer {
                        // Preserve glyph size and never expose a clipped word while
                        // either the shell or its target width is still catching up.
                        val room = (glassWidth.intValue - size.width) / density
                        alpha = phase.value.smooth(.425f, .655f) * room.smooth(-18f, -3f)
                    }) {
                        if (label.isEmpty()) WaitingDots()
                        else Text(label, Modifier.padding(horizontal = 13.dp, vertical = 3.dp),
                            style = MaterialTheme.typography.labelMedium, maxLines = 1, softWrap = false,
                            overflow = TextOverflow.Ellipsis,
                            color = if (permission) colors.accentPrimary else colors.secondaryContent)
                    }
                }
            }
        }
    }
}

private fun Float.smooth(start: Float, end: Float): Float {
    val t = ((this - start) / (end - start)).coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}

// Only the frosted background remeasures. The actual bounds determine the
// corner radii, shadow and backdrop sample, even for the initial 12 × 11dp bead.
private fun Modifier.beadFrame(phase: State<Float>) = layout { measurable, bounds ->
    val t = phase.value
    val fall = t.smooth(0f, .23f)
    val spread = t.smooth(.23f, .56f)
    val rebound = t.smooth(.56f, .78f)
    val settle = t.smooth(.78f, 1f)
    val width = lerp(12f + 14f * fall, bounds.maxWidth / density + 3.5f, spread) - 4.5f * rebound + settle
    val height = lerp(11f + 18f * fall, bounds.maxHeight / density - 2f, spread) + 2.5f * rebound - .5f * settle
    val drop = -10f + 9f * fall + 2f * spread - rebound
    val glass = measurable.measure(Constraints.fixed(width.dp.roundToPx(), height.dp.roundToPx()))
    layout(bounds.maxWidth, bounds.maxHeight) {
        glass.place((bounds.maxWidth - glass.width) / 2,
            ((bounds.maxHeight - glass.height) / 2f + drop.dp.toPx()).roundToInt())
    }
}

@Composable
private fun WaitingDots() {
    val color = LocalRagentColors.current.secondaryContent
    val description = stringResource(R.string.ragent_home_running)
    val phase = if (motionPolicy().preference == MotionPreference.Full) {
        rememberInfiniteTransition(label = "thinking").animateFloat(
            initialValue = 0f, targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(1150, easing = LinearEasing)), label = "wave",
        )
    } else null
    Canvas(Modifier.size(54.dp, 30.dp).semantics { contentDescription = description }) {
        repeat(3) { index ->
            val t = ((phase?.value ?: 0f) - .145f * index).coerceIn(0f, .56f)
            val wave = sin(PI.toFloat() * t / .56f)
            val lift = wave * wave
            drawCircle(color, radius = 2.75.dp.toPx(),
                center = center + Offset((index - 1) * 9.5.dp.toPx(), -lift * 2.8.dp.toPx()),
                alpha = if (phase == null) .72f else .44f + .52f * lift)
        }
    }
}
