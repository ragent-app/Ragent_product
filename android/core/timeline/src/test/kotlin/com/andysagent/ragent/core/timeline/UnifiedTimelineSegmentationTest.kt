package com.andysagent.ragent.core.timeline

import com.andysagent.ragent.core.protocol.SessionEventDto
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class UnifiedTimelineSegmentationTest {

    @Test
    fun pendingSteerRemainsBelowActiveStreamAndPromotesInPlaceOnInputConfirmation() {
        val projector = LiveTimelineProjector()
        val initial = projector.apply(
            listOf(
                SessionEventDto(
                    id = "e1",
                    seq = 1,
                    type = "message",
                    role = "user",
                    runId = "run-u1",
                    requestId = "req-0",
                    content = JsonPrimitive("Start task"),
                ),
                SessionEventDto(
                    id = "e2",
                    seq = 2,
                    type = "message",
                    role = "assistant",
                    runId = "run-u1",
                    requestId = "req-0",
                    providerMessageId = "am-0",
                    messageState = "completed",
                    content = JsonPrimitive("Part 1 reply"),
                ),
                SessionEventDto(
                    id = "e3",
                    seq = 3,
                    type = "message",
                    role = "user",
                    runId = "run-u1",
                    requestId = "req-steer",
                    deliveryState = "pending_acceptance",
                    content = JsonPrimitive("Also inspect tests"),
                ),
                SessionEventDto(
                    id = "e4",
                    seq = 0,
                    type = "text_delta",
                    role = "assistant",
                    runId = "run-u1",
                    text = "Streaming segment 0 above pending steer",
                ),
            ),
        )

        val beforeItems = TimelineProjector.project(emptyList(), initial.events)
        assertFalse(beforeItems.any { it.id.contains("confirmation") })
        val pendingSteerIdx = beforeItems.indexOfFirst { it is TimelineItem.Message && it.requestId == "req-steer" }
        val streamingSeg0Idx = beforeItems.indexOfFirst { it is TimelineItem.Message && it.text.contains("Streaming segment 0") }
        assertTrue(streamingSeg0Idx in 0 until pendingSteerIdx, "Active Segment 0 stream must remain above pending_acceptance steer")

        val afterConfirm = projector.apply(
            listOf(
                SessionEventDto(
                    id = "e5",
                    seq = 4,
                    type = "input_confirmation",
                    runId = "run-u1",
                    requestId = "req-steer",
                    nativeInputId = "um-1",
                    deliveryState = "accepted",
                    confirmationSource = "codex_user_message",
                ),
                SessionEventDto(
                    id = "e6",
                    seq = 0,
                    type = "text_delta",
                    role = "assistant",
                    runId = "run-u1",
                    text = "Streaming segment 1 after confirmation",
                ),
            ),
        )

        val afterItems = TimelineProjector.project(emptyList(), afterConfirm.events)
        val steerAfter = afterItems.filterIsInstance<TimelineItem.Message>().first { it.requestId == "req-steer" }
        assertEquals("accepted", steerAfter.deliveryState)
        assertEquals("um-1", steerAfter.nativeInputId)

        val seg0Idx = afterItems.indexOfFirst { it is TimelineItem.Message && it.text.contains("Streaming segment 0") }
        val confirmedSteerIdx = afterItems.indexOfFirst { it is TimelineItem.Message && it.requestId == "req-steer" }
        val seg1Idx = afterItems.indexOfFirst { it is TimelineItem.Message && it.text.contains("Streaming segment 1") }
        assertTrue(seg0Idx in 0 until confirmedSteerIdx, "Old segment must remain above accepted steer")
        assertTrue(confirmedSteerIdx < seg1Idx, "New streaming segment must render below accepted steer")
    }

    @Test
    fun sameSeqTieBreakingOrdersAcceptedUserBeforeAssistantAndPendingUserAfterAssistant() {
        val acceptedUser = TimelineItem.Message("u-acc", 10, TimelineRole.User, "Accepted", true, deliveryState = "accepted", displaySeq = 10)
        val assistant = TimelineItem.Message("a-mid", 10, TimelineRole.Agent, "Middle assistant", true)
        val pendingUser = TimelineItem.Message("u-pend", 10, TimelineRole.User, "Pending", true, deliveryState = "pending_acceptance", displaySeq = 10)

        val merged = mergeTimelineItems(listOf(pendingUser, assistant, acceptedUser), emptyList())
        assertEquals(listOf("u-acc", "a-mid", "u-pend"), merged.map { it.id })
    }
}
