package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

enum class AgentoAuraPhase {
    Idle,
    Start,
    Running,
    WaitingApproval,
    Completed,
    Error,
    Listening,
    Thinking,
    Speaking,
}

enum class AgentoAuraSemanticTone {
    Brand,
    Waiting,
    Success,
    Error,
    Voice,
}

data class AgentoAuraOptics(
    val intensity: Float,
    val reach: Float,
    val prism: Float,
    val surge: Float,
    val speed: Float,
    val semanticTone: AgentoAuraSemanticTone,
    val targetFrameMs: Long,
    val shouldSleep: Boolean,
)

private const val AURA_START_MS = 1100L
private const val AURA_IDLE_SETTLE_MS = 1200L
private const val AURA_APPROVAL_BREATHE_MS = 1600L
private const val AURA_COMPLETE_MS = 1200L
private const val AURA_ERROR_MS = 900L

/** Retained for callers that compute phase parameters. The page wash is static. */
fun computeAgentoAuraOptics(
    phase: AgentoAuraPhase,
    phaseElapsedMs: Long,
    nowMs: Long,
    isDark: Boolean,
    voiceLevel: Float = 0f,
): AgentoAuraOptics {
    val elapsed = phaseElapsedMs.coerceAtLeast(0L)
    val level = voiceLevel.coerceIn(0f, 1f)
    val idleRestIntensity = if (isDark) 0.28f else 0.34f
    val runBaseIntensity = if (isDark) 0.52f else 0.66f
    val peakIntensity = if (isDark) 0.68f else 0.82f

    return when (phase) {
        AgentoAuraPhase.Start -> {
            val p = (elapsed.toFloat() / AURA_START_MS).coerceIn(0f, 1f)
            val bell = sin(p * PI.toFloat())
            val settleEase = p.pow(2.2f)
            AgentoAuraOptics(
                intensity = (idleRestIntensity + (peakIntensity - idleRestIntensity) * bell).coerceIn(0f, 1f),
                reach = (0.30f + 0.14f * bell).coerceIn(0.10f, 0.48f),
                prism = (0.42f + 0.42f * bell).coerceIn(0f, 1f),
                surge = (0.58f * (1f - 0.35f * settleEase)).coerceIn(-1f, 1f),
                speed = (2.05f - 0.45f * settleEase).coerceIn(0.2f, 3f),
                semanticTone = AgentoAuraSemanticTone.Brand,
                targetFrameMs = if (p >= 1f) 33L else 16L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Running -> {
            val breath = sin(nowMs * 0.0021f)
            AgentoAuraOptics(
                intensity = (runBaseIntensity + (if (isDark) 0.05f else 0.06f) * breath).coerceIn(0f, 1f),
                reach = (0.34f + 0.03f * breath).coerceIn(0.10f, 0.48f),
                prism = 0.72f,
                surge = 0.06f * (1f + sin(nowMs * 0.0015f)),
                speed = 1.65f,
                semanticTone = AgentoAuraSemanticTone.Brand,
                targetFrameMs = 33L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.WaitingApproval -> {
            val p = (elapsed.toFloat() / AURA_APPROVAL_BREATHE_MS).coerceIn(0f, 1f)
            val settled = elapsed >= AURA_APPROVAL_BREATHE_MS
            val wave = if (!settled) sin(p * PI.toFloat() * 2f) * (1f - 0.35f * p) else 0f
            val holdPulse = sin(nowMs * 0.0016f)
            val holdBase = if (isDark) 0.24f else 0.42f
            AgentoAuraOptics(
                intensity = (holdBase + if (!settled) (if (isDark) 0.05f else 0.07f) * wave else 0.07f * holdPulse).coerceIn(0f, 1f),
                reach = (if (!settled) 0.21f + 0.03f * wave.coerceAtLeast(0f) else 0.22f + 0.035f * holdPulse).coerceIn(0.10f, 0.48f),
                prism = 0.38f,
                surge = if (!settled) 0.14f * wave else 0f,
                speed = if (!settled) 0.85f else 0.72f,
                semanticTone = AgentoAuraSemanticTone.Waiting,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Completed -> {
            val p = (elapsed.toFloat() / AURA_COMPLETE_MS).coerceIn(0f, 1f)
            val settled = elapsed >= AURA_COMPLETE_MS
            val ease = 1f - (1f - p).pow(2.1f)
            val drift = sin(nowMs * 0.00145f)
            val hueDrift = 0.5f + 0.5f * cos(nowMs * 0.00072f)
            val startStr = if (isDark) 0.40f else 0.66f
            val restStr = idleRestIntensity + (if (isDark) 0.085f else 0.095f) * drift
            val restReach = 0.25f + 0.045f * drift
            AgentoAuraOptics(
                intensity = (startStr + (restStr - startStr) * ease).coerceIn(0f, 1f),
                reach = (0.29f + (restReach - 0.29f) * ease).coerceIn(0.10f, 0.48f),
                prism = (0.72f + ((0.56f + 0.22f * hueDrift) - 0.72f) * ease).coerceIn(0f, 1f),
                surge = if (settled) 0f else (-0.42f * (1f - ease * 0.88f)).coerceIn(-1f, 1f),
                speed = (1.65f + (0.88f - 1.65f) * ease).coerceIn(0.2f, 3f),
                semanticTone = if (settled) AgentoAuraSemanticTone.Brand else AgentoAuraSemanticTone.Success,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Error -> {
            val p = (elapsed.toFloat() / AURA_ERROR_MS).coerceIn(0f, 1f)
            val settled = elapsed >= AURA_ERROR_MS
            val ease = 1f - (1f - p).pow(2.2f)
            val drift = sin(nowMs * 0.00145f)
            val hueDrift = 0.5f + 0.5f * cos(nowMs * 0.00072f)
            val peakErr = if (isDark) 0.30f else 0.48f
            val restStr = idleRestIntensity + (if (isDark) 0.085f else 0.095f) * drift
            val restReach = 0.25f + 0.045f * drift
            AgentoAuraOptics(
                intensity = if (settled) restStr.coerceIn(0f, 1f) else (peakErr * (1f - ease)).coerceIn(0f, 1f),
                reach = if (settled) restReach.coerceIn(0.10f, 0.48f) else (0.24f - 0.10f * ease).coerceIn(0.10f, 0.48f),
                prism = if (settled) (0.56f + 0.22f * hueDrift).coerceIn(0f, 1f) else (0.36f * (1f - ease)).coerceIn(0f, 1f),
                surge = if (settled) 0f else (-0.44f * (1f - ease)).coerceIn(-1f, 1f),
                speed = if (settled) 0.85f else (0.95f * (1f - 0.60f * ease)).coerceIn(0.2f, 3f),
                semanticTone = if (settled) AgentoAuraSemanticTone.Brand else AgentoAuraSemanticTone.Error,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Listening -> {
            AgentoAuraOptics(
                intensity = ((if (isDark) 0.48f else 0.58f) + level * 0.34f).coerceIn(0f, 1f),
                reach = (0.34f + level * 0.14f).coerceIn(0.10f, 0.48f),
                prism = (0.68f + level * 0.24f).coerceIn(0f, 1f),
                surge = (0.14f + level * 0.45f).coerceIn(-1f, 1f),
                speed = (1.35f + level * 1.15f).coerceIn(0.2f, 3f),
                semanticTone = AgentoAuraSemanticTone.Voice,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Thinking -> {
            val pulse = 0.5f + 0.5f * cos(nowMs * 0.0026f)
            AgentoAuraOptics(
                intensity = ((if (isDark) 0.48f else 0.60f) + pulse * 0.10f).coerceIn(0f, 1f),
                reach = (0.34f + pulse * 0.04f).coerceIn(0.10f, 0.48f),
                prism = 0.80f,
                surge = 0.18f * pulse,
                speed = 1.65f,
                semanticTone = AgentoAuraSemanticTone.Brand,
                targetFrameMs = 28L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Speaking -> {
            AgentoAuraOptics(
                intensity = ((if (isDark) 0.52f else 0.64f) + level * 0.32f).coerceIn(0f, 1f),
                reach = (0.34f + level * 0.14f).coerceIn(0.10f, 0.48f),
                prism = (0.74f + level * 0.20f).coerceIn(0f, 1f),
                surge = (-0.24f - level * 0.40f).coerceIn(-1f, 1f),
                speed = (1.50f + level * 1.0f).coerceIn(0.2f, 3f),
                semanticTone = AgentoAuraSemanticTone.Voice,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }

        AgentoAuraPhase.Idle -> {
            val p = (elapsed.toFloat() / AURA_IDLE_SETTLE_MS).coerceIn(0f, 1f)
            val ease = 1f - (1f - p).pow(2f)
            val drift = sin(nowMs * 0.00145f)
            val hueDrift = 0.5f + 0.5f * cos(nowMs * 0.00072f)
            val entryStr = if (isDark) 0.36f else 0.44f
            val restStr = idleRestIntensity + (if (isDark) 0.085f else 0.095f) * drift
            val restReach = 0.26f + 0.048f * drift
            AgentoAuraOptics(
                intensity = (entryStr + (restStr - entryStr) * ease).coerceIn(0f, 1f),
                reach = (0.30f + (restReach - 0.30f) * ease).coerceIn(0.10f, 0.48f),
                prism = (0.56f + 0.22f * hueDrift).coerceIn(0f, 1f),
                surge = 0f,
                speed = (1.15f + (0.92f - 1.15f) * ease).coerceIn(0.2f, 3f),
                semanticTone = AgentoAuraSemanticTone.Brand,
                targetFrameMs = 22L,
                shouldSleep = false,
            )
        }
    }
}


/** A single bottom-anchored wash. Both the page and system edge use the same
 * viewport coordinates so there is no seam or duplicate glow at the inset. */
@Composable
fun StaticHorizonAura(
    spec: HorizonEdgeAuraSpec,
    modifier: Modifier = Modifier,
    bottomBleedPx: Float = 0f,
    viewportHeightPx: Float? = null,
    intensity: Float = 1f,
) {
    val colors = LocalRagentColors.current
    val dark = colors.canvas.red < .5f
    val tone = when (spec.phase) {
        AgentoAuraPhase.WaitingApproval -> colors.waiting
        AgentoAuraPhase.Error -> colors.error
        AgentoAuraPhase.Completed -> colors.success
        else -> if (dark) Color(0xFF324D8C) else Color(0xFF557DD7)
    }
    val alpha = (if (dark) .24f else .10f) *
        when (spec.ownerKey) {
            "home" -> .36f
            "chat" -> .32f
            else -> 1f
        } * intensity.coerceIn(0f, 1f)
    Canvas(modifier.fillMaxSize().testTag("agento-horizon-aura")) {
        val bottom = size.height + bottomBleedPx
        val height = (viewportHeightPx ?: bottom) * spec.heightFraction.coerceIn(0f, .17f)
        if (size.width <= 0f || height <= 0f || alpha <= 0f) return@Canvas
        drawRect(Brush.verticalGradient(
            colors = listOf(tone.copy(alpha = 0f), tone.copy(alpha = alpha)),
            startY = bottom - height,
            endY = bottom,
        ))
    }
}

@Suppress("UNUSED_PARAMETER")
@Composable
fun AgentoHorizonAura(
    phase: AgentoAuraPhase,
    modifier: Modifier = Modifier,
    voiceLevel: Float = 0f,
    ambientIntensity: Float = 1f,
    heightFraction: Float = .17f,
    bottomBleedPx: Float = 0f,
    renderHeightOverridePx: Float? = null,
    verticalOffsetPx: Float = 0f,
) {
    StaticHorizonAura(
        spec = HorizonEdgeAuraSpec("chat", phase, heightFraction),
        modifier = modifier,
        bottomBleedPx = bottomBleedPx,
        viewportHeightPx = renderHeightOverridePx,
        intensity = ambientIntensity,
    )
}

internal val DefaultAuraBrandRgb: Color = AgentoFrostedTokens.BrandPrimary
