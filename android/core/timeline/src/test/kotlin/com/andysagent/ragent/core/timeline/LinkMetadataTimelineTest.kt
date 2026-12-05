package com.andysagent.ragent.core.timeline

import com.andysagent.ragent.core.model.LinkMetadataItem
import com.andysagent.ragent.core.protocol.LinkMetadataDto
import com.andysagent.ragent.core.protocol.RagentProtocol
import com.andysagent.ragent.core.protocol.SessionEventDto
import com.andysagent.ragent.core.protocol.encodeMessageMetadataJson
import com.andysagent.ragent.core.protocol.mergeMessageMetadataJson
import kotlin.test.Test
import kotlin.test.assertEquals

class LinkMetadataTimelineTest {

    @Test
    fun `linkMetadata survives SessionEventDto decode, metadata merge, and TimelineItem projection`() {
        val json = """
            {
              "type": "message",
              "role": "assistant",
              "seq": 10,
              "runId": "run-1",
              "content": "See https://github.com/ragent-app/Ragent_product",
              "linkMetadata": [
                {
                  "url": "https://github.com/ragent-app/Ragent_product",
                  "title": "Ragent Product",
                  "siteName": "GitHub",
                  "domain": "github.com",
                  "iconKey": "site-github",
                  "origin": "tool"
                }
              ]
            }
        """.trimIndent()
        val dto = RagentProtocol.json.decodeFromString(SessionEventDto.serializer(), json)
        val liveEvent = TimelineEvent(
            id = "msg-10",
            seq = 10L,
            type = "message",
            role = TimelineRole.Agent,
            text = "See https://github.com/ragent-app/Ragent_product",
            metadataJson = dto.encodeMessageMetadataJson(),
        )
        val projected = TimelineProjector.project(emptyList(), listOf(liveEvent))
            .filterIsInstance<TimelineItem.Message>()
            .single()

        assertEquals(
            listOf(
                LinkMetadataItem(
                    url = "https://github.com/ragent-app/Ragent_product",
                    title = "Ragent Product",
                    siteName = "GitHub",
                    domain = "github.com",
                    iconKey = "site-github",
                    origin = "tool",
                ),
            ),
            projected.linkMetadata,
        )

        val incoming = dto.copy(
            linkMetadata = listOf(
                LinkMetadataDto(
                    url = "https://developers.cloudflare.com/workers/",
                    title = "Workers Docs",
                    domain = "developers.cloudflare.com",
                    iconKey = "site-cloud",
                    origin = "tool",
                ),
            ),
        ).encodeMessageMetadataJson()

        val mergedJson = mergeMessageMetadataJson(liveEvent.metadataJson, incoming)
        val mergedProjected = TimelineProjector.project(
            emptyList(),
            listOf(liveEvent.copy(metadataJson = mergedJson)),
        ).filterIsInstance<TimelineItem.Message>().single()

        assertEquals(2, mergedProjected.linkMetadata.size)
        assertEquals("Ragent Product", mergedProjected.linkMetadata[0].title)
        assertEquals("Workers Docs", mergedProjected.linkMetadata[1].title)
    }
}
