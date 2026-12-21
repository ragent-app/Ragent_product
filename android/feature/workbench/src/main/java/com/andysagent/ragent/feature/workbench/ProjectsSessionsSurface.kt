package com.andysagent.ragent.feature.workbench

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.core.designsystem.AgentoAlertDialog as AlertDialog
import com.andysagent.ragent.core.designsystem.AgentoButton
import com.andysagent.ragent.core.designsystem.AgentoDialog
import com.andysagent.ragent.core.designsystem.AgentoFrostedModalBottomSheet
import com.andysagent.ragent.core.designsystem.AgentoTextField
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.MobileList
import com.andysagent.ragent.core.designsystem.agentoPressScale
import com.andysagent.ragent.core.designsystem.mobileListEdges
import com.andysagent.ragent.core.designsystem.remainingAppSystemBars
import com.andysagent.ragent.core.model.Project
import com.andysagent.ragent.core.model.Session
import com.andysagent.ragent.core.navigation.AgentoWindowSizeClass
import com.andysagent.ragent.core.navigation.R as NavigationR
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@Composable
internal fun rememberProjectSessionsPresentation(state: WorkbenchUiState): ProjectSessionsPresentation =
    remember(state.projects, state.sessions, state.sessionSearchQuery, state.browsingProjectId) {
        val catalog = ProjectsReferenceSpec.filterCatalog(state.projects, state.sessions, state.sessionSearchQuery)
        val groups = ProjectsReferenceSpec.projectGroups(catalog.projects,
            catalog.sessions.filterNot { it.projectId.isNullOrBlank() }, ProjectsReferenceSpec.MobilePreviewLimit)
        // Search filters the rows, not the identity of an already open project.
        // An empty result must not eject the user from the detail screen.
        val allGroups = ProjectsReferenceSpec.projectGroups(state.projects, state.sessions, ProjectsReferenceSpec.MobilePreviewLimit)
        val detail = allGroups.firstOrNull { it.project.id == state.browsingProjectId }?.let {
            it.copy(sessions = ProjectsReferenceSpec.sessionsOfProject(catalog.sessions, it.project.id))
        }
        ProjectSessionsPresentation(groups, detail, ProjectsReferenceSpec.unassignedSessions(catalog.sessions))
    }

internal data class ProjectSessionsPresentation(
    val groups: List<ProjectGroupUi>,
    val detail: ProjectGroupUi?,
    val standalone: List<SessionRowUi> = emptyList(),
)

@Composable
internal fun SessionsSurface(
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    windowSizeClass: AgentoWindowSizeClass,
    folderBrowser: ProjectFolderBrowser = UnavailableProjectFolderBrowser,
    backProgress: Float = 0f,
    modifier: Modifier = Modifier,
    showProjectCreateAction: Boolean = false,
    onUtilityChanged: (Boolean) -> Unit = {},
    acceptsBack: Boolean = true,
    presentation: ProjectSessionsPresentation = rememberProjectSessionsPresentation(state),
    motion: WorkbenchBackStackMotion = rememberWorkbenchBackStackMotion(state.projectSessionsOpen && presentation.detail != null, backProgress),
) {
    val groups = presentation.groups
    var showAll by rememberSaveable(state.activeRemoteTargetId) { mutableStateOf(false) }
    var showArchive by rememberSaveable(state.activeRemoteTargetId) { mutableStateOf(false) }
    var pickerOpen by remember(state.activeRemoteTargetId) { mutableStateOf(false) }
    BackHandler(enabled = acceptsBack && (showAll || showArchive) && !state.chatOpen && !state.agentOpen &&
        !state.pairingOpen && !state.projectDialogOpen) {
        if (showArchive) showArchive = false else showAll = false
    }
    val fullBrowsingGroup = presentation.detail
    var menuSession by remember(state.activeRemoteTargetId) { mutableStateOf<Session?>(null) }
    var menuProject by remember(state.activeRemoteTargetId) { mutableStateOf<Project?>(null) }
    var dialogMode by remember(state.activeRemoteTargetId) { mutableStateOf<String?>(null) }
    var renameText by remember(state.activeRemoteTargetId) { mutableStateOf("") }
    SideEffect { onUtilityChanged(showAll || showArchive || pickerOpen || dialogMode != null) }
    val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
    val openListMenu: (String) -> Unit = { id ->
        state.sessions.firstOrNull { it.id == id }?.let { session ->
            onEvent(WorkbenchEvent.PrepareListedSessionAction(state.activeRemoteTargetId, id))
            menuSession = session
            renameText = session.title
            dialogMode = "menu"
        }
    }
    val openProjectMenu: (String) -> Unit = { id ->
        if (state.pendingProjectActionId != id) {
            state.projects.firstOrNull { it.id == id }?.let { project ->
                onEvent(WorkbenchEvent.PrepareListedProjectAction(state.activeRemoteTargetId, id))
                menuProject = project
                renameText = project.name
                dialogMode = "project-menu"
            }
        }
    }
    // Closing clears the domain's browsing id immediately. The visual stack
    // still needs its outgoing content until its slide has left the viewport.
    // This snapshot is presentation-only; it never restores the domain state.
    var outgoingGroup by remember { mutableStateOf<ProjectGroupUi?>(null) }
    SideEffect { if (fullBrowsingGroup != null) outgoingGroup = fullBrowsingGroup }
    val displayedChildGroup = fullBrowsingGroup ?: outgoingGroup

    WorkbenchBackStackTransition(
        isOpen = showArchive,
        backProgress = backProgress,
        modifier = modifier.fillMaxSize(),
        childContent = { ConversationBrowser(state, onEvent, archive = true, onBack = { showArchive = false }) },
        parentContent = {
            WorkbenchBackStackTransition(
                isOpen = showAll,
                backProgress = if (showArchive) 0f else backProgress,
                modifier = Modifier.fillMaxSize(),
                childContent = {
                    ConversationBrowser(state, onEvent, archive = false, onBack = { showAll = false },
                        onLongClick = openListMenu, onArchive = { showArchive = true })
                },
                parentContent = {
                    WorkbenchBackStackTransition(
                        isOpen = state.projectSessionsOpen && fullBrowsingGroup != null,
                        backProgress = backProgress,
                        motion = motion,
                        modifier = Modifier.fillMaxSize(),
                        parentContent = {
                            CompactProjectsSurface(
                                state = state.copy(projectSessionsOpen = false, browsingProjectId = null, projectDialogOpen = false),
                                groups = groups,
                                onEvent = onEvent,
                                standalone = presentation.standalone,
                                onSessionLongClick = openListMenu,
                                onProjectLongClick = openProjectMenu,
                                onAll = { showAll = true },
                                onPickerChanged = { pickerOpen = it },
                                onArchive = { showArchive = true },
                                modifier = Modifier.fillMaxSize(),
                            )
                        },
                        childContent = {
                            if (displayedChildGroup != null) {
                                CompactProjectSessionsSurface(
                                    state = state,
                                    group = displayedChildGroup,
                                    onEvent = onEvent,
                                    onSessionLongClick = openListMenu,
                                    showCreateSession = showProjectCreateAction,
                                    onProjectActions = openProjectMenu,
                                    modifier = Modifier.fillMaxSize(),
                                )
                            }
                        },
                    )
                },
            )
        },
    )
    if (state.projectDialogOpen) ProjectDialog(state, onEvent, folderBrowser)
    menuSession?.let { session ->
        when (dialogMode) {
            "menu" -> CatalogSheet(session.title, "session-list", onClose = { dialogMode = null; menuSession = null },
                actions = listOfNotNull(
                    CatalogAction(AgentoWebGlyph.Pin, if (session.pinned) R.string.list_unpin else R.string.list_pin,
                        "session-list-pin") {
                        onEvent(WorkbenchEvent.PinListedSession(state.activeRemoteTargetId, session.id, !session.pinned))
                    },
                    CatalogAction(AgentoWebGlyph.Edit, R.string.workbench_session_rename, "session-list-rename") {
                        menuSession = session; dialogMode = "rename"
                    },
                    CatalogAction(AgentoWebGlyph.Copy, R.string.workbench_session_copy_id, "session-list-copy-id") {
                        clipboard.setText(androidx.compose.ui.text.AnnotatedString(session.id))
                    },
                    if (state.archive.enabled) CatalogAction(AgentoWebGlyph.Archive, R.string.archive_chat,
                        "session-list-archive", enabled = state.archive.pendingId == null) {
                        onEvent(WorkbenchEvent.ArchiveListedSession(state.activeRemoteTargetId, session.id, true))
                    } else null,
                    CatalogAction(AgentoWebGlyph.Trash, R.string.workbench_session_delete, "session-list-delete",
                        destructive = true) { menuSession = session; dialogMode = "delete" },
                ))
            "rename" -> AgentoDialog(
                title = stringResource(R.string.workbench_session_rename), confirmLabel = stringResource(R.string.settings_save),
                onConfirm = {
                    val name = renameText.trim()
                    if (name.isNotEmpty()) onEvent(WorkbenchEvent.RenameListedSession(state.activeRemoteTargetId, session.id, name))
                    dialogMode = null; menuSession = null
                },
                onDismiss = { dialogMode = null; menuSession = null }, dismissLabel = stringResource(R.string.settings_cancel),
                confirmEnabled = renameText.trim().isNotEmpty(),
            ) { AgentoTextField(value = renameText, onValueChange = { renameText = it }, label = stringResource(R.string.session_list_name), modifier = Modifier.fillMaxWidth().testTag("session-list-name")) }
            "delete" -> AgentoDialog(
                title = stringResource(R.string.session_list_delete_title), confirmLabel = stringResource(R.string.session_list_delete_confirm),
                onConfirm = {
                    onEvent(WorkbenchEvent.DeleteListedSession(state.activeRemoteTargetId, session.id))
                    dialogMode = null; menuSession = null
                },
                onDismiss = { dialogMode = null; menuSession = null }, dismissLabel = stringResource(R.string.settings_cancel),
                destructive = true, modifier = Modifier.testTag("session-list-delete-confirmation"),
            ) { Text(stringResource(R.string.session_list_delete_detail)) }
        }
    }
    menuProject?.let { project ->
        val projectActionPending = state.pendingProjectActionId == project.id
        when (dialogMode) {
            "project-menu" -> CatalogSheet(project.name, "project-list",
                onClose = { dialogMode = null; menuProject = null }, actions = listOfNotNull(
                    CatalogAction(AgentoWebGlyph.Pin, if (project.pinned) R.string.list_unpin else R.string.list_pin,
                        "project-list-pin", enabled = !projectActionPending) {
                        onEvent(WorkbenchEvent.PinListedProject(state.activeRemoteTargetId, project.id, !project.pinned))
                    },
                    CatalogAction(AgentoWebGlyph.Edit, R.string.project_list_rename, "project-list-rename",
                        enabled = !projectActionPending) { menuProject = project; dialogMode = "project-rename" },
                    CatalogAction(AgentoWebGlyph.File, R.string.settings_workspace_files, "project-list-files") {
                        onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Files, returnToOrigin = true, projectId = project.id))
                    },
                    CatalogAction(AgentoWebGlyph.Monitor, R.string.settings_workspace_tools, "project-list-computer") {
                        onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ComputerConfiguration, returnToOrigin = true))
                    },
                    if (state.archive.enabled) CatalogAction(AgentoWebGlyph.Archive, R.string.ml_archive,
                        "project-list-archive") { showArchive = true } else null,
                    CatalogAction(AgentoWebGlyph.Trash, R.string.project_list_delete, "project-list-delete",
                        enabled = !projectActionPending, destructive = true) {
                        menuProject = project; dialogMode = "project-delete"
                    },
                ))
            "project-rename" -> AgentoDialog(
                title = stringResource(R.string.project_list_rename), confirmLabel = stringResource(R.string.settings_save),
                onConfirm = {
                    val name = renameText.trim()
                    if (name.isNotEmpty() && !projectActionPending) onEvent(WorkbenchEvent.RenameListedProject(state.activeRemoteTargetId, project.id, name))
                    dialogMode = null; menuProject = null
                },
                onDismiss = { dialogMode = null; menuProject = null }, dismissLabel = stringResource(R.string.settings_cancel),
                confirmEnabled = !projectActionPending && renameText.trim().isNotEmpty(),
            ) { AgentoTextField(value = renameText, onValueChange = { renameText = it }, label = stringResource(R.string.project_list_name), modifier = Modifier.fillMaxWidth().testTag("project-list-name")) }
            "project-delete" -> AlertDialog(
                onDismissRequest = { dialogMode = null; menuProject = null },
                title = { Text(stringResource(R.string.project_list_delete)) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(stringResource(R.string.project_list_delete_detail))
                        if (projectActionPending) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.testTag("project-delete-progress"),
                            ) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(16.dp),
                                    strokeWidth = 2.dp,
                                    color = LocalRagentColors.current.accentPrimary,
                                )
                            }
                        }
                    }
                },
                confirmButton = { Column {
                    TextButton(
                        modifier = Modifier.testTag("project-delete-keep"),
                        enabled = !projectActionPending,
                        onClick = {
                            if (!projectActionPending) {
                                onEvent(WorkbenchEvent.DeleteListedProject(state.activeRemoteTargetId, project.id, false))
                                dialogMode = null
                                menuProject = null
                            }
                        },
                        colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary),
                    ) { Text(stringResource(R.string.project_list_delete_keep)) }
                    TextButton(
                        modifier = Modifier.testTag("project-delete-all"),
                        enabled = !projectActionPending,
                        onClick = {
                            if (!projectActionPending) {
                                onEvent(WorkbenchEvent.DeleteListedProject(state.activeRemoteTargetId, project.id, true))
                                dialogMode = null
                                menuProject = null
                            }
                        },
                        colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary),
                    ) {
                        Text(
                            stringResource(R.string.project_list_delete_all),
                            color = if (projectActionPending) MaterialTheme.colorScheme.error.copy(alpha = 0.38f) else MaterialTheme.colorScheme.error,
                        )
                    }
                } },
                dismissButton = { TextButton(onClick = { dialogMode = null; menuProject = null }, colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary)) { Text(stringResource(R.string.settings_cancel)) } },
            )
        }
    }
}

/**
 * L1: Projects Workspace Overview
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
private fun CompactProjectsSurface(
    state: WorkbenchUiState,
    groups: List<ProjectGroupUi>,
    standalone: List<SessionRowUi>,
    onEvent: (WorkbenchEvent) -> Unit,
    onSessionLongClick: (String) -> Unit,
    onProjectLongClick: (String) -> Unit,
    onAll: () -> Unit,
    onPickerChanged: (Boolean) -> Unit,
    onArchive: () -> Unit,
    modifier: Modifier,
) {
    val colors = LocalRagentColors.current
    val listState = rememberDestinationListState("projects-index-scroll")
    val refresh = rememberPullRefreshState(state.projectCatalogRefreshing, { onEvent(WorkbenchEvent.RefreshCatalog) })
    val bars = remainingAppSystemBars().asPaddingValues()
    val gutter = MobileList.gutter
    var searchOpen by rememberDestinationFlag("projects-index-search-open", state.sessionSearchQuery.isNotBlank())
    var menu by remember(state.activeRemoteTargetId) { mutableStateOf("") }
    SideEffect { onPickerChanged(menu.isNotEmpty()) }
    val searching = state.sessionSearchQuery.isNotBlank()
    val connected = state.activeRemoteTargetId != null || state.connection == AgentConnectionStatus.Connected
    val projects = remember(state.projects) { state.projects.associateBy { it.id } }
    val recent = remember(state.sessions, state.projects, state.sessionSearchQuery) {
        val linked = ProjectsReferenceSpec.filterCatalog(state.projects, state.sessions, state.sessionSearchQuery)
            .sessions.filter { !it.projectId.isNullOrBlank() }
            .sortedWith(compareByDescending<Session> { it.pinned }.thenByDescending { it.updatedAt })
        (if (searching) linked else linked.take(3)).map { SessionRowUi(it, sessionIndicator(it.status)) }
    }
    val select: (String) -> Unit = { onEvent(WorkbenchEvent.SelectSession(it)) }
    val addProject = { onEvent(WorkbenchEvent.OpenProjectDialog) }
    val computer = activeComputerDisplayName(state.activeRemoteTargetId, state.remoteTargets,
        state.computers, stringResource(R.string.projects_this_device))
    Box(modifier.fillMaxSize().background(colors.canvas).pullRefresh(refresh)) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize().imePadding().mobileListEdges(root = true).testTag("projects-index-list"),
            contentPadding = PaddingValues(start = gutter, end = gutter,
                top = bars.calculateTopPadding() + 12.dp, bottom = bars.calculateBottomPadding() + 94.dp),
        ) {
            item(key = "projects-header") {
                val deviceDescription = stringResource(R.string.projects_device_selector, computer)
                val status = stringResource(connectionStatusLabelRes(state.connection, state.activeCarrier))
                MobileList.Header(stringResource(NavigationR.string.navigation_chat), accessory = {
                    Row(Modifier.weight(1f, fill = false).heightIn(min = 48.dp)
                        .agentoPressScale(onClick = { menu = "computer" })
                        .semantics {
                            contentDescription = deviceDescription
                            if (connected) stateDescription = status
                        },
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        MobileList.DeviceName(computer, Modifier.weight(1f, fill = false), color = colors.secondaryContent,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                fontSize = 15.sp, fontWeight = FontWeight.Medium, letterSpacing = (-.35).sp))
                        AgentoWebIcon(AgentoWebGlyph.ChevronDown, null, Modifier.size(13.dp), colors.secondaryContent)
                    }
                }) {
                    if (connected) {
                        MobileList.Action(AgentoWebGlyph.Search, stringResource(R.string.projects_search_sessions), {
                            if (searchOpen) onEvent(WorkbenchEvent.SessionSearchChanged(""))
                            searchOpen = !searchOpen
                        })
                        MobileList.Action(AgentoWebGlyph.Plus, stringResource(R.string.ml_new), { menu = "new" })
                    }
                }
                ProjectSearchDisclosure(searchOpen, state.sessionSearchQuery,
                    { onEvent(WorkbenchEvent.SessionSearchChanged(it)) },
                    stringResource(R.string.projects_search_sessions), "projects-index-search")
                if (state.connection != AgentConnectionStatus.Connected && state.activeRemoteTargetId != null)
                    ConnectionStatusBanner(state.connection, onReconnect = { onEvent(WorkbenchEvent.Retry) },
                        modifier = Modifier.padding(vertical = 6.dp))
            }
            if (state.projectCatalogLoading) {
                item { Box(Modifier.fillParentMaxHeight(.55f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                    com.andysagent.ragent.core.designsystem.AgentoProgress(modifier = Modifier.size(24.dp))
                } }
            } else {
                if (groups.isEmpty() && standalone.isEmpty() && recent.isEmpty()) {
                    item(key = "l1-empty") {
                        val prompt = if (connected) R.string.ml_no_chats else R.string.ragent_home_connect
                        if (searching) EmptyCatalog(AgentoWebGlyph.Search, R.string.projects_no_sessions_found, R.string.projects_search_empty_detail)
                        else EmptyCatalog(if (connected) AgentoWebGlyph.ChatBubble else AgentoWebGlyph.Monitor, prompt,
                            if (connected) R.string.ml_chat_hint else R.string.ml_pair_hint) {
                            AgentoButton(stringResource(if (connected) R.string.ml_new_chat else R.string.ragent_home_connect),
                                { onEvent(if (connected) WorkbenchEvent.OpenNewSession() else WorkbenchEvent.OpenPairing) })
                        }
                    }
                }
                if (standalone.isNotEmpty()) {
                    item(key = "standalone-heading") {
                        MobileList.Heading(stringResource(R.string.chat_conversations),
                            Modifier.padding(top = 10.dp, bottom = 4.dp), stringResource(R.string.ml_all), onAll)
                    }
                    itemsIndexed(standalone, key = { _, row -> "standalone-" + row.session.id }) { i, row ->
                        CatalogChat(row, i, standalone.size, null, select, onSessionLongClick, "project-preview-")
                    }
                }
                if (recent.isNotEmpty()) {
                    item(key = "recent-heading") {
                        MobileList.Heading(stringResource(if (standalone.isEmpty()) R.string.ml_recent else R.string.ml_project_recent),
                            Modifier.padding(top = if (standalone.isEmpty()) 10.dp else 16.dp, bottom = 4.dp),
                            if (standalone.isEmpty()) stringResource(R.string.ml_all) else null, onAll)
                    }
                    itemsIndexed(recent, key = { _, row -> "recent-" + row.session.id }) { i, row ->
                        CatalogChat(row, i, recent.size, projects[row.session.projectId]?.name,
                            select, onSessionLongClick, "recent-chat-row-")
                    }
                }
                if (groups.isNotEmpty()) {
                    item(key = "projects-heading") {
                        MobileList.Heading(stringResource(R.string.projects_title),
                            Modifier.padding(top = if (recent.isEmpty() && standalone.isEmpty()) 10.dp else 16.dp,
                                bottom = 4.dp), stringResource(R.string.ml_add), addProject, add = true)
                    }
                    itemsIndexed(groups, key = { _, group -> "project-" + group.project.id }) { i, group ->
                        val project = group.project
                        val pending = state.pendingProjectActionId == project.id
                        MobileList.Item(AgentoWebGlyph.Folder, project.name,
                            modifier = Modifier.testTag("project-header-" + project.id),
                            subtitle = project.folder?.takeIf { it.isNotBlank() } ?:
                                androidx.compose.ui.res.pluralStringResource(R.plurals.projects_session_count,
                                    group.sessionCount, group.sessionCount),
                            index = i, count = groups.size, catalog = true, enabled = !pending, chevron = !pending,
                            onClick = { onEvent(WorkbenchEvent.OpenProjectSessions(project.id)) },
                            onLongClick = { onProjectLongClick(project.id) }) {
                            if (pending) CircularProgressIndicator(Modifier.size(18.dp)
                                .testTag("project-action-progress-" + project.id), strokeWidth = 2.dp)
                            else if (project.pinned) AgentoWebIcon(AgentoWebGlyph.Pin, stringResource(R.string.list_pin),
                                Modifier.size(14.dp).testTag("project-pinned"), colors.secondaryContent)
                        }
                    }
                } else if (!searching && connected) {
                    item { MobileList.Item(AgentoWebGlyph.FolderPlus, stringResource(R.string.chat_new_project),
                        modifier = Modifier.padding(top = 11.dp), onClick = addProject) }
                }
                if (!searching && connected) {
                    item(key = "catalog-utilities") {
                        val count = if (state.archive.enabled) 3 else 2
                        Column(Modifier.padding(top = 11.dp)) {
                            MobileList.Item(AgentoWebGlyph.Inbox, stringResource(R.string.ml_drafts), count = count,
                                onClick = { onEvent(WorkbenchEvent.OpenDraftInbox) })
                            if (state.archive.enabled) MobileList.Item(AgentoWebGlyph.Archive, stringResource(R.string.ml_archive),
                                index = 1, count = count, onClick = onArchive)
                            MobileList.Item(AgentoWebGlyph.Bot, stringResource(R.string.ml_apps),
                                index = count - 1, count = count, onClick = { onEvent(WorkbenchEvent.OpenAgents) })
                        }
                    }
                }
            }
        }
        PullRefreshIndicator(state.projectCatalogRefreshing, refresh,
            Modifier.align(Alignment.TopCenter).statusBarsPadding().padding(top = 12.dp).testTag("l1-pull-refresh-indicator"),
            backgroundColor = colors.quietSurface, contentColor = colors.accentPrimary, scale = true)
    }
    if (menu.isNotEmpty()) {
        var queued by remember { mutableStateOf<(() -> Unit)?>(null) }
        AgentoFrostedModalBottomSheet(onDismissRequest = { menu = ""; queued?.invoke() }, backdropLayer = null) {
            val dismiss = com.andysagent.ragent.core.designsystem.LocalModalBottomSheetDismiss.current ?: { menu = "" }
            fun choose(action: () -> Unit) {
                if (queued == null) { queued = action; dismiss() }
            }
            val choices = remember(state.remoteTargets) { projectComputerChoices(state.remoteTargets) }
            val picking = menu == "computer"
            LazyColumn(Modifier.fillMaxWidth().background(colors.canvas),
                contentPadding = PaddingValues(horizontal = gutter, vertical = 16.dp)) {
                item {
                    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(stringResource(if (picking) R.string.sp_computers else R.string.ml_new),
                            Modifier.weight(1f), color = colors.primaryContent,
                            style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, fontWeight = FontWeight(630)))
                        MobileList.Action(AgentoWebGlyph.Close, stringResource(R.string.settings_cancel), dismiss)
                    }
                }
                if (picking) {
                    itemsIndexed(choices, key = { _, choice -> choice.instanceId }) { i, choice ->
                        val active = choice.instanceId == state.activeRemoteTargetId
                        MobileList.Item(AgentoWebGlyph.Monitor, choice.label.ifBlank { choice.instanceId },
                            index = i, count = choices.size + 1, selected = active, chevron = false, onClick = {
                                choose { if (!active) onEvent(WorkbenchEvent.SelectRemoteTarget(choice.instanceId)) }
                            })
                    }
                } else {
                    item {
                        MobileList.Item(AgentoWebGlyph.Chat, stringResource(R.string.ml_new_chat),
                            count = 3, onClick = { choose { onEvent(WorkbenchEvent.OpenNewSession()) } })
                        MobileList.Item(AgentoWebGlyph.FolderPlus, stringResource(R.string.projects_title),
                            index = 1, count = 3, onClick = { choose(addProject) })
                    }
                }
                item {
                    val last = if (picking) choices.size else 2
                    MobileList.Item(AgentoWebGlyph.ScanLine, stringResource(R.string.ragent_home_connect),
                        index = last, count = last + 1, onClick = { choose { onEvent(WorkbenchEvent.OpenPairing) } })
                }
            }
        }
    }
}

private data class CatalogAction(val glyph: AgentoWebGlyph, val title: Int, val tag: String,
    val enabled: Boolean = true, val destructive: Boolean = false, val action: () -> Unit)

@Composable
private fun CatalogSheet(
    title: String,
    tag: String,
    onClose: () -> Unit,
    actions: List<CatalogAction>,
) {
    var queued by remember { mutableStateOf<(() -> Unit)?>(null) }
    AgentoFrostedModalBottomSheet(onDismissRequest = { onClose(); queued?.invoke() }, backdropLayer = null) {
        val colors = LocalRagentColors.current
        val dismiss = com.andysagent.ragent.core.designsystem.LocalModalBottomSheetDismiss.current ?: onClose
        LazyColumn(Modifier.fillMaxWidth().testTag(tag + "-menu"),
            contentPadding = PaddingValues(horizontal = MobileList.gutter, vertical = 14.dp)) {
            item {
                Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, Modifier.weight(1f), color = colors.primaryContent,
                        maxLines = 2, overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.titleLarge.copy(fontSize = 20.sp, fontWeight = FontWeight(630)))
                    MobileList.Action(AgentoWebGlyph.Close, stringResource(R.string.settings_cancel), dismiss,
                        Modifier.testTag(tag + "-dismiss"))
                }
            }
            val primary = actions.count { !it.destructive }
            itemsIndexed(actions, key = { _, action -> action.tag }) { i, action ->
                MobileList.Item(action.glyph, stringResource(action.title),
                    modifier = Modifier.padding(top = if (action.destructive) 12.dp else 0.dp).testTag(action.tag),
                    index = if (action.destructive) 0 else i, count = if (action.destructive) 1 else primary,
                    chevron = false, enabled = action.enabled, destructive = action.destructive,
                    onClick = { if (queued == null) { queued = action.action; dismiss() } })
            }
        }
    }
}

/**
 * L2: Project Sessions Details Page (高信息密度与沉浸工作流)
 */
@OptIn(ExperimentalMaterialApi::class)
@Composable
private fun CompactProjectSessionsSurface(
    state: WorkbenchUiState,
    group: ProjectGroupUi,
    onEvent: (WorkbenchEvent) -> Unit,
    onSessionLongClick: (String) -> Unit,
    onProjectActions: (String) -> Unit,
    showCreateSession: Boolean = false,
    modifier: Modifier,
) {
    val colors = LocalRagentColors.current
    val project = group.project
    val listState = rememberDestinationListState("project-" + project.id + "-scroll")
    val refresh = rememberPullRefreshState(state.projectCatalogRefreshing, { onEvent(WorkbenchEvent.RefreshCatalog) })
    val gutter = MobileList.gutter
    var searchOpen by rememberDestinationFlag("project-" + project.id + "-search-open", state.sessionSearchQuery.isNotBlank())
    val computer = activeComputerDisplayName(state.activeRemoteTargetId, state.remoteTargets, state.computers,
        stringResource(R.string.projects_this_device))
    val newSession = { onEvent(WorkbenchEvent.OpenNewSession(project.id)) }
    val fileBrowser = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Files, returnToOrigin = true, projectId = project.id)) }
    val compact by remember(listState) { derivedStateOf { listState.firstVisibleItemIndex > 0 } }
    Box(modifier.fillMaxSize().background(colors.canvas).pullRefresh(refresh)) {
        Column(Modifier.fillMaxSize().imePadding()) {
            SettingsWebHeader(
                title = if (compact) project.name else stringResource(R.string.projects_title),
                onBack = { onEvent(WorkbenchEvent.CloseProjectSessions) },
                backDescription = stringResource(R.string.projects_back_to_projects),
                backTag = "project-back", refreshGlyph = AgentoWebGlyph.More,
                onRefresh = { onProjectActions(project.id) }, refreshDescription = project.name,
            )
            if (state.connection != AgentConnectionStatus.Connected && state.activeRemoteTargetId != null) {
                ConnectionStatusBanner(connection = state.connection, onReconnect = { onEvent(WorkbenchEvent.Retry) },
                    modifier = Modifier.padding(horizontal = gutter, vertical = 6.dp))
            }
            LazyColumn(state = listState, modifier = Modifier.weight(1f).fillMaxWidth()
                .mobileListEdges().testTag("project-conversations-list"),
                contentPadding = PaddingValues(start = gutter, end = gutter, top = 12.dp,
                    bottom = remainingAppSystemBars().asPaddingValues().calculateBottomPadding() + 30.dp)) {
                item(key = "project-context") {
                    val status = stringResource(connectionStatusLabelRes(state.connection, state.activeCarrier))
                    Column(Modifier.fillMaxWidth().padding(top = 30.dp, bottom = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        AgentoWebIcon(AgentoWebGlyph.Folder, null, Modifier.size(52.dp))
                        Spacer(Modifier.height(16.dp))
                        Text(project.name, Modifier.testTag("project-detail-title"),
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center, color = colors.primaryContent,
                            style = MaterialTheme.typography.headlineLarge.copy(fontSize = 27.sp, lineHeight = 34.sp,
                                fontWeight = FontWeight(630), letterSpacing = (-.8).sp))
                        Text(listOfNotNull(computer, project.folder?.takeIf { it.isNotBlank() }).joinToString(" · "),
                            Modifier.padding(top = 10.dp).semantics { stateDescription = status },
                            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                            color = colors.secondaryContent,
                            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 24.sp))
                    }
                }
                item(key = "project-buttons") {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        AgentoButton(stringResource(R.string.ml_new_chat), newSession,
                            modifier = Modifier.weight(1f).then(if (showCreateSession)
                                Modifier.testTag("tablet-project-new-session") else Modifier),
                            secondary = true, secondaryContainerColor = colors.quietSurface,
                            leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Chat, null, Modifier.size(20.dp)) })
                        AgentoButton(stringResource(R.string.composer_action_files), fileBrowser,
                            modifier = Modifier.weight(1f), secondary = true, secondaryContainerColor = colors.quietSurface,
                            leadingIcon = { AgentoWebIcon(AgentoWebGlyph.File, null, Modifier.size(20.dp)) })
                    }
                    MobileList.Heading(stringResource(R.string.chat_conversations), Modifier.padding(top = 16.dp, bottom = 4.dp),
                        stringResource(R.string.ml_search), {
                            if (searchOpen) onEvent(WorkbenchEvent.SessionSearchChanged(""))
                            searchOpen = !searchOpen
                        })
                    ProjectSearchDisclosure(searchOpen, state.sessionSearchQuery,
                        { onEvent(WorkbenchEvent.SessionSearchChanged(it)) },
                        stringResource(R.string.projects_search_sessions), "project-detail-search")
                }
                if (group.sessions.isEmpty()) item {
                    if (state.sessionSearchQuery.isNotBlank()) EmptyCatalog(AgentoWebGlyph.Search,
                        R.string.projects_no_sessions_found, R.string.projects_search_empty_detail)
                    else EmptyCatalog(AgentoWebGlyph.ChatBubble, R.string.projects_no_sessions, R.string.ml_project_hint) {
                        AgentoButton(stringResource(R.string.ml_new_chat), newSession)
                    }
                }
                itemsIndexed(group.sessions, key = { _, row -> "session-" + row.session.id }) { i, row ->
                    CatalogChat(row, i, group.sessions.size, null,
                        { onEvent(WorkbenchEvent.SelectSession(it)) }, onSessionLongClick, "project-conversation-")
                }
            }
        }
        PullRefreshIndicator(state.projectCatalogRefreshing, refresh, Modifier.align(Alignment.TopCenter)
            .statusBarsPadding().padding(top = 12.dp).testTag("l2-pull-refresh-indicator"),
            backgroundColor = colors.quietSurface, contentColor = colors.accentPrimary, scale = true)
    }
}

@Composable
private fun CatalogChat(
    row: SessionRowUi, index: Int, count: Int, project: String?,
    onSelect: (String) -> Unit, onLongClick: (String) -> Unit, tag: String,
) {
    val session = row.session
    val colors = LocalRagentColors.current
    val (icon, status) = when {
        row.action == SessionActionUi.Approval -> AgentoWebGlyph.ShieldSolid to stringResource(R.string.ml_waiting_approval)
        row.action == SessionActionUi.Reply -> AgentoWebGlyph.Question to stringResource(R.string.ml_waiting_reply)
        row.indicator == SessionIndicatorUi.Running -> AgentoWebGlyph.Loader to stringResource(R.string.ml_running)
        row.indicator == SessionIndicatorUi.Failed -> AgentoWebGlyph.Info to formatSessionTime(session.updatedAt)
        else -> AgentoWebGlyph.ChatBubble to formatSessionTime(session.updatedAt)
    }
    MobileList.Item(icon, session.title, modifier = Modifier.testTag(tag + session.id),
        subtitle = listOfNotNull(project, status).filter(String::isNotBlank).joinToString(" · "),
        index = index, count = count, catalog = true, chevron = false,
        onClick = { onSelect(session.id) }, onLongClick = { onLongClick(session.id) }) {
        if (session.pinned) AgentoWebIcon(AgentoWebGlyph.Pin, stringResource(R.string.list_pin),
            Modifier.size(14.dp).testTag("session-pinned"), colors.secondaryContent)
        if (row.unread) {
            val description = stringResource(R.string.projects_unread)
            Spacer(Modifier.width(8.dp))
            Box(Modifier.size(7.dp).background(colors.accentPrimary, CircleShape)
                .semantics { contentDescription = description })
        }
    }
}

@Composable
private fun ConversationBrowser(
    state: WorkbenchUiState, onEvent: (WorkbenchEvent) -> Unit, archive: Boolean,
    onBack: () -> Unit, onLongClick: (String) -> Unit = {}, onArchive: () -> Unit = {},
) {
    val colors = LocalRagentColors.current
    val gutter = MobileList.gutter
    val archiveState = state.archive
    val target = state.activeRemoteTargetId
    val reload = { onEvent(WorkbenchEvent.LoadArchive(target)) }
    LaunchedEffect(target, archive, archiveState.enabled) {
        if (archive && archiveState.enabled) reload()
    }
    var query by rememberSaveable(target, archive) { mutableStateOf("") }
    var searching by rememberSaveable(target, archive) { mutableStateOf(false) }
    val sessions = if (archive) archiveState.sessions else state.sessions
    val rows = remember(sessions, state.projects, query) {
        ProjectsReferenceSpec.filterCatalog(state.projects, sessions, query).sessions
            .sortedWith(compareByDescending<Session> { it.pinned }.thenByDescending { it.updatedAt })
    }
    val projects = remember(state.projects) { state.projects.associateBy { it.id } }
    Column(Modifier.fillMaxSize().background(colors.canvas).imePadding()) {
        SettingsWebHeader(title = stringResource(if (archive) R.string.ml_archive else R.string.ml_all_chats),
            onBack = onBack, backDescription = stringResource(R.string.projects_back_to_projects),
            refreshGlyph = AgentoWebGlyph.Search, refreshDescription = stringResource(R.string.ml_search),
            onRefresh = { if (searching) query = ""; searching = !searching })
        LazyColumn(Modifier.fillMaxSize().mobileListEdges(),
            contentPadding = PaddingValues(start = gutter, end = gutter, top = 12.dp,
                bottom = remainingAppSystemBars().asPaddingValues().calculateBottomPadding() + 30.dp)) {
            item { ProjectSearchDisclosure(searching, query, { query = it },
                stringResource(R.string.projects_search_sessions), "all-conversations-search") }
            if (archive && (archiveState.failed || !archiveState.enabled)) item {
                MobileList.Item(AgentoWebGlyph.Info, stringResource(R.string.ml_archive_error),
                    modifier = Modifier.padding(bottom = 12.dp), value = stringResource(R.string.ragent_home_retry),
                    enabled = archiveState.enabled, onClick = reload)
            }
            if (archive && archiveState.loading) {
                item { Box(Modifier.fillMaxWidth().padding(36.dp), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(24.dp), color = colors.accentPrimary, strokeWidth = 2.dp)
                } }
            } else if (rows.isEmpty() && (!archive || (!archiveState.failed && archiveState.enabled))) {
                item {
                    if (!archive || query.isNotBlank()) EmptyCatalog(AgentoWebGlyph.Search,
                        R.string.projects_no_sessions_found, R.string.projects_search_empty_detail)
                    else EmptyCatalog(AgentoWebGlyph.Archive, R.string.ml_archive_empty, R.string.ml_archive_hint)
                }
            } else itemsIndexed(rows, key = { _, session -> "conversation-" + session.id }) { i, session ->
                val project = projects[session.projectId]?.name
                if (archive) {
                    MobileList.Item(AgentoWebGlyph.Archive, session.title, index = i, count = rows.size, catalog = true,
                        subtitle = project ?: formatSessionTime(session.updatedAt), chevron = false,
                        enabled = archiveState.pendingId == null && archiveState.enabled,
                        onClick = { onEvent(WorkbenchEvent.ArchiveListedSession(target, session.id, false)) }) {
                        if (archiveState.pendingId == session.id) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        else Text(stringResource(R.string.ml_restore), color = colors.accentPrimary,
                            style = MaterialTheme.typography.bodyMedium)
                    }
                } else CatalogChat(SessionRowUi(session, sessionIndicator(session.status)), i, rows.size,
                    project, { onEvent(WorkbenchEvent.SelectSession(it)) }, onLongClick, "all-chat-")
            }
            if (!archive && archiveState.enabled) item {
                MobileList.Item(AgentoWebGlyph.Archive, stringResource(R.string.ml_archive),
                    modifier = Modifier.padding(top = 12.dp), onClick = onArchive)
            }
        }
    }
}

private fun formatSessionTime(timestamp: Long): String {
    if (timestamp <= 0L) return ""
    val zone = ZoneId.systemDefault()
    val date = Instant.ofEpochMilli(timestamp).atZone(zone)
    val now = java.time.ZonedDateTime.now(zone)
    return if (date.toLocalDate() == now.toLocalDate()) {
        DateTimeFormatter.ofPattern("HH:mm").format(date)
    } else {
        DateTimeFormatter.ofPattern("MMM d").format(date)
    }
}

@Composable
private fun EmptyCatalog(
    glyph: AgentoWebGlyph, title: Int, description: Int, action: (@Composable () -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 52.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(80.dp).background(colors.surfaceHigh, RoundedCornerShape(26.dp)),
            contentAlignment = Alignment.Center) {
            AgentoWebIcon(glyph, null, Modifier.size(40.dp), colors.accentPrimary)
        }
        Text(stringResource(title), Modifier.padding(top = 20.dp), color = colors.primaryContent,
            style = MaterialTheme.typography.titleLarge.copy(fontSize = 22.sp, lineHeight = 29.sp,
                fontWeight = FontWeight.SemiBold, letterSpacing = (-.8).sp),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Text(stringResource(description), Modifier.widthIn(max = 320.dp).padding(top = 10.dp),
            color = colors.secondaryContent, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 24.sp))
        if (action != null) {
            Spacer(Modifier.height(26.dp))
            action()
        }
    }
}
