package com.andysagent.ragent.feature.workbench

import androidx.compose.runtime.Immutable
import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.domain.AttachmentUploadProgress
import com.andysagent.ragent.core.model.ParsedQuestionReplyEnvelope
import com.andysagent.ragent.core.protocol.QuestionReplyEnvelopeCodec
import com.andysagent.ragent.core.timeline.FileChangeItem
import com.andysagent.ragent.core.timeline.PlanStepItem
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.TimelineOperationKind
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.core.timeline.TimelineOrderHelper
import com.andysagent.ragent.core.timeline.TimelineRole
import com.andysagent.ragent.core.timeline.latestTurnRunId
import com.andysagent.ragent.core.timeline.latestTurnScopedRunId
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * Representation of a user prompt within a Turn.
 */
@Immutable
data class TurnUserPrompt(
    val id: String,
    val text: String,
    val attachments: List<ComposerAttachment> = emptyList(),
    val attachmentUploadProgress: AttachmentUploadProgress? = null,
    val timestamp: String? = null,
    val isPending: Boolean = false,
    val isSending: Boolean = false,
    val pendingFailed: Boolean = false,
    val pendingError: String? = null,
    val seq: Long = 0L,
    val requestId: String? = null,
    val isReplyReceipt: Boolean = false,
    val deliveryState: String? = null,
)

/** Keep ordinary JSON, quoted protocol examples and unrelated tagged text intact. */
internal fun String.questionReplyPrefix(): ParsedQuestionReplyEnvelope? {
    val raw = trimStart()
    if (!raw.startsWith(QuestionReplyEnvelopeCodec.OPEN_TAG, ignoreCase = true)) return null
    val close = raw.indexOf(QuestionReplyEnvelopeCodec.CLOSE_TAG, ignoreCase = true)
    if (close < 0) return null
    // Parse only the generated prefix. A trailing note can itself contain an example or JSON.
    val end = close + QuestionReplyEnvelopeCodec.CLOSE_TAG.length
    val envelope = QuestionReplyEnvelopeCodec.parse(raw.substring(0, end))
    if (envelope.isMalformed || envelope.replies.isEmpty() ||
        envelope.replies.any { it.questionItemId.isBlank() || it.answer.isBlank() }) return null
    return envelope.copy(trailingText = raw.substring(end).trimStart())
}

internal fun String.readablePrompt(): String {
    val reply = questionReplyPrefix() ?: return this
    val summary = QuestionReplyEnvelopeCodec.formatReadableSummary(reply.replies)
    return listOf(summary, reply.trailingText).filter { it.isNotBlank() }.joinToString("\n\n")
}

/** Only a leading protocol envelope corroborated by this user event can be folded into a card. */
private fun TimelineItem.Message.confirmedQuestionReply(): ParsedQuestionReplyEnvelope? {
    if (role != TimelineRole.User || (asyncQuestionReplies.isEmpty() && answeredQuestionItemIds.isEmpty())) return null
    val envelope = text.questionReplyPrefix() ?: return null
    for (reply in envelope.replies) {
        val id = reply.questionItemId
        val recorded = asyncQuestionReplies.firstOrNull { it.questionItemId == id }
        if (recorded == null && id !in answeredQuestionItemIds) return null
        if (recorded != null && recorded.answer != reply.answer) return null
    }
    return envelope
}

/**
 * Summary of operations (tools, commands, file edits) executed within a Turn.
 */
@Immutable
data class TurnOperationSummary(
    val totalCount: Int,
    val runningCount: Int,
    val failedCount: Int,
    val isWorking: Boolean,
    val summaryText: String,
    val operations: List<TimelineItem.Operation> = emptyList(),
)

/**
 * A cohesive TurnGroup representing one full round of interaction.
 *
 * User Request
 *  ├─ Agent Current Summary (in-progress activity)
 *  ├─ Plan & Steps (collapsible)
 *  ├─ Tool Process (default collapsed)
 *  ├─ Files / Tests / Artifacts
 *  └─ Agent Final Answer
 */
@Immutable
data class TurnGroup(
    val id: String,
    val requestId: String? = null,
    val runId: String? = null,
    val userPrompt: TurnUserPrompt? = null,
    val agentSummary: String? = null,
    val plans: List<TimelineItem.Plan> = emptyList(),
    val operationSummary: TurnOperationSummary? = null,
    val fileChanges: List<FileChangeItem> = emptyList(),
    val notices: List<TimelineItem.Notice> = emptyList(),
    /** Ordered distinct assistant messages; a turn is not a single replacement answer. */
    val agentMessages: List<TimelineItem.Message> = emptyList(),
    val finalAnswer: TimelineItem.Message? = null,
    val streamingAnswer: TimelineItem.Message? = null,
    val isLive: Boolean = false,
    /** Chronological entries; grouping must never reorder messages around tools. */
    val entries: List<TimelineItem> = emptyList(),
)

internal fun latestTimelineRunId(items: List<TimelineItem>): String? = latestTurnRunId(items) ?: items.asReversed().firstNotNullOfOrNull { item ->
    when (item) {
        is TimelineItem.Message -> item.runId
        is TimelineItem.Operation -> item.runId
        is TimelineItem.Plan -> item.runId
        is TimelineItem.Notice -> null
    }?.takeIf(String::isNotBlank)
}

internal fun shouldAcceptRunProjection(current: RunMetricsUiState, runId: String, incoming: AgentRunStatus?): Boolean {
    val terminal = setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)
    return current.runId != runId || current.status !in terminal || incoming in terminal
}

private fun JsonObject.activityString(key: String): String? =
    this[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }

internal fun activeRunStatus(state: String?): AgentRunStatus? =
    when (state?.lowercase()) {
        "waiting_user", "waiting_approval", "awaiting_approval", "awaiting_decision" -> AgentRunStatus.WaitingApproval
        "preparing", "accepted", "starting", "queued", "working", "running", "streaming", "started", "in_progress" -> AgentRunStatus.Working
        else -> null
    }

internal fun activeRunActivityStatus(activity: JsonObject?): AgentRunStatus? =
    activeRunStatus(activity?.activityString("state"))

internal fun latestTurnHasTerminalRun(
    items: List<TimelineItem>,
    pending: PendingTurnUiState?,
    sessionStatus: AgentRunStatus,
    metrics: RunMetricsUiState,
    acceptedTurns: List<PendingTurnUiState> = emptyList(),
    queuedMessages: List<QueuedMessageUiState> = emptyList(),
    serverRunActivity: JsonObject? = null,
    runDurations: Map<String, Long> = emptyMap(),
    authoritativeIdleAtSeq: Long = 0L,
): Boolean {
    if (pending?.state == PendingTurnState.Sending || pending?.state == PendingTurnState.Accepted) return false
    if (acceptedTurns.isNotEmpty() || queuedMessages.isNotEmpty()) return false
    if (sessionStatus == AgentRunStatus.Working || sessionStatus == AgentRunStatus.WaitingApproval) return false
    if (activeRunActivityStatus(serverRunActivity) != null) return false

    val terminal = setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)
    val turnRunId = latestTurnScopedRunId(items)
    val matchingRun = turnRunId != null && turnRunId == metrics.runId && metrics.status in terminal
    val completedByDuration = turnRunId != null && turnRunId in runDurations
    val settledByCursor = latestTurnSettledByIdleCursor(items, authoritativeIdleAtSeq)

    return sessionStatus in terminal || matchingRun || completedByDuration || settledByCursor
}

internal fun latestTurnSettledByIdleCursor(
    items: List<TimelineItem>, idleSeq: Long, allowEmpty: Boolean = false,
): Boolean {
    if (idleSeq <= 0L) return false
    val lastUserIdx = items.indexOfLast { it is TimelineItem.Message && it.role == TimelineRole.User }
    val turn = if (lastUserIdx >= 0) items.subList(lastUserIdx, items.size) else items
    if (turn.isEmpty()) return allowEmpty
    if (lastUserIdx >= 0 && turn.size == 1) return false
    val maxSeq = turn.maxOf { item ->
        if (item is TimelineItem.Message) maxOf(item.seq, item.lastEventSeq) else item.seq
    }
    return maxSeq > 0L && idleSeq >= maxSeq && turn.none { item ->
        item.seq == 0L || (item is TimelineItem.Message && !item.completed && item.lastEventSeq == 0L)
    }
}

// A delivery event, empty assistant history mirror, or duplicate final reply
// across item/completed and turn/completed can carry the same content or asset
// under different message IDs. Scope this to one turn and assistant rows.
internal fun deduplicateAssistantAttachmentMirrors(entries: List<TimelineItem>): List<TimelineItem> {
    fun identity(attachment: com.andysagent.ragent.core.timeline.AttachmentItem): String? =
        attachment.assetId?.takeIf { it.isNotBlank() }?.let { "asset:$it" }
            ?: (attachment.downloadUrl ?: attachment.url)?.takeIf { it.isNotBlank() }?.let { "url:$it" }
    val normalizedTextOf: (TimelineItem.Message) -> String? = { msg ->
        if (msg.role == TimelineRole.Agent && msg.completed && !msg.isProtectedAsyncEntry()) {
            displayAgentMessageText(msg.text).trim().takeIf { it.isNotEmpty() }
        } else null
    }
    val lastCompletedIndexByText = mutableMapOf<String, Int>()
    entries.forEachIndexed { index, entry ->
        if (entry is TimelineItem.Message) {
            normalizedTextOf(entry)?.let { lastCompletedIndexByText[it] = index }
        }
    }
    val foldedAttachmentsByText = mutableMapOf<String, MutableList<com.andysagent.ragent.core.timeline.AttachmentItem>>()
    val collapsed = entries.mapIndexedNotNull { index, entry ->
        if (entry !is TimelineItem.Message) return@mapIndexedNotNull entry
        val norm = normalizedTextOf(entry)
        if (norm != null) {
            val lastIdx = lastCompletedIndexByText[norm]
            if (lastIdx != null && index < lastIdx) {
                foldedAttachmentsByText.getOrPut(norm) { mutableListOf() }.addAll(entry.attachments)
                return@mapIndexedNotNull null
            }
            val extra = foldedAttachmentsByText.remove(norm)
            if (!extra.isNullOrEmpty()) return@mapIndexedNotNull entry.copy(attachments = extra + entry.attachments)
        }
        entry
    }
    val textAssets = collapsed.filterIsInstance<TimelineItem.Message>()
        .filter { it.role == TimelineRole.Agent && it.text.isNotBlank() }
        .flatMap { it.attachments }.mapNotNull(::identity).toSet()
    val seen = mutableSetOf<String>()
    return collapsed.mapNotNull { entry ->
        if (entry !is TimelineItem.Message || entry.role != TimelineRole.Agent) return@mapNotNull entry
        val kept = entry.attachments.filter { attachment ->
            val key = identity(attachment) ?: return@filter true
            if (entry.text.isBlank() && key in textAssets) false else seen.add(key)
        }
        if (kept.size == entry.attachments.size) entry
        else if (kept.isEmpty() && entry.text.isBlank() && !entry.isProtectedAsyncEntry()) null
        else entry.copy(attachments = kept)
    }
}

internal fun TimelineItem.isProtectedAttachmentEntry(): Boolean =
    this is TimelineItem.Message && attachments.isNotEmpty()

internal fun TimelineItem.isProtectedAsyncEntry(): Boolean =
    this is TimelineItem.Message &&
        (asyncQuestions.isNotEmpty() || messageDelivery.equals("async", ignoreCase = true))

internal fun TimelineItem.Plan.awaitsPlanDecision(): Boolean =
    planId.isNotBlank() && !planIntent.equals("progress", ignoreCase = true) &&
        (state.equals("awaiting_decision", ignoreCase = true) || state.equals("ready", ignoreCase = true))

internal fun TimelineItem.isVisiblePlan(): Boolean =
    this is TimelineItem.Plan && (bodyMarkdown.isNotBlank() || awaitsPlanDecision())

private val proposalWrapper = Regex("""<proposed_plan\b[^>]*>([\s\S]*?)</proposed_plan>""", RegexOption.IGNORE_CASE)
private val planWhitespace = Regex("""\s+""")
private val fallbackPlanId = Regex("""plan-(run_[0-9a-f]{24})""")

/** Older visible pages can fold a later action's run onto the original fallback proposal. */
private fun TimelineItem.Plan.originalFallbackRun(): String? {
    if (source != "ragent-plan-action" || planIntent.equals("progress", true)) return null
    return fallbackPlanId.matchEntire(planId)?.groupValues?.get(1)?.takeUnless { it == runId }
}

private fun String.normalizedPlan(): String {
    val raw = trim()
    return planWhitespace.replace(proposalWrapper.matchEntire(raw)?.groupValues?.get(1)?.trim() ?: raw, " ")
}

/** Keep a standalone proposal or its surrounding commentary unless a matching artifact exists in the same run. */
private fun List<TimelineItem>.withoutPlanMirrors(): List<TimelineItem> {
    val bodies = filterIsInstance<TimelineItem.Plan>()
        .filter { !it.runId.isNullOrBlank() && it.bodyMarkdown.isNotBlank() && !it.planIntent.equals("progress", true) }
        .groupBy({ it.runId }, { it.bodyMarkdown.normalizedPlan() })
    if (bodies.isEmpty()) return this
    return mapNotNull { item ->
        if (item !is TimelineItem.Message || item.role != TimelineRole.Agent || !item.completed ||
            item.isProtectedAsyncEntry()) return@mapNotNull item
        val matches = bodies[item.runId] ?: return@mapNotNull item
        val text = when {
            item.text.normalizedPlan() in matches -> ""
            else -> proposalWrapper.replace(item.text) { tag ->
                if (tag.groupValues[1].normalizedPlan() in matches) "" else tag.value
            }
        }
        when {
            text == item.text -> item
            text.isBlank() && item.attachments.isEmpty() -> null
            else -> item.copy(text = text.trim())
        }
    }
}

internal fun TimelineItem.Message.hasVisibleReplyText(): Boolean =
    role == TimelineRole.Agent && displayAgentMessageText(text).isNotBlank()

/** Preserve explicit final phases; at terminal state, recover a missing final phase from the last completed reply. */
internal fun splitTurnEntries(
    entries: List<TimelineItem>,
    allowTerminalFallback: Boolean = false,
): Pair<List<TimelineItem>, List<TimelineItem>> {
    // A plain transcript can contain several independent replies between
    // prompts. Their order alone does not identify a run's internal progress.
    if (entries.size > 1 && entries.all {
            it is TimelineItem.Message && it.role == TimelineRole.Agent && it.completed &&
                it.runId.isNullOrBlank() && it.requestId.isNullOrBlank() && it.messagePhase.isNullOrBlank()
        }) {
        return emptyList<TimelineItem>() to entries
    }
    val explicitIndex = entries.indexOfLast {
        it is TimelineItem.Message && it.completed && it.messagePhase == "final_answer" &&
            it.hasVisibleReplyText() && !it.isProtectedAsyncEntry()
    }
    val finalIndex = if (explicitIndex >= 0) explicitIndex else if (allowTerminalFallback) {
        // Durable reasoning blocks can be emitted after a finalized assistant
        // snapshot even though they belong to its process. They must not hide
        // the actual reply when the turn is complete.
        val candidate = entries.indexOfLast { entry ->
            entry is TimelineItem.Message && entry.completed && entry.hasVisibleReplyText() &&
                entry.messagePhase?.lowercase() in setOf(null, "commentary") &&
                !entry.isProtectedAsyncEntry()
        }
        val trailingUnsettled = candidate >= 0 && entries.drop(candidate + 1).any { tail ->
            (tail is TimelineItem.Message && !tail.isProtectedAsyncEntry() &&
                (tail.role == TimelineRole.User || (!tail.completed && tail.hasVisibleReplyText()))) ||
                (tail is TimelineItem.Operation && !tail.isReasoning) ||
                (tail is TimelineItem.Plan && !tail.isVisiblePlan())
        }
        if (trailingUnsettled) -1 else candidate
    } else -1
    if (finalIndex < 0) {
        if (!allowTerminalFallback || entries.any { it is TimelineItem.Message && !it.isProtectedAsyncEntry() }) {
            return emptyList<TimelineItem>() to entries
        }
        return entries.partition { !it.isProtectedAsyncEntry() && !it.isVisiblePlan() }
    }
    // Late-arriving entries still belong to the run's process, even if a
    // finalized snapshot was projected before them.
    val afterFinal = entries.drop(finalIndex + 1)
    fun TimelineItem.isProtectedTrailingEntry(): Boolean =
        isProtectedAsyncEntry() || isProtectedAttachmentEntry() || isVisiblePlan() ||
            (this is TimelineItem.Message && role == TimelineRole.User) ||
            (this is TimelineItem.Message && role == TimelineRole.Agent && !completed) ||
            this is TimelineItem.Notice
    val protectedBeforeFinal = entries.take(finalIndex).filter {
        it.isProtectedAsyncEntry() || it.isProtectedAttachmentEntry() || it.isVisiblePlan() ||
            (it is TimelineItem.Message && it.role == TimelineRole.User)
    }
    val protectedAfterFinal = afterFinal.filter { it.isProtectedTrailingEntry() }
    val processEntries = entries.take(finalIndex).filterNot { it in protectedBeforeFinal } +
        afterFinal.filterNot { it in protectedAfterFinal }
    val outsideEntries = protectedBeforeFinal + listOf(entries[finalIndex]) + protectedAfterFinal
    return processEntries to outsideEntries
}

internal fun activeRunTurnIndex(turns: List<TurnGroup>, runId: String?, requestId: String?): Int {
    if (!requestId.isNullOrBlank()) {
        val byRequest = turns.indexOfLast { turn ->
            turn.requestId == requestId ||
                turn.userPrompt?.requestId == requestId ||
                turn.entries.any { it is TimelineItem.Message && it.role == TimelineRole.User && it.requestId == requestId }
        }
        if (byRequest >= 0) return byRequest
    }
    if (!runId.isNullOrBlank()) {
        val byRun = turns.indexOfLast { it.runId == runId }
        if (byRun >= 0) return byRun
    }
    return turns.lastIndex
}

/**
 * Projector that groups sequential timeline items and pending turns into
 * cohesive, well-ordered TurnGroups by requestId/runId.
 */
class TurnGroupProjector {

    private var previousItems: List<TimelineItem> = emptyList()
    private var previousTurnGroups: List<TurnGroup> = emptyList()

    fun project(
        items: List<TimelineItem>,
        pendingTurn: PendingTurnUiState? = null,
        acceptedTurns: List<PendingTurnUiState> = emptyList(),
        queuedRequestIds: Set<String> = emptySet(),
    ): List<TurnGroup> {
        if (items.isEmpty() && pendingTurn == null && acceptedTurns.isEmpty()) {
            previousItems = emptyList()
            previousTurnGroups = emptyList()
            return emptyList()
        }

        val visibleItems = items.filterNot { item ->
            item is TimelineItem.Message && item.role == TimelineRole.User && (
                TimelineOrderHelper.normalizeDeliveryState(item.deliveryState) == "queued" ||
                    (item.requestId != null && item.requestId in queuedRequestIds && TimelineOrderHelper.isPendingOrFailedDelivery(item.deliveryState))
                )
        }
        val durableUserRequests = visibleItems.filterIsInstance<TimelineItem.Message>()
            .filter { it.role == TimelineRole.User }.mapNotNull { it.requestId }.toSet()
        val durableUserNativeIds = visibleItems.filterIsInstance<TimelineItem.Message>()
            .filter { it.role == TimelineRole.User }.mapNotNull { it.nativeInputId }.toSet()
        val excludedLocalRequests = durableUserRequests + queuedRequestIds
        val local = (acceptedTurns + listOfNotNull(pendingTurn)).distinctBy { it.requestId }
            .filterNot { it.requestId in excludedLocalRequests || it.requestId in durableUserNativeIds }
        val localByRequest = local.associateBy { it.requestId }
        val injected = mutableSetOf<String>()
        val ordered = buildList {
            for (item in visibleItems) {
                val reply = item as? TimelineItem.Message
                val localTurn = reply?.takeIf { it.role == TimelineRole.Agent }?.requestId?.let(localByRequest::get)
                if (localTurn != null && injected.add(localTurn.requestId)) {
                    add(TimelineItem.Message("pending-${localTurn.requestId}", item.seq, TimelineRole.User,
                        localTurn.text, true, requestId = localTurn.requestId, runId = reply.runId,
                        deliveryState = if (localTurn.state == PendingTurnState.Failed) "failed" else null))
                }
                add(item)
            }
        }
        val durableTurns = buildTurnGroups(ordered, localByRequest)
        val finalTurns = durableTurns + local.filterNot { it.requestId in injected }.map(::createPendingTurnGroup)

        previousItems = items
        previousTurnGroups = finalTurns
        return finalTurns
    }

    private fun createPendingTurnGroup(pending: PendingTurnUiState): TurnGroup {
        val userPrompt = TurnUserPrompt(
            id = "pending-${pending.requestId}",
            text = pending.text,
            attachments = pending.attachments,
            attachmentUploadProgress = pending.attachmentUploadProgress,
            isPending = true,
            isSending = pending.state == PendingTurnState.Sending,
            pendingFailed = pending.state == PendingTurnState.Failed,
            pendingError = pending.error,
            requestId = pending.requestId,
            deliveryState = if (pending.state == PendingTurnState.Failed) "failed" else null,
        )
        return TurnGroup(
            id = "turn-pending-${pending.requestId}",
            requestId = pending.requestId,
            userPrompt = userPrompt,
            isLive = pending.state == PendingTurnState.Sending,
        )
    }

    private fun buildTurnGroups(items: List<TimelineItem>, localByRequest: Map<String, PendingTurnUiState>): List<TurnGroup> {
        val groups = mutableListOf<TurnGroup>()

        var currentRequestId: String? = null
        var currentRunId: String? = null
        var currentUserPrompt: TurnUserPrompt? = null
        var currentAgentSummary: String? = null
        val currentPlans = mutableListOf<TimelineItem.Plan>()
        val currentOperations = mutableListOf<TimelineItem.Operation>()
        val currentFileChanges = mutableListOf<FileChangeItem>()
        val currentNotices = mutableListOf<TimelineItem.Notice>()
        val currentAgentMessages = linkedMapOf<String, TimelineItem.Message>()
        val currentEntries = mutableListOf<TimelineItem>()

        fun flushTurn() {
            if (currentUserPrompt == null &&
                currentAgentSummary == null &&
                currentPlans.isEmpty() &&
                currentOperations.isEmpty() &&
                currentFileChanges.isEmpty() &&
                currentNotices.isEmpty() &&
                currentAgentMessages.isEmpty()
            ) {
                return
            }

            val opSummary = if (currentOperations.isNotEmpty()) {
                val total = currentOperations.size
                val running = currentOperations.count { it.status == TimelineOperationStatus.InProgress }
                val failed = currentOperations.count { it.status == TimelineOperationStatus.Failed }
                val isWorking = running > 0

                val summaryText = when {
                    isWorking -> {
                        val active = currentOperations.firstOrNull { it.status == TimelineOperationStatus.InProgress }
                        active?.title?.let { "⌁ $it" } ?: "⌁ Working on $total actions"
                    }
                    failed > 0 -> {
                        "⌁ Completed with $failed error${if (failed > 1) "s" else ""}"
                    }
                    total == 1 -> {
                        val single = currentOperations.first()
                        "⌁ ${single.title}"
                    }
                    else -> {
                        "⌁ Completed $total actions"
                    }
                }

                TurnOperationSummary(
                    totalCount = total,
                    runningCount = running,
                    failedCount = failed,
                    isWorking = isWorking,
                    summaryText = summaryText,
                    operations = currentOperations.toList(),
                )
            } else null

            val agentMessages = currentAgentMessages.values.toList()
            val finalAnswer = agentMessages.lastOrNull { it.completed }
            val streamingAnswer = agentMessages.lastOrNull { !it.completed }
            val turnId = currentUserPrompt?.id?.let { "turn-$it" }
                // Appending/finalizing a reply must not replace the LazyColumn key.
                ?: agentMessages.firstOrNull()?.id?.let { "turn-$it" }
                ?: currentEntries.firstOrNull()?.id?.let { "turn-$it" }
                ?: currentRequestId?.let { "turn-$it" }
                ?: "turn-${groups.size}"

            groups.add(
                TurnGroup(
                    id = turnId,
                    requestId = currentRequestId,
                    runId = currentRunId,
                    userPrompt = currentUserPrompt,
                    agentSummary = currentAgentSummary,
                    plans = currentPlans.toList(),
                    operationSummary = opSummary,
                    fileChanges = currentFileChanges.toList(),
                    notices = currentNotices.toList(),
                    agentMessages = agentMessages,
                    finalAnswer = finalAnswer,
                    streamingAnswer = streamingAnswer,
                    isLive = streamingAnswer != null || (opSummary?.isWorking == true),
                    entries = currentEntries.toList(),
                ),
            )

            currentRequestId = null
            currentRunId = null
            currentUserPrompt = null
            currentAgentSummary = null
            currentPlans.clear()
            currentOperations.clear()
            currentFileChanges.clear()
            currentNotices.clear()
            currentAgentMessages.clear()
            currentEntries.clear()
        }

        val answeredCards = mutableMapOf<String, String>()
        for (item in pairAnchoredItems(items).withoutPlanMirrors()) {
            if (item is TimelineItem.Message && item.role == TimelineRole.Agent &&
                !item.requestId.isNullOrBlank() && !currentRequestId.isNullOrBlank() &&
                item.requestId != currentRequestId &&
                (item.runId.isNullOrBlank() || item.runId != currentRunId)) flushTurn()
            if (item !is TimelineItem.Message || item.role != TimelineRole.User) currentEntries += item
            when (item) {
                is TimelineItem.Message -> {
                    if (item.role == TimelineRole.User) {
                        val reply = item.confirmedQuestionReply()
                        val receiptOnly = reply != null && reply.trailingText.isBlank() && item.attachments.isEmpty()
                        if (reply != null && receiptOnly && reply.replies.all { answeredCards[it.questionItemId] == it.answer }) continue
                        val sameRunSteer = !item.runId.isNullOrBlank() && item.runId == currentRunId && currentUserPrompt != null
                        if (sameRunSteer) {
                            currentEntries += item
                            continue
                        }
                        flushTurn()
                        currentRequestId = item.requestId ?: item.runId
                        currentRunId = item.runId
                        currentUserPrompt = item.requestId?.let(localByRequest::get)?.takeIf { item.id == "pending-${it.requestId}" }
                            ?.let { createPendingTurnGroup(it).userPrompt } ?: TurnUserPrompt(
                            id = item.id,
                            text = reply?.trailingText ?: item.text,
                            isReplyReceipt = receiptOnly,
                            attachments = item.attachments.mapIndexed { idx, att ->
                                ComposerAttachment(
                                    id = att.assetId ?: "att-$idx",
                                    name = att.originalName ?: att.filename ?: "attachment",
                                    mimeType = att.mimeType ?: "application/octet-stream",
                                    sizeBytes = att.sizeBytes ?: 0L,
                                    previewUrl = att.downloadUrl ?: att.url,
                                    assetId = att.assetId,
                                )
                            },
                            timestamp = null,
                            isPending = false,
                            seq = item.seq,
                            requestId = item.requestId,
                            deliveryState = item.deliveryState,
                        )
                    } else if (item.role == TimelineRole.Agent) {
                        // A partial card still offers the remaining choices. Only the completed
                        // card renders all answers, with secret values masked by the card.
                        if (item.asyncQuestions.isNotEmpty() && item.asyncQuestions.all { it.isAnswered }) {
                            for (question in item.asyncQuestions) {
                                question.answeredText?.let { answeredCards[question.id] = it }
                            }
                        }
                        if (currentRunId == null) currentRunId = item.runId
                        if (currentRequestId == null) {
                            currentRequestId = item.requestId ?: item.runId
                        }
                        val previous = currentAgentMessages[item.id]
                        // Same-entity updates replace in place; distinct messages
                        // remain ordered. A late delta cannot reopen a final reply.
                        currentAgentMessages[item.id] = if (previous?.completed == true && !item.completed) previous else item
                    }
                }
                is TimelineItem.Plan -> {
                    if (currentRunId == null) currentRunId = item.runId
                    if (currentRequestId == null) currentRequestId = item.runId
                    currentPlans.add(item)
                }
                is TimelineItem.Operation -> {
                    if (currentRunId == null) currentRunId = item.runId
                    if (currentRequestId == null) currentRequestId = item.runId
                    currentOperations.add(item)
                    if (item.fileChanges.isNotEmpty()) {
                        currentFileChanges.addAll(item.fileChanges)
                    } else if ((item.kind == TimelineOperationKind.FileEdit || item.kind == TimelineOperationKind.Diff) && item.detail.isNotBlank()) {
                        val lines = item.detail.lines()
                        val additions = lines.count { it.startsWith("+") && !it.startsWith("+++") }
                        val deletions = lines.count { it.startsWith("-") && !it.startsWith("---") }
                        currentFileChanges.add(
                            FileChangeItem(
                                path = item.title,
                                additions = additions,
                                deletions = deletions,
                                diffSummary = item.detail,
                            ),
                        )
                    }
                }
                is TimelineItem.Notice -> {
                    currentNotices.add(item)
                }
            }
        }

        flushTurn()
        return groups
    }

    /** Arrival order cannot attach a late reply to a newer queued user turn. */
    private fun pairAnchoredItems(items: List<TimelineItem>): List<TimelineItem> {
        val messages = items.filterIsInstance<TimelineItem.Message>()
        // A run can accept multiple request IDs. Resolve each request to its run,
        // rather than letting the most recent request claim the run's entries.
        val runByRequest = messages.filter { !it.runId.isNullOrBlank() && !it.requestId.isNullOrBlank() }
            .associate { requireNotNull(it.requestId) to requireNotNull(it.runId) }
        val knownRuns by lazy(LazyThreadSafetyMode.NONE) {
            items.mapNotNullTo(mutableSetOf()) {
                when (it) {
                    is TimelineItem.Message -> it.runId
                    is TimelineItem.Operation -> it.runId
                    is TimelineItem.Notice -> it.runId
                    is TimelineItem.Plan -> if (it.source == "ragent-plan-action") null else it.runId
                }
            }
        }
        fun requestAnchor(requestId: String?, runId: String?): String? = when {
            !runId.isNullOrBlank() -> "run:$runId"
            requestId != null && requestId in runByRequest -> "run:${runByRequest[requestId]}"
            !requestId.isNullOrBlank() -> "request:$requestId"
            else -> null
        }
        val groups = linkedMapOf<String, MutableList<TimelineItem>>()
        var current = "unscoped"
        for (item in items) {
            val originalRun = (item as? TimelineItem.Plan)?.originalFallbackRun()
            val verifiedRun = originalRun?.takeIf { it in knownRuns }
            val anchor = when (item) {
                is TimelineItem.Message -> requestAnchor(item.requestId, item.runId)
                is TimelineItem.Operation -> requestAnchor(null, item.runId)
                // A clipped page or an unscoped user message may not identify the original
                // run. Follow the existing sequence order instead of a future action's run.
                is TimelineItem.Plan -> requestAnchor(null, if (originalRun != null) verifiedRun else item.runId)
                is TimelineItem.Notice -> requestAnchor(item.requestId, item.runId)
            }
            if (item is TimelineItem.Message && item.role == TimelineRole.User) current = anchor ?: "user:${item.id}"
            val resolvedItem = when {
                item is TimelineItem.Plan && verifiedRun != null -> item.copy(runId = verifiedRun)
                item is TimelineItem.Message && item.runId.isNullOrBlank() ->
                    item.requestId?.let(runByRequest::get)?.let { item.copy(runId = it) } ?: item
                else -> item
            }
            groups.getOrPut(anchor ?: current) { mutableListOf() }.add(resolvedItem)
        }
        return groups.values.flatMap { group ->
            val sortedGroup = group.sortedWith(
                compareBy<TimelineItem> { item ->
                    val s = (item as? TimelineItem.Message)?.displaySeq?.takeIf { d -> d > 0L } ?: item.seq
                    if (s > 0L) s else Long.MAX_VALUE
                }.thenBy { item ->
                    when (item) {
                        is TimelineItem.Message -> TimelineOrderHelper.timelineSortPriority(item.role, item.deliveryState, false, true)
                        is TimelineItem.Operation -> if (item.beforeAssistantAtSameSeq) 1 else 2
                        else -> 2
                    }
                },
            )
            val firstUser = sortedGroup.indexOfFirst {
                it is TimelineItem.Message && it.role == TimelineRole.User && !TimelineOrderHelper.isPendingOrFailedDelivery(it.deliveryState)
            }
            val reordered = if (firstUser > 0) {
                listOf(sortedGroup[firstUser]) + sortedGroup.take(firstUser) + sortedGroup.drop(firstUser + 1)
            } else sortedGroup
            val pendingUsers = reordered.filter {
                it is TimelineItem.Message && it.role == TimelineRole.User && TimelineOrderHelper.isPendingOrFailedDelivery(it.deliveryState)
            }
            if (pendingUsers.isEmpty()) reordered else reordered.filterNot { it in pendingUsers } + pendingUsers
        }
    }
}

/**
 * 停靠锚点解析：优先 pending 条目本身；pending 在提交瞬间被换血成真正的用户
 * 消息后，按 requestId 重新锚定到提交后的行，保持「turn 顶边」连续。
 */
fun resolveTurnDockAnchorIndex(turns: List<TurnGroup>, requestId: String): Int {
    val pendingIndex = turns.indexOfFirst { it.id == "turn-pending-$requestId" || it.id == "pending-$requestId" }
    if (pendingIndex >= 0) return pendingIndex
    return turns.indexOfFirst { turn ->
        turn.requestId == requestId || turn.userPrompt?.requestId == requestId ||
            turn.entries.any { it is TimelineItem.Message && it.role == TimelineRole.User && it.requestId == requestId }
    }
}

fun uniqueTurnRenderKeys(turns: List<TurnGroup>): List<String> {
    val occurrences = mutableMapOf<String, Int>()
    return turns.map { turn ->
        val stableId = (turn.userPrompt?.requestId ?: turn.requestId)
            ?.takeIf { it.isNotBlank() && it != turn.runId }
            ?.let { "turn-req-$it" }
            ?: turn.id
        val occurrence = occurrences.getOrDefault(stableId, 0)
        occurrences[stableId] = occurrence + 1
        // A length-delimited namespace prevents an ID from colliding with a
        // generated suffix or a fixed item key in the surrounding LazyColumn.
        "timeline-turn:${stableId.length}:$stableId:$occurrence"
    }
}
