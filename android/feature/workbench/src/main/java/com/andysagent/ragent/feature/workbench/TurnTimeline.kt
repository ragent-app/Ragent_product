package com.andysagent.ragent.feature.workbench

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.agentui.AgentMarkdown
import com.andysagent.ragent.core.agentui.AgentoMarkdownTokens
import com.andysagent.ragent.core.agentui.AgentMessageActionBar
import com.andysagent.ragent.core.agentui.AgentStreamingMessage
import com.andysagent.ragent.core.agentui.ClassicForkIcon
import com.andysagent.ragent.core.agentui.FinalizedMarkdownMessage
import com.andysagent.ragent.core.agentui.MessageSourcesStrip
import com.andysagent.ragent.core.agentui.WebLinkMeta
import com.andysagent.ragent.core.agentui.collapsedBubbleFadeMask
import com.andysagent.ragent.core.agentui.extractPreviewCandidateUrls
import com.andysagent.ragent.core.agentui.parseBlocksFast
import com.andysagent.ragent.core.agentui.toWebLinkMetaMap
import com.andysagent.ragent.core.agentui.R as AgentUiR
import com.andysagent.ragent.core.designsystem.AgentoArtifactSurface
import com.andysagent.ragent.core.designsystem.AgentoBreathingDot
import com.andysagent.ragent.core.designsystem.AgentoButton
import com.andysagent.ragent.core.designsystem.AgentoFrostedModalBottomSheet
import com.andysagent.ragent.core.designsystem.AgentoTextField
import com.andysagent.ragent.core.designsystem.LocalModalBottomSheetDismiss
import com.andysagent.ragent.core.designsystem.AgentoProgressBar
import com.andysagent.ragent.core.designsystem.AgentoFrostedGlassBox
import com.andysagent.ragent.core.designsystem.AgentoGlassSurface
import com.andysagent.ragent.core.designsystem.AgentoGlassMaterial
import com.andysagent.ragent.core.designsystem.AgentoBackdropTone
import com.andysagent.ragent.core.designsystem.ragentComposerShadow
import com.andysagent.ragent.core.designsystem.Ragentolors
import com.andysagent.ragent.core.designsystem.AgentoDropdownMenu
import com.andysagent.ragent.core.designsystem.AgentoDropdownMenuItem
import com.andysagent.ragent.core.designsystem.AgentoMotion
import com.andysagent.ragent.core.designsystem.AgentoShapes
import com.andysagent.ragent.core.designsystem.AgentoSpacing
import com.andysagent.ragent.core.designsystem.ChatDesignTokens
import com.andysagent.ragent.core.designsystem.MotionPreference
import com.andysagent.ragent.core.designsystem.motionPolicy
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.RagentTextStyles
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.agentoPressScale
import com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens
import com.andysagent.ragent.core.domain.FileUploadPhase
import com.andysagent.ragent.core.model.AsyncQuestionReply
import com.andysagent.ragent.core.protocol.QuestionReplyEnvelopeCodec
import com.andysagent.ragent.core.timeline.FileChangeItem
import com.andysagent.ragent.core.timeline.PlanStepItem
import com.andysagent.ragent.core.timeline.RunActionUiState
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.core.timeline.TimelineRole
import kotlinx.coroutines.flow.collectLatest

/**
 * Renders a full turn in the Task Canvas (Layer B).
 */
internal fun canShowMessageActions(runStatus: com.andysagent.ragent.core.agentui.AgentRunStatus, historyTransitioning: Boolean, pendingTurn: PendingTurnUiState?, hasAcceptedTurn: Boolean = false): Boolean =
    !historyTransitioning && !hasAcceptedTurn && pendingTurn?.state != PendingTurnState.Sending &&
        runStatus != com.andysagent.ragent.core.agentui.AgentRunStatus.Working &&
        runStatus != com.andysagent.ragent.core.agentui.AgentRunStatus.WaitingApproval

@Composable
fun TurnTimelineView(
    turn: TurnGroup,
    isLastTurn: Boolean,
    onBranch: ((Long, String) -> Unit)?,
    onRestart: ((String) -> Unit)?,
    onEditResend: (String) -> Unit,
    onPlanAction: (String, String) -> Unit,
    onRetryPendingTurn: () -> Unit,
    onOpenFileDiff: (FileDiffDetail) -> Unit,
    modifier: Modifier = Modifier,
    onReport: ((String) -> Unit)? = null,
    showMessageActions: Boolean = true,
    showReadOnlyActions: Boolean = showMessageActions,
    canEditResend: Boolean = true,
    runDuration: (@Composable () -> Unit)? = null,
    runActive: Boolean = false,
    runWaitingApproval: Boolean = false,
    activeAction: (@Composable () -> Unit)? = null,
    onEditAdditional: ((String, String) -> Unit)? = null,
    collaborationActions: Map<String, CollaborationActionPresentation> = emptyMap(),
    onOpenCollaborator: (CollaborationActionPresentation) -> Unit = {},
    submittingAsyncQuestionIds: Set<String> = emptySet(),
    onSubmitAsyncQuestionReplies: ((List<AsyncQuestionReply>, String) -> Unit)? = null,
    answeredAsyncIds: Set<String> = emptySet(),
    onQuickReplyAsyncFollowup: ((String, String) -> Unit)? = null,
    onRevisePlan: ((TimelineItem.Plan) -> Unit)? = null,
    actionablePlanId: String? = null,
    onOpenRunSettings: (() -> Unit)? = null,
    pendingAnswers: PendingAnswers = remember { PendingAnswers() },
    activeActionState: RunActionUiState? = null,
    runSending: Boolean = false,
    settledTerminalStatus: AgentRunStatus? = null,
    elapsedSecondsProvider: (() -> Long)? = null,
    settledDurationMillis: Long? = null,
    settledDurationFormatted: String? = null,
    hasSettledDurationHeader: Boolean = false,
    onFocusPendingRequest: (() -> Unit)? = null,
    onOpenRunDetails: (() -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val timelineUriHandler = LocalTimelineUriHandler.current ?: LocalUriHandler.current
    CompositionLocalProvider(LocalUriHandler provides timelineUriHandler) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // 1. User Prompt Block
        turn.userPrompt?.let { prompt ->
            UserPromptBlock(
                prompt = prompt,
                onBranch = onBranch?.takeIf { prompt.seq > 0L }?.let { branch -> { branch(prompt.seq, "user-continue") } },
                onEditResend = { onEditResend(prompt.text.editablePrompt()) },
                onRetry = onRetryPendingTurn,
                showMessageActions = showMessageActions,
                showReadOnlyActions = showReadOnlyActions,
                canEditResend = canEditResend,
            )
        }

        if (turn.entries.isNotEmpty() || runActive || runDuration != null || hasSettledDurationHeader || settledTerminalStatus != null) {
            val timelineEntries = remember(turn.entries) { deduplicateAssistantAttachmentMirrors(turn.entries) }
            val pendingSteerUsers = timelineEntries.filterIsInstance<TimelineItem.Message>().filter {
                it.role == TimelineRole.User &&
                    com.andysagent.ragent.core.timeline.TimelineOrderHelper.isPendingOrFailedDelivery(it.deliveryState)
            }
            val settledEntries = if (pendingSteerUsers.isEmpty()) timelineEntries else timelineEntries.filterNot { it in pendingSteerUsers }
            data class TurnSegmentSlice(val steerPrompt: TimelineItem.Message? = null, val items: List<TimelineItem>)
            val segmentSlices = remember(settledEntries) {
                val slices = mutableListOf<TurnSegmentSlice>()
                var currentPrompt: TimelineItem.Message? = null
                val buffer = mutableListOf<TimelineItem>()
                for (entry in settledEntries) {
                    if (entry is TimelineItem.Message && entry.role == TimelineRole.User) {
                        slices += TurnSegmentSlice(currentPrompt, buffer.toList())
                        buffer.clear()
                        currentPrompt = entry
                    } else {
                        buffer += entry
                    }
                }
                slices += TurnSegmentSlice(currentPrompt, buffer.toList())
                slices.toList()
            }
            val segmentedViews = remember(segmentSlices, runActive, turn.isLive, runDuration, hasSettledDurationHeader, turn.finalAnswer) {
                segmentSlices.mapIndexed { segIdx, slice ->
                    val segActive = runActive && segIdx == segmentSlices.lastIndex
                    val (segProcess, segOutside) = if (segActive) {
                        val protected = slice.items.filter {
                            it.isProtectedAsyncEntry() || it.isProtectedAttachmentEntry() || it.isVisiblePlan() ||
                                (it is TimelineItem.Message && it.role == TimelineRole.User)
                        }
                        val process = slice.items.filterNot { it is TimelineItem.Operation || it in protected }
                        process to protected
                    } else {
                        splitTurnEntries(
                            slice.items,
                            allowTerminalFallback = segIdx < segmentSlices.lastIndex ||
                                (!turn.isLive && (runDuration != null || hasSettledDurationHeader || turn.finalAnswer?.completed == true)),
                        ).let { (process, outside) -> process.filterNot { it is TimelineItem.Operation } to outside }
                    }
                    Triple(slice.steerPrompt, segProcess, segOutside)
                }
            }
            val outsideEntries = segmentedViews.flatMap { it.third }
            val processEntries = segmentedViews.flatMap { it.second }
            val lastCompletedReplyId = outsideEntries.filterIsInstance<TimelineItem.Message>()
                .lastOrNull { it.completed && it.hasVisibleReplyText() && !it.isProtectedAsyncEntry() }?.id
                ?: timelineEntries.filterIsInstance<TimelineItem.Message>()
                    .lastOrNull { it.completed && it.hasVisibleReplyText() && !it.isProtectedAsyncEntry() }?.id
            var expanded by rememberSaveable(turn.requestId ?: turn.id) { mutableStateOf(runActive) }
            var userToggled by rememberSaveable(turn.requestId ?: turn.id) { mutableStateOf(false) }
            LaunchedEffect(runActive) { if (!userToggled) expanded = runActive }
            val toggleDescription = stringResource(if (expanded) R.string.timeline_details_hide else R.string.timeline_details_show)
            val renderEntry: @Composable (TimelineItem) -> Unit = { item -> key(item.id) {
                when (item) {
                    is TimelineItem.Message -> {
                        if (item.role == com.andysagent.ragent.core.timeline.TimelineRole.User) {
                            UserPromptBlock(
                                prompt = TurnUserPrompt(id = item.id, text = item.text, seq = item.seq, requestId = item.requestId,
                                    deliveryState = item.deliveryState,
                                    attachments = item.attachments.mapIndexed { idx, att -> ComposerAttachment(
                                        id = att.assetId ?: "att-$idx", name = att.originalName ?: att.filename ?: "attachment",
                                        mimeType = att.mimeType ?: "application/octet-stream", sizeBytes = att.sizeBytes ?: 0L,
                                        previewUrl = att.downloadUrl ?: att.url, assetId = att.assetId) }),
                                onBranch = onBranch?.takeIf { item.seq > 0L }?.let { branch -> { branch(item.seq, "user-continue") } },
                                onEditResend = {
                                    item.requestId?.let {
                                        onEditAdditional?.invoke(it, item.text.editablePrompt())
                                    }
                                },
                                onRetry = onRetryPendingTurn,
                                showMessageActions = showMessageActions && item.requestId != null && onEditAdditional != null,
                                showReadOnlyActions = showReadOnlyActions,
                                canEditResend = canEditResend && item.requestId != null && onEditAdditional != null,
                            )
                        } else if (item.asyncQuestions.isNotEmpty()) {
                            AsyncQuestionsCardContent(
                                questions = item.asyncQuestions,
                                answers = pendingAnswers,
                                submittingIds = submittingAsyncQuestionIds,
                                onSubmitReplies = { replies, note ->
                                    onSubmitAsyncQuestionReplies?.invoke(replies, note)
                                },
                                modifier = Modifier.padding(vertical = 2.dp),
                            )
                            if (item.attachments.isNotEmpty()) ResultBlock(
                                message = item.copy(text = ""), isLastTurn = false,
                                onBranch = null, onRestart = null, showMessageActions = false,
                            )
                        } else if (item.messageDelivery.equals("async", ignoreCase = true)) {
                            val followupId = "followup:${item.asyncQuestionMessageId ?: item.id}"
                            AsyncFollowupMessageCard(
                                followupId = followupId,
                                submitting = followupId in submittingAsyncQuestionIds,
                                answered = followupId in answeredAsyncIds,
                                onQuickReply = onQuickReplyAsyncFollowup,
                                modifier = Modifier.padding(vertical = 2.dp),
                            ) {
                                ResultBlock(
                                    message = item,
                                    isLastTurn = isLastTurn && item.id == turn.agentMessages.lastOrNull { it.completed }?.id,
                                    allowStreaming = isLastTurn && item.id == turn.entries.lastOrNull {
                                        it is TimelineItem.Message && it.role == TimelineRole.Agent
                                    }?.id,
                                    onBranch = onBranch?.takeIf { item.lastEventSeq > 0L }?.let { branch -> { branch(item.lastEventSeq, "assistant-continue") } },
                                    onRestart = item.requestId?.let { request -> onRestart?.let { restart -> { restart(request) } } },
                                    onReport = onReport?.let { report -> { report(item.text) } },
                                    showMessageActions = showMessageActions,
                                    showReadOnlyActions = showReadOnlyActions,
                                    pauseStreaming = runWaitingApproval,
                                )
                            }
                        } else ResultBlock(item,
                            isLastTurn && item.id == lastCompletedReplyId,
                            onBranch?.takeIf { item.lastEventSeq > 0L }?.let { branch -> { branch(item.lastEventSeq, "assistant-continue") } },
                            item.requestId?.let { request -> onRestart?.let { restart -> { restart(request) } } },
                            onReport = onReport?.let { report -> { report(item.text) } },
                            showMessageActions = showMessageActions,
                            showReadOnlyActions = showReadOnlyActions,
                            pauseStreaming = runWaitingApproval,
                            allowStreaming = isLastTurn && item.id == turn.entries.lastOrNull {
                                it is TimelineItem.Message && it.role == TimelineRole.Agent
                            }?.id)
                    }
                    is TimelineItem.Plan -> PlanBlock(
                        item, onPlanAction, onRevisePlan = onRevisePlan,
                        actionsEnabled = actionablePlanId == item.planId,
                    )
                    is TimelineItem.Operation -> Unit
                    is TimelineItem.Notice -> {
                        val action = collaborationActions[item.id]
                        if (action != null) CollaborationActionRow(item.text, action, onOpenCollaborator)
                        else if (item.text.isNotBlank()) {
                            Text(presentRunNotice(item.text))
                            if (isLastTurn && !runActive && item.text.isBrokerFailure() && onOpenRunSettings != null) {
                                androidx.compose.material3.TextButton(onClick = onOpenRunSettings) {
                                    Text(stringResource(R.string.chat_runtime_options))
                                }
                            }
                        }
                    }
                }
            } }
            fun TimelineItem.alwaysVisible() = this is TimelineItem.Notice &&
                (id.startsWith("collaboration:") || text.isBrokerFailure() || text.isRunCancellation())
            val hasProcessToggle = processEntries.any { !it.alwaysVisible() }
            val hasUnansweredQuestion = outsideEntries.any { entry ->
                entry is TimelineItem.Message &&
                    ("followup:${entry.asyncQuestionMessageId ?: entry.id}" !in answeredAsyncIds) &&
                    entry.asyncQuestions.any { q -> !q.isAnswered }
            }
            val inferredTerminalStatus = settledTerminalStatus ?: when {
                turn.notices.any { it.text.isBrokerFailure() } -> AgentRunStatus.Failed
                turn.notices.any { it.text.isRunCancellation() } -> AgentRunStatus.Cancelled
                else -> null
            }
            val showUnifiedTopHeader = hasProcessToggle || runActive || activeAction != null ||
                runDuration != null || hasSettledDurationHeader || inferredTerminalStatus != null
            if (showUnifiedTopHeader) {
                val waitingForUser = runActive && (runWaitingApproval || hasUnansweredQuestion)
                val headerClick: (() -> Unit)? = when {
                    waitingForUser && onFocusPendingRequest != null -> onFocusPendingRequest
                    hasProcessToggle -> ({ expanded = !expanded; userToggled = true })
                    onOpenRunDetails != null -> onOpenRunDetails
                    else -> null
                }
                val baseRowModifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = ChatDesignTokens.StatusHeaderMinHeight)
                    .let { base -> if (hasProcessToggle) base.testTag("turn-process-toggle") else base }
                    .let { base -> if (headerClick != null) base.clickable(onClick = headerClick) else base }
                    .let { base -> if (hasProcessToggle) base.semantics { contentDescription = toggleDescription } else base }
                Box(modifier = Modifier.fillMaxWidth().testTag("turn-status-header")) {
                    Row(
                        modifier = baseRowModifier,
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(ChatDesignTokens.StatusHeaderGap),
                    ) {
                        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                            when {
                                runActive && activeActionState == null && !runSending && !waitingForUser && activeAction != null -> {
                                    activeAction()
                                }
                                runActive -> {
                                    val isGenericWorking = !runSending && !waitingForUser && (
                                        activeActionState == null ||
                                            (activeActionState.kind == "working" &&
                                                activeActionState.presentationVerb == "working" &&
                                                activeActionState.sentence == "Working on the task")
                                    )
                                    val baseSentence = when {
                                        runSending -> stringResource(R.string.workbench_status_sending)
                                        waitingForUser -> stringResource(R.string.timeline_status_waiting_confirm)
                                        isGenericWorking -> stringResource(R.string.timeline_status_working)
                                        activeActionState != null -> presentRunAction(activeActionState)
                                        else -> stringResource(R.string.timeline_status_working)
                                    }
                                    val concurrentCount = activeActionState?.activeOperationCount ?: 1
                                    val displayText = if (!isGenericWorking && !waitingForUser && !runSending &&
                                        concurrentCount > 1 &&
                                        activeActionState?.kind !in setOf("approval", "question", "provider_retry", "queued")
                                    ) {
                                        stringResource(R.string.timeline_status_concurrent, baseSentence, concurrentCount)
                                    } else baseSentence
                                    val motion = motionPolicy()
                                    val fadeMs = if (motion.preference == MotionPreference.Full) {
                                        ChatDesignTokens.StatusHeaderFadeDurationMs
                                    } else 0
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        AnimatedContent(
                                            targetState = displayText,
                                            modifier = Modifier.weight(1f, fill = false),
                                            transitionSpec = {
                                                fadeIn(tween(fadeMs)) togetherWith fadeOut(tween(fadeMs))
                                            },
                                            label = "turn-status-text-fade",
                                        ) { targetText ->
                                            Text(
                                                text = targetText,
                                                style = MaterialTheme.typography.labelSmall.copy(fontSize = 12.5.sp),
                                                color = if (waitingForUser) colors.primaryContent else colors.secondaryContent,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier
                                                    .testTag("active-run-action")
                                                    .semantics { liveRegion = LiveRegionMode.Polite },
                                            )
                                        }
                                        if (isGenericWorking) {
                                            TopStatusAnimatedDots(color = colors.secondaryContent)
                                        }
                                    }
                                }
                                hasSettledDurationHeader || inferredTerminalStatus != null -> {
                                    val statusWord = when (inferredTerminalStatus) {
                                        AgentRunStatus.Failed -> stringResource(R.string.timeline_status_failed)
                                        AgentRunStatus.Cancelled -> stringResource(R.string.timeline_status_stopped)
                                        else -> stringResource(R.string.timeline_status_completed)
                                    }
                                    val durationClock = when {
                                        settledDurationMillis != null && settledDurationMillis >= 0L ->
                                            formatStatusHeaderClock(settledDurationMillis / 1_000L)
                                        !settledDurationFormatted.isNullOrBlank() -> settledDurationFormatted
                                        else -> ""
                                    }
                                    val settledText = if (durationClock.isNotEmpty()) {
                                        stringResource(R.string.timeline_status_with_duration, statusWord, durationClock)
                                    } else statusWord
                                    Text(
                                        text = settledText,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (inferredTerminalStatus == AgentRunStatus.Failed) colors.error else colors.secondaryContent,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.testTag("run-elapsed"),
                                    )
                                }
                                runDuration != null -> runDuration()
                                else -> Text(
                                    text = stringResource(R.string.timeline_process),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.secondaryContent,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                        if (runActive && elapsedSecondsProvider != null) {
                            TopStatusElapsedTimer(elapsedSecondsProvider = elapsedSecondsProvider, color = colors.secondaryContent)
                        }
                        if (hasProcessToggle || runActive || onOpenRunDetails != null || hasSettledDurationHeader) {
                            AgentoWebIcon(
                                glyph = if (hasProcessToggle && expanded) AgentoWebGlyph.ChevronDown else AgentoWebGlyph.ChevronRight,
                                contentDescription = null,
                                modifier = Modifier.size(ChatDesignTokens.StatusHeaderChevronSize),
                                tint = colors.secondaryContent,
                            )
                        }
                    }
                }
            }
            segmentedViews.forEach { (steerPrompt, segProcess, segOutside) ->
                if (steerPrompt != null) renderEntry(steerPrompt)
                segProcess.forEach { entry ->
                    if (entry.alwaysVisible()) {
                        renderEntry(entry)
                    } else {
                        AnimatedVisibility(expanded) { renderEntry(entry) }
                    }
                }
                segOutside.forEach { renderEntry(it) }
            }
            if (pendingSteerUsers.isNotEmpty()) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(ChatDesignTokens.UserBubbleGroupGap),
                ) {
                    pendingSteerUsers.forEachIndexed { idx, pendingMsg ->
                        val groupPos = when {
                            pendingSteerUsers.size <= 1 -> BubbleGroupPosition.Single
                            idx == 0 -> BubbleGroupPosition.First
                            idx == pendingSteerUsers.lastIndex -> BubbleGroupPosition.Last
                            else -> BubbleGroupPosition.Middle
                        }
                        key(pendingMsg.id) {
                            UserPromptBlock(
                                prompt = TurnUserPrompt(
                                    id = pendingMsg.id,
                                    text = pendingMsg.text,
                                    seq = pendingMsg.seq,
                                    requestId = pendingMsg.requestId,
                                    deliveryState = pendingMsg.deliveryState,
                                    attachments = pendingMsg.attachments.mapIndexed { attIdx, att ->
                                        ComposerAttachment(
                                            id = att.assetId ?: "att-$attIdx",
                                            name = att.originalName ?: att.filename ?: "attachment",
                                            mimeType = att.mimeType ?: "application/octet-stream",
                                            sizeBytes = att.sizeBytes ?: 0L,
                                            previewUrl = att.downloadUrl ?: att.url,
                                            assetId = att.assetId,
                                        )
                                    },
                                ),
                                onBranch = onBranch?.takeIf { pendingMsg.seq > 0L }?.let { branch -> { branch(pendingMsg.seq, "user-continue") } },
                                onEditResend = {
                                    pendingMsg.requestId?.let { onEditAdditional?.invoke(it, pendingMsg.text.editablePrompt()) }
                                },
                                onRetry = onRetryPendingTurn,
                                showMessageActions = showMessageActions && pendingMsg.requestId != null && onEditAdditional != null,
                                showReadOnlyActions = showReadOnlyActions,
                                canEditResend = canEditResend && pendingMsg.requestId != null && onEditAdditional != null,
                                groupPosition = groupPos,
                            )
                        }
                    }
                }
            }
            return@Column
        }

        // 2. Agent Progress / Thought Summary (during active work)
        turn.agentSummary?.takeIf { it.isNotBlank() }?.let { summary ->
            AgentProgressBlock(summaryText = summary)
        }

        // 3. Plan & Steps (Collapsible)
        turn.plans.forEach { plan ->
            key(plan.id) {
                PlanBlock(
                    plan = plan,
                    onPlanAction = onPlanAction,
                    onRevisePlan = onRevisePlan,
                    actionsEnabled = actionablePlanId == plan.planId,
                )
            }
        }

        // 6. Keep every distinct assistant message, including progress before
        // a final reply. Only an update to the same entity replaces its text.
        val answers = turn.agentMessages.ifEmpty { listOfNotNull(turn.finalAnswer ?: turn.streamingAnswer) }
            .map { it.copy(text = displayAgentMessageText(it.text)) }.filter { it.text.isNotBlank() || it.attachments.isNotEmpty() }
        val latestCompleted = answers.indexOfLast { it.completed }
        answers.forEachIndexed { index, message ->
            key(message.id) {
                run {
                    ResultBlock(
                        message = message,
                        isLastTurn = isLastTurn && index == latestCompleted,
                        allowStreaming = isLastTurn && index == answers.lastIndex,
                        onBranch = onBranch?.takeIf { message.lastEventSeq > 0L }?.let { branch -> { branch(message.lastEventSeq, "assistant-continue") } },
                        onRestart = turn.requestId?.let { reqId -> onRestart?.let { restart -> { restart(reqId) } } },
                        onReport = onReport?.let { report -> { report(message.text) } },
                        showMessageActions = showMessageActions,
                        showReadOnlyActions = showReadOnlyActions,
                        pauseStreaming = runWaitingApproval,
                    )
                }
            }
        }
    }
}
}

private fun String.editablePrompt(): String {
    val reply = questionReplyPrefix() ?: return this
    return reply.trailingText.ifBlank { QuestionReplyEnvelopeCodec.formatEditableComposerText(this) }
}

enum class BubbleGroupPosition { Single, First, Middle, Last }

@Composable
private fun TopStatusAnimatedDots(color: Color) {
    val animate = motionPolicy().preference == MotionPreference.Full
    val phase = if (animate) {
        rememberInfiniteTransition(label = "top-status-dots").animateFloat(
            initialValue = 0f,
            targetValue = 3f,
            animationSpec = infiniteRepeatable(tween(1200, easing = LinearEasing), RepeatMode.Restart),
            label = "dot-phase",
        ).value
    } else 1.5f
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        modifier = Modifier.clearAndSetSemantics {},
    ) {
        repeat(3) { index ->
            val distance = kotlin.math.abs((phase - index).let { d -> if (d > 1.5f) 3f - d else d })
            val dotAlpha = if (animate) (0.28f + 0.64f * (1f - distance.coerceIn(0f, 1f))) else 0.55f
            Box(
                modifier = Modifier
                    .size(ChatDesignTokens.StatusHeaderDotSize)
                    .alpha(dotAlpha)
                    .clip(CircleShape)
                    .background(color),
            )
        }
    }
}

@Composable
private fun TopStatusElapsedTimer(
    elapsedSecondsProvider: () -> Long,
    color: Color,
) {
    val seconds = elapsedSecondsProvider()
    if (seconds < 0L) return
    Text(
        text = formatStatusHeaderClock(seconds),
        style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
        color = color,
        maxLines = 1,
        modifier = Modifier.clearAndSetSemantics {},
    )
}

private fun formatStatusHeaderClock(totalSeconds: Long): String {
    val secs = totalSeconds.coerceAtLeast(0L)
    val hours = secs / 3600L
    val mins = (secs % 3600L) / 60L
    val rem = secs % 60L
    return if (hours > 0L) {
        "%d:%02d:%02d".format(hours, mins, rem)
    } else {
        "%02d:%02d".format(mins, rem)
    }
}

/**
 * UserPromptBlock: Right-aligned, capped at 85% of the available width or 520dp.
 * Actions (Copy, Edit, Branch) accessible via long-press menu.
 */
@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
fun UserPromptBlock(
    prompt: TurnUserPrompt,
    onBranch: (() -> Unit)?,
    onEditResend: () -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    showMessageActions: Boolean = true,
    showReadOnlyActions: Boolean = showMessageActions,
    canEditResend: Boolean = true,
    groupPosition: BubbleGroupPosition = BubbleGroupPosition.Single,
) {
    val colors = LocalRagentColors.current
    if (prompt.isReplyReceipt) {
        // History may start after the question. Avoid showing an answer whose secrecy
        // is unknown until the corresponding question has loaded.
        Text(stringResource(R.string.async_question_answered_prefix), modifier.fillMaxWidth(),
            textAlign = TextAlign.End, color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
        return
    }
    val isDark = colors.canvas.red < 0.5f
    val bubbleColor = if (isDark) {
        if (colors.surfaceHigh.alpha >= 0.99f) colors.surfaceHigh else Color(0xFF1C1C22)
    } else {
        if (colors.surfaceHigh.alpha >= 0.99f) colors.surfaceHigh else Color(0xFFE9EBF1)
    }
    val outerCorner = ChatDesignTokens.UserBubbleOuterCorner
    val innerCorner = ChatDesignTokens.UserBubbleInnerCorner
    val bubbleShape = when (groupPosition) {
        BubbleGroupPosition.Single -> RoundedCornerShape(outerCorner)
        BubbleGroupPosition.First -> RoundedCornerShape(
            topStart = outerCorner, topEnd = outerCorner, bottomStart = outerCorner, bottomEnd = innerCorner,
        )
        BubbleGroupPosition.Middle -> RoundedCornerShape(
            topStart = outerCorner, topEnd = innerCorner, bottomStart = outerCorner, bottomEnd = innerCorner,
        )
        BubbleGroupPosition.Last -> RoundedCornerShape(
            topStart = outerCorner, topEnd = innerCorner, bottomStart = outerCorner, bottomEnd = outerCorner,
        )
    }
    val clipboardManager = LocalClipboardManager.current
    var menuExpanded by remember { mutableStateOf(false) }

    var isExpanded by rememberSaveable(prompt.id) { mutableStateOf(false) }
    val collapsedHeightPx = with(LocalDensity.current) { 160.dp.roundToPx() }

    BoxWithConstraints(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.CenterEnd,
    ) {
        val maxBubbleWidth = (maxWidth * ChatDesignTokens.UserBubbleMaxWidthFraction).coerceAtMost(ChatDesignTokens.UserBubbleMaxWidth)
        var isClipped by remember(prompt.id, prompt.text, maxBubbleWidth, collapsedHeightPx) { mutableStateOf(false) }

        Column(
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            UserAttachmentPreviews(prompt.attachments, maxBubbleWidth)

            if (prompt.isSending && prompt.attachments.isNotEmpty()) {
                val progress = prompt.attachmentUploadProgress
                val hasTransferProgress = progress != null && progress.phase in setOf(
                    FileUploadPhase.TRANSFERRING,
                    FileUploadPhase.RETRYING,
                    FileUploadPhase.VERIFYING,
                    FileUploadPhase.CONFIRMED,
                )
                Text(
                    text = if (progress?.phase == FileUploadPhase.RETRYING) {
                        stringResource(R.string.workbench_upload_retrying)
                    } else if (progress?.phase == FileUploadPhase.VERIFYING) {
                        stringResource(R.string.workbench_upload_verifying)
                    } else if (hasTransferProgress) {
                        stringResource(
                            R.string.workbench_upload_progress,
                            ((progress!!.fraction * 100f).toInt()).coerceIn(0, 100),
                        )
                    } else stringResource(R.string.workbench_upload_preparing),
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.secondaryContent,
                )
            }

            if (prompt.text.isNotBlank() || prompt.attachments.isEmpty()) Box {
                Surface(
                    modifier = Modifier
                        .widthIn(min = 48.dp, max = maxBubbleWidth)
                        .defaultMinSize(minHeight = ChatDesignTokens.UserBubbleMinHeight)
                        .testTag("user-message-bubble-${prompt.id}")
                        .clip(bubbleShape)
                        .agentoPressScale(pressedScale = 0.985f, onClick = {},
                            onLongClick = if (showMessageActions || showReadOnlyActions) ({ menuExpanded = true }) else null),
                    shape = bubbleShape,
                    color = bubbleColor,
                    contentColor = colors.primaryContent,
                    shadowElevation = 0.dp,
                ) {
                    val parsedEnvelope = remember(prompt.text) { prompt.text.questionReplyPrefix() }
                    Box(
                        modifier = Modifier.defaultMinSize(minHeight = ChatDesignTokens.UserBubbleMinHeight),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        Column(
                            modifier = Modifier.padding(
                                horizontal = ChatDesignTokens.UserBubbleHorizontalPadding,
                                vertical = ChatDesignTokens.UserBubbleVerticalPadding,
                            ),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                        if (parsedEnvelope != null) {
                            ReplyEnvelopeChips(
                                replies = parsedEnvelope.replies,
                                malformed = parsedEnvelope.isMalformed,
                            )
                        }
                        val markdownBody = parsedEnvelope?.trailingText ?: prompt.text
                        if (markdownBody.isNotBlank()) {
                            val linkMetadata = rememberResolvedMessageLinkMetadata(
                                messageId = prompt.id,
                                markdown = markdownBody,
                                completed = !prompt.isPending,
                                baseMetadata = emptyMap(),
                            )
                            Box(
                                modifier = Modifier
                                    .then(
                                        if (!isExpanded) {
                                            Modifier.heightIn(max = 160.dp).clip(RoundedCornerShape(4.dp))
                                        } else Modifier
                                    )
                                    .collapsedBubbleFadeMask(!isExpanded && isClipped),
                            ) {
                                AgentMarkdown(
                                    markdown = markdownBody,
                                    isStreaming = false,
                                    fillWidth = false,
                                    linkMetadata = linkMetadata,
                                    modifier = Modifier.onSizeChanged { size ->
                                        if (!isExpanded) isClipped = size.height >= collapsedHeightPx
                                    },
                                )
                            }
                        }

                        if (isClipped || isExpanded) {
                            Row(
                                modifier = Modifier
                                    .clickable { isExpanded = !isExpanded }
                                    .padding(vertical = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Text(
                                    text = stringResource(if (isExpanded) AgentUiR.string.agentui_collapse else AgentUiR.string.agentui_expand),
                                    style = MaterialTheme.typography.labelMedium.copy(
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.secondaryContent,
                                    ),
                                )
                                AgentoWebIcon(
                                    glyph = AgentoWebGlyph.ChevronDown,
                                    contentDescription = null,
                                    modifier = Modifier
                                        .size(12.dp)
                                        .rotate(if (isExpanded) 180f else 0f),
                                    tint = colors.secondaryContent,
                                )
                            }
                        }
                    }
                }
            }

                // Long-press context dropdown
                AgentoDropdownMenu(
                    expanded = menuExpanded && (showMessageActions || showReadOnlyActions),
                    onDismissRequest = { menuExpanded = false },
                    opaqueFallback = true,
                ) {
                    AgentoDropdownMenuItem(
                        text = stringResource(AgentUiR.string.agentui_copy),
                        onClick = {
                            menuExpanded = false
                            clipboardManager.setText(
                                AnnotatedString(prompt.text.readablePrompt()),
                            )
                        },
                        leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Copy, null) },
                    )
                    if (showMessageActions && onBranch != null) AgentoDropdownMenuItem(
                        text = stringResource(AgentUiR.string.agentui_branch),
                        onClick = { menuExpanded = false; onBranch() },
                        leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Fork, null, modifier = Modifier.size(16.dp)) },
                    )
                    if (showMessageActions && canEditResend) AgentoDropdownMenuItem(
                        text = stringResource(AgentUiR.string.agentui_edit_and_resend),
                        onClick = {
                            menuExpanded = false
                            onEditResend()
                        },
                        leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Edit, null) },
                    )
                }
            }

            val deliveryBadgeState = com.andysagent.ragent.core.timeline.TimelineOrderHelper.normalizeDeliveryState(prompt.deliveryState)
            if (!prompt.pendingFailed && (deliveryBadgeState == "pending_acceptance" || deliveryBadgeState == "failed")) {
                Text(
                    text = stringResource(
                        if (deliveryBadgeState == "failed") R.string.timeline_delivery_failed
                        else R.string.timeline_delivery_pending_acceptance,
                    ),
                    style = MaterialTheme.typography.labelSmall,
                    color = if (deliveryBadgeState == "failed") colors.error else colors.secondaryContent,
                    textAlign = TextAlign.End,
                )
            }

            // Pending failed state hint
            if (prompt.pendingFailed) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = prompt.pendingError ?: stringResource(R.string.timeline_send_failed),
                        modifier = Modifier.weight(1f, fill = false),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.error,
                        textAlign = TextAlign.End,
                    )
                    AgentoButton(
                        text = stringResource(R.string.timeline_retry),
                        onClick = onRetry,
                        secondary = true,
                    )
                }
            }
        }
    }
}

/**
 * AgentProgressBlock: Direct on canvas, quiet narration.
 */
@Composable
fun AgentProgressBlock(
    summaryText: String,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            text = summaryText,
            style = MaterialTheme.typography.bodyMedium.copy(
                fontSize = 13.5.sp,
                lineHeight = 18.sp,
            ),
            color = colors.secondaryContent,
        )
    }
}

@Composable
internal fun ThinkingRow(operation: TimelineItem.Operation) {
    val colors = LocalRagentColors.current
    val isDark = colors.canvas.red < 0.5f
    val hasDetail = operation.detail.isNotBlank()
    val active = operation.status == TimelineOperationStatus.InProgress || operation.status == TimelineOperationStatus.Pending
    var expanded by rememberSaveable(operation.id) { mutableStateOf(active && hasDetail) }
    val scrollState = rememberScrollState()
    LaunchedEffect(operation.id, active, hasDetail) {
        expanded = active && hasDetail
    }
    LaunchedEffect(operation.id, active, expanded) {
        if (active && expanded) snapshotFlow { scrollState.maxValue }.collectLatest { max ->
            scrollState.animateScrollTo(max)
        }
    }
    val previewLine = remember(operation.detail) {
        operation.detail.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }.orEmpty()
    }
    val toggleLabel = stringResource(if (expanded) R.string.timeline_details_hide else R.string.timeline_details_show)
    Column(Modifier.fillMaxWidth().testTag("thinking-row")) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 40.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(if (expanded || active) (if (isDark) Color(0xFF141418) else colors.surfaceLow) else Color.Transparent)
                .then(
                    if (expanded || active) Modifier.border(0.5.dp, colors.subtleOutline, RoundedCornerShape(10.dp))
                    else Modifier
                )
                .clickable(enabled = hasDetail) { expanded = !expanded }
                .semantics { contentDescription = toggleLabel }
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (active) {
                AgentoBreathingDot(color = colors.stateRunning, size = 6.dp)
            }
            Text(
                text = stringResource(R.string.timeline_thinking),
                style = MaterialTheme.typography.bodySmall.copy(
                    fontWeight = if (active || expanded) FontWeight.SemiBold else FontWeight.Medium,
                ),
                color = if (active) colors.primaryContent else colors.secondaryContent,
                maxLines = 1,
            )
            if (!expanded && hasDetail && previewLine.isNotEmpty()) {
                Text(
                    text = previewLine,
                    modifier = Modifier.weight(1f, fill = false),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.tertiaryContent,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            } else {
                Spacer(Modifier.weight(1f))
            }
            if (hasDetail) {
                AgentoWebIcon(
                    glyph = if (expanded) AgentoWebGlyph.ChevronDown else AgentoWebGlyph.ChevronRight,
                    contentDescription = null,
                    modifier = Modifier.size(14.dp),
                    tint = colors.secondaryContent,
                )
            }
        }
        AnimatedVisibility(expanded && hasDetail) {
            SelectionContainer(
                Modifier
                    .heightIn(max = 220.dp)
                    .verticalScroll(scrollState)
                    .testTag("thinking-content"),
            ) {
                Text(
                    text = operation.detail,
                    modifier = Modifier
                        .fillMaxWidth()
                        .drawBehind {
                            drawRoundRect(
                                color = if (active) colors.stateRunning.copy(alpha = 0.55f) else colors.subtleOutline,
                                topLeft = Offset(3.dp.toPx(), 4.dp.toPx()),
                                size = Size(2.dp.toPx(), (size.height - 8.dp.toPx()).coerceAtLeast(4.dp.toPx())),
                                cornerRadius = CornerRadius(1.dp.toPx(), 1.dp.toPx()),
                            )
                        }
                        .padding(start = 11.dp, end = 6.dp, top = 4.dp, bottom = 6.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.secondaryContent,
                )
            }
        }
    }
}

/**
 * OperationGroup: Focus Block discipline.
 * Default shows only a 1-line running summary. Tap to expand into details.
 */
@Composable
fun OperationGroup(
    summary: TurnOperationSummary,
    onOpenFileDiff: (FileDiffDetail) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    val isDark = colors.canvas.red < 0.5f
    var expanded by rememberSaveable { mutableStateOf(false) }
    val toggleLabel = stringResource(if (expanded) R.string.timeline_details_hide else R.string.timeline_details_show)
    val summaryStatus = when {
        summary.failedCount > 0 -> stringResource(R.string.timeline_failed)
        summary.isWorking -> stringResource(R.string.timeline_running)
        else -> null
    }
    val primaryKind = summary.operations.firstOrNull()?.kind
    val glyph = when (primaryKind) {
        com.andysagent.ragent.core.timeline.TimelineOperationKind.Command -> AgentoWebGlyph.Terminal
        com.andysagent.ragent.core.timeline.TimelineOperationKind.FileEdit -> AgentoWebGlyph.Folder
        com.andysagent.ragent.core.timeline.TimelineOperationKind.SubAgent -> AgentoWebGlyph.Agent
        com.andysagent.ragent.core.timeline.TimelineOperationKind.Tool -> AgentoWebGlyph.Settings
        else -> AgentoWebGlyph.File
    }
    AgentoFrostedGlassBox(
        modifier = modifier.fillMaxWidth().ragentComposerShadow(RoundedCornerShape(16.dp)),
        shape = RoundedCornerShape(16.dp),
        surface = AgentoGlassSurface.Neutral,
        blurRadius = AgentoFrostedTokens.BlurNavigation,
        material = AgentoGlassMaterial.LiquidClear,
        backdropTone = AgentoBackdropTone.QuietHeader,
        specularBrush = if (isDark) AgentoFrostedTokens.SpecularBorderDark else AgentoFrostedTokens.SpecularBorderLight,
        showTopHairline = true,
        hasShadow = false,
    ) {
        Column(Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .agentoPressScale(pressedScale = 0.985f, onClick = { expanded = !expanded })
                    .testTag("operation-toggle")
                    .semantics { contentDescription = listOfNotNull(summary.summaryText, summaryStatus, toggleLabel).joinToString(", ") }
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                AgentoWebIcon(glyph, null, modifier = Modifier.size(17.dp),
                    tint = if (summary.isWorking) colors.accentPrimary else colors.secondaryContent)
                Text(summary.summaryText, modifier = Modifier.weight(1f),
                    style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp, fontWeight = FontWeight.Medium),
                    color = colors.primaryContent, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (summary.failedCount > 0) {
                    Text(stringResource(R.string.timeline_failed), color = colors.error,
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium), maxLines = 1)
                }
                AgentoWebIcon(AgentoWebGlyph.ChevronDown, null,
                    modifier = Modifier.size(15.dp).rotate(if (expanded) 180f else 0f), tint = colors.secondaryContent)
            }
            AnimatedVisibility(
                visible = expanded,
                enter = expandVertically(spring(dampingRatio = 0.88f), expandFrom = Alignment.Top) + fadeIn(),
                exit = shrinkVertically(spring(dampingRatio = 0.88f), shrinkTowards = Alignment.Top) + fadeOut(),
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().background(colors.primaryContent.copy(alpha = if (isDark) 0.045f else 0.025f))
                        .padding(horizontal = 14.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    summary.operations.forEach { op ->
                        OperationItemRow(op, showTitle = summary.operations.size != 1 || op.title != summary.summaryText,
                            showStatus = summary.operations.size != 1 || summary.failedCount == 0)
                        op.fileChanges.forEach { file ->
                            AgentoButton(text = file.path, secondary = true, onClick = {
                                onOpenFileDiff(FileDiffDetail(path = file.path, additions = file.additions,
                                    deletions = file.deletions, diffContent = file.diffSummary))
                            })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OperationItemRow(operation: TimelineItem.Operation, showTitle: Boolean, showStatus: Boolean) {
    val colors = LocalRagentColors.current
    val statusText = stringResource(when (operation.status) {
        TimelineOperationStatus.Completed -> R.string.timeline_done
        TimelineOperationStatus.Failed -> R.string.timeline_failed
        TimelineOperationStatus.InProgress -> R.string.timeline_running
        TimelineOperationStatus.Pending -> R.string.timeline_pending
    })
    val statusColor = when (operation.status) {
        TimelineOperationStatus.Completed -> colors.statusSuccess
        TimelineOperationStatus.Failed -> colors.error
        TimelineOperationStatus.InProgress -> colors.accentPrimary
        TimelineOperationStatus.Pending -> colors.secondaryContent
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (showTitle || showStatus) Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (showTitle) Text(operation.title, Modifier.weight(1f),
                style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold), color = colors.primaryContent)
            if (showStatus) Text(statusText, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Medium), color = statusColor)
        }
        if (operation.detail.isNotBlank()) {
            Text(operation.detail, style = MaterialTheme.typography.bodySmall, color = colors.secondaryContent)
        }
        val inputLabel = stringResource(R.string.timeline_input)
        val outputLabel = stringResource(R.string.timeline_output)
        listOf(inputLabel to operation.inputJson, outputLabel to operation.outputJson)
            .filter { (_, body) -> !body.isNullOrBlank() && body != operation.detail }
            .forEach { (label, body) ->
                Text(label, style = MaterialTheme.typography.labelSmall, color = colors.secondaryContent)
                SelectionContainer {
                    Text(body.orEmpty(), style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, lineHeight = 18.sp),
                        color = colors.primaryContent)
                }
            }
        operation.exitCode?.let { code ->
            Text(stringResource(R.string.timeline_exit_code, code), style = MaterialTheme.typography.labelSmall,
                color = if (code == 0) colors.secondaryContent else colors.error)
        }
    }
}

/**
 * Markdown proposals and step-only trackers share the same timeline card.
 */
private fun planStateLabel(state: String): Int = when (state.lowercase()) {
    "awaiting_decision", "ready" -> R.string.ct_plan_waiting
    "revising" -> R.string.ct_plan_revising
    "approved" -> R.string.ct_plan_approved
    "active", "running", "executing", "in_progress" -> R.string.ct_plan_executing
    "completed", "complete", "done" -> R.string.ct_plan_completed
    "superseded" -> R.string.ct_plan_updated
    "cancelled", "canceled" -> R.string.ct_plan_cancelled
    "failed" -> R.string.ct_plan_failed
    else -> R.string.ct_plan_drafting
}

@Composable
private fun TimelineItem.Plan.displayTitle(): String = title.takeUnless {
    it.isBlank() || it.equals("Codex plan", true) || it.equals("Implementation plan", true)
} ?: stringResource(R.string.ct_plan_title)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PlanBlock(
    plan: TimelineItem.Plan,
    onPlanAction: (String, String) -> Unit,
    modifier: Modifier = Modifier,
    onRevisePlan: ((TimelineItem.Plan) -> Unit)? = null,
    actionsEnabled: Boolean = true,
) {
    val colors = LocalRagentColors.current
    val clipboard = LocalClipboardManager.current
    val body = plan.bodyMarkdown.trim()
    val copyText = remember(body, plan.items) {
        body.ifBlank {
            plan.items.mapIndexed { index, step ->
                val mark = if (step.status.equals("completed", true)) "[x] " else ""
                "${index + 1}. $mark${step.text}"
            }.joinToString("\n")
        }
    }
    val title = plan.displayTitle()
    val stateLabel = planStateLabel(plan.state)
    val tone = when (stateLabel) {
        R.string.ct_plan_completed -> colors.success
        R.string.ct_plan_failed -> colors.error
        R.string.ct_plan_updated, R.string.ct_plan_cancelled -> colors.secondaryContent
        else -> colors.accentPrimary
    }
    val awaitingDecision = plan.awaitsPlanDecision() && copyText.isNotBlank()
    var expanded by rememberSaveable(plan.planId) { mutableStateOf(true) }
    val toggle = stringResource(if (expanded) R.string.timeline_details_hide else R.string.timeline_details_show)
    val shape = RoundedCornerShape(20.dp)

    Surface(
        modifier = modifier.fillMaxWidth().ragentComposerShadow(shape),
        shape = shape,
        color = if (colors.canvas.red < .5f) colors.surfaceLow else lerp(colors.paper, colors.canvas, .8f),
        border = BorderStroke(.5.dp, colors.primaryContent.copy(alpha = .16f)),
    ) {
        Column {
            Row(
                Modifier.fillMaxWidth().clickable(enabled = copyText.isNotBlank(), onClickLabel = toggle) {
                    expanded = !expanded
                }.padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = if (expanded) 12.dp else 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AgentoWebIcon(AgentoWebGlyph.Edit, null, Modifier.size(16.dp), tint = colors.primaryContent)
                Text(
                    title, Modifier.weight(1f), color = colors.primaryContent,
                    style = MaterialTheme.typography.titleSmall.copy(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold),
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    stringResource(stateLabel),
                    Modifier.background(tone.copy(alpha = .09f), CircleShape).padding(horizontal = 9.dp, vertical = 3.dp),
                    color = tone, style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.5.sp),
                    fontWeight = FontWeight.SemiBold,
                )
                if (!expanded && copyText.isNotBlank()) AgentoWebIcon(
                    AgentoWebGlyph.ChevronRight,
                    null, Modifier.size(14.dp), tint = colors.secondaryContent,
                )
            }
            AnimatedVisibility(visible = expanded && copyText.isNotBlank()) {
                Column(
                    Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (body.isNotBlank()) {
                        // Scale the document type hierarchy to the plan card's 14sp body.
                        // Keep the user's font scaling and the existing dp-based layout.
                        val density = LocalDensity.current
                        val cardDensity = remember(density) {
                            Density(density.density, density.fontScale * 14f / AgentoMarkdownTokens.BodyFontSize.value)
                        }
                        CompositionLocalProvider(LocalDensity provides cardDensity) {
                            SelectionContainer { AgentMarkdown(markdown = body) }
                        }
                    } else {
                        PlanSteps(plan.items)
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        PlanButton(stringResource(R.string.approval_operation_copy)) {
                            clipboard.setText(AnnotatedString(copyText))
                        }
                        if (awaitingDecision) {
                            if (onRevisePlan != null) {
                                PlanButton(stringResource(R.string.ct_plan_revise), enabled = actionsEnabled) {
                                    onRevisePlan(plan)
                                }
                            }
                            PlanButton(stringResource(R.string.ct_plan_execute), enabled = actionsEnabled, primary = true) {
                                onPlanAction(plan.planId, "execute")
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The chat root owns this in-layout overlay so it survives timeline row recycling. */
@Composable
internal fun PlanRevisionSheet(
    plan: TimelineItem.Plan,
    actionsEnabled: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (String) -> Unit,
) {
    val colors = LocalRagentColors.current
    var feedback by remember(plan) { mutableStateOf("") }
    AgentoFrostedModalBottomSheet(onDismissRequest = onDismiss, backdropLayer = null) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: onDismiss
        val focusRequester = remember { FocusRequester() }
        var fieldFocused by remember { mutableStateOf(false) }
        val close = stringResource(R.string.ct_close)
        LaunchedEffect(focusRequester) { focusRequester.requestFocus() }
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(horizontal = AgentoSpacing.ConversationGutter, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(stringResource(R.string.ct_plan_revise), color = colors.primaryContent,
                        fontSize = 20.sp, lineHeight = 26.sp, fontWeight = FontWeight(630))
                    Text(plan.displayTitle(), color = colors.secondaryContent,
                        style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Box(
                    Modifier.size(48.dp).clip(CircleShape)
                        .clickable(role = Role.Button, onClick = dismiss)
                        .semantics { contentDescription = close },
                    contentAlignment = Alignment.CenterEnd,
                ) {
                    Box(Modifier.size(36.dp).background(colors.primaryContent.copy(alpha = .05f), CircleShape),
                        contentAlignment = Alignment.Center) {
                        AgentoWebIcon(AgentoWebGlyph.Close, null, Modifier.size(19.dp), colors.primaryContent)
                    }
                }
            }
            AgentoTextField(
                value = feedback,
                onValueChange = { feedback = it },
                label = stringResource(R.string.ct_plan_feedback),
                modifier = if (fieldFocused) Modifier.border(
                    1.dp, colors.accentPrimary.copy(alpha = .55f), RoundedCornerShape(14.dp)
                ) else Modifier,
                inputModifier = Modifier.focusRequester(focusRequester).onFocusChanged { fieldFocused = it.isFocused },
                singleLine = false, minLines = 3, maxLines = 7,
            )
            val enabled = actionsEnabled && feedback.isNotBlank()
            // Draw directly in the sheet so IME resizing cannot detach the button's layer.
            Box(
                modifier = Modifier.width(minOf(LocalConfiguration.current.screenWidthDp.dp * .625f, 288.dp))
                    .heightIn(min = 50.dp)
                    .background(if (enabled) colors.actionPrimary else colors.strongSurface, CircleShape)
                    .clickable(enabled = enabled, role = Role.Button) {
                        val note = feedback.trim()
                        if (enabled && note.isNotEmpty()) {
                            onSubmit(note)
                            dismiss()
                        }
                    }
                    .padding(horizontal = 18.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = stringResource(R.string.ct_plan_revise),
                    color = if (enabled) colors.actionPrimaryContent else colors.disabledContent,
                    fontSize = 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center,
                )
            }
        }
    }
}

@Composable
private fun PlanButton(text: String, enabled: Boolean = true, primary: Boolean = false, onClick: () -> Unit) {
    AgentoButton(
        text = text, onClick = onClick, enabled = enabled, secondary = !primary,
        modifier = Modifier.defaultMinSize(minHeight = 36.dp),
        secondaryContainerColor = LocalRagentColors.current.primaryContent.copy(alpha = .06f),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
        labelStyle = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp, lineHeight = 18.sp, fontWeight = FontWeight.SemiBold),
        labelMaxLines = 2,
    )
}

@Composable
private fun PlanSteps(items: List<PlanStepItem>) {
    if (items.isEmpty()) return
    val colors = LocalRagentColors.current
    val doneCount = items.count { it.status.equals("completed", true) }
    AgentoProgressBar(progress = doneCount.toFloat() / items.size, accentColor = colors.accentPrimary)
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { step ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val isDone = step.status.equals("completed", ignoreCase = true)
                val inProgress = step.status.equals("in_progress", ignoreCase = true)
                val mark = when {
                    isDone -> colors.success
                    inProgress -> colors.accentPrimary
                    else -> colors.surfaceHigh
                }
                Box(Modifier.size(14.dp).background(mark, CircleShape), contentAlignment = Alignment.Center) {
                    if (isDone) AgentoWebIcon(AgentoWebGlyph.Check, null, Modifier.size(10.dp), tint = Color.White)
                }
                Text(
                    text = step.text,
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = if (inProgress) FontWeight.Medium else FontWeight.Normal,
                    color = if (isDone) colors.secondaryContent else colors.primaryContent,
                )
            }
        }
    }
}

/**
 * TimelineArtifactBlock: Expressive artifact container for file changes and diffs.
 */
@Composable
fun TimelineArtifactBlock(
    files: List<FileChangeItem>,
    onOpenFileDiff: (FileDiffDetail) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    val totalAdditions = remember(files) { files.sumOf { it.additions } }
    val totalDeletions = remember(files) { files.sumOf { it.deletions } }

    AgentoArtifactSurface(
        title = "${files.size} file${if (files.size > 1) "s" else ""} updated",
        glyph = AgentoWebGlyph.File,
        badge = if (totalAdditions > 0 || totalDeletions > 0) {
            {
                Row(
                    modifier = Modifier
                        .clip(AgentoShapes.PillShape)
                        .background(colors.surfaceHigh)
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (totalAdditions > 0) {
                        Text(
                            text = "+$totalAdditions",
                            style = MaterialTheme.typography.labelSmall.copy(
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                            ),
                            color = Ragentolors.Success,
                        )
                    }
                    if (totalDeletions > 0) {
                        Text(
                            text = "-$totalDeletions",
                            style = MaterialTheme.typography.labelSmall.copy(
                                fontFamily = FontFamily.Monospace,
                                fontWeight = FontWeight.Bold,
                            ),
                            color = colors.error,
                        )
                    }
                }
            }
        } else null,
        modifier = modifier,
    ) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            files.forEach { file ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(colors.surfaceHigh.copy(alpha = 0.5f))
                        .clickable {
                            onOpenFileDiff(
                                FileDiffDetail(
                                    path = file.path,
                                    additions = file.additions,
                                    deletions = file.deletions,
                                    diffContent = file.diffSummary,
                                ),
                            )
                        }
                        .padding(vertical = 7.dp, horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    AgentoWebIcon(
                        glyph = AgentoWebGlyph.File,
                        contentDescription = null,
                        modifier = Modifier.size(13.dp),
                        tint = colors.secondaryContent,
                    )
                    Text(
                        text = file.name,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontFamily = FontFamily.Monospace,
                            fontSize = 12.sp,
                        ),
                        color = colors.primaryContent,
                        modifier = Modifier.weight(1f),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (file.additions > 0) {
                            Text(
                                text = "+${file.additions}",
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                ),
                                color = Ragentolors.Success,
                            )
                        }
                        if (file.deletions > 0) {
                            Text(
                                text = "-${file.deletions}",
                                style = MaterialTheme.typography.labelSmall.copy(
                                    fontFamily = FontFamily.Monospace,
                                    fontWeight = FontWeight.Bold,
                                ),
                                color = colors.error,
                            )
                        }
                    }
                }
            }
        }
    }
}

// Legacy deliveries sometimes included a trailing Markdown delimiter.
private val legacyFileDelivery = Regex("""^[^`]+\.[a-zA-Z0-9]{1,12}`$""")

internal fun agentDeliveryDisplayName(name: String): String =
    if (legacyFileDelivery.matches(name)) name.dropLast(1) else name

/**
 * ResultBlock: Direct on content canvas, headings, paragraphs, code blocks.
 * NOT wrapped in thick cards or bubbles.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ResultBlock(
    message: TimelineItem.Message,
    isLastTurn: Boolean,
    onBranch: (() -> Unit)?,
    onRestart: (() -> Unit)?,
    modifier: Modifier = Modifier,
    onReport: (() -> Unit)? = null,
    showMessageActions: Boolean = true,
    showReadOnlyActions: Boolean = showMessageActions,
    pauseStreaming: Boolean = false,
    allowStreaming: Boolean = true,
) {
    val displayText = if (message.role == TimelineRole.System) presentRunNotice(displayAgentMessageText(message.text))
        else displayAgentMessageText(message.text)
    if (displayText.isBlank() && message.attachments.isEmpty()) return
    val baseLinkMetadata = remember(message.linkMetadata) { message.linkMetadata.toWebLinkMetaMap() }
    val resolvedLinkMetadata = rememberResolvedMessageLinkMetadata(
        messageId = message.id,
        markdown = displayText,
        completed = message.completed,
        baseMetadata = baseLinkMetadata,
    )
    val toolSources = remember(baseLinkMetadata) {
        baseLinkMetadata.values.filter { it.origin == null || it.origin == "tool" }
    }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(top = 2.dp, bottom = 4.dp),
    ) {
        if (displayText.isNotBlank() && (message.completed || pauseStreaming || !allowStreaming)) {
            AgentMarkdown(
                markdown = displayText,
                linkMetadata = resolvedLinkMetadata,
                modifier = Modifier.testTag("agent-settled-text"),
            )
        } else if (displayText.isNotBlank()) {
            AgentStreamingMessage(text = displayText, streaming = true, smoothCatchUp = message.lastEventSeq == 0L,
                modifier = Modifier.testTag("agent-live-text"))
        }

        if (toolSources.isNotEmpty() && (message.completed || pauseStreaming || !allowStreaming)) {
            MessageSourcesStrip(
                sources = toolSources,
                modifier = Modifier.padding(top = 6.dp),
            )
        }

        if (message.attachments.isNotEmpty()) {
            val openAttachment = LocalTimelineAttachmentOpen.current
            FlowRow(
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                message.attachments.forEachIndexed { index, att ->
                    val attachment = ComposerAttachment(
                        id = att.assetId ?: att.downloadUrl ?: att.url ?: "attachment-$index",
                        assetId = att.assetId,
                        name = att.originalName ?: att.filename ?: "attachment",
                        mimeType = att.mimeType ?: "application/octet-stream",
                        sizeBytes = att.sizeBytes ?: 0L,
                        previewUrl = att.downloadUrl ?: att.url,
                    )
                    // The open/download callback must still receive the original attachment.
                    val displayName = if (message.role == TimelineRole.Agent) {
                        agentDeliveryDisplayName(attachment.name)
                    } else attachment.name
                    val thumbnail = if (displayName == attachment.name) attachment else attachment.copy(name = displayName)
                    AttachmentThumbnailCard(thumbnail, onRemove = null,
                        maxWidth = 340.dp,
                        modifier = Modifier.clickable { openAttachment(attachment) })
                }
            }
        }
        val showActionBar = displayText.isNotBlank() && message.completed &&
            (showMessageActions || showReadOnlyActions) &&
            (isLastTurn || (onReport != null && message.attachments.isEmpty()))
        if (showActionBar) {
            AgentMessageActionBar(
                text = displayText,
                isLastMessage = isLastTurn && showMessageActions,
                onBranch = onBranch.takeIf { isLastTurn && showMessageActions },
                onRestart = onRestart.takeIf { isLastTurn && showMessageActions },
                onReport = onReport,
            )
        }
    }
}

@Composable
fun StreamingResultBlock(
    message: TimelineItem.Message,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(top = 2.dp, bottom = 4.dp),
    ) {
        AgentStreamingMessage(
            text = displayAgentMessageText(message.text),
            streaming = true,
            smoothCatchUp = !message.completed && message.lastEventSeq == 0L,
        )
    }
}


@Composable
private fun rememberResolvedMessageLinkMetadata(
    messageId: String,
    markdown: String,
    completed: Boolean,
    baseMetadata: Map<String, WebLinkMeta>,
): Map<String, WebLinkMeta> {
    val controller = LocalTimelineLinkPreviewController.current
    val candidates = remember(markdown, completed, baseMetadata) {
        if (!completed || markdown.isBlank()) emptyList()
        else extractPreviewCandidateUrls(parseBlocksFast(markdown)).filter { it !in baseMetadata }
    }
    var fetched by remember(messageId, candidates, controller?.enabled) {
        mutableStateOf<Map<String, WebLinkMeta>>(emptyMap())
    }
    LaunchedEffect(messageId, candidates, controller?.enabled, controller?.fetchPreviews) {
        if (controller == null || !controller.enabled || candidates.isEmpty()) {
            fetched = emptyMap()
            return@LaunchedEffect
        }
        val next = runCatching { controller.fetchPreviews(candidates) }.getOrDefault(emptyMap())
        if (next.isNotEmpty()) fetched = next
    }
    return remember(baseMetadata, fetched) {
        if (fetched.isEmpty()) baseMetadata else baseMetadata + fetched
    }
}

@Composable
private fun CollaborationActionRow(label: String, action: CollaborationActionPresentation, onOpen: (CollaborationActionPresentation) -> Unit) {
    var expanded by rememberSaveable(action.id) { mutableStateOf(false) }
    val details = listOfNotNull(action.summary, action.details, action.status).filter { it.isNotBlank() }.distinct()
    Column(Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(vertical = 4.dp)) {
        Text(listOfNotNull(label, action.displayName?.takeIf { it.isNotBlank() }).joinToString(" · "),
            style = MaterialTheme.typography.labelMedium, color = LocalRagentColors.current.secondaryContent)
        if (expanded) {
            details.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent) }
            if (action.nodeId != null) androidx.compose.material3.TextButton(onClick = { onOpen(action) }) {
                Text(stringResource(R.string.collaboration_open_member))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun UserAttachmentPreviews(attachments: List<ComposerAttachment>, maxBubbleWidth: androidx.compose.ui.unit.Dp) {
    if (attachments.isEmpty()) return
    val openAttachment = LocalTimelineAttachmentOpen.current
    FlowRow(
        modifier = Modifier.widthIn(max = maxBubbleWidth).fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        attachments.forEach { attachment ->
            AttachmentThumbnailCard(attachment = attachment, onRemove = null,
                maxWidth = 340.dp,
                modifier = Modifier.clickable { openAttachment(attachment) })
        }
    }
}
