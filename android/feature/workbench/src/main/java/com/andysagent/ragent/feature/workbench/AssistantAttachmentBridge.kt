package com.andysagent.ragent.feature.workbench

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.feature.organization.data.AssistantUpload

/** In split view the active chat and the assistant can belong to different computers. */
class AssistantAttachmentBridge(
    val targetId: String,
    val transport: RagentTransport,
    val upload: AssistantUpload,
    val host: @Composable (String?, @Composable () -> Unit) -> Unit,
)

val LocalAssistantAttachments = staticCompositionLocalOf<AssistantAttachmentBridge?> { null }

@Composable
internal fun assistantAttachments(targetId: String?, transport: RagentTransport?) =
    LocalAssistantAttachments.current?.takeIf { it.targetId == targetId && it.transport === transport }

@Composable
internal fun AssistantAttachmentHost(
    targetId: String?,
    transport: RagentTransport?,
    sessionId: String?,
    content: @Composable () -> Unit,
) {
    val bridge = assistantAttachments(targetId, transport)
    if (bridge != null) bridge.host(sessionId, content)
    else CompositionLocalProvider(
        // A disconnected assistant must never fall through to the chat pane's authority.
        LocalTimelineAttachmentOpen provides { _ -> },
        LocalTimelineAttachmentThumbnail provides { _ -> null },
        LocalTimelineThumbnailCache provides null,
        content = content,
    )
}
