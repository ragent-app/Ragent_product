package com.andysagent.ragent

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.designsystem.MotionPreference
import com.andysagent.ragent.core.designsystem.RagentTheme
import com.andysagent.ragent.core.protocol.SessionEventDto
import com.andysagent.ragent.core.timeline.LiveTimelineProjector
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.TimelineOperationKind
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.core.timeline.TimelineProjector
import com.andysagent.ragent.core.timeline.TimelineRole
import com.andysagent.ragent.core.timeline.settleLatestTurnMessages
import com.andysagent.ragent.feature.workbench.TurnGroupProjector
import com.andysagent.ragent.feature.workbench.TurnTimelineView
import com.andysagent.ragent.feature.workbench.WorkbenchScreen
import com.andysagent.ragent.feature.workbench.WorkbenchUiState
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class TurnFoldingAndScrollAcceptanceTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun completedRunWithOrphanStartEnvelopesAndTrailingReasoningKeepsReplyVisible() {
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
                content = JsonPrimitive("今天的要闻我帮你搜了一遍：重点汇总如下。\n<ragent-session-labels>{\"title\":\"今日要闻速览\"}</ragent-session-labels>"),
            ),
            SessionEventDto(seq = 8, type = "run_terminal", runId = "run-news", state = "completed"),
        )
        val live = LiveTimelineProjector().apply(liveEvents)
        val settled = settleLatestTurnMessages(TimelineProjector.project(emptyList(), live.events), terminal = true)
        val turn = TurnGroupProjector().project(settled).single()

        rule.setContent {
            RagentTheme(motionPreference = MotionPreference.Reduced) {
                Column {
                    TurnTimelineView(turn, true, null, null, {}, { _, _ -> }, {}, {})
                }
            }
        }

        rule.onNodeWithText("今天的要闻我帮你搜了一遍：重点汇总如下。", substring = true).assertIsDisplayed()
        rule.onNodeWithTag("process-operation").assertDoesNotExist()
        rule.onNodeWithTag("turn-process-toggle").performClick()
        rule.onNodeWithTag("process-operation").assertIsDisplayed()
        rule.onNodeWithText("今天的要闻我帮你搜了一遍：重点汇总如下。", substring = true).assertIsDisplayed()
    }

    @Test
    fun manualScrollUpDuringActiveTurnAndCollapseStaysDetachedWithoutSnappingToBottom() {
        val priorTurns = (1..12).flatMap { idx ->
            listOf(
                TimelineItem.Message("u-$idx", idx * 2L - 1, TimelineRole.User, "Earlier question $idx", true, runId = "old-$idx"),
                TimelineItem.Message(
                    "a-$idx", idx * 2L, TimelineRole.Agent,
                    "Earlier answer $idx. " + "Detailed analysis paragraph for reading scroll test. ".repeat(8),
                    true, runId = "old-$idx", messagePhase = "final_answer",
                ),
            )
        }
        val activeOp1 = TimelineItem.Operation(
            "op-live-1", 101L, TimelineOperationKind.Tool, "Searching sources", "Querying",
            TimelineOperationStatus.Completed, runId = "run-live",
        )
        val activeOp2 = TimelineItem.Operation(
            "op-live-2", 102L, TimelineOperationKind.Command, "Verifying output", "Running checks",
            TimelineOperationStatus.Completed, runId = "run-live",
        )
        val activePrompt = TimelineItem.Message("u-live", 100L, TimelineRole.User, "Current question", true, runId = "run-live")
        val streamingAnswer = TimelineItem.Message(
            "a-live", 103L, TimelineRole.Agent,
            "Live streaming reply line 1.\n" + "Streaming body paragraph for tail follow and detach check. ".repeat(12),
            completed = false, runId = "run-live",
        )
        val state: MutableState<WorkbenchUiState> = mutableStateOf(
            WorkbenchUiState(
                chatOpen = true,
                sessionId = "scroll-acceptance",
                timelineSessionId = "scroll-acceptance",
                sessionTitle = "Scroll Acceptance",
                connection = AgentConnectionStatus.Connected,
                runStatus = AgentRunStatus.Working,
                initialTurnEntry = true,
                timelineItems = priorTurns + listOf(activePrompt, activeOp1, activeOp2, streamingAnswer),
            ),
        )

        rule.setContent {
            RagentTheme(motionPreference = MotionPreference.Reduced) {
                WorkbenchScreen(state.value, onEvent = {})
            }
        }
        val timeline = rule.onNodeWithTag("chat-timeline")
        timeline.assertExists()
        rule.waitForIdle()

        val initialScroll = timeline.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        // Scroll up while the active run is still working (Following -> Detached).
        timeline.performTouchInput {
            swipeDown(startY = height * 0.30f, endY = height * 0.85f, durationMillis = 300)
        }
        rule.waitForIdle()
        val afterUserScroll = timeline.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        assertTrue("Expected swipeDown to scroll upward (before=$initialScroll, after=$afterUserScroll)", afterUserScroll < initialScroll)

        // Complete the run: process collapses and an empty final_answer envelope arrives,
        // shrinking the turn height while the reader stays scrolled up.
        rule.runOnUiThread {
            val completedAnswer = streamingAnswer.copy(
                text = streamingAnswer.text + "\nFinal tail marker END_OF_STREAM.",
                completed = true,
                messagePhase = "commentary",
            )
            val emptyFinal = TimelineItem.Message(
                "a-live-empty", 104L, TimelineRole.Agent,
                "<ragent-session-labels>{\"title\":\"Done\"}</ragent-session-labels>",
                completed = true, runId = "run-live", messagePhase = "final_answer",
            )
            state.value = state.value.copy(
                runStatus = AgentRunStatus.Completed,
                runDurations = mapOf("run-live" to 4_000L),
                timelineItems = priorTurns + listOf(activePrompt, activeOp1, activeOp2, completedAnswer, emptyFinal),
            )
        }
        rule.waitForIdle()

        val afterCompletionScroll = timeline.fetchSemanticsNode().config[SemanticsProperties.VerticalScrollAxisRange].value()
        assertTrue(
            "Viewport snapped back down toward tail after completion (before=$afterUserScroll, after=$afterCompletionScroll, initial=$initialScroll)",
            afterCompletionScroll < initialScroll,
        )
        assertTrue(
            "Final tail marker must not snap into view when user scrolled up",
            rule.onAllNodesWithText("END_OF_STREAM", substring = true).fetchSemanticsNodes().isEmpty(),
        )
    }
}
