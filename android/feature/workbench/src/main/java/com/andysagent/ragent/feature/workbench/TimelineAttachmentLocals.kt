package com.andysagent.ragent.feature.workbench

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.UriHandler
import com.andysagent.ragent.core.agentui.WebLinkMeta

data class TimelineLinkPreviewController(
    val enabled: Boolean,
    val fetchPreviews: suspend (List<String>) -> Map<String, WebLinkMeta>,
)

/** Scoped by the host to the currently displayed conversation. */
val LocalTimelineUriHandler = staticCompositionLocalOf<UriHandler?> { null }

/** Scoped host-proxied web link preview fetcher for settled standalone URLs. */
val LocalTimelineLinkPreviewController = staticCompositionLocalOf<TimelineLinkPreviewController?> { null }
