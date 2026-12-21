package com.andysagent.ragent.feature.workbench

import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.domain.RuntimeSelection
import com.andysagent.ragent.core.protocol.SessionEventDto
import com.andysagent.ragent.core.timeline.AttachmentItem
import com.andysagent.ragent.core.timeline.FileChangeItem
import com.andysagent.ragent.core.timeline.LiveTimelineProjector
import com.andysagent.ragent.core.timeline.PlanStepItem
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.TimelineOperationKind
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.core.timeline.TimelineProjector
import com.andysagent.ragent.core.timeline.TimelineRole
import com.andysagent.ragent.core.timeline.settleLatestTurnMessages
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnTimelineWorkspaceTest {

    @Test fun `late run projections cannot undo completion and new runs remain independent`() {
        val completed = RunMetricsUiState(runId = "one", status = AgentRunStatus.Completed)
        assertFalse(shouldAcceptRunProjection(completed, "one", AgentRunStatus.Working))
        assertFalse(shouldAcceptRunProjection(completed, "one", null))
        assertTrue(shouldAcceptRunProjection(completed, "one", AgentRunStatus.Completed))
        assertTrue(shouldAcceptRunProjection(completed, "two", AgentRunStatus.Working))
        val items = listOf(
            TimelineItem.Message("a", 1, TimelineRole.User, "old", true, runId = "one"),
            TimelineItem.Message("b", 2, TimelineRole.User, "new", true, runId = "two"),
            TimelineItem.Message("c", 3, TimelineRole.Agent, "answer", false),
        )
        assertEquals("two", latestTimelineRunId(items))
        assertEquals("two", latestTimelineRunId(items + TimelineItem.Message("late-old", 4, TimelineRole.Agent, "old reply", true, runId = "one")))
    }

    @Test fun `run detail completion settles only its matching latest turn`() {
        val prompt = TimelineItem.Message("user", 1, TimelineRole.User, "request", true, runId = "run-1")
        val answer = TimelineItem.Message("answer", 2, TimelineRole.Agent, "done", false, runId = "run-1")
        val items = listOf(prompt, answer)
        val metrics = RunMetricsUiState(runId = "run-1", status = AgentRunStatus.Completed)
        assertTrue(latestTurnHasTerminalRun(items, null, AgentRunStatus.Idle, metrics))
        assertFalse(latestTurnHasTerminalRun(items, null, AgentRunStatus.Working, metrics.copy(runId = "run-older")))
        assertFalse(latestTurnHasTerminalRun(items, null, AgentRunStatus.Working, metrics.copy(status = AgentRunStatus.Working)))
        val pending = PendingTurnUiState("next", "next request", emptyList(), RuntimeSelection("claude"), null)
        assertFalse(latestTurnHasTerminalRun(items, pending, AgentRunStatus.Completed, metrics))
        assertFalse(latestTurnHasTerminalRun(items, pending.copy(state = PendingTurnState.Accepted), AgentRunStatus.Completed, metrics))
        assertTrue((com.andysagent.ragent.core.timeline.settleLatestTurnMessages(items,
            latestTurnHasTerminalRun(items, null, AgentRunStatus.Idle, metrics)).last() as TimelineItem.Message).completed)
        val requestOnly = listOf(prompt.copy(runId = null, requestId = "request-1"), answer.copy(requestId = "request-1"))
        assertTrue(latestTurnHasTerminalRun(requestOnly, null, AgentRunStatus.Idle, metrics))
        assertFalse(latestTurnHasTerminalRun(requestOnly, null, AgentRunStatus.Idle, metrics.copy(runId = "other")))
        val ambiguous = requestOnly + answer.copy(id = "other", requestId = "request-1", runId = "other")
        assertFalse(latestTurnHasTerminalRun(ambiguous, null, AgentRunStatus.Idle, metrics))
    }

    @Test fun `airtight settlement blocks completion when active turn work or vetoes exist`() {
        val prompt = TimelineItem.Message("user", 10, TimelineRole.User, "request", true, runId = "run-2")
        val answer = TimelineItem.Message("answer", 11, TimelineRole.Agent, "partial", false, runId = "run-2")
        val items = listOf(prompt, answer)
        val terminalMetrics = RunMetricsUiState(runId = "run-2", status = AgentRunStatus.Completed)
        val pending = PendingTurnUiState("next", "next", emptyList(), RuntimeSelection("claude"), null)

        assertFalse(latestTurnHasTerminalRun(items, pending, AgentRunStatus.Completed, terminalMetrics, authoritativeIdleAtSeq = 20L))
        assertFalse(latestTurnHasTerminalRun(items, pending.copy(state = PendingTurnState.Accepted), AgentRunStatus.Completed, terminalMetrics, authoritativeIdleAtSeq = 20L))
        assertFalse(
            latestTurnHasTerminalRun(
                items = items,
                pending = null,
                sessionStatus = AgentRunStatus.Completed,
                metrics = terminalMetrics,
                acceptedTurns = listOf(pending.copy(state = PendingTurnState.Accepted)),
                authoritativeIdleAtSeq = 20L,
            ),
        )
        assertFalse(
            latestTurnHasTerminalRun(
                items = items,
                pending = null,
                sessionStatus = AgentRunStatus.Completed,
                metrics = terminalMetrics,
                queuedMessages = listOf(QueuedMessageUiState(id = "q1", text = "follow up")),
                authoritativeIdleAtSeq = 20L,
            ),
        )
        assertFalse(latestTurnHasTerminalRun(items, null, AgentRunStatus.Working, terminalMetrics, authoritativeIdleAtSeq = 20L))
        assertFalse(latestTurnHasTerminalRun(items, null, AgentRunStatus.WaitingApproval, terminalMetrics, authoritativeIdleAtSeq = 20L))
        assertFalse(
            latestTurnHasTerminalRun(
                items = items,
                pending = null,
                sessionStatus = AgentRunStatus.Completed,
                metrics = terminalMetrics,
                serverRunActivity = buildJsonObject {
                    put("runId", "run-2")
                    put("state", "running")
                },
                authoritativeIdleAtSeq = 20L,
            ),
        )
        assertFalse(
            latestTurnHasTerminalRun(
                items = items,
                pending = null,
                sessionStatus = AgentRunStatus.Completed,
                metrics = terminalMetrics,
                serverRunActivity = buildJsonObject {
                    put("runId", "run-2")
                    put("state", "waiting_approval")
                },
                authoritativeIdleAtSeq = 20L,
            ),
        )
    }

    @Test fun `airtight settlement settles via duration or authoritative idle cursor and scopes to latest turn`() {
        val turn1Prompt = TimelineItem.Message("u1", 1, TimelineRole.User, "first", true, runId = "run-1")
        val turn1Answer = TimelineItem.Message("a1", 2, TimelineRole.Agent, "done", true, runId = "run-1")
        val turn2Prompt = TimelineItem.Message("u2", 10, TimelineRole.User, "second", true, runId = null)
        val turn2Answer = TimelineItem.Message("a2", 12, TimelineRole.Agent, "stream", false, runId = null, lastEventSeq = 12L)
        val multiTurnItems = listOf(turn1Prompt, turn1Answer, turn2Prompt, turn2Answer)

        // Prior turn run-1 terminal proofs must never leak into Turn 2.
        assertFalse(
            latestTurnHasTerminalRun(
                items = multiTurnItems,
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(runId = "run-1", status = AgentRunStatus.Completed),
                runDurations = mapOf("run-1" to 400L),
            ),
        )

        // Authoritative idle cursor settles Turn 2 only once >= max seq and free of ephemeral deltas.
        assertFalse(
            latestTurnHasTerminalRun(
                items = multiTurnItems,
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 11L,
            ),
        )
        assertTrue(
            latestTurnHasTerminalRun(
                items = multiTurnItems,
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 12L,
            ),
        )

        val ephemeralDeltaZeroSeq = turn2Answer.copy(id = "live-0", seq = 0L, lastEventSeq = 0L)
        assertFalse(
            latestTurnHasTerminalRun(
                items = listOf(turn2Prompt, ephemeralDeltaZeroSeq),
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 100L,
            ),
        )
        val ephemeralDeltaNonZeroRenderSeq = turn2Answer.copy(id = "live-delta", seq = 900_000_001L, lastEventSeq = 0L)
        assertFalse(
            latestTurnHasTerminalRun(
                items = listOf(turn2Prompt, ephemeralDeltaNonZeroRenderSeq),
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 100L,
            ),
        )

        // Matching runId in runDurations also settles the latest turn.
        val scopedTurn2 = listOf(turn1Prompt, turn1Answer, turn2Prompt, turn2Answer.copy(runId = "run-2"))
        assertTrue(
            latestTurnHasTerminalRun(
                items = scopedTurn2,
                pending = null,
                sessionStatus = AgentRunStatus.Idle,
                metrics = RunMetricsUiState(),
                runDurations = mapOf("run-2" to 650L),
            ),
        )
    }

    @Test fun `active run stays attached to its own turn when another request is queued`() {
        val turns = listOf(TurnGroup("one", requestId = "req-one", runId = "run-one"),
            TurnGroup("two", requestId = "req-two"))
        assertEquals(0, activeRunTurnIndex(turns, "run-one", "req-one"))
        assertEquals(1, activeRunTurnIndex(turns, null, null))
    }

    @Test fun `only explicitly marked final content is separated from ordered process`() {
        val progress = TimelineItem.Message("progress", 1, TimelineRole.Agent, "Checking", true, messagePhase = "commentary")
        val thought = TimelineItem.Operation("thought", 2, TimelineOperationKind.Tool, "Thinking", "Detail", TimelineOperationStatus.Completed, isReasoning = true)
        val final = TimelineItem.Message("answer", 3, TimelineRole.Agent, "Done", true, messagePhase = "final_answer")
        assertEquals(listOf(progress, thought) to listOf(final), splitTurnEntries(listOf(progress, thought, final)))
        val legacy = final.copy(messagePhase = null)
        assertEquals(emptyList<TimelineItem>() to listOf(progress, thought, legacy), splitTurnEntries(listOf(progress, thought, legacy)))
        assertEquals(listOf(progress, thought) to listOf(legacy), splitTurnEntries(listOf(progress, thought, legacy), allowTerminalFallback = true))
        val stillStreaming = legacy.copy(completed = false)
        assertEquals(emptyList<TimelineItem>() to listOf(progress, thought, stillStreaming), splitTurnEntries(listOf(progress, thought, stillStreaming), allowTerminalFallback = true))
        assertEquals(listOf(thought) to listOf(legacy), splitTurnEntries(listOf(legacy, thought), allowTerminalFallback = true))
        val lateThought = thought.copy(id = "late-thought", seq = 4)
        val notice = TimelineItem.Notice("notice", 5, "Finished")
        assertEquals(listOf(thought, lateThought) to listOf(legacy, notice),
            splitTurnEntries(listOf(legacy, thought, lateThought, notice), allowTerminalFallback = true))
        val laterTool = thought.copy(id = "tool", isReasoning = false)
        assertEquals(emptyList<TimelineItem>() to listOf(legacy, laterTool), splitTurnEntries(listOf(legacy, laterTool), allowTerminalFallback = true))
        val commentary = legacy.copy(messagePhase = "commentary")
        assertEquals(emptyList<TimelineItem>() to listOf(thought, commentary), splitTurnEntries(listOf(thought, commentary)))
        assertEquals(listOf(thought) to listOf(commentary), splitTurnEntries(listOf(thought, commentary), allowTerminalFallback = true))
    }

    @Test fun `completed reply remains visible when durable reasoning arrives later`() {
        val prompt = TimelineItem.Message("prompt", 20, TimelineRole.User, "question", true, requestId = "req", runId = "run")
        val reply = TimelineItem.Message("reply", 22, TimelineRole.Agent, "final body", true, requestId = "req", runId = "run")
        val reasoning = TimelineItem.Operation("reasoning", 23, TimelineOperationKind.Tool, "Thinking", "detail",
            TimelineOperationStatus.Completed, runId = "run", isReasoning = true)
        val laterReasoning = reasoning.copy(id = "late-reasoning", seq = 36)
        val turn = TurnGroupProjector().project(listOf(prompt, reply, reasoning, laterReasoning)).single()
        val (process, visible) = splitTurnEntries(turn.entries, allowTerminalFallback = true)
        assertEquals(listOf(reasoning, laterReasoning), process)
        assertEquals(listOf(reply), visible)
        assertEquals(emptyList<TimelineItem>() to turn.entries, splitTurnEntries(turn.entries, allowTerminalFallback = false))
    }

    private val projector = TurnGroupProjector()

    @Test fun `late reply is paired by request identity rather than the newest user prompt`() {
        val a = TimelineItem.Message("user-a", 1, TimelineRole.User, "hello", true, requestId = "a", runId = "run-a")
        val b = TimelineItem.Message("user-b", 2, TimelineRole.User, "hello", true, requestId = "b", runId = "run-b")
        val replyA = TimelineItem.Message("reply-a", 3, TimelineRole.Agent, "Answer A", false, requestId = "a", runId = "run-a")
        val replyB = TimelineItem.Message("reply-b", 4, TimelineRole.Agent, "Answer B", true, requestId = "b", runId = "run-b")
        val turns = projector.project(listOf(a, b, replyA, replyB))
        assertEquals(listOf("a", "b"), turns.map { it.requestId })
        assertEquals(listOf("run-a", "run-b"), turns.map { it.runId })
        assertEquals(listOf(replyA), turns[0].agentMessages)
        assertEquals(listOf(replyB), turns[1].agentMessages)
        val finalA = replyA.copy(seq = 5, completed = true, text = "Final A")
        val settled = projector.project(listOf(a, b, replyA, replyB, finalA))
        assertEquals(listOf(finalA), settled[0].agentMessages)
        assertEquals(turns[0].id, settled[0].id)
    }

    @Test fun `reply arriving before its user echo remains in its own turn`() {
        val previousUser = TimelineItem.Message("user-a", 5, TimelineRole.User, "old", true, requestId = "a", runId = "run-a")
        val previousReply = TimelineItem.Message("reply-a", 7, TimelineRole.Agent, "old answer", true, requestId = "a", runId = "run-a")
        val newReply = TimelineItem.Message("reply-b", 11, TimelineRole.Agent, "OK", true, requestId = "b", runId = "run-b")
        val pending = PendingTurnUiState("b", "new question", emptyList(), RuntimeSelection(tool = "codex"), null,
            state = PendingTurnState.Accepted)
        val pendingResult = projector.project(listOf(previousUser, previousReply, newReply), acceptedTurns = listOf(pending))
        assertEquals(2, pendingResult.size)
        assertEquals("old", pendingResult[0].userPrompt?.text)
        assertEquals(listOf(previousReply), pendingResult[0].agentMessages)
        assertEquals("new question", pendingResult[1].userPrompt?.text)
        assertEquals(listOf(newReply), pendingResult[1].agentMessages)
        val durableUser = TimelineItem.Message("user-b", 9, TimelineRole.User, "new question", true, requestId = "b", runId = "run-b")
        val settled = projector.project(listOf(previousUser, previousReply, durableUser, newReply), acceptedTurns = listOf(pending))
        assertEquals(2, settled.size)
        assertEquals("new question", settled[1].userPrompt?.text)
        assertEquals(listOf(newReply), settled[1].agentMessages)
    }
    @Test fun `orphan reply is not attached to an unrelated previous turn`() {
        val user = TimelineItem.Message("user-a", 1, TimelineRole.User, "old", true, requestId = "a")
        val replyA = TimelineItem.Message("reply-a", 2, TimelineRole.Agent, "old answer", true, requestId = "a")
        val replyB = TimelineItem.Message("reply-b", 3, TimelineRole.Agent, "new answer", true, requestId = "b")
        val turns = projector.project(listOf(user, replyA, replyB))
        assertEquals(2, turns.size)
        assertEquals(listOf(replyA), turns[0].agentMessages)
        assertNull(turns[1].userPrompt)
        assertEquals(listOf(replyB), turns[1].agentMessages)
    }
    @Test fun `multiple accepted echoes remain visible and reconcile by request not text`() {
        val selection = RuntimeSelection(tool = "codex")
        val a = PendingTurnUiState("a", "hello", emptyList(), selection, null, state = PendingTurnState.Accepted)
        val b = a.copy(requestId = "b")
        assertEquals(2, projector.project(emptyList(), acceptedTurns = listOf(a, b)).size)
        val durableA = TimelineItem.Message("user-a", 1, TimelineRole.User, "hello", true, requestId = "a")
        val turns = projector.project(listOf(durableA), acceptedTurns = listOf(a, b))
        assertEquals(2, turns.size); assertEquals(listOf("a", "b"), turns.map { it.requestId })
        assertFalse(turns.last().isLive)
    }

    @Test fun `distinct assistant replies remain ordered and keep a stable turn identity`() {
        val first = TimelineItem.Message("first", 1, TimelineRole.Agent, "Earlier response", true)
        val second = TimelineItem.Message("second", 2, TimelineRole.Agent, "Latest response", true)
        val before = projector.project(listOf(first)).single()
        val after = projector.project(listOf(first, second)).single()
        assertEquals(listOf(first, second), after.agentMessages)
        assertEquals(second, after.finalAnswer)
        assertEquals(before.id, after.id)
    }

    @Test fun `same entity final replaces its stream without duplicating or reopening it`() {
        val live = TimelineItem.Message("reply", 1, TimelineRole.Agent, "Working", false)
        val final = live.copy(seq = 2, text = "Complete", completed = true)
        val before = projector.project(listOf(live)).single()
        val after = projector.project(listOf(live, final, live.copy(seq = 3))).single()
        assertEquals(listOf(final), after.agentMessages)
        assertEquals(before.id, after.id)
        assertEquals(final, after.finalAnswer)
        assertNull(after.streamingAnswer)
        assertFalse(after.isLive)
    }

    @Test fun `stream and completed reply with different entities are not mutually exclusive`() {
        val live = TimelineItem.Message("progress", 1, TimelineRole.Agent, "Analyzing", false)
        val final = TimelineItem.Message("result", 2, TimelineRole.Agent, "Analysis complete", true)
        val user = TimelineItem.Message("user", 3, TimelineRole.User, "Next task", true)
        val next = final.copy(id = "next-result", seq = 4, text = "Next result")
        val turns = projector.project(listOf(live, final, user, next))
        assertEquals(2, turns.size)
        assertEquals(listOf(live, final), turns[0].agentMessages)
        assertEquals(listOf(next), turns[1].agentMessages)
        assertEquals("Next task", turns[1].userPrompt?.text)
    }

    @Test
    fun `empty items projection produces empty turns`() {
        val turns = projector.project(emptyList(), null)
        assertTrue(turns.isEmpty())
    }

    @Test
    fun `user message and agent answer projected into cohesive TurnGroup`() {
        val reqId = "req-101"
        val userMsg = TimelineItem.Message(
            id = "msg-user-1",
            seq = 1L,
            role = TimelineRole.User,
            text = "Fix the login bug",
            completed = true,
            requestId = reqId,
        )
        val agentMsg = TimelineItem.Message(
            id = "msg-agent-1",
            seq = 2L,
            role = TimelineRole.Agent,
            text = "I have fixed the issue in LoginViewModel.",
            completed = true,
            requestId = reqId,
        )

        val turns = projector.project(listOf(userMsg, agentMsg), null)

        assertEquals(1, turns.size)
        val turn = turns.first()
        assertEquals(reqId, turn.requestId)
        assertNotNull(turn.userPrompt)
        assertEquals("Fix the login bug", turn.userPrompt?.text)
        assertEquals(agentMsg, turn.finalAnswer)
        assertNull(turn.operationSummary)
    }

    @Test
    fun `tool operations are coalesced into focus block summary`() {
        val reqId = "req-202"
        val userMsg = TimelineItem.Message(
            id = "msg-user-2",
            seq = 1L,
            role = TimelineRole.User,
            text = "Run tests and refactor",
            completed = true,
            requestId = reqId,
        )
        val op1 = TimelineItem.Operation(
            id = "op-1",
            seq = 2L,
            kind = TimelineOperationKind.Command,
            title = "run gradle test",
            detail = "passed 12 tests",
            status = TimelineOperationStatus.Completed,
            runId = reqId,
        )
        val op2 = TimelineItem.Operation(
            id = "op-2",
            seq = 3L,
            kind = TimelineOperationKind.FileEdit,
            title = "edit LoginViewModel.kt",
            detail = "modified lines",
            status = TimelineOperationStatus.Completed,
            runId = reqId,
        )
        val op3 = TimelineItem.Operation(
            id = "op-3",
            seq = 4L,
            kind = TimelineOperationKind.Tool,
            title = "code search",
            detail = "searching...",
            status = TimelineOperationStatus.InProgress,
            runId = reqId,
        )

        val turns = projector.project(listOf(userMsg, op1, op2, op3), null)

        assertEquals(1, turns.size)
        val turn = turns.first()
        assertNotNull(turn.operationSummary)
        val summary = turn.operationSummary!!
        assertEquals(3, summary.totalCount)
        assertEquals(1, summary.runningCount)
        assertEquals(0, summary.failedCount)
        assertTrue(summary.isWorking)
        assertEquals(3, summary.operations.size)
    }

    @Test
    fun `plans and file changes are grouped with their respective turn`() {
        val reqId = "req-303"
        val userMsg = TimelineItem.Message(
            id = "msg-user-3",
            seq = 1L,
            role = TimelineRole.User,
            text = "Add settings page",
            completed = true,
            requestId = reqId,
        )
        val plan = TimelineItem.Plan(
            id = "plan-1",
            seq = 2L,
            planId = "p1",
            title = "Implementation Plan",
            state = "active",
            revision = 1L,
            items = listOf(
                PlanStepItem(text = "Create UI", status = "completed"),
                PlanStepItem(text = "Add ViewModel", status = "in_progress"),
            ),
            runId = reqId,
        )
        val fileOp = TimelineItem.Operation(
            id = "op-file-1",
            seq = 3L,
            kind = TimelineOperationKind.FileEdit,
            title = "SettingsScreen.kt",
            detail = "diff",
            fileChanges = listOf(
                FileChangeItem(path = "feature/SettingsScreen.kt", additions = 42, deletions = 5),
            ),
            status = TimelineOperationStatus.Completed,
            runId = reqId,
        )

        val turns = projector.project(listOf(userMsg, plan, fileOp), null)

        assertEquals(1, turns.size)
        val turn = turns.first()
        assertEquals(1, turn.plans.size)
        assertEquals("Implementation Plan", turn.plans.first().title)
        assertEquals(1, turn.fileChanges.size)
        assertEquals("feature/SettingsScreen.kt", turn.fileChanges.first().path)
        assertEquals(42, turn.fileChanges.first().additions)
        assertEquals(5, turn.fileChanges.first().deletions)
    }

    @Test
    fun `pending turn is projected into turn list with pending state`() {
        val pending = PendingTurnUiState(
            requestId = "req-pending-99",
            text = "Streaming query in flight",
            attachments = emptyList(),
            selection = RuntimeSelection(tool = "codex"),
            agentId = null,
            state = PendingTurnState.Sending,
        )

        val turns = projector.project(emptyList(), pending)

        assertEquals(1, turns.size)
        val turn = turns.first()
        assertEquals("turn-pending-req-pending-99", turn.id)
        assertEquals("req-pending-99", turn.requestId)
        assertNotNull(turn.userPrompt)
        assertEquals("pending-req-pending-99", turn.userPrompt?.id)
        assertEquals("Streaming query in flight", turn.userPrompt?.text)
        assertTrue(turn.userPrompt?.isPending == true)
        assertFalse(turn.userPrompt?.pendingFailed == true)
    }

    @Test
    fun `uniqueTurnRenderKeys disambiguates duplicate turn ids`() {
        val turn1 = TurnGroup(id = "turn-1")
        val turn2 = TurnGroup(id = "turn-2")
        val turn3 = TurnGroup(id = "turn-1")

        val keys = uniqueTurnRenderKeys(listOf(turn1, turn2, turn3))

        assertEquals(3, keys.size)
        assertEquals("timeline-turn:6:turn-1:0", keys[0])
        assertEquals("timeline-turn:6:turn-2:0", keys[1])
        assertEquals("timeline-turn:6:turn-1:1", keys[2])
    }

    @Test
    fun `turn render keys remain unique when ids resemble generated or reserved keys`() {
        val turns = listOf("x", "x", "x-0", "empty", "active-run-action", "turn_dock_spacer", "x:0", "x:0")
            .map { TurnGroup(id = it) }
        val keys = uniqueTurnRenderKeys(turns)
        assertEquals(turns.size, keys.toSet().size)
        assertTrue(keys.none { it in setOf("empty", "active-run-action", "turn_dock_spacer") })
        assertEquals(uniqueTurnRenderKeys(listOf(TurnGroup(id = "x"))).first(), keys.first())
    }

    @Test
    fun `resolveTurnDockAnchorIndex correctly finds turn by requestId`() {
        val turn1 = TurnGroup(id = "turn-1", requestId = "req-1")
        val turn2 = TurnGroup(id = "turn-2", requestId = "req-2")
        val turn3 = TurnGroup(id = "pending-req-3", requestId = "req-3")

        val turns = listOf(turn1, turn2, turn3)

        assertEquals(0, resolveTurnDockAnchorIndex(turns, "req-1"))
        assertEquals(1, resolveTurnDockAnchorIndex(turns, "req-2"))
        assertEquals(2, resolveTurnDockAnchorIndex(turns, "req-3"))
        assertEquals(-1, resolveTurnDockAnchorIndex(turns, "non-existent"))
    }

    @Test
    fun `splitTurnEntries protects async question and async delivery entries from commentary folding`() {
        val thought = TimelineItem.Operation(
            id = "thought-1",
            seq = 1,
            kind = TimelineOperationKind.Tool,
            title = "Thinking",
            detail = "Reasoning",
            status = TimelineOperationStatus.Completed,
            isReasoning = true,
        )
        val asyncQuestionMsg = TimelineItem.Message(
            id = "async-q-1",
            seq = 2,
            role = TimelineRole.Agent,
            text = "Pick your target",
            completed = true,
            messagePhase = "commentary",
            messageDelivery = "async",
            asyncQuestions = listOf(
                com.andysagent.ragent.core.model.AsyncQuestion(
                    id = "aq-1",
                    index = 0,
                    title = "Target",
                    question = "Which target?",
                ),
            ),
        )
        val asyncFollowupMsg = TimelineItem.Message(
            id = "async-f-1",
            seq = 3,
            role = TimelineRole.Agent,
            text = "Heads up while running",
            completed = true,
            messagePhase = "commentary",
            messageDelivery = "async",
        )
        val final = TimelineItem.Message(
            id = "final-1",
            seq = 4,
            role = TimelineRole.Agent,
            text = "All done",
            completed = true,
            messagePhase = "final_answer",
        )

        val (processWithFinal, outsideWithFinal) = splitTurnEntries(
            listOf(thought, asyncQuestionMsg, asyncFollowupMsg, final),
        )
        assertEquals(listOf(thought), processWithFinal)
        assertEquals(listOf(asyncQuestionMsg, asyncFollowupMsg, final), outsideWithFinal)

        val (processNoFinal, outsideNoFinal) = splitTurnEntries(
            listOf(thought, asyncQuestionMsg),
            allowTerminalFallback = true,
        )
        assertEquals(listOf(thought), processNoFinal)
        assertEquals(listOf(asyncQuestionMsg), outsideNoFinal)
    }

    @Test
    fun `steered follow-up sharing runId stays in same run turn and wins activeRunTurnIndex`() {
        val firstPrompt = TimelineItem.Message(
            id = "u-1",
            seq = 1,
            role = TimelineRole.User,
            text = "Initial prompt",
            completed = true,
            runId = "run-shared",
            requestId = "req-1",
        )
        val firstReply = TimelineItem.Message(
            id = "a-1",
            seq = 2,
            role = TimelineRole.Agent,
            text = "First partial answer",
            completed = true,
            runId = "run-shared",
            requestId = "req-1",
        )
        val steeredPrompt = TimelineItem.Message(
            id = "u-2",
            seq = 3,
            role = TimelineRole.User,
            text = "Steer to new topic",
            completed = true,
            runId = "run-shared",
            requestId = "req-2",
            deliveryState = "accepted",
        )
        val steeredReply = TimelineItem.Message(
            id = "a-2",
            seq = 4,
            role = TimelineRole.Agent,
            text = "Streaming steered answer",
            completed = false,
            runId = "run-shared",
            requestId = "req-2",
        )

        val turns = projector.project(listOf(firstPrompt, firstReply, steeredPrompt, steeredReply), null)

        assertEquals(1, turns.size)
        assertEquals("u-1", turns[0].userPrompt?.id)
        assertEquals(listOf("a-1", "u-2", "a-2"), turns[0].entries.map { it.id })
        assertEquals("a-2", turns[0].streamingAnswer?.id)
        assertEquals(0, activeRunTurnIndex(turns, "run-shared", "req-2"))
        assertEquals(0, activeRunTurnIndex(turns, "run-shared", null))
    }

    @Test
    fun `uniqueTurnRenderKeys stays stable across pending, orphan reply, and reconciled durable turn`() {
        val pending = PendingTurnUiState(
            requestId = "req-reconcile-1",
            text = "Follow up",
            attachments = emptyList(),
            selection = RuntimeSelection(tool = "codex"),
            agentId = null,
            state = PendingTurnState.Sending,
        )
        val pendingTurn = projector.project(emptyList(), pending).single()
        val orphanTurn = projector.project(
            listOf(
                TimelineItem.Message(
                    id = "a-orphan",
                    seq = 10,
                    role = TimelineRole.Agent,
                    text = "Streaming before prompt syncs",
                    completed = false,
                    runId = "run-reconcile",
                    requestId = "req-reconcile-1",
                ),
            ),
            null,
        ).single()
        val durableTurn = projector.project(
            listOf(
                TimelineItem.Message(
                    id = "u-durable",
                    seq = 9,
                    role = TimelineRole.User,
                    text = "Follow up",
                    completed = true,
                    runId = "run-reconcile",
                    requestId = "req-reconcile-1",
                ),
                TimelineItem.Message(
                    id = "a-durable",
                    seq = 10,
                    role = TimelineRole.Agent,
                    text = "Done",
                    completed = true,
                    runId = "run-reconcile",
                    requestId = "req-reconcile-1",
                ),
            ),
            null,
        ).single()

        val pendingKey = uniqueTurnRenderKeys(listOf(pendingTurn)).single()
        val orphanKey = uniqueTurnRenderKeys(listOf(orphanTurn)).single()
        val durableKey = uniqueTurnRenderKeys(listOf(durableTurn)).single()

        assertEquals(pendingKey, orphanKey)
        assertEquals(pendingKey, durableKey)
    }

    @Test
    fun `splitTurnEntries never folds user messages or uncompleted agent replies into processEntries`() {
        val thought = TimelineItem.Operation(
            id = "thought-1",
            seq = 1,
            kind = TimelineOperationKind.Tool,
            title = "Thinking",
            detail = "Reasoning",
            status = TimelineOperationStatus.Completed,
            isReasoning = true,
        )
        val streamingReply = TimelineItem.Message(
            id = "a-live",
            seq = 2,
            role = TimelineRole.Agent,
            text = "Partial reply on reopen",
            completed = false,
            messagePhase = "commentary",
        )

        val (processEntries, outsideEntries) = splitTurnEntries(
            listOf(thought, streamingReply),
            allowTerminalFallback = false,
        )
        assertEquals(emptyList<TimelineItem>(), processEntries)
        assertEquals(listOf(thought, streamingReply), outsideEntries)

        val (fallbackProcess, fallbackOutside) = splitTurnEntries(
            listOf(thought, streamingReply),
            allowTerminalFallback = true,
        )
        assertEquals(emptyList<TimelineItem>(), fallbackProcess)
        assertEquals(listOf(thought, streamingReply), fallbackOutside)

        val earlyFinal = TimelineItem.Message(
            id = "a-early-final",
            seq = 1,
            role = TimelineRole.Agent,
            text = "Earlier final",
            completed = true,
            messagePhase = "final_answer",
        )
        val userMsg = TimelineItem.Message(
            id = "u-inline",
            seq = 2,
            role = TimelineRole.User,
            text = "Follow-up prompt",
            completed = true,
        )
        val (trailingProcess, trailingOutside) = splitTurnEntries(
            listOf(thought, earlyFinal, userMsg, streamingReply),
            allowTerminalFallback = false,
        )
        assertEquals(listOf(thought), trailingProcess)
        assertEquals(listOf(earlyFinal, userMsg, streamingReply), trailingOutside)

        val completedFinal = TimelineItem.Message(
            id = "a-final",
            seq = 3,
            role = TimelineRole.Agent,
            text = "Final reply",
            completed = true,
            messagePhase = "final_answer",
        )
        val (processWithUser, outsideWithUser) = splitTurnEntries(
            listOf(thought, userMsg, completedFinal),
            allowTerminalFallback = false,
        )
        assertEquals(listOf(thought), processWithUser)
        assertEquals(listOf(userMsg, completedFinal), outsideWithUser)
    }

    @Test fun `user-only turn is never settled by idle cursor and duplicate completed replies collapse`() {
        val userOnlyTurn = listOf(
            TimelineItem.Message("u-only", 15, TimelineRole.User, "Just sent", true, requestId = "req-new"),
        )
        assertFalse(latestTurnSettledByIdleCursor(userOnlyTurn, idleSeq = 20L, allowEmpty = false))

        val attachment = AttachmentItem(
            assetId = "asset-1",
            filename = "report.pdf",
            originalName = "report.pdf",
            mimeType = "application/pdf",
            sizeBytes = 1024L,
        )
        val deliveryMirror = TimelineItem.Message(
            id = "delivery-1",
            seq = 17,
            role = TimelineRole.Agent,
            text = "",
            completed = true,
            attachments = listOf(attachment),
        )
        val copy1 = TimelineItem.Message(
            id = "msg-1",
            seq = 16,
            role = TimelineRole.Agent,
            text = "All finished.",
            completed = true,
            lastEventSeq = 16L,
        )
        val copy2 = TimelineItem.Message(
            id = "msg-2",
            seq = 18,
            role = TimelineRole.Agent,
            text = "All finished.",
            completed = true,
            lastEventSeq = 18L,
        )
        val deduped = deduplicateAssistantAttachmentMirrors(listOf(copy1, deliveryMirror, copy2))
        val textReplies = deduped.filterIsInstance<TimelineItem.Message>().filter { it.text.isNotBlank() }
        assertEquals(1, textReplies.size)
        assertEquals("msg-2", textReplies.single().id)
        assertEquals(listOf(deliveryMirror.id, "msg-2"), deduped.map { it.id })
    }

    @Test fun `empty final_answer or orphan message_start envelopes never fold visible reply into processEntries`() {
        val visibleReply = TimelineItem.Message(
            id = "reply-visible",
            seq = 11,
            role = TimelineRole.Agent,
            text = "Today's news summary",
            completed = true,
            messagePhase = "commentary",
        )
        val controlOnlyFinal = TimelineItem.Message(
            id = "reply-empty-final",
            seq = 12,
            role = TimelineRole.Agent,
            text = "<ragent-session-labels>{\"title\":\"Digest\"}</ragent-session-labels>",
            completed = true,
            messagePhase = "final_answer",
        )
        val (processWithEmptyFinal, outsideWithEmptyFinal) = splitTurnEntries(
            listOf(visibleReply, controlOnlyFinal),
            allowTerminalFallback = true,
        )
        assertEquals(listOf(controlOnlyFinal), processWithEmptyFinal)
        assertEquals(listOf(visibleReply), outsideWithEmptyFinal)

        // Exact 1918ba21 live stream pattern: orphan message_start envelopes on higher block indices
        // plus trailing reasoning blocks after block index 1's finalized reply.
        val liveEvents = listOf(
            SessionEventDto(seq = 1, type = "message", role = "user", runId = "run-news", content = JsonPrimitive("搜一下今天要闻")),
            SessionEventDto(seq = 2, type = "operation", runId = "run-news", operationId = "op-search", state = "completed", title = "Searching"),
            SessionEventDto(
                seq = 3, firstSeq = 3, type = "message_start", role = "assistant", runId = "run-news",
                canonicalMessageId = """m2:["run-news","assistant","msg-1",1]""",
                messageState = "streaming", textMode = "snapshot",
            ),
            SessionEventDto(
                seq = 4, firstSeq = 4, type = "message_start", role = "assistant", runId = "run-news",
                canonicalMessageId = """m2:["run-news","assistant","msg-1",3]""",
                messageState = "streaming", textMode = "snapshot",
            ),
            SessionEventDto(
                seq = 5, firstSeq = 5, type = "message_start", role = "assistant", runId = "run-news",
                canonicalMessageId = """m2:["run-news","assistant","msg-1",9]""",
                messageState = "streaming", textMode = "snapshot",
            ),
            SessionEventDto(seq = 6, type = "reasoning", role = "assistant", runId = "run-news", state = "completed", providerMessageId = "msg-1", providerBlockId = "thinking:8"),
            SessionEventDto(
                seq = 7, firstSeq = 3, lastEventSeq = 7, type = "message", role = "assistant", runId = "run-news",
                canonicalMessageId = """m2:["run-news","assistant","msg-1",1]""",
                messageState = "completed", textMode = "snapshot",
                content = JsonPrimitive("今天的要闻我帮你搜了一遍\n<ragent-session-labels>{\"title\":\"今日要闻速览\"}</ragent-session-labels>"),
            ),
            SessionEventDto(seq = 8, type = "run_terminal", runId = "run-news", state = "completed"),
        )
        val live = LiveTimelineProjector().apply(liveEvents)
        val settled = settleLatestTurnMessages(TimelineProjector.project(emptyList(), live.events), terminal = true)
        val turn = projector.project(settled).single()
        val (process, outside) = splitTurnEntries(turn.entries, allowTerminalFallback = true)
        assertTrue(
            "Visible news reply must stay outside elapsed process",
            outside.any { it is TimelineItem.Message && it.text.contains("今天的要闻我帮你搜了一遍") },
        )
        assertFalse(
            "Visible news reply must not be folded into processEntries",
            process.any { it is TimelineItem.Message && it.text.contains("今天的要闻我帮你搜了一遍") },
        )
    }

    @Test
    fun `pending_acceptance steer sits after active reply in single turn group and deduplicates queued requests by id`() {
        val prompt0 = TimelineItem.Message(
            id = "u-0", seq = 1, role = TimelineRole.User, text = "Same prompt text",
            completed = true, runId = "run-live", requestId = "req-0",
        )
        val reply0 = TimelineItem.Message(
            id = "a-0", seq = 2, role = TimelineRole.Agent, text = "Still streaming above pending steer",
            completed = false, runId = "run-live", requestId = "req-0",
        )
        val steerPending = TimelineItem.Message(
            id = "u-pend", seq = 3, displaySeq = 2, role = TimelineRole.User, text = "Same prompt text",
            completed = true, runId = "run-live", requestId = "req-pend", deliveryState = "pending_acceptance",
        )
        val requeuedGhost = TimelineItem.Message(
            id = "u-queued", seq = 4, role = TimelineRole.User, text = "Queued follow-up",
            completed = true, runId = "run-live", requestId = "req-queued", deliveryState = "pending_acceptance",
        )
        val localDifferentReqSameText = PendingTurnUiState(
            requestId = "req-local-2",
            text = "Same prompt text",
            attachments = emptyList(),
            selection = RuntimeSelection(tool = "codex"),
            agentId = null,
            state = PendingTurnState.Sending,
        )

        val turns = projector.project(
            items = listOf(steerPending, reply0, prompt0, requeuedGhost),
            pendingTurn = localDifferentReqSameText,
            queuedRequestIds = setOf("req-queued"),
        )

        assertEquals(2, turns.size)
        val activeTurn = turns[0]
        assertEquals("u-0", activeTurn.userPrompt?.id)
        assertEquals(listOf("a-0", "u-pend"), activeTurn.entries.map { it.id })
        assertEquals("Different requestId with identical text must not be deduplicated away", "req-local-2", turns[1].requestId)
    }
}
