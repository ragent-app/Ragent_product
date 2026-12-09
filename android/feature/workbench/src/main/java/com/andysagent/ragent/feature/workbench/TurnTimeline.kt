package com.andysagent.ragent.feature.workbench

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Column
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.agentui.AgentMarkdown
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
    onQuickReplyAsyncFollowup: ((String) -> Unit)? = null,
) {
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
                onEditResend = { onEditResend(QuestionReplyEnvelopeCodec.formatEditableComposerText(prompt.text)) },
                onRetry = onRetryPendingTurn,
                showMessageActions = showMessageActions,
                showReadOnlyActions = showReadOnlyActions,
                canEditResend = canEditResend,
            )
        }

        if (turn.entries.isNotEmpty() || runActive || runDuration != null) {
            val timelineEntries = deduplicateAssistantAttachmentMirrors(turn.entries)
            // Keep the run's process in chronological order, with its final reply outside.
            val (processEntries, outsideEntries) = if (runActive) {
                val protected = timelineEntries.filter {
                    it.isProtectedAsyncEntry() || it.isProtectedAttachmentEntry() || (it is TimelineItem.Message && it.role == TimelineRole.User)
                }
                val process = timelineEntries.filterNot { it in protected }
                process to protected
            } else {
                splitTurnEntries(
                    timelineEntries,
                    allowTerminalFallback = !turn.isLive && (runDuration != null || turn.finalAnswer?.completed == true),
                )
            }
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
                                    attachments = item.attachments.mapIndexed { idx, att -> ComposerAttachment(
                                        id = att.assetId ?: "att-$idx", name = att.originalName ?: att.filename ?: "attachment",
                                        mimeType = att.mimeType ?: "application/octet-stream", sizeBytes = att.sizeBytes ?: 0L,
                                        previewUrl = att.downloadUrl ?: att.url, assetId = att.assetId) }),
                                onBranch = onBranch?.takeIf { item.seq > 0L }?.let { branch -> { branch(item.seq, "user-continue") } },
                                onEditResend = {
                                    item.requestId?.let {
                                        onEditAdditional?.invoke(it, QuestionReplyEnvelopeCodec.formatEditableComposerText(item.text))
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
                            AsyncFollowupMessageCard(
                                text = item.text,
                                onQuickReply = { onQuickReplyAsyncFollowup?.invoke(it) },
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
                    is TimelineItem.Plan -> PlanBlock(item, onPlanAction)
                    is TimelineItem.Operation -> {
                        if (item.isReasoning) ThinkingRow(item) else ProcessOperationRow(item)
                    }
                    is TimelineItem.Notice -> {
                        val action = collaborationActions[item.id]
                        if (action != null) CollaborationActionRow(item.text, action, onOpenCollaborator)
                        else if (item.text.isNotBlank()) Text(item.text)
                    }
                }
            } }
            if (processEntries.isNotEmpty() || runActive || runDuration != null) {
                val canExpand = processEntries.isNotEmpty() || activeAction != null
                Row(Modifier.fillMaxWidth().heightIn(min = 36.dp)
                    .clickable(enabled = canExpand) { expanded = !expanded; userToggled = true }
                    .testTag("turn-process-toggle")
                    .semantics { contentDescription = toggleDescription },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (runDuration != null) runDuration() else Text(stringResource(R.string.timeline_process),
                        style = MaterialTheme.typography.labelSmall, color = LocalRagentColors.current.secondaryContent)
                    if (canExpand) AgentoWebIcon(if (expanded) AgentoWebGlyph.ChevronDown else AgentoWebGlyph.ChevronRight,
                        null, Modifier.size(14.dp), tint = LocalRagentColors.current.secondaryContent)
                }
                processEntries.forEach { entry ->
                    if (entry is TimelineItem.Notice && entry.id.startsWith("collaboration:")) {
                        renderEntry(entry)
                    } else {
                        AnimatedVisibility(expanded) { renderEntry(entry) }
                    }
                }
                if (!runActive && activeAction != null) AnimatedVisibility(expanded) { activeAction() }
            }
            outsideEntries.forEach { renderEntry(it) }
            if (runActive && activeAction != null) AnimatedVisibility(expanded) { activeAction() }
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

@Composable
private fun ProcessOperationRow(operation: TimelineItem.Operation) {
    val state = com.andysagent.ragent.core.timeline.RunActionFormatter.forOperation(operation)
    val text = state.let {
        when (operation.status) {
            TimelineOperationStatus.Completed -> presentCompletedAction(it)
            TimelineOperationStatus.Failed -> presentFailedAction(it)
            else -> presentRunAction(it)
        }
    }
    Text(text, style = MaterialTheme.typography.bodySmall,
        color = LocalRagentColors.current.secondaryContent, modifier = Modifier.testTag("process-operation"))
}

/**
 * UserPromptBlock: Right-aligned, max width ~82%, 18dp corner radius.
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
) {
    val colors = LocalRagentColors.current
    val isDark = colors.canvas.red < 0.5f
    val bubbleColor = if (isDark) {
        if (colors.surfaceHigh.alpha >= 0.99f) colors.surfaceHigh else Color(0xFF1C1C22)
    } else {
        if (colors.surfaceHigh.alpha >= 0.99f) colors.surfaceHigh else Color(0xFFE9EBF1)
    }
    val clipboardManager = LocalClipboardManager.current
    var menuExpanded by remember { mutableStateOf(false) }

    var isExpanded by rememberSaveable(prompt.id) { mutableStateOf(false) }
    val collapsedHeightPx = with(LocalDensity.current) { 160.dp.roundToPx() }

    BoxWithConstraints(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.CenterEnd,
    ) {
        val maxBubbleWidth = (maxWidth * 0.85f).coerceAtMost(520.dp)
        var isClipped by remember(prompt.id, prompt.text, maxBubbleWidth, collapsedHeightPx) { mutableStateOf(false) }

        Column(
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val openAttachment = LocalTimelineAttachmentOpen.current
            // Attachment preview pills if attached to user message
            if (prompt.attachments.isNotEmpty()) {
                FlowRow(
                    modifier = Modifier.widthIn(max = maxBubbleWidth).fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    prompt.attachments.forEach { attachment ->
                        AttachmentThumbnailCard(attachment = attachment, onRemove = null,
                            maxWidth = 340.dp,
                            modifier = Modifier.clickable { openAttachment(attachment) })
                    }
                }
            }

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
                        .testTag("user-message-bubble-${prompt.id}")
                        .clip(AgentoShapes.UserBubble)
                        .agentoPressScale(pressedScale = 0.985f, onClick = {},
                            onLongClick = if (showMessageActions || showReadOnlyActions) ({ menuExpanded = true }) else null),
                    shape = AgentoShapes.UserBubble,
                    color = bubbleColor,
                    contentColor = colors.primaryContent,
                    shadowElevation = 0.dp,
                ) {
                    val parsedEnvelope = remember(prompt.text) { QuestionReplyEnvelopeCodec.parse(prompt.text) }
                    Column(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (parsedEnvelope.hasEnvelope) {
                            ReplyEnvelopeChips(
                                replies = parsedEnvelope.replies,
                                malformed = parsedEnvelope.isMalformed,
                            )
                        }
                        val markdownBody = if (parsedEnvelope.hasEnvelope) parsedEnvelope.trailingText else prompt.text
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
                                AnnotatedString(QuestionReplyEnvelopeCodec.formatReadableCopyText(prompt.text)),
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

            // Pending failed state hint
            if (prompt.pendingFailed) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = prompt.pendingError ?: stringResource(R.string.timeline_send_failed),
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
 * PlanBlock: Collapsible plan steps.
 */
@Composable
fun PlanBlock(
    plan: TimelineItem.Plan,
    onPlanAction: (String, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    var expanded by rememberSaveable { mutableStateOf(true) }
    val doneCount = remember(plan.items) { plan.items.count { it.status.equals("completed", ignoreCase = true) } }
    val totalCount = plan.items.size

    AgentoArtifactSurface(
        title = plan.title.ifBlank { "Task Plan" },
        subtitle = if (totalCount > 0) "$doneCount / $totalCount" else null,
        glyph = AgentoWebGlyph.TargetArrow,
        badge = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AgentoWebIcon(
                    glyph = AgentoWebGlyph.ChevronDown,
                    contentDescription = null,
                    modifier = Modifier
                        .size(14.dp)
                        .rotate(if (expanded) 180f else 0f),
                    tint = colors.secondaryContent,
                )
            }
        },
        modifier = modifier.clickable { expanded = !expanded },
    ) {
        if (totalCount > 0) {
            AgentoProgressBar(
                progress = doneCount.toFloat() / totalCount.toFloat(),
                accentColor = colors.accentPrimary,
            )
        }

        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                plan.items.forEach { step ->
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        val isDone = step.status.equals("completed", ignoreCase = true)
                        val inProgress = step.status.equals("in_progress", ignoreCase = true)

                        Box(
                            modifier = Modifier
                                .size(14.dp)
                                .clip(CircleShape)
                                .background(
                                    when {
                                        isDone -> colors.stateRunning
                                        inProgress -> colors.accentPrimary
                                        else -> colors.surfaceHigh
                                    },
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (isDone) {
                                AgentoWebIcon(
                                    glyph = AgentoWebGlyph.Check,
                                    contentDescription = null,
                                    modifier = Modifier.size(10.dp),
                                    tint = Color.White,
                                )
                            }
                        }

                        Text(
                            text = step.text,
                            style = MaterialTheme.typography.bodySmall.copy(
                                fontSize = 12.5.sp,
                                fontWeight = if (inProgress) FontWeight.Medium else FontWeight.Normal,
                            ),
                            color = if (isDone) colors.secondaryContent else colors.primaryContent,
                        )
                    }
                }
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
    val displayText = displayAgentMessageText(message.text)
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
                    AttachmentThumbnailCard(attachment, onRemove = null,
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
