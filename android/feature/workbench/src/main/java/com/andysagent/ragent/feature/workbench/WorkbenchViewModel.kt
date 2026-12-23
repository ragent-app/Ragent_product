package com.andysagent.ragent.feature.workbench

import android.util.Log
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import androidx.lifecycle.viewModelScope
import androidx.compose.runtime.Immutable
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.agentui.ComposerRuntimeIdentity
import com.andysagent.ragent.core.agentui.composerRuntimeIdentity
import com.andysagent.ragent.core.agentui.ApprovalActionUiState
import com.andysagent.ragent.core.agentui.PermissionRequestUiState
import com.andysagent.ragent.core.agentui.composerSlashQuery
import com.andysagent.ragent.core.domain.RefreshResult
import com.andysagent.ragent.core.domain.AttachmentUploadProgress
import com.andysagent.ragent.core.domain.ApprovalRecoveryResult
import com.andysagent.ragent.core.domain.ApprovalResolutionCoordinator
import com.andysagent.ragent.core.domain.OutboundAttachment
import com.andysagent.ragent.core.domain.ProjectFolder
import com.andysagent.ragent.core.domain.HarnessCapabilityItem
import com.andysagent.ragent.core.domain.SessionRepository
import com.andysagent.ragent.core.domain.SessionRepositoryException
import com.andysagent.ragent.core.domain.isTerminalApprovalFailure
import com.andysagent.ragent.core.domain.isAmbiguousApprovalSubmission
import com.andysagent.ragent.core.domain.SwitchingSessionRepository
import com.andysagent.ragent.core.domain.observeScopedConnectionStates
import com.andysagent.ragent.core.domain.newRequestId
import com.andysagent.ragent.core.protocol.WebAuthnProofDto
import com.andysagent.ragent.core.protocol.TargetSummary
import com.andysagent.ragent.core.model.AppLanguage
import com.andysagent.ragent.core.model.AppTheme
import com.andysagent.ragent.core.model.Approval
import com.andysagent.ragent.core.model.ApprovalActionDecision
import com.andysagent.ragent.core.model.ApprovalOption
import com.andysagent.ragent.core.model.AsyncQuestionReply
import com.andysagent.ragent.core.model.Computer
import com.andysagent.ragent.core.model.OtherDeviceProject
import com.andysagent.ragent.core.model.Project
import com.andysagent.ragent.core.model.QueuedMessage
import com.andysagent.ragent.core.model.RuntimeConnectionState
import com.andysagent.ragent.core.model.RuntimeCatalog
import com.andysagent.ragent.core.model.RuntimeModelOption
import com.andysagent.ragent.core.domain.RuntimeSelection
import com.andysagent.ragent.core.model.RemoteTarget
import com.andysagent.ragent.core.model.Session
import com.andysagent.ragent.core.model.SessionStatus
import com.andysagent.ragent.core.network.ActiveCarrier
import com.andysagent.ragent.core.navigation.AgentoDestination
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.latestTurnScopedRunId
import com.andysagent.ragent.core.timeline.AttachmentItem
import com.andysagent.ragent.core.timeline.TimelineOperationKind
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.core.timeline.TimelineRole
import com.andysagent.ragent.core.timeline.RunActionFormatter
import com.andysagent.ragent.core.timeline.RunActionUiState
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

private const val ARTIFACT_PARSE_OFFLOAD_ITEM_COUNT = 24
private const val ARTIFACT_PARSE_OFFLOAD_TEXT_LENGTH = 12_000
private val RECOVERABLE_CONNECTION_ERROR_CODES = setOf(
    "CARRIER_UNAVAILABLE",
    "NETWORK_ERROR",
    "P2P_NETWORK_ERROR",
    "TURN_NETWORK_ERROR",
    "P2P_REMOTE_ERROR",
    "TURN_REMOTE_ERROR",
    "TIMEOUT",
    "REQUEST_TIMEOUT",
    "CONNECTION_LOST",
    "CARRIER_DISCONNECTED",
)
private val RECOVERABLE_CONNECTION_ERROR_MESSAGES = listOf(
    "No verified TURN/P2P carrier",
    "P2P request failed",
    "TURN request failed",
    "timed out",
    "timeout",
    "carrier unavailable",
    "connection reset",
    "connection closed",
    "reconnecting",
)

@Immutable
data class ArchiveUiState(
    val enabled: Boolean = true,
    val targetId: String? = null,
    val sessions: List<Session> = emptyList(),
    val loading: Boolean = false,
    val failed: Boolean = false,
    val pendingId: String? = null,
    val archivedId: String? = null,
)

/** Pure render aggregate used by previews and the current Workbench composable. */
@Immutable
data class WorkbenchUiState(
    val stopRequest: StopRequestState = StopRequestState.None,
    val destination: AgentoDestination = AgentoDestination.Home,
    val settingsPage: SettingsPage = SettingsPage.Overview,
    val settingsParentPage: SettingsPage = SettingsPage.Overview,
    val filesProjectId: String? = null,
    val draftTargetMatches: Boolean = true,
    val projectParentQuery: String = "",
    val chatOpen: Boolean = false,
    val agentOpen: Boolean = false,
    val sessionSearchQuery: String = "",
    val connection: AgentConnectionStatus = AgentConnectionStatus.Disconnected,
    val activeCarrier: ActiveCarrier = ActiveCarrier.None,
    /** In a split view the visible conversation can belong to another computer. */
    val chatConnection: AgentConnectionStatus? = null,
    val chatTargetId: String? = null,
    val runStatus: AgentRunStatus = AgentRunStatus.Idle,
    val currentAction: RunActionUiState? = null,
    val serverRunActivity: JsonObject? = null,
    val sessionTitle: String = "New session",
    val timelineItems: List<TimelineItem> = emptyList(),
    val pendingTurn: PendingTurnUiState? = null,
    val acceptedTurns: List<PendingTurnUiState> = emptyList(),
    val composerText: String = "",
    val harnessCapabilities: List<HarnessCapabilityItem> = emptyList(),
    val selectedHarnessCapabilities: List<HarnessCapabilityItem> = emptyList(),
    val harnessCapabilitiesLoading: Boolean = false,
    val harnessCapabilitiesError: String? = null,
    val messageCount: Int = 0,
    val unseenCount: Int = 0,
    val sessionId: String? = null,
    /** True while the selected session's durable timeline is being replaced. */
    val historyLoading: Boolean = false,
    val visibleHistoryLoaded: Boolean = false,
    val visibleHistoryStale: Boolean = false,
    /** Session id that owns the currently rendered timeline. */
    val timelineSessionId: String? = null,
    val initialTurnEntry: Boolean = false,
    /** Structured Agent id sent with the next run; never encoded into prompt text. */
    val selectedAgentId: String? = null,
    val approval: PermissionRequestUiState? = null,
    val approvalResolving: Boolean = false,
    val approvalOutcomeUnknown: Boolean = false,
    val approvalRechecking: Boolean = false,
    val pairingOpen: Boolean = false,
    val pairingUri: String = "",
    val pairingDeviceName: String = "Android device",
    val pairingInProgress: Boolean = false,
    val isLoading: Boolean = false,
    val submittingDerivedTurn: Boolean = false,
    val derivedTurnNonce: Long = 0L,
    val loadingOlder: Boolean = false,
    val hasOlder: Boolean = false,
    val error: String? = null,
    val listActionError: String? = null,
    val pendingProjectActionId: String? = null,
    val computers: List<Computer> = emptyList(),
    val projects: List<Project> = emptyList(),
    val sessions: List<Session> = emptyList(),
    /** True while either project or session catalog still lacks its first emission. */
    val projectCatalogLoading: Boolean = false,
    /** User-initiated catalog refresh; cached content stays visible beneath it. */
    val projectCatalogRefreshing: Boolean = false,
    val selectedProjectId: String? = null,
    val draftProjectId: String? = null,
    val projectSessionsOpen: Boolean = false,
    val browsingProjectId: String? = null,
    val projectOrigin: AgentoDestination? = null,
    val projectDialogOpen: Boolean = false,
    val projectName: String = "",
    val projectRootPath: String = "",
    val projectFolderParentPath: String? = null,
    val projectFolderChildren: List<ProjectFolder> = emptyList(),
    val projectFoldersLoading: Boolean = false,
    val projectFolderError: String? = null,
    val projectFolderCreateOpen: Boolean = false,
    val projectFolderName: String = "",
    val projectFolderCreating: Boolean = false,
    val projectInProgress: Boolean = false,
    val runtimeTool: String = "codex",
    val runtimeProvider: String? = null,
    val runtimeModel: String? = null,
    val runtimeCatalog: RuntimeCatalog = RuntimeCatalog(),
    val runtimeSelectionDisplay: ComposerRuntimeIdentity? = null,
    val runtimeModelsLoading: Boolean = false,
    val runtimeModelsError: String? = null,
    val runtimeModelsNotice: String? = null,
    val runtimeUnavailable: Boolean = false,
    val runtimeResolving: Boolean = false,
    val serviceTier: String = "standard",
    val sessionRiskMode: String? = null,
    val workbenchExecutionPolicyLocked: Boolean = false,
    val runtimePickerOpen: Boolean = false,
    val sessionMenuOpen: Boolean = false,
    val sessionActionInProgress: Boolean = false,
    val thinkingEffort: Float = 0.5f,
    val selectedEffort: String? = null,
    val effortPickerOpen: Boolean = false,
    val goalMode: Boolean = false,
    val goalText: String = "",
    val autoContinue: Boolean = false,
    val goalDialogOpen: Boolean = false,
    val composerActionSheetOpen: Boolean = false,
    val attachments: List<ComposerAttachment> = emptyList(),
    val editingTurnId: String? = null,
    val editingTurnText: String? = null,
    val queuedMessages: List<QueuedMessageUiState> = emptyList(),
    val activeDecision: DecisionQuestionUiState? = null,
    val submittingAsyncQuestionIds: Set<String> = emptySet(),
    val optimisticallyAnsweredAsyncQuestions: Map<String, String> = emptyMap(),
    val pendingPlanId: String? = null,
    val actionablePlanId: String? = null,
    val runSheetOpen: Boolean = false,
    val selectedDiffFile: FileDiffDetail? = null,
    val planMode: Boolean = false,
    val runMetrics: RunMetricsUiState = RunMetricsUiState(),
    val runDurations: Map<String, Long> = emptyMap(),
    val authoritativeIdleAtSeq: Long = 0L,
    val stepTraces: List<StepTraceItem> = emptyList(),
    val changedFiles: List<FileDiffDetail> = emptyList(),
    val sessionDeliverables: List<AttachmentItem> = emptyList(),
    val remoteTargets: List<RemoteTarget> = emptyList(),
    /** Home-only projects available on background computers; never paths or device diagnostics. */
    val otherDeviceProjects: List<OtherDeviceProject> = emptyList(),
    val accountComputers: List<RemoteTarget> = emptyList(),
    val activeRemoteTargetId: String? = null,
    val remoteTargetConnectionStates: Map<String, com.andysagent.ragent.core.model.RuntimeConnectionState> = emptyMap(),
    /** Compact summaries collected by summary-only background carriers. */
    val backgroundTargetSummaries: List<TargetSummary> = emptyList(),
    val appTheme: AppTheme = AppTheme.System,
    val appLanguage: AppLanguage = AppLanguage.System,
    val linkPreviewEnabled: Boolean = true,
    val appVersion: String = "Unknown",
    val appBuild: String = "Unknown",
    val voice: VoiceUiState = VoiceUiState(),
    val archive: ArchiveUiState = ArchiveUiState(),
)

enum class SettingsPage {
    Overview,
    Account,
    PermissionMode,
    Language,
    Theme,
    ComputerConfiguration,
    Connectors,
    ModelProviders,
    Harnesses,
    Files,
    Triggers,
    Usage,
    ComputerManagement,
    ConnectionHelp,
    IconLicenses,
    Voice,
    Version,
}

sealed interface WorkbenchEvent {
    data object RefreshSessionDeliverables : WorkbenchEvent
    data object OpenComputerSetup : WorkbenchEvent
    data object OpenWelcomeGuide : WorkbenchEvent
    data object OpenSubscriptionInfo : WorkbenchEvent
    data class SelectDestination(val destination: AgentoDestination) : WorkbenchEvent
    data class OpenSettingsPage(val page: SettingsPage, val returnToOrigin: Boolean = false, val projectId: String? = null) : WorkbenchEvent
    data object CloseSettingsPage : WorkbenchEvent
    data object OpenAppApiSettings : WorkbenchEvent
    data object OpenDraftInbox : WorkbenchEvent
    data class LoadArchive(val targetId: String?) : WorkbenchEvent
    data class ArchiveListedSession(val targetId: String?, val sessionId: String, val archived: Boolean) : WorkbenchEvent
    data object OpenPushDiagnostics : WorkbenchEvent
    data object ToggleVoiceInput : WorkbenchEvent
    data object CancelVoiceInput : WorkbenchEvent
    data object AcceptCloudVoiceConsent : WorkbenchEvent
    data object DeclineCloudVoiceConsent : WorkbenchEvent
    data object RevokeCloudVoiceConsent : WorkbenchEvent
    data class VoiceTranscriptionReceived(val text: String) : WorkbenchEvent
    data class ReportAgentContent(val text: String? = null) : WorkbenchEvent
    data class SelectTheme(val theme: AppTheme) : WorkbenchEvent
    data class SelectLanguage(val language: AppLanguage) : WorkbenchEvent
    data class SetLinkPreviewEnabled(val enabled: Boolean) : WorkbenchEvent
    data class SelectRemoteTarget(val instanceId: String) : WorkbenchEvent
    data class ConnectRemoteTarget(val instanceId: String) : WorkbenchEvent
    data class DisconnectRemoteTarget(val instanceId: String) : WorkbenchEvent
    data object OpenAgents : WorkbenchEvent
    data object CloseAgents : WorkbenchEvent
    data class OpenNewSession(val projectId: String? = null) : WorkbenchEvent
    data class ChooseDraftProject(val projectId: String?) : WorkbenchEvent
    data object CloseChat : WorkbenchEvent
    data class SessionSearchChanged(val value: String, val catalog: Boolean = false) : WorkbenchEvent
    data class ComposerChanged(val text: String) : WorkbenchEvent
    data class AddHarnessCapability(val capability: HarnessCapabilityItem) : WorkbenchEvent
    data class RemoveHarnessCapability(val id: String) : WorkbenchEvent
    data object SendMessage : WorkbenchEvent
    data object RetryPendingTurn : WorkbenchEvent
    data class SelectAgent(val agentId: String?) : WorkbenchEvent
    data class AddAttachment(val attachment: ComposerAttachment) : WorkbenchEvent
    data object CancelRun : WorkbenchEvent
    data object OpenRuntimePicker : WorkbenchEvent
    data object CloseRuntimePicker : WorkbenchEvent
    data class SelectRuntime(val tool: String) : WorkbenchEvent
    data class SelectProvider(val provider: String?) : WorkbenchEvent
    data class SelectModel(val model: String) : WorkbenchEvent
    data class SelectServiceTier(val tier: String) : WorkbenchEvent
    data class SetSessionRiskMode(val riskMode: String) : WorkbenchEvent
    data object OpenEffortPicker : WorkbenchEvent
    data object CloseEffortPicker : WorkbenchEvent
    data class EffortChanged(val effort: Float) : WorkbenchEvent
    data object DismissRuntimeUnavailable : WorkbenchEvent
    data class ToggleGoalMode(val enabled: Boolean) : WorkbenchEvent
    data class TogglePlanMode(val enabled: Boolean) : WorkbenchEvent
    data class GoalChanged(val goal: String) : WorkbenchEvent
    data object OpenGoalDialog : WorkbenchEvent
    data object CloseGoalDialog : WorkbenchEvent
    data class SaveGoal(val goal: String) : WorkbenchEvent
    data object ClearGoal : WorkbenchEvent
    data class StartAutoContinue(val goal: String) : WorkbenchEvent
    data object PauseAutoContinue : WorkbenchEvent
    data object OpenSessionMenu : WorkbenchEvent
    data object CloseSessionMenu : WorkbenchEvent
    data class RenameSession(val name: String) : WorkbenchEvent
    data object DeleteSession : WorkbenchEvent
    data class PrepareListedSessionAction(val targetId: String?, val sessionId: String) : WorkbenchEvent
    data class RenameListedSession(val targetId: String?, val sessionId: String, val name: String) : WorkbenchEvent
    data class DeleteListedSession(val targetId: String?, val sessionId: String) : WorkbenchEvent
    data class PinListedSession(val targetId: String?, val sessionId: String, val pinned: Boolean) : WorkbenchEvent
    data class PrepareListedProjectAction(val targetId: String?, val projectId: String) : WorkbenchEvent
    data class RenameListedProject(val targetId: String?, val projectId: String, val name: String) : WorkbenchEvent
    data class PinListedProject(val targetId: String?, val projectId: String, val pinned: Boolean) : WorkbenchEvent
    data class DeleteListedProject(val targetId: String?, val projectId: String, val deleteSessions: Boolean) : WorkbenchEvent
    data object CompactSession : WorkbenchEvent
    data object DropTools : WorkbenchEvent
    data object ForkSession : WorkbenchEvent
    data class ForkFromMessage(val anchorSeq: Long, val mode: String) : WorkbenchEvent
    data class RegenerateMessage(val requestId: String) : WorkbenchEvent
    data class SubmitEditTurn(
        val requestId: String,
        val text: String,
        val attachments: List<ComposerAttachment> = emptyList(),
    ) : WorkbenchEvent
    /** Delete the original queued follow-up only when its edited replacement is sent. */
    data class ResendQueuedMessage(
        val messageId: String,
        val text: String,
        val attachments: List<ComposerAttachment> = emptyList(),
    ) : WorkbenchEvent
    data class RemoveQueuedMessage(val messageId: String) : WorkbenchEvent
    data class SteerMessage(val messageId: String) : WorkbenchEvent
    data class SelectDecisionOption(val questionId: String, val optionIndex: Int, val questionIndex: Int = 0) : WorkbenchEvent
    data class DecisionWriteInChanged(val questionId: String, val text: String, val questionIndex: Int = 0) : WorkbenchEvent
    data class SubmitDecision(val questionId: String) : WorkbenchEvent
    data class SkipDecision(val questionId: String) : WorkbenchEvent
    data class SubmitAsyncQuestionReplies(
        val replies: List<AsyncQuestionReply>,
        val trailingText: String = "",
        val followupId: String? = null,
    ) : WorkbenchEvent
    data class SubmitElicitation(val approvalId: String, val action: String, val contentJson: String? = null) : WorkbenchEvent
    data class SelectApprovalAction(val approvalId: String, val actionId: String, val selected: Boolean) : WorkbenchEvent
    data class Approve(val approvalId: String) : WorkbenchEvent
    data class ApproveForSession(val approvalId: String) : WorkbenchEvent
    data class ApproveAlways(val approvalId: String) : WorkbenchEvent
    data class Deny(val approvalId: String) : WorkbenchEvent
    data class PlanAction(val planId: String, val action: String, val text: String = "") : WorkbenchEvent
    data object OpenPairing : WorkbenchEvent
    data object DismissPairing : WorkbenchEvent
    data class PairingUriChanged(val value: String) : WorkbenchEvent
    data class PairingDeviceNameChanged(val value: String) : WorkbenchEvent
    data object Pair : WorkbenchEvent
    data object OpenProjectDialog : WorkbenchEvent
    data object DismissProjectDialog : WorkbenchEvent
    data class ProjectNameChanged(val value: String) : WorkbenchEvent
    data class ProjectRootPathChanged(val value: String) : WorkbenchEvent
    data class BrowseProjectFolder(val path: String) : WorkbenchEvent
    data object BrowseProjectFolderParent : WorkbenchEvent
    data object RetryProjectFolderBrowse : WorkbenchEvent
    data object ToggleProjectFolderCreate : WorkbenchEvent
    data class ProjectFolderNameChanged(val value: String) : WorkbenchEvent
    data object CreateProjectFolder : WorkbenchEvent
    data object CreateProject : WorkbenchEvent
    data class SelectProject(val projectId: String) : WorkbenchEvent
    data class OpenProjectSessions(val projectId: String) : WorkbenchEvent
    data class OpenOtherDeviceProject(val targetId: String, val projectId: String) : WorkbenchEvent
    data object CloseProjectSessions : WorkbenchEvent
    data class SelectSession(val sessionId: String) : WorkbenchEvent
    data object LoadOlderTimeline : WorkbenchEvent
    data class MarkSessionRead(val sessionId: String, val targetId: String, val assistantAt: Long) : WorkbenchEvent
    /** Refreshes the Home catalog without replacing the cached surface with a spinner. */
    data object RefreshHome : WorkbenchEvent
    /** Refreshes the L1/L2 catalog and triggers active carrier verification. */
    data object RefreshCatalog : WorkbenchEvent
    data object Retry : WorkbenchEvent
    data object RetryChat : WorkbenchEvent
    data object RetryHistory : WorkbenchEvent
    data object DismissError : WorkbenchEvent
}

@Immutable
data class AppShellUiState(
    val catalogQuery: String = "",
    val filesProjectId: String? = null,
    // The assistant is the default destination after pairing.
    val destination: AgentoDestination = AgentoDestination.Home,
    val settingsPage: SettingsPage = SettingsPage.Overview,
    val settingsBackStack: List<SettingsPage> = emptyList(),
    val settingsReturnDestination: AgentoDestination? = null,
    val resumeChatAfterSettings: Boolean = false,
    val chatOpen: Boolean = false,
    val agentOpen: Boolean = false,
    val sessionSearchQuery: String = "",
    val connection: AgentConnectionStatus = AgentConnectionStatus.Disconnected,
    val projectSessionsOpen: Boolean = false,
    val browsingProjectId: String? = null,
    val projectOrigin: AgentoDestination? = null,
    val appTheme: AppTheme = AppTheme.System,
    val appLanguage: AppLanguage = AppLanguage.System,
    val linkPreviewEnabled: Boolean = true,
)

sealed interface AppShellEvent {
    data class SelectDestination(val destination: AgentoDestination, val keepChat: Boolean = false) : AppShellEvent
    data class OpenSettingsPage(
        val page: SettingsPage,
        val keepChat: Boolean = false,
        val returnToOrigin: Boolean = false,
        val projectId: String? = null,
    ) : AppShellEvent
    data object CloseSettingsPage : AppShellEvent
    data class SelectTheme(val theme: AppTheme) : AppShellEvent
    data class SelectLanguage(val language: AppLanguage) : AppShellEvent
    data class SetLinkPreviewEnabled(val enabled: Boolean) : AppShellEvent
    data class OpenAgents(val keepChat: Boolean = false) : AppShellEvent
    data object CloseAgents : AppShellEvent
    data object OpenChat : AppShellEvent
    data object CloseChat : AppShellEvent
    data class SessionSearchChanged(val value: String, val catalog: Boolean = false) : AppShellEvent
    data class OpenProjectSessions(val projectId: String, val keepChat: Boolean = false) : AppShellEvent
    data object CloseProjectSessions : AppShellEvent
}

class AppShellViewModel(
    private val repository: SessionRepository,
    private val savedStateHandle: SavedStateHandle = SavedStateHandle(),
) : ViewModel() {
    private val mutableState = MutableStateFlow(restoreShellState(savedStateHandle))
    val state: StateFlow<AppShellUiState> = mutableState.asStateFlow()

    companion object {
        private const val KEY_DEST = "ragent.shell.destination"
        private const val KEY_SETTINGS_PAGE = "ragent.shell.settingsPage"
        private const val KEY_CHAT_OPEN = "ragent.shell.chatOpen"
        private const val KEY_AGENT_OPEN = "ragent.shell.agentOpen"
        private const val KEY_PROJECT_SESSIONS_OPEN = "ragent.shell.projectSessionsOpen"
        private const val KEY_FILES_PROJECT_ID = "ragent.shell.filesProjectId"
        private const val KEY_BROWSING_PROJECT_ID = "ragent.shell.browsingProjectId"

        private fun restoreShellState(handle: SavedStateHandle): AppShellUiState {
            val dest = handle.get<String>(KEY_DEST)
                ?.let { name -> AgentoDestination.entries.firstOrNull { it.name == name } }
                ?: AgentoDestination.Home
            val settingsPage = handle.get<String>(KEY_SETTINGS_PAGE)
                ?.let { name -> SettingsPage.entries.firstOrNull { it.name == name } }
                ?: SettingsPage.Overview
            return AppShellUiState(
                destination = dest,
                settingsPage = settingsPage,
                chatOpen = handle.get<Boolean>(KEY_CHAT_OPEN) == true,
                agentOpen = handle.get<Boolean>(KEY_AGENT_OPEN) == true,
                projectSessionsOpen = handle.get<Boolean>(KEY_PROJECT_SESSIONS_OPEN) == true,
                browsingProjectId = handle.get<String>(KEY_BROWSING_PROJECT_ID),
                filesProjectId = handle.get<String>(KEY_FILES_PROJECT_ID),
            )
        }
    }

    init {
        viewModelScope.launch {
            repository.observeScopedConnectionStates().collectLatest { (fixed, connection) ->
                updateState { copy(connection = connection.toAgentConnectionStatus()) }
                if (fixed != null && connection == RuntimeConnectionState.Connected) {
                    launch {
                        coroutineScope {
                            val projectsRefresh = async {
                                try { fixed.refreshProjects() }
                                catch (cancelled: CancellationException) { throw cancelled }
                                catch (_: Throwable) {}
                            }
                            val sessionsRefresh = async {
                                try { fixed.refreshSessions() }
                                catch (cancelled: CancellationException) { throw cancelled }
                                catch (_: Throwable) {}
                            }
                            awaitAll(projectsRefresh, sessionsRefresh)
                        }
                    }
                    launch { runCatching { fixed.refreshComputers() } }
                }
            }
        }
    }

    fun onEvent(event: AppShellEvent) {
        when (event) {
            is AppShellEvent.SelectDestination -> updateState {
                // If NavHost consumes system Back before the detail callback, its
                // route pop still belongs to this project, not to a fresh tab visit.
                if (event.destination == settingsReturnDestination && projectSessionsOpen &&
                    settingsPage == SettingsPage.Files && filesProjectId == browsingProjectId) {
                    return@updateState copy(
                        destination = event.destination,
                        settingsPage = SettingsPage.Overview,
                        settingsBackStack = emptyList(),
                        settingsReturnDestination = null,
                        filesProjectId = null,
                        chatOpen = resumeChatAfterSettings || chatOpen,
                        resumeChatAfterSettings = false,
                    )
                }
                copy(
                    destination = event.destination,
                    sessionSearchQuery = if (projectSessionsOpen) catalogQuery else sessionSearchQuery,
                    catalogQuery = "",
                    settingsPage = SettingsPage.Overview,
                    settingsBackStack = emptyList(),
                    settingsReturnDestination = null,
                    resumeChatAfterSettings = false,
                    chatOpen = chatOpen && event.keepChat,
                    agentOpen = false,
                    projectSessionsOpen = false,
                    browsingProjectId = null,
                    projectOrigin = null,
                )
            }
            is AppShellEvent.OpenSettingsPage -> updateState {
                val resumeChat = resumeChatAfterSettings || (event.returnToOrigin && chatOpen && !event.keepChat)
                val nextReturnDestination = if (event.returnToOrigin || resumeChat) {
                    settingsReturnDestination ?: destination.takeUnless { it == AgentoDestination.Settings }
                } else {
                    null
                }
                copy(
                    destination = AgentoDestination.Settings,
                    settingsPage = event.page,
                    filesProjectId = event.projectId.takeIf { event.page == SettingsPage.Files },
                    settingsBackStack = if (event.page == settingsPage) settingsBackStack
                        else if (event.page == SettingsPage.Overview) emptyList()
                        else settingsBackStack + settingsPage,
                    settingsReturnDestination = nextReturnDestination,
                    resumeChatAfterSettings = resumeChat,
                    chatOpen = chatOpen && event.keepChat,
                    agentOpen = false,
                    sessionSearchQuery = if (nextReturnDestination == null && projectSessionsOpen) catalogQuery else sessionSearchQuery,
                    catalogQuery = if (nextReturnDestination == null) "" else catalogQuery,
                    projectSessionsOpen = nextReturnDestination != null && projectSessionsOpen,
                    browsingProjectId = browsingProjectId.takeIf { nextReturnDestination != null },
                    projectOrigin = projectOrigin.takeIf { nextReturnDestination != null },
                )
            }
            AppShellEvent.CloseSettingsPage -> updateState {
                val previousPage = settingsBackStack.lastOrNull()
                if (previousPage != null && previousPage != SettingsPage.Overview) {
                    copy(
                        settingsPage = previousPage,
                        settingsBackStack = settingsBackStack.dropLast(1),
                    )
                } else if (settingsReturnDestination != null) {
                    copy(
                        destination = settingsReturnDestination,
                        settingsPage = SettingsPage.Overview,
                        settingsBackStack = emptyList(),
                        settingsReturnDestination = null,
                        chatOpen = resumeChatAfterSettings || chatOpen,
                        resumeChatAfterSettings = false,
                    )
                } else {
                    copy(
                        settingsPage = SettingsPage.Overview,
                        settingsBackStack = emptyList(),
                    )
                }
            }
            is AppShellEvent.SelectTheme -> updateState { copy(appTheme = event.theme) }
            is AppShellEvent.SelectLanguage -> updateState { copy(appLanguage = event.language) }
            is AppShellEvent.SetLinkPreviewEnabled -> updateState { copy(linkPreviewEnabled = event.enabled) }
            AppShellEvent.OpenChat -> updateState { copy(chatOpen = true) }
            AppShellEvent.CloseChat -> updateState { copy(chatOpen = false, resumeChatAfterSettings = false) }
            is AppShellEvent.OpenAgents -> updateState { copy(agentOpen = true, chatOpen = chatOpen && event.keepChat) }
            AppShellEvent.CloseAgents -> updateState { copy(agentOpen = false) }
            is AppShellEvent.SessionSearchChanged -> updateState {
                if (event.catalog && projectSessionsOpen) copy(catalogQuery = event.value)
                else copy(sessionSearchQuery = event.value)
            }
            is AppShellEvent.OpenProjectSessions -> updateState {
                copy(
                    destination = AgentoDestination.Sessions,
                    chatOpen = chatOpen && event.keepChat,
                    agentOpen = false,
                    projectSessionsOpen = true,
                    catalogQuery = if (projectSessionsOpen) catalogQuery else sessionSearchQuery,
                    sessionSearchQuery = "",
                    browsingProjectId = event.projectId,
                    projectOrigin = projectOrigin ?: destination.takeUnless { it == AgentoDestination.Sessions },
                )
            }
            AppShellEvent.CloseProjectSessions -> updateState {
                copy(
                    destination = projectOrigin ?: destination,
                    sessionSearchQuery = catalogQuery,
                    catalogQuery = "",
                    projectSessionsOpen = false,
                    browsingProjectId = null,
                    projectOrigin = null,
                )
            }
        }
    }

    private fun updateState(transform: AppShellUiState.() -> AppShellUiState) {
        val next = mutableState.value.transform()
        mutableState.value = next
        savedStateHandle[KEY_DEST] = next.destination.name
        savedStateHandle[KEY_SETTINGS_PAGE] = next.settingsPage.name
        savedStateHandle[KEY_CHAT_OPEN] = next.chatOpen
        savedStateHandle[KEY_FILES_PROJECT_ID] = next.filesProjectId
        savedStateHandle[KEY_AGENT_OPEN] = next.agentOpen
        savedStateHandle[KEY_PROJECT_SESSIONS_OPEN] = next.projectSessionsOpen
        savedStateHandle[KEY_BROWSING_PROJECT_ID] = next.browsingProjectId
    }
}

@Immutable
data class ChatUiState(
    val runtimeStaleAt: String? = null,
    val stopRequest: StopRequestState = StopRequestState.None,
    val connection: AgentConnectionStatus = AgentConnectionStatus.Disconnected,
    val runStatus: AgentRunStatus = AgentRunStatus.Idle,
    val currentAction: RunActionUiState? = null,
    val serverRunActivity: JsonObject? = null,
    val sessionTitle: String = "New session",
    val timelineItems: List<TimelineItem> = emptyList(),
    /**
     * A local turn is rendered before the server acknowledges it. It remains
     * at the tail of the timeline until its request id appears in server
     * history, so a slow POST or socket cannot make a send feel inert.
     */
    val pendingTurn: PendingTurnUiState? = null,
    val acceptedTurns: List<PendingTurnUiState> = emptyList(),
    val composerText: String = "",
    val harnessCapabilities: List<HarnessCapabilityItem> = emptyList(),
    val selectedHarnessCapabilities: List<HarnessCapabilityItem> = emptyList(),
    val harnessCapabilitiesLoading: Boolean = false,
    val harnessCapabilitiesError: String? = null,
    val messageCount: Int = 0,
    val unseenCount: Int = 0,
    val sessionId: String? = null,
    val draftProjectId: String? = null,
    val provisionalSessionIds: Set<String> = emptySet(),
    /** True while the selected session's durable timeline is being replaced. */
    val historyLoading: Boolean = false,
    val visibleHistoryLoaded: Boolean = false,
    val visibleHistoryPageLoaded: Boolean = false,
    val visibleHistoryPageEmpty: Boolean = false,
    val visibleHistoryRefreshFailed: Boolean = false,
    val visibleHistoryConfirmedSeq: Long = 0L,
    val visibleHistoryStale: Boolean = false,
    /** Session id that owns the currently rendered timeline. */
    val timelineSessionId: String? = null,
    val selectedAgentId: String? = null,
    val approval: PermissionRequestUiState? = null,
    val resolvingApprovalId: String? = null,
    val approvalOutcomeUnknownId: String? = null,
    val approvalRechecking: Boolean = false,
    val initialTurnEntry: Boolean = false,
    val isLoading: Boolean = false,
    val submittingDerivedTurn: Boolean = false,
    val derivedTurnNonce: Long = 0L,
    val loadingOlder: Boolean = false,
    val hasOlder: Boolean = false,
    val error: String? = null,
    val listActionError: String? = null,
    val pendingProjectActionId: String? = null,
    val pendingSessionActionId: String? = null,
    val archive: ArchiveUiState = ArchiveUiState(),
    /** A transient carrier error disappears as soon as the carrier is healthy again. */
    val clearErrorWhenConnected: Boolean = false,
    val runtimeTool: String = "codex",
    val runtimeProvider: String? = null,
    val runtimeModel: String? = null,
    val runtimeCatalog: RuntimeCatalog = RuntimeCatalog(),
    val runtimeSelectionDisplay: ComposerRuntimeIdentity? = null,
    val runtimeModelsLoading: Boolean = false,
    val runtimeModelsError: String? = null,
    val runtimeUnavailable: Boolean = false,
    val runtimeResolving: Boolean = false,
    val serviceTier: String = "standard",
    val sessionRiskMode: String? = null,
    val workbenchExecutionPolicyLocked: Boolean = false,
    val runtimePickerOpen: Boolean = false,
    val sessionMenuOpen: Boolean = false,
    val sessionActionInProgress: Boolean = false,
    val thinkingEffort: Float = 0.5f,
    val selectedEffort: String? = null,
    val effortPickerOpen: Boolean = false,
    val goalMode: Boolean = false,
    val goalText: String = "",
    val autoContinue: Boolean = false,
    val goalDialogOpen: Boolean = false,
    val composerActionSheetOpen: Boolean = false,
    val attachments: List<ComposerAttachment> = emptyList(),
    val editingTurnId: String? = null,
    val editingTurnText: String? = null,
    val queuedMessages: List<QueuedMessageUiState> = emptyList(),
    val activeDecision: DecisionQuestionUiState? = null,
    val submittingAsyncQuestionIds: Set<String> = emptySet(),
    val optimisticallyAnsweredAsyncQuestions: Map<String, String> = emptyMap(),
    val pendingPlanId: String? = null,
    val actionablePlanId: String? = null,
    val runSheetOpen: Boolean = false,
    val selectedDiffFile: FileDiffDetail? = null,
    val planMode: Boolean = false,
    val runMetrics: RunMetricsUiState = RunMetricsUiState(),
    val runDurations: Map<String, Long> = emptyMap(),
    val authoritativeIdleAtSeq: Long = 0L,
    val stepTraces: List<StepTraceItem> = emptyList(),
    val changedFiles: List<FileDiffDetail> = emptyList(),
    val sessionDeliverables: List<AttachmentItem> = emptyList(),
)

@Immutable
data class PendingTurnUiState(
    val requestId: String,
    val text: String,
    val attachments: List<ComposerAttachment>,
    val selection: RuntimeSelection,
    val agentId: String?,
    val goalToPersist: String? = null,
    val harnessCapabilityIds: List<String> = emptyList(),
    val riskMode: String? = null,
    val state: PendingTurnState = PendingTurnState.Sending,
    val error: String? = null,
    val errorRecoverable: Boolean = false,
    val attachmentUploadProgress: AttachmentUploadProgress? = null,
)

enum class PendingTurnState { Sending, Accepted, Failed }

/** A request acknowledgement is not proof that the computer has stopped. */
enum class StopRequestState { None, AwaitingConfirmation, OutcomeUnknown }
private data class PendingStopRequest(val state: StopRequestState)

sealed interface ChatEvent {
    data object RefreshSessionDeliverables : ChatEvent
    data class ComposerChanged(val text: String) : ChatEvent
    data class AddHarnessCapability(val capability: HarnessCapabilityItem) : ChatEvent
    data class RemoveHarnessCapability(val id: String) : ChatEvent
    data object SendMessage : ChatEvent
    data object RetryPendingTurn : ChatEvent
    data object DiscardUnsentNewSession : ChatEvent
    data class SelectAgent(val agentId: String?) : ChatEvent
    data object CancelRun : ChatEvent
    data class Approve(val approvalId: String) : ChatEvent
    data class ApproveForSession(val approvalId: String) : ChatEvent
    data class ApproveAlways(val approvalId: String) : ChatEvent
    data class Deny(val approvalId: String) : ChatEvent
    data class PlanAction(val planId: String, val action: String, val text: String = "") : ChatEvent
    data class SelectApprovalAction(val approvalId: String, val actionId: String, val selected: Boolean) : ChatEvent
    data class SelectSession(val sessionId: String) : ChatEvent
    data object LoadOlderTimeline : ChatEvent
    data class CreateSession(val projectId: String? = null) : ChatEvent
    data class ChooseDraftProject(val projectId: String?) : ChatEvent
    data object Retry : ChatEvent
    data object RetryHistory : ChatEvent
    data object DismissError : ChatEvent
    data object DismissListActionError : ChatEvent
    data class ReportListActionError(val message: String) : ChatEvent
    data object OpenRuntimePicker : ChatEvent
    data object CloseRuntimePicker : ChatEvent
    data object RefreshRuntimeCatalog : ChatEvent
    data class SelectRuntime(val tool: String) : ChatEvent
    data class SelectProvider(val provider: String?) : ChatEvent
    data class SelectModel(val model: String) : ChatEvent
    data class SelectServiceTier(val tier: String) : ChatEvent
    data class SetSessionRiskMode(val riskMode: String) : ChatEvent
    data object OpenEffortPicker : ChatEvent
    data object CloseEffortPicker : ChatEvent
    data class EffortChanged(val effort: Float) : ChatEvent
    data object DismissRuntimeUnavailable : ChatEvent
    data class ToggleGoalMode(val enabled: Boolean) : ChatEvent
    data class GoalChanged(val goal: String) : ChatEvent
    data object OpenGoalDialog : ChatEvent
    data object CloseGoalDialog : ChatEvent
    data class SaveGoal(val goal: String) : ChatEvent
    data object ClearGoal : ChatEvent
    data class StartAutoContinue(val goal: String) : ChatEvent
    data object PauseAutoContinue : ChatEvent
    data object OpenSessionMenu : ChatEvent
    data object CloseSessionMenu : ChatEvent
    data class RenameSession(val name: String) : ChatEvent
    data object DeleteSession : ChatEvent
    data class PrepareListedSessionAction(val sessionId: String) : ChatEvent
    data class LoadArchive(val targetId: String?) : ChatEvent
    data class SetArchived(val targetId: String?, val sessionId: String, val archived: Boolean) : ChatEvent
    data object ArchiveHandled : ChatEvent
    data class RenameListedSession(val sessionId: String, val name: String) : ChatEvent
    data class DeleteListedSession(val sessionId: String) : ChatEvent
    data class PinListedSession(val sessionId: String, val pinned: Boolean) : ChatEvent
    data class PrepareListedProjectAction(val projectId: String) : ChatEvent
    data class RenameListedProject(val projectId: String, val name: String) : ChatEvent
    data class PinListedProject(val projectId: String, val pinned: Boolean) : ChatEvent
    data class DeleteListedProject(val projectId: String, val deleteSessions: Boolean) : ChatEvent
    data object CompactSession : ChatEvent
    data object DropTools : ChatEvent
    data object ForkSession : ChatEvent
    data class ForkFromMessage(val anchorSeq: Long, val mode: String) : ChatEvent
    data class RegenerateMessage(val requestId: String) : ChatEvent

    // Composer additions
    data object OpenComposerActionSheet : ChatEvent
    data object CloseComposerActionSheet : ChatEvent
    data class AddAttachment(val attachment: ComposerAttachment) : ChatEvent
    data class RemoveAttachment(val attachmentId: String) : ChatEvent
    data object ClearAttachments : ChatEvent
    data class TogglePlanMode(val enabled: Boolean) : ChatEvent

    // Edit-resend turn
    data class StartEditTurn(val messageId: String, val text: String) : ChatEvent
    data object CancelEditTurn : ChatEvent
    data class SubmitEditTurn(
        val messageId: String,
        val text: String,
        val attachments: List<ComposerAttachment> = emptyList(),
    ) : ChatEvent
    /** Replaces a queued follow-up by removing it, then sending the edited draft. */
    data class ResendQueuedMessage(
        val messageId: String,
        val text: String,
        val attachments: List<ComposerAttachment> = emptyList(),
    ) : ChatEvent

    // Queue & Steer
    data class QueueMessage(val text: String) : ChatEvent
    data class RemoveQueuedMessage(val messageId: String) : ChatEvent
    data class SteerMessage(val messageId: String) : ChatEvent

    // Decision Card
    data class SelectDecisionOption(val questionId: String, val optionIndex: Int, val questionIndex: Int = 0) : ChatEvent
    data class DecisionWriteInChanged(val questionId: String, val text: String, val questionIndex: Int = 0) : ChatEvent
    data class SubmitDecision(val questionId: String) : ChatEvent
    data class SkipDecision(val questionId: String) : ChatEvent
    data class SubmitAsyncQuestionReplies(
        val replies: List<AsyncQuestionReply>,
        val trailingText: String = "",
        val followupId: String? = null,
    ) : ChatEvent
    data class SubmitElicitation(val approvalId: String, val action: String, val contentJson: String? = null) : ChatEvent

    // Run Sheet & Diff
    data object OpenRunSheet : ChatEvent
    data object CloseRunSheet : ChatEvent
    data class OpenDiffViewer(val file: FileDiffDetail) : ChatEvent
    data object CloseDiffViewer : ChatEvent
}

enum class GoalUpdateStrategy {
    Direct,
    StreamingPromptInjection,
    NextTurnDeferred,
}

fun resolveGoalUpdateStrategy(runtimeTool: String): GoalUpdateStrategy {
    val tool = runtimeTool.trim().lowercase()
    return when {
        tool.startsWith("codex") -> GoalUpdateStrategy.Direct
        tool.startsWith("claude") || tool.startsWith("agy") -> GoalUpdateStrategy.StreamingPromptInjection
        else -> GoalUpdateStrategy.NextTurnDeferred
    }
}

private fun toQueuedMessageUiState(message: QueuedMessage): QueuedMessageUiState = QueuedMessageUiState(
    id = message.requestId,
    text = message.text,
    timestamp = message.queuedAt ?: System.currentTimeMillis(),
    attachments = message.attachments.mapIndexed { index, attachment ->
        ComposerAttachment(
            id = attachment.assetId ?: "${message.requestId}:attachment:$index",
            name = attachment.originalName ?: attachment.filename ?: attachment.assetId ?: "attachment",
            mimeType = attachment.mimeType ?: "application/octet-stream",
            sizeBytes = attachment.sizeBytes ?: 0L,
            previewUrl = attachment.downloadUrl ?: attachment.url,
            assetId = attachment.assetId,
        )
    },
)

private fun Approval.toDecisionQuestionUiState(): DecisionQuestionUiState? {
    val normalizedKind = kind.trim().lowercase()
    val question = questions.firstOrNull()
    if (question == null && normalizedKind != "question") return null
    val labels = question?.options?.map { it.label } ?: options
    val values = question?.options?.map { it.value } ?: options
    val prompt = question?.question?.trim().orEmpty()
        .ifBlank { reason?.trim().orEmpty() }
        .ifBlank { title.trim() }
    if (prompt.isBlank() && labels.isEmpty()) return null
    return DecisionQuestionUiState(
        id = id,
        approvalId = id,
        runId = runId,
        kind = normalizedKind,
        question = prompt,
        options = labels,
        optionValues = values,
        isMultiSelect = question?.isMultiSelect ?: isMultiSelect,
        recommendedIndex = null,
        questionGroups = questions,
        header = question?.header,
        questionOptions = question?.options ?: labels.map { ApprovalOption(it) },
        isOther = question?.isOther ?: true,
        isSecret = question?.isSecret ?: false,
        isBlocking = isBlocking,
    )
}

internal fun requiresDeviceReauthentication(error: Throwable): Boolean =
    error is SessionRepositoryException &&
        (error.statusCode == 401 || (error.statusCode == 403 && error.code == "DEVICE_REVOKED"))

class ChatViewModel(
    private val repository: SessionRepository,
    private val passkeyProvider: (suspend (publicKeyJson: String) -> WebAuthnProofDto)? = null,
    private val readRuntimeCache: suspend (String, String?) -> RuntimeSelection? = { _, _ -> null },
    private val writeRuntimeCache: suspend (String, String?, RuntimeSelection) -> Unit = { _, _, _ -> },
) : ViewModel() {
    private var selectedSessionJob: Job? = null
    // Selection is a logical generation in addition to a coroutine job. Flow
    // cancellation is cooperative, so a final emission from the previous
    // session must not be allowed to repaint the newly selected session.
    private var sessionGeneration = 0L
    private val asyncReplyRetries = mutableMapOf<ChatEvent.SubmitAsyncQuestionReplies, String>()
    private data class PlanSubmission(val planId: String, val sequence: Long, val accepted: Boolean = false)
    private val planSubmissions = mutableMapOf<Pair<SessionRepository, String>, PlanSubmission>()
    private var knownSessions: List<Session> = emptyList()
    private var knownSessionsRepository: SessionRepository? = null
    private var selectedRepository: SessionRepository? = null
    /** An open tablet detail is dismissed only by an explicit navigation action. */
    var preserveSelectedSessionOnRefresh: Boolean = false
    private val stopRequests = mutableMapOf<Triple<SessionRepository, String, String>, PendingStopRequest>()
    private val approvalRunIds = mutableMapOf<Triple<SessionRepository, String, String>, String>()
    private val uncertainApprovals = mutableMapOf<Pair<SessionRepository, String>, MutableSet<String>>()
    private val approvalResolutionLock = Any()
    private val unresolvedDerivedTurns = mutableSetOf<Triple<SessionRepository, String, String>>()
    private val sessionDrafts = mutableMapOf<Pair<SessionRepository, String>, String>()
    // A local echo belongs to one target repository and one session, including
    // while a send finishes in the background after navigation.
    private val sessionPendingTurns = mutableMapOf<Pair<SessionRepository, String>, PendingTurnUiState>()
    private val deliverableRefreshRequests = MutableSharedFlow<Pair<SessionRepository, String>>(extraBufferCapacity = 1)
    private val pendingTurnChange = MutableSharedFlow<Triple<SessionRepository, String, String>>(extraBufferCapacity = 16)
    private val sessionAcceptedTurns = mutableMapOf<Pair<SessionRepository, String>, List<PendingTurnUiState>>()
    private val sessionObservedRequests = mutableMapOf<Pair<SessionRepository, String>, Set<String>>()
    private var newSessionRequested = false
    private var newSessionProjectId: String? = null
    /** Session ids created for a first turn remain provisional until the POST is acknowledged. */
    private val uncommittedNewSessions = mutableMapOf<Pair<SessionRepository, String>, String>()
    private val discardedInitialTurnRequests = mutableSetOf<String>()
    private val provisionalCleanupJobs = mutableMapOf<Pair<SessionRepository, String>, Job>()
    private var listedSessionActionTarget: Pair<SessionRepository, String>? = null
    private var archiveRepository: SessionRepository? = null
    private var archiveRevision = 0L
    private var listedProjectActionTarget: Pair<SessionRepository, String>? = null
    private var listedActionGeneration = 0L
    private val pendingListActionGenerations = mutableMapOf<String, Long>()
    private var lastRunProjectionRequest: Pair<String, Long>? = null
    private var durationFetchJob: Job? = null
    private val durationAttempts = mutableMapOf<String, Long>()
    private var artifactProjectionSessionId: String? = null
    private var artifactProjectionRepository: SessionRepository? = null
    private val artifactProjectionLock = Any()
    private var artifactProjectionTimeline: List<TimelineItem> = emptyList()
    private var cachedStepTraces: List<StepTraceItem> = emptyList()
    private var cachedChangedFiles: List<FileDiffDetail> = emptyList()
    // A follow-up can be composed while the previous POST is still crossing
    // the network. Preserve the draft and submit it as soon as that request
    // is accepted instead of dropping a tap on the Send action.
    private var sendAfterPendingTurn = false
    // Session invalidations and session selection can both request a refresh.
    // Serialize them per session so a late refresh cannot interleave its state
    // transition with a newer one. Cancellation still propagates to the caller.
    private val sessionRefreshLocks = mutableMapOf<Pair<SessionRepository, String>, Mutex>()
    private val mutableState = MutableStateFlow(ChatUiState())
    val state: StateFlow<ChatUiState> = mutableState.asStateFlow()
    private val runtimeModelCache = mutableMapOf<Pair<String, String>, List<RuntimeModelOption>>()
    private val sessionRuntimeSelections = mutableMapOf<Pair<SessionRepository, String>, RuntimeSelection>()
    private var runtimeEditGeneration = 0L
    private var runtimeDefaultGeneration = 0L
    private val runtimeSaveMutex = Mutex()
    private var runtimeModelLoadJob: Job? = null
    private var runtimeModelSelectionGeneration = 0L
    private var riskModeEditGeneration = 0L
    private var sessionRiskModeUpdateJob: Job? = null
    private var planEditGeneration = 0L
    private var preferenceSaveJob: Job? = null
    private var preferenceRevision = 0L
    private var effortEditGeneration = 0L
    private var confirmedEffort: String? = null
    private val sessionPreferenceMutex = Mutex()
    private var planEdited = false
    private var sessionPlan: Boolean? = null
    private var sessionPlanAfterSeq: Long? = null
    private var projectedPlan: Pair<String, Boolean>? = null
    private var planHeldThroughRun: String? = null
    private var runtimePickerSnapshot: RuntimeSelection? = null
    private var runtimeCatalogRepository: SessionRepository? = null
    private data class CapabilityCatalogKey(
        val repository: SessionRepository,
        val sessionId: String,
        val tool: String,
        val providerProfile: String?,
    )
    private var capabilityCatalogKey: CapabilityCatalogKey? = null
    private var capabilityCatalogJob: Job? = null
    private val inFlightRunProjections = mutableSetOf<Pair<String, String>>()
    private var lastCatchUpRequested: Triple<SessionRepository, String, Long>? = null

    private fun activeRepository(): SessionRepository? =
        if (repository is SwitchingSessionRepository) repository.delegate.value else repository

    private fun loadHarnessCapabilitiesIfNeeded() {
        val current = mutableState.value
        val sessionId = current.sessionId?.takeIf { it.isNotBlank() } ?: return
        val fixed = activeRepository() ?: return
        val key = CapabilityCatalogKey(fixed, sessionId, current.runtimeTool, current.runtimeProvider)
        if (capabilityCatalogKey == key) return
        capabilityCatalogKey = key
        capabilityCatalogJob?.cancel()
        updateState {
            copy(harnessCapabilities = emptyList(), harnessCapabilitiesLoading = true, harnessCapabilitiesError = null)
        }
        capabilityCatalogJob = viewModelScope.launch {
            val catalog = try {
                fixed.loadHarnessCapabilities(sessionId, key.tool, key.providerProfile)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (capabilityCatalogKey != key || activeRepository() !== fixed ||
                    mutableState.value.sessionId != sessionId || mutableState.value.runtimeTool != key.tool
                    || mutableState.value.runtimeProvider != key.providerProfile) return@launch
                updateState {
                    copy(
                        harnessCapabilities = emptyList(),
                        harnessCapabilitiesLoading = false,
                        harnessCapabilitiesError = error.message ?: "Harness capabilities could not be loaded.",
                    )
                }
                return@launch
            }
            if (capabilityCatalogKey != key || activeRepository() !== fixed ||
                mutableState.value.sessionId != sessionId || mutableState.value.runtimeTool != key.tool
                || mutableState.value.runtimeProvider != key.providerProfile) return@launch
            updateState {
                copy(
                    harnessCapabilities = catalog.items,
                    harnessCapabilitiesLoading = false,
                    harnessCapabilitiesError = catalog.errors.values.takeIf { it.isNotEmpty() }?.joinToString(" · "),
                )
            }
        }
    }

    // Carry the delegate with its snapshot. Reading a mutable delegate after an
    // emission can otherwise assign an old computer's Session list to a new one.
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private fun scopedSessions(): Flow<Pair<SessionRepository?, List<Session>>> =
        if (repository is SwitchingSessionRepository) {
            repository.delegate.flatMapLatest { fixed ->
                fixed?.observeSessions()?.map { fixed to it } ?: flowOf(null to emptyList())
            }
        } else repository.observeSessions().map { repository to it }

    private fun scopedConnections(): Flow<Pair<SessionRepository?, RuntimeConnectionState>> =
        repository.observeScopedConnectionStates()

    private fun saveSelectedDraft() {
        val fixed = selectedRepository ?: return
        mutableState.value.sessionId?.let { sessionDrafts[fixed to it] = mutableState.value.composerText }
    }

    init {
        viewModelScope.launch {
            scopedConnections().collectLatest { (fixed, connection) ->
                if (fixed !== activeRepository()) return@collectLatest
                if (runtimeCatalogRepository !== fixed) {
                    runtimeCatalogRepository = fixed
                    runtimeModelLoadJob?.cancel()
                    runtimeModelSelectionGeneration++
                    runtimeModelCache.clear()
                    updateState { copy(runtimeCatalog = RuntimeCatalog(), runtimeSelectionDisplay = null, runtimeModelsLoading = false, runtimeModelsError = null) }
                }
                val recoverSessionId = mutableState.value.sessionId
                val recoverGeneration = sessionGeneration
                updateConnection(connection)
                if (fixed != null && connection == RuntimeConnectionState.Connected) {
                    lastCatchUpRequested = null
                    coroutineScope {
                        launch {
                            runCatching { fixed.refreshSessions() }
                                .onFailure { if (it is CancellationException) throw it }
                                .onSuccess {
                                    if (activeRepository() === fixed) clearRecoverableErrorOnSuccess()
                                }
                        }
                        if (recoverSessionId != null && selectedRepository === fixed) {
                            launch { refreshSession(recoverSessionId, recoverGeneration) }
                        }
                        launch { loadAndResolveRuntimeWithRetry(fixed) }
                    }
                }
            }
        }
        viewModelScope.launch {
            scopedSessions().collectLatest { (fixed, sessions) ->
                if (fixed !== activeRepository()) return@collectLatest
                if (archiveRepository != null && archiveRepository !== fixed) {
                    archiveRevision++
                    archiveRepository = null
                    updateState { copy(archive = ArchiveUiState()) }
                }
                knownSessions = sessions
                knownSessionsRepository = fixed
                val currentId = mutableState.value.sessionId
                val currentState = mutableState.value
                val serverActivity = currentState.serverRunActivity?.get("state")?.jsonPrimitive?.contentOrNull?.lowercase()
                val selectedTurnInFlight = currentState.pendingTurn != null ||
                    currentState.acceptedTurns.isNotEmpty() ||
                    currentState.runStatus in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval) ||
                    serverActivity in setOf("starting", "queued", "working", "running", "waiting_approval", "awaiting_decision") ||
                    (currentId != null && (
                        sessionPendingTurns.containsKey(fixed to currentId) ||
                            sessionAcceptedTurns[fixed to currentId].orEmpty().isNotEmpty() ||
                            uncommittedNewSessions.containsKey(fixed to currentId)
                        ))
                if (fixed === selectedRepository && currentId != null && sessions.none { it.id == currentId } &&
                    (preserveSelectedSessionOnRefresh || selectedTurnInFlight)) return@collectLatest
                val selected = sessions.firstOrNull { it.id == currentId }
                    ?: sessions.firstOrNull().takeUnless { newSessionRequested && fixed === selectedRepository }
                if (selected != null && (selected.id != currentId || fixed !== selectedRepository)) selectSession(selected.id)
                if (selected != null) {
                    val previousRunStatus = mutableState.value.runStatus
                    val queueIds = selected.queuedMessages.map { it.requestId }.toSet()
                    val key = requireNotNull(fixed) to selected.id
                    updateState {
                        copy(
                            sessionId = selected.id,
                            sessionTitle = selected.title.ifBlank { "New session" },
                            visibleHistoryStale = visibleHistoryRefreshFailed && selected.latestSeq > visibleHistoryConfirmedSeq,
                            selectedAgentId = selected.templateId,
                            // A cached session summary can lag an active turn, including
                            // while the carrier is connected but activity requests fail.
                            runStatus = activeRunActivityStatus(serverRunActivity) ?: selected.status.toAgentStatus().let { summary ->
                                val turnObserved = submittingDerivedTurn || pendingTurn != null || acceptedTurns.isNotEmpty() ||
                                    activeRunActivityStatus(serverRunActivity) != null || timelineItems.any {
                                        it is TimelineItem.Message && it.role == com.andysagent.ragent.core.timeline.TimelineRole.User
                                    }
                                if (turnObserved && runStatus in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval) &&
                                    summary !in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval)) runStatus else summary
                            },
                            queuedMessages = selected.queuedMessages.map(::toQueuedMessageUiState),
                            acceptedTurns = sessionAcceptedTurns[key].orEmpty().filterNot { it.requestId in queueIds },
                        )
                    }
                    if (selected.id == currentId && fixed === selectedRepository &&
                        fixed.connectionState.value == RuntimeConnectionState.Connected
                    ) {
                        val syncedSeq = fixed.lastSyncedSeq(selected.id) ?: 0L
                        val catchUpKey = Triple(fixed, selected.id, selected.latestSeq)
                        if (selected.latestSeq > syncedSeq && lastCatchUpRequested != catchUpKey) {
                            lastCatchUpRequested = catchUpKey
                            val catchUpGeneration = sessionGeneration
                            viewModelScope.launch {
                                refreshSession(selected.id, catchUpGeneration)
                            }
                        }
                    }
                    if (previousRunStatus in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval) &&
                        selected.status.toAgentStatus() in setOf(AgentRunStatus.Idle, AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)) {
                        val items = mutableState.value.timelineItems
                        val lastRunId = items.asReversed().firstNotNullOfOrNull { item -> when (item) {
                            is TimelineItem.Message -> item.runId
                            is TimelineItem.Operation -> item.runId
                            is TimelineItem.Plan -> item.runId
                            is TimelineItem.Notice -> null
                        } }
                        lastRunId?.let { runId ->
                            durationAttempts.remove(runId)
                            loadRunProjection(selected.id, runId, sessionGeneration)
                        }
                        fetchHistoricalDurations(requireNotNull(fixed), selected.id, sessionGeneration, items)
                    }
                } else if (currentId != null || fixed !== selectedRepository) {
                    saveSelectedDraft()
                    selectedSessionJob?.cancel()
                    selectedSessionJob = null
                    sessionRiskModeUpdateJob?.cancel()
                    sessionRiskModeUpdateJob = null
                    riskModeEditGeneration++
                    sessionGeneration++
                    resetPlanSelection()
                    asyncReplyRetries.clear()
                    if (fixed !== selectedRepository) {
                        newSessionRequested = false
                        newSessionProjectId = null
                    }
                    selectedRepository = fixed
                    sendAfterPendingTurn = false
                    updateState {
                        copy(
                            sessionId = null,
                            planMode = false,
                            sessionTitle = "New session",
                            sessionRiskMode = null,
                            workbenchExecutionPolicyLocked = false,
                            timelineItems = emptyList(),
                            historyLoading = false,
                            visibleHistoryLoaded = false,
                            visibleHistoryPageLoaded = false,
                            visibleHistoryPageEmpty = false,
                            visibleHistoryRefreshFailed = false,
                            visibleHistoryConfirmedSeq = 0L,
                            visibleHistoryStale = false,
                            timelineSessionId = null,
                            messageCount = 0,
                            composerText = "",
                            attachments = emptyList(),
                            pendingTurn = null,
                            acceptedTurns = emptyList(),
                            isLoading = false,
                            submittingDerivedTurn = false,
                            activeDecision = null,
                            submittingAsyncQuestionIds = emptySet(),
                            optimisticallyAnsweredAsyncQuestions = emptyMap(),
                            approval = null,
                            resolvingApprovalId = null,
                            approvalOutcomeUnknownId = null,
                            approvalRechecking = false,
                            queuedMessages = emptyList(),
                            editingTurnId = null,
                            editingTurnText = null,
                            runSheetOpen = false,
                            selectedDiffFile = null,
                            stepTraces = emptyList(),
                            changedFiles = emptyList(),
                            sessionDeliverables = emptyList(),
                            runMetrics = RunMetricsUiState(status = AgentRunStatus.Idle),
                            authoritativeIdleAtSeq = 0L,
                            goalText = "",
                            goalMode = false,
                            goalDialogOpen = false,
                            autoContinue = false,
                            loadingOlder = false,
                            hasOlder = false,
                            runStatus = AgentRunStatus.Idle,
                        )
                    }
                    if (fixed != null && mutableState.value.connection == AgentConnectionStatus.Connected &&
                        runtimeCatalogRepository === fixed) resolveDefaultRuntime(fixed, mutableState.value.runtimeCatalog)
                }
            }
        }
        viewModelScope.launch {
            // Keep a running detail refresh alive while coalescing later hints.
            // Cancelling it on every provider event can leave an idle Room row
            // unaware of a Run started from another client until the next sweep.
            val refreshRequests = Channel<Pair<String, Long>>(Channel.CONFLATED)
            val activityRequests = Channel<Pair<String, Long>>(Channel.CONFLATED)
            val directoryRequests = Channel<Unit>(Channel.CONFLATED)
            val catalogRequests = Channel<Unit>(Channel.CONFLATED)
            launch { for (ignored in directoryRequests) refreshSessions() }
            launch { for (ignored in catalogRequests) refreshRuntimeCatalog() }
            var refreshJob: Job? = null
            var refreshingSession: String? = null
            var activityJob: Job? = null
            var activitySession: String? = null
            launch {
                mutableState.map { it.sessionId }.distinctUntilChanged().collect { selected ->
                    if (refreshingSession != null && refreshingSession != selected) refreshJob?.cancel()
                    if (activitySession != null && activitySession != selected) activityJob?.cancel()
                }
            }
            launch {
                for ((sessionId, generation) in activityRequests) {
                    if (!isCurrentSession(sessionId, generation)) continue
                    val fixed = selectedRepository ?: continue
                    activitySession = sessionId
                    activityJob = launch {
                        try { fixed.refreshRunActivity(sessionId) }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { /* The next authoritative hint or activity poll retries. */ }
                    }
                    activityJob?.join()
                    activityJob = null
                    activitySession = null
                }
            }
            launch {
                for ((sessionId, generation) in refreshRequests) {
                    if (!isCurrentSession(sessionId, generation)) continue
                    refreshingSession = sessionId
                    refreshJob = launch { refreshSession(sessionId, generation) }
                    refreshJob?.join()
                    refreshJob = null
                    refreshingSession = null
                }
            }
            repository.invalidations.collect { hint ->
                if (hint.type == "sessions_invalidated") directoryRequests.trySend(Unit)
                if (hint.type == "harnesses_invalidated") catalogRequests.trySend(Unit)
                if (hint.type == "authentication_required") updateConnection(RuntimeConnectionState.AuthenticationRequired)
                val sessionId = mutableState.value.sessionId
                // Older carriers may only invalidate the session directory.
                // Preserve their selected-session catch-up without treating
                // unrelated project or harness notifications as session work.
                if (sessionId != null && hint.type == "sessions_invalidated") {
                    activityRequests.trySend(sessionId to sessionGeneration)
                    refreshRequests.trySend(sessionId to sessionGeneration)
                }
                if (sessionId != null && hint.sessionId == sessionId && hint.type in setOf("session_invalidated", "session_events")) {
                    if (hint.type == "session_invalidated") activityRequests.trySend(sessionId to sessionGeneration)
                    var needsRefresh = hint.events.isEmpty() || mutableState.value.runStatus !in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval)
                    if (hint.events.isNotEmpty()) {
                        try { if (repository.applyLiveEvents(sessionId, hint.events) is RefreshResult.Gap) needsRefresh = true }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { needsRefresh = true }
                    }
                    if (needsRefresh) refreshRequests.trySend(sessionId to sessionGeneration)
                }
            }
        }
    }

    fun onEvent(event: ChatEvent) {
        if ((event is ChatEvent.SendMessage || event is ChatEvent.SubmitEditTurn) && mutableState.value.runtimeResolving) return
        val saving = preferenceSaveJob
        if (saving?.isActive == true && (event is ChatEvent.SendMessage || event is ChatEvent.SubmitEditTurn ||
                event is ChatEvent.SubmitAsyncQuestionReplies || event is ChatEvent.PlanAction)) {
            val revision = preferenceRevision
            val generation = sessionGeneration
            val draft = mutableState.value
            viewModelScope.launch {
                saving.join()
                val current = mutableState.value
                if (revision == preferenceRevision && generation == sessionGeneration && current.sessionId == draft.sessionId &&
                    (event is ChatEvent.PlanAction || (current.composerText == draft.composerText &&
                        current.attachments == draft.attachments && current.editingTurnId == draft.editingTurnId))) onEvent(event)
            }
            return
        }
        if (event is ChatEvent.SelectRuntime || event is ChatEvent.SelectProvider || event is ChatEvent.SelectModel ||
            event is ChatEvent.OpenRuntimePicker || event is ChatEvent.EffortChanged || event is ChatEvent.SelectServiceTier || event is ChatEvent.SendMessage ||
            event is ChatEvent.SubmitEditTurn) {
            runtimeEditGeneration++
            if (event !is ChatEvent.SendMessage && event !is ChatEvent.SubmitEditTurn) updateState { copy(runtimeResolving = false) }
        }
        when (event) {
            is ChatEvent.ComposerChanged -> {
                selectedRepository?.let { fixed ->
                    mutableState.value.sessionId?.let { sessionDrafts[fixed to it] = event.text }
                }
                updateState { copy(composerText = event.text) }
                if (composerSlashQuery(event.text) != null) loadHarnessCapabilitiesIfNeeded()
            }
            is ChatEvent.AddHarnessCapability -> updateState {
                val capability = harnessCapabilities.firstOrNull { it.id == event.capability.id && it.enabled }
                    ?: return@updateState this
                if (selectedHarnessCapabilities.any { it.id == capability.id }) this
                else copy(selectedHarnessCapabilities = (selectedHarnessCapabilities + capability).takeLast(8))
            }
            is ChatEvent.RemoveHarnessCapability -> updateState {
                copy(selectedHarnessCapabilities = selectedHarnessCapabilities.filterNot { it.id == event.id })
            }
            ChatEvent.SendMessage -> sendMessage()
            ChatEvent.RetryPendingTurn -> retryPendingTurn()
            ChatEvent.DiscardUnsentNewSession -> {
                discardUnsentNewSession()
                updateState { if (initialTurnEntry) copy(initialTurnEntry = false) else this }
            }
            is ChatEvent.SelectAgent -> {
                updateState { copy(selectedAgentId = event.agentId) }
                val sessionId = mutableState.value.sessionId
                val selectedSession = knownSessions.firstOrNull { it.id == sessionId }
                // Before the first turn the Web contract can persist the
                // template on the Session. After history exists, keep the
                // same agentId as a per-run override on the next send.
                if (!event.agentId.isNullOrBlank() && sessionId != null && selectedSession?.latestSeq == 0L) {
                    viewModelScope.launch {
                        runCatching { repository.bindAgent(sessionId, event.agentId) }
                            .onFailure { error ->
                                if ((error as? SessionRepositoryException)?.statusCode != 409) {
                                    showError(error, "Agent could not be bound to this session")
                                }
                            }
                    }
                }
            }
            ChatEvent.CancelRun -> cancelRun()
            is ChatEvent.Approve -> resolveApproval(event.approvalId, approve = true)
            is ChatEvent.ApproveForSession -> resolveApproval(event.approvalId, approve = true, decisionOverride = "approve_for_session")
            is ChatEvent.ApproveAlways -> resolveApproval(event.approvalId, approve = true, decisionOverride = "approve_always")
            is ChatEvent.Deny -> resolveApproval(event.approvalId, approve = false)
            is ChatEvent.PlanAction -> submitPlanAction(event)
            is ChatEvent.SelectApprovalAction -> selectApprovalAction(event)
            is ChatEvent.SelectSession -> selectSession(event.sessionId)
            ChatEvent.LoadOlderTimeline -> loadOlderTimeline()
            is ChatEvent.CreateSession -> createSession(event.projectId)
            is ChatEvent.ChooseDraftProject -> {
                val current = mutableState.value
                if (newSessionRequested && selectedRepository === activeRepository() &&
                    current.sessionId == null && current.pendingTurn == null
                ) {
                    newSessionProjectId = event.projectId?.takeIf { it.isNotBlank() }
                    updateState { copy(draftProjectId = newSessionProjectId) }
                }
            }
            ChatEvent.Retry -> retry()
            ChatEvent.RetryHistory -> mutableState.value.sessionId?.let { id ->
                val generation = sessionGeneration
                viewModelScope.launch { refreshSession(id, generation) }
            }
            ChatEvent.DismissError -> updateState { copy(error = null, listActionError = null) }
            ChatEvent.DismissListActionError -> updateState { copy(listActionError = null) }
            is ChatEvent.ReportListActionError -> updateState { copy(listActionError = event.message) }
            ChatEvent.OpenRuntimePicker -> {
                if (!mutableState.value.runtimePickerOpen) {
                    val current = mutableState.value
                    runtimePickerSnapshot = RuntimeSelection(current.runtimeTool, current.runtimeProvider,
                        current.runtimeModel, effort = current.selectedEffort, serviceTier = current.serviceTier)
                }
                updateState { copy(
                    runtimePickerOpen = true,
                    runtimeSelectionDisplay = if (runtimePickerOpen) runtimeSelectionDisplay else
                        composerRuntimeIdentity(runtimeCatalog, runtimeTool, runtimeProvider, runtimeModel, runtimeSelectionDisplay),
                ) }
            }
            ChatEvent.CloseRuntimePicker -> {
                runtimeModelLoadJob?.cancel()
                runtimeModelSelectionGeneration++
                val previous = runtimePickerSnapshot
                runtimePickerSnapshot = null
                // Browsing a different provider replaces the tool's models.
                // Restore the committed model's effort options on cancellation.
                previous?.providerProfile?.let { provider ->
                    val tool = mutableState.value.runtimeCatalog.tools.firstOrNull { it.id == previous.tool }
                    if (tool != null && tool.providers.any { it.id == provider } && tool.models.none { it.provider == provider }) {
                        runtimeModelCache[tool.id to provider]?.let { updateRuntimeModels(tool.id, it) }
                    }
                }
                updateState { copy(
                    runtimePickerOpen = false, runtimeStaleAt = null,
                    runtimeTool = previous?.tool ?: runtimeTool,
                    runtimeProvider = if (previous != null) previous.providerProfile else runtimeProvider,
                    runtimeModel = if (previous != null) previous.model else runtimeModel,
                    selectedEffort = if (previous != null) previous.effort else selectedEffort,
                    serviceTier = previous?.serviceTier ?: serviceTier,
                    runtimeModelsLoading = false,
                    runtimeModelsError = null,
                ) }
            }
            ChatEvent.RefreshRuntimeCatalog -> refreshRuntimeCatalog()
            is ChatEvent.SelectRuntime -> {
                runtimeModelLoadJob?.cancel()
                capabilityCatalogJob?.cancel()
                capabilityCatalogKey = null
                updateState {
                    copy(
                        runtimeTool = event.tool,
                        runtimeProvider = null,
                        runtimeModel = null,
                        selectedHarnessCapabilities = emptyList(),
                        harnessCapabilities = emptyList(),
                        harnessCapabilitiesLoading = false,
                        harnessCapabilitiesError = null,
                        runtimeModelsLoading = false,
                        runtimeModelsError = null,
                        serviceTier = "standard",
                        runtimePickerOpen = true,
                    )
                }
            }
            is ChatEvent.SelectProvider -> selectRuntimeProvider(event.provider)
            is ChatEvent.SelectModel -> {
                val current = mutableState.value
                val selected = current.runtimeCatalog.tools.firstOrNull { it.id == current.runtimeTool }?.models
                    ?.firstOrNull { it.id == event.model && it.provider == current.runtimeProvider }
                // A stale/foreign row cannot commit a same-ID model from another provider.
                if (selected == null || current.runtimeModelsLoading ||
                    current.runtimeModelsError.equals("auth_failed", ignoreCase = true)) return
                runtimeModelLoadJob?.cancel()
                runtimeModelSelectionGeneration++
                runtimePickerSnapshot = null
                updateState {
                    copy(
                        runtimeModel = event.model,
                        runtimeProvider = selected.provider,
                        selectedEffort = selected.resolveEffort(selectedEffort),
                        thinkingEffort = selected.effortPosition(selected.resolveEffort(selectedEffort)),
                        runtimeSelectionDisplay = composerRuntimeIdentity(runtimeCatalog, runtimeTool, selected.provider, event.model),
                        serviceTier = if (selected.supportsFast) serviceTier else "standard",
                        runtimePickerOpen = false,
                    )
                }
                rememberCurrentRuntime()
            }
            is ChatEvent.SelectServiceTier -> updateState { copy(serviceTier = event.tier) }.also { rememberCurrentRuntime() }
            is ChatEvent.SetSessionRiskMode -> setSessionRiskMode(event.riskMode)
            ChatEvent.OpenEffortPicker -> updateState { copy(effortPickerOpen = true) }
            ChatEvent.CloseEffortPicker -> updateState { copy(effortPickerOpen = false) }
            is ChatEvent.EffortChanged -> setEffort(event.effort)
            ChatEvent.DismissRuntimeUnavailable -> updateState { copy(runtimeUnavailable = false) }
            is ChatEvent.ToggleGoalMode -> updateState {
                copy(
                    goalMode = event.enabled,
                    autoContinue = if (!event.enabled) false else autoContinue,
                )
            }
            is ChatEvent.GoalChanged -> updateState { copy(goalText = event.goal) }
            ChatEvent.OpenGoalDialog -> updateState { copy(goalDialogOpen = true) }
            ChatEvent.CloseGoalDialog -> updateState { copy(goalDialogOpen = false) }
            ChatEvent.ClearGoal -> {
                val current = mutableState.value
                val fixed = selectedRepository
                val generation = sessionGeneration
                if (current.sessionId != null && (fixed == null || fixed !== activeRepository())) return
                updateState { copy(goalText = "", goalMode = false, autoContinue = false, goalDialogOpen = false) }
                val sid = current.sessionId
                if (sid != null && fixed != null) {
                    runGoalAction(sid, fixed, generation, "Goal could not be cleared") {
                        fixed.updateSessionGoal(sid, null, autoContinue = false)
                    }
                }
            }
            is ChatEvent.SaveGoal -> {
                val current = mutableState.value
                val fixed = selectedRepository
                val generation = sessionGeneration
                if (current.sessionId != null && (fixed == null || fixed !== activeRepository())) return
                val newGoal = event.goal.trim()
                val oldGoal = current.goalText
                val wasNonEmpty = oldGoal.isNotBlank()
                val isAutoContinuing = current.autoContinue || current.runStatus == AgentRunStatus.Working

                updateState {
                    copy(
                        goalText = newGoal,
                        goalMode = newGoal.isNotBlank() || goalMode,
                        goalDialogOpen = false,
                    )
                }

                val sid = current.sessionId
                if (sid != null && fixed != null) {
                    // 本来goal内容就非空且auto continue模式开启的情况下，如果修改goal内容并保存了
                    if (wasNonEmpty && newGoal != oldGoal && isAutoContinuing) {
                        val strategy = resolveGoalUpdateStrategy(current.runtimeTool)
                        viewModelScope.launch {
                            try {
                                when (strategy) {
                                    GoalUpdateStrategy.Direct -> {
                                        fixed.updateSessionGoal(sid, newGoal, autoContinue = true)
                                    }
                                    GoalUpdateStrategy.StreamingPromptInjection -> {
                                        fixed.sendMessage(sid, "[Goal updated]: $newGoal")
                                        fixed.updateSessionGoal(sid, newGoal, autoContinue = true)
                                    }
                                    GoalUpdateStrategy.NextTurnDeferred -> {
                                        // 保存在本地状态，在下一轮发送时将改后的goal传入
                                    }
                                }
                                if (selectedRepository === fixed) refreshSession(sid, generation)
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Throwable) {
                                if (selectedRepository === fixed && isCurrentSession(sid, generation)) {
                                    showError(error, "Goal update could not be delivered")
                                }
                            }
                        }
                    } else {
                        viewModelScope.launch {
                            try {
                                fixed.updateSessionGoal(
                                    sid,
                                    newGoal.takeIf { it.isNotBlank() },
                                    autoContinue = current.autoContinue,
                                )
                            } catch (error: CancellationException) {
                                throw error
                            } catch (error: Throwable) {
                                if (selectedRepository === fixed && isCurrentSession(sid, generation)) {
                                    showError(error, "Goal could not be saved")
                                }
                            }
                        }
                    }
                }
            }
            is ChatEvent.StartAutoContinue -> {
                val current = mutableState.value
                val fixed = selectedRepository
                val generation = sessionGeneration
                if (current.sessionId != null && (fixed == null || fixed !== activeRepository())) return
                val newGoal = event.goal.trim()
                val oldGoal = current.goalText
                val wasNonEmpty = oldGoal.isNotBlank()
                val wasWorking = current.runStatus == AgentRunStatus.Working

                updateState {
                    copy(
                        goalText = newGoal,
                        goalMode = true,
                        autoContinue = true,
                        goalDialogOpen = false,
                    )
                }

                val sid = current.sessionId
                if (sid != null && fixed != null) {
                    if (wasNonEmpty && newGoal != oldGoal && wasWorking) {
                        val strategy = resolveGoalUpdateStrategy(current.runtimeTool)
                        runGoalAction(sid, fixed, generation, "Auto-continue could not be started", refresh = true) {
                            when (strategy) {
                                GoalUpdateStrategy.Direct -> {
                                    fixed.updateSessionGoal(sid, newGoal, autoContinue = true)
                                }
                                GoalUpdateStrategy.StreamingPromptInjection -> {
                                    fixed.sendMessage(sid, "[Goal updated]: $newGoal")
                                }
                                GoalUpdateStrategy.NextTurnDeferred -> {}
                            }
                        }
                    } else {
                        runGoalAction(sid, fixed, generation, "Auto-continue could not be started", refresh = true) {
                            fixed.updateSessionGoal(sid, newGoal.takeIf { it.isNotBlank() }, autoContinue = true)
                        }
                    }
                }
            }
            ChatEvent.PauseAutoContinue -> {
                val current = mutableState.value
                val fixed = selectedRepository
                val generation = sessionGeneration
                if (current.sessionId != null && (fixed == null || fixed !== activeRepository())) return
                updateState { copy(autoContinue = false) }
                val sid = current.sessionId
                if (sid != null && fixed != null) {
                    runGoalAction(sid, fixed, generation, "Auto-continue could not be paused") {
                        fixed.updateSessionGoal(sid, current.goalText.takeIf { it.isNotBlank() }, autoContinue = false)
                    }
                }
            }
            ChatEvent.OpenSessionMenu -> updateState { copy(sessionMenuOpen = true) }
            ChatEvent.CloseSessionMenu -> updateState { copy(sessionMenuOpen = false) }
            is ChatEvent.RenameSession -> runSessionAction("Session could not be renamed") {
                repository.renameSession(requireSessionId(), event.name)
            }
            ChatEvent.DeleteSession -> runSessionAction("Session could not be deleted") {
                repository.deleteSession(requireSessionId())
            }
            is ChatEvent.LoadArchive -> loadArchive(event.targetId)
            is ChatEvent.SetArchived -> setArchived(event)
            ChatEvent.ArchiveHandled -> updateState { copy(archive = archive.copy(archivedId = null)) }
            is ChatEvent.PrepareListedSessionAction -> {
                val fixed = activeRepository()
                val valid = fixed != null && knownSessionsRepository === fixed && knownSessions.any { it.id == event.sessionId }
                listedSessionActionTarget = if (valid) fixed to event.sessionId else null
                if (!valid) {
                    logListWarn("Prepared session action rejected: sessionId=${event.sessionId} hasRepo=${fixed != null}")
                }
            }
            is ChatEvent.RenameListedSession -> runListedSessionAction("rename", event.sessionId, "Session could not be renamed") { fixed ->
                fixed.renameSession(event.sessionId, event.name)
            }
            is ChatEvent.DeleteListedSession -> runListedSessionAction("delete", event.sessionId, "Session could not be deleted") { fixed ->
                fixed.deleteSession(event.sessionId)
            }
            is ChatEvent.PinListedSession -> runListedSessionAction("pin", event.sessionId, "Session could not be pinned") { fixed ->
                fixed.setSessionPinned(event.sessionId, event.pinned)
            }
            is ChatEvent.PrepareListedProjectAction -> {
                val fixed = activeRepository()
                if (fixed == null) {
                    logListWarn("Prepared project action rejected: projectId=${event.projectId} reason=no_active_repository")
                }
                listedProjectActionTarget = fixed?.let { it to event.projectId }
            }
            is ChatEvent.RenameListedProject -> runListedProjectAction("rename", event.projectId, "Project could not be renamed") { it.updateProject(event.projectId, event.name) }
            is ChatEvent.PinListedProject -> runListedProjectAction("pin", event.projectId, "Project could not be pinned") { it.setProjectPinned(event.projectId, event.pinned) }
            is ChatEvent.DeleteListedProject -> runListedProjectAction("delete", event.projectId, "Project could not be deleted") { it.deleteProject(event.projectId, event.deleteSessions) }
            ChatEvent.CompactSession -> runSessionAction("Session context could not be compacted") {
                val sessionId = requireSessionId()
                repository.compactSession(sessionId)
                refreshSession(sessionId)
            }
            ChatEvent.DropTools -> runSessionAction("Tool results could not be dropped") {
                val sessionId = requireSessionId()
                repository.dropTools(sessionId)
                refreshSession(sessionId)
            }
            ChatEvent.ForkSession -> forkSession()
            is ChatEvent.ForkFromMessage -> forkFromMessage(event.anchorSeq, event.mode)
            is ChatEvent.RegenerateMessage -> regenerateMessage(event.requestId)

            // Composer additions
            ChatEvent.OpenComposerActionSheet -> updateState { copy(composerActionSheetOpen = true) }
            ChatEvent.CloseComposerActionSheet -> updateState { copy(composerActionSheetOpen = false) }
            is ChatEvent.AddAttachment -> updateState { copy(attachments = attachments + event.attachment) }
            is ChatEvent.RemoveAttachment -> updateState { copy(attachments = attachments.filterNot { it.id == event.attachmentId }) }
            ChatEvent.ClearAttachments -> updateState { copy(attachments = emptyList()) }
            is ChatEvent.TogglePlanMode -> setPlanMode(event.enabled)

            // Edit turn
            is ChatEvent.StartEditTurn -> updateState {
                copy(
                    editingTurnId = event.messageId,
                    editingTurnText = event.text,
                    composerText = event.text,
                )
            }
            ChatEvent.CancelEditTurn -> updateState { copy(editingTurnId = null, editingTurnText = null) }
            is ChatEvent.SubmitEditTurn -> resendEditedMessage(event.messageId, event.text, event.attachments)
            is ChatEvent.ResendQueuedMessage -> resendQueuedMessage(event.messageId, event.text, event.attachments)

            // Queued messages & Steer
            is ChatEvent.QueueMessage -> {
                updateState { copy(composerText = event.text) }
                sendMessage()
            }
            is ChatEvent.RemoveQueuedMessage -> removeQueuedMessage(event.messageId)
            is ChatEvent.SteerMessage -> steerQueuedMessage(event.messageId)

            // Decision Question Card
            is ChatEvent.SelectDecisionOption -> selectDecisionOption(event.questionId, event.optionIndex, event.questionIndex)
            is ChatEvent.DecisionWriteInChanged -> updateState {
                val current = activeDecision
                if (current != null && current.id == event.questionId) {
                    if ((current.questionGroups.size > 1 || current.questionGroups.any { it.isMultiSelect }) && event.questionIndex in current.questionGroups.indices) {
                        copy(activeDecision = current.copy(
                            customByQuestion = current.customByQuestion + (event.questionIndex to event.text),
                            selectedByQuestion = if (event.text.isNotEmpty()) current.selectedByQuestion - event.questionIndex else current.selectedByQuestion,
                        ))
                    } else copy(activeDecision = current.copy(
                        writeInText = event.text,
                        selectedIndices = if (!current.isMultiSelect && event.text.isNotEmpty()) emptySet() else current.selectedIndices,
                    ))
                } else this
            }
            is ChatEvent.SubmitDecision -> submitDecision(event.questionId)
            is ChatEvent.SkipDecision -> skipDecision(event.questionId)
            is ChatEvent.SubmitAsyncQuestionReplies -> submitAsyncQuestionReplies(event)
            is ChatEvent.SubmitElicitation -> submitElicitation(event.approvalId, event.action, event.contentJson)

            // Run Sheet & Diff
            ChatEvent.RefreshSessionDeliverables -> {
                val fixed = selectedRepository
                val sessionId = mutableState.value.sessionId
                if (fixed != null && sessionId != null && isCurrentSession(sessionId)) deliverableRefreshRequests.tryEmit(fixed to sessionId)
            }
            ChatEvent.OpenRunSheet -> updateState { copy(runSheetOpen = true) }
            ChatEvent.CloseRunSheet -> updateState { copy(runSheetOpen = false) }
            is ChatEvent.OpenDiffViewer -> updateState { copy(selectedDiffFile = event.file) }
            ChatEvent.CloseDiffViewer -> updateState { copy(selectedDiffFile = null) }
        }
    }

    private fun requireSessionId(): String = mutableState.value.sessionId
        ?: error("Open a session before using session actions")

    private fun loadArchive(targetId: String?) {
        val fixed = activeRepository()
        if (fixed == null || (fixed.runtimeTargetId != null && targetId != fixed.runtimeTargetId)) {
            updateState { copy(archive = ArchiveUiState(targetId = targetId, failed = true)) }
            return
        }
        if (archiveRepository === fixed && mutableState.value.archive.pendingId != null) return
        val revision = ++archiveRevision
        archiveRepository = fixed
        updateState { copy(archive = ArchiveUiState(targetId = targetId, loading = true)) }
        viewModelScope.launch {
            try {
                val rows = fixed.readArchivedSessions()
                if (revision == archiveRevision && fixed === activeRepository()) {
                    updateState { copy(archive = ArchiveUiState(targetId = targetId, sessions = rows)) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (revision == archiveRevision && fixed === activeRepository()) {
                    updateState { copy(archive = ArchiveUiState(targetId = targetId, failed = true)) }
                }
            }
        }
    }

    private fun setArchived(event: ChatEvent.SetArchived) {
        val id = event.sessionId
        val view = mutableState.value.archive
        val fixed = activeRepository()
        val valid = fixed != null && (fixed.runtimeTargetId == null || fixed.runtimeTargetId == event.targetId) &&
            if (event.archived) knownSessionsRepository === fixed && knownSessions.any { it.id == id }
            else archiveRepository === fixed && view.targetId == event.targetId && view.sessions.any { it.id == id }
        listedSessionActionTarget = null
        if (fixed == null || !valid) {
            onEvent(ChatEvent.ReportListActionError("The session or computer changed. Reopen the list and try again."))
            return
        }
        if (view.pendingId != null || mutableState.value.pendingSessionActionId != null) return
        val revision = ++archiveRevision
        archiveRepository = fixed
        executeListedAction(
            kind = "archive", actionName = if (event.archived) "archive" else "restore",
            entityId = id, fallback = "Could not update the session archive",
            mismatchMessage = "The session or computer changed. Reopen the list and try again.",
            isPending = { it.pendingSessionActionId != null },
            resolveTarget = { fixed to null },
            setPending = { pending ->
                if (revision != archiveRevision || activeRepository() !== fixed) this
                else copy(archive = archive.copy(targetId = event.targetId, pendingId = pending, loading = false))
            },
        ) { source ->
            source.setSessionArchived(id, event.archived)
            if (revision == archiveRevision && source === activeRepository()) {
                updateState { copy(archive = archive.copy(
                    sessions = archive.sessions.filterNot { it.id == id },
                    archivedId = if (event.archived) id else null,
                )) }
            }
        }
    }

    private fun runListedSessionAction(actionName: String, sessionId: String, fallback: String, action: suspend (SessionRepository) -> Unit) {
        val captured = listedSessionActionTarget
        listedSessionActionTarget = null
        executeListedAction(
            kind = "session",
            actionName = actionName,
            entityId = sessionId,
            fallback = fallback,
            mismatchMessage = "The session or computer changed; reopen the menu and try again",
            isPending = { it.pendingSessionActionId == sessionId },
            resolveTarget = {
                if (captured == null || captured.second != sessionId || activeRepository() !== captured.first ||
                    knownSessionsRepository !== captured.first || knownSessions.none { it.id == sessionId }) {
                    null to when {
                        captured == null -> "no_prepared_target"
                        captured.second != sessionId -> "session_id_mismatch"
                        activeRepository() !== captured.first -> "repository_changed"
                        else -> "session_catalog_changed"
                    }
                } else {
                    captured.first to null
                }
            },
            setPending = { copy(pendingSessionActionId = it) },
            action = action,
        )
    }

    private fun runListedProjectAction(actionName: String, projectId: String, fallback: String, action: suspend (SessionRepository) -> Unit) {
        val captured = listedProjectActionTarget
        listedProjectActionTarget = null
        executeListedAction(
            kind = "project",
            actionName = actionName,
            entityId = projectId,
            fallback = fallback,
            mismatchMessage = "The project or computer changed; reopen the menu and try again",
            isPending = { it.pendingProjectActionId == projectId },
            resolveTarget = {
                if (captured == null || captured.second != projectId || activeRepository() !== captured.first) {
                    null to when {
                        captured == null -> "no_prepared_target"
                        captured.second != projectId -> "project_id_mismatch"
                        else -> "repository_changed"
                    }
                } else {
                    captured.first to null
                }
            },
            setPending = { copy(pendingProjectActionId = it) },
            action = action,
        )
    }

    private fun executeListedAction(
        kind: String,
        actionName: String,
        entityId: String,
        fallback: String,
        mismatchMessage: String,
        isPending: (ChatUiState) -> Boolean,
        resolveTarget: () -> Pair<SessionRepository?, String?>,
        setPending: ChatUiState.(String?) -> ChatUiState,
        action: suspend (SessionRepository) -> Unit,
    ) {
        if (isPending(mutableState.value)) {
            logListWarn("Rejected duplicate listed $kind action while in progress: action=$actionName entityId=$entityId")
            return
        }
        val (fixed, rejectReason) = resolveTarget()
        if (fixed == null) {
            logListWarn("Rejected listed $kind action: action=$actionName entityId=$entityId reason=${rejectReason ?: "unknown"}")
            showListActionError(IllegalStateException(mismatchMessage), fallback)
            return
        }
        val token = ++listedActionGeneration
        pendingListActionGenerations[kind] = token
        logListInfo("Starting listed $kind action: action=$actionName entityId=$entityId targetId=${fixed.runtimeTargetId ?: "unknown"}")
        updateState { setPending(entityId).copy(listActionError = null) }
        viewModelScope.launch {
            try {
                action(fixed)
                logListInfo("Completed listed $kind action: action=$actionName entityId=$entityId targetId=${fixed.runtimeTargetId ?: "unknown"}")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                val repoError = error as? SessionRepositoryException
                val sameRepo = activeRepository() === fixed
                logListWarn(
                    "Failed listed $kind action: action=$actionName entityId=$entityId " +
                        "exception=${error::class.java.simpleName} " +
                        "status=${repoError?.statusCode ?: -1} code=${repoError?.code ?: "none"} sameRepo=$sameRepo",
                )
                if (sameRepo) showListActionError(error, fallback)
            } finally {
                updateState {
                    if (pendingListActionGenerations[kind] == token) setPending(null) else this
                }
            }
        }
    }

    private fun showListActionError(error: Throwable, fallback: String) {
        if (requiresDeviceReauthentication(error)) {
            updateState {
                copy(
                    connection = AgentConnectionStatus.AuthenticationRequired,
                    listActionError = "Authentication required. Pair this Android device again.",
                )
            }
            return
        }
        val detail = error.message?.takeIf { it.isNotBlank() } ?: fallback
        updateState { copy(listActionError = "$fallback: $detail") }
    }

    private fun logListInfo(message: String) {
        runCatching { Log.i("WorkbenchListActions", message) }
    }

    private fun logListWarn(message: String) {
        runCatching { Log.w("WorkbenchListActions", message) }
    }

    private fun runSessionAction(fallback: String, action: suspend () -> Unit) {
        if (mutableState.value.sessionId == null) return
        updateState { copy(sessionActionInProgress = true, sessionMenuOpen = false, error = null) }
        viewModelScope.launch {
            runCatching { action() }
                .onFailure { showError(it, fallback) }
                .also { updateState { copy(sessionActionInProgress = false) } }
        }
    }

    private fun forkSession() {
        if (mutableState.value.sessionId == null) return
        updateState { copy(sessionActionInProgress = true, sessionMenuOpen = false, error = null) }
        viewModelScope.launch {
            runCatching { repository.forkSession(requireSessionId()) }
                .onSuccess { forked -> selectSession(forked.id) }
                .onFailure { showError(it, "Session could not be forked") }
                .also { updateState { copy(sessionActionInProgress = false) } }
        }
    }

    private fun forkFromMessage(anchorSeq: Long, mode: String) {
        if (mutableState.value.sessionId == null || anchorSeq <= 0) return
        updateState { copy(sessionActionInProgress = true, sessionMenuOpen = false, error = null) }
        viewModelScope.launch {
            runCatching { repository.forkSessionAt(requireSessionId(), anchorSeq, mode) }
                .onSuccess { forked -> selectSession(forked.id) }
                .onFailure { showError(it, "Message could not be forked") }
                .also { updateState { copy(sessionActionInProgress = false) } }
        }
    }

    private fun regenerateMessage(parentRequestId: String) {
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = selectedRepository ?: return
        val generation = sessionGeneration
        if (fixed !== activeRepository() || parentRequestId.isBlank() || current.runStatus == AgentRunStatus.Working) return
        updateState {
            copy(
                submittingDerivedTurn = true,
                derivedTurnNonce = derivedTurnNonce + 1L,
                error = null,
                runStatus = AgentRunStatus.Working,
                authoritativeIdleAtSeq = 0L,
                serverRunActivity = null,
            )
        }
        viewModelScope.launch {
            var submitted = false
            try {
                val key = Triple(fixed, sessionId, "regenerate:$parentRequestId")
                val retained = fixed.reconcileDerivedTurn(sessionId, parentRequestId, edited = false)
                if (retained || unresolvedDerivedTurns.remove(key)) {
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState { copy(error = "The previous request is being checked. Refresh before starting another regeneration.") }
                    }
                    return@launch
                }
                sessionRiskModeUpdateJob?.join()
                fixed.regenerateMessage(sessionId, parentRequestId)
                submitted = true
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) refreshSession(sessionId, generation)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (error.isAmbiguousApprovalSubmission() || isRecoverableConnectionError(error)) {
                    unresolvedDerivedTurns.add(Triple(fixed, sessionId, "regenerate:$parentRequestId"))
                }
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) showError(error, "Message could not be regenerated")
            } finally {
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                    if (submitted) {
                        updateState { copy(submittingDerivedTurn = false) }
                    } else {
                        val status = knownSessions.takeIf { knownSessionsRepository === fixed }
                            ?.firstOrNull { it.id == sessionId }?.status?.toAgentStatus() ?: AgentRunStatus.Idle
                        updateState { copy(submittingDerivedTurn = false, runStatus = status) }
                    }
                }
            }
        }
    }

    private fun resendEditedMessage(
        parentRequestId: String,
        editedText: String,
        replacementAttachments: List<ComposerAttachment> = mutableState.value.attachments,
    ) {
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val editingSourceText = current.editingTurnText
        val repositoryAtStart = selectedRepository ?: return
        if (repositoryAtStart !== activeRepository()) return
        val generation = sessionGeneration
        val prompt = editedText.trim()
        val planRevision = planEditGeneration
        val previousRun = latestTurnScopedRunId(current.timelineItems)
        if (parentRequestId.isBlank() || prompt.isBlank()) return
        if (current.connection != AgentConnectionStatus.Connected) {
            publishError("Connect a computer before editing a message.", clearWhenConnected = true)
            return
        }
        val selection = RuntimeSelection(
            tool = current.runtimeTool,
            providerProfile = current.runtimeProvider,
            model = current.runtimeModel,
            effort = current.selectedEffort,
            serviceTier = current.serviceTier,
            interactionMode = if (current.planMode) "plan" else "agent",
            permissionMode = if (current.planMode && (current.runtimeTool == "claude" || current.runtimeTool == "claude-bidi")) "plan" else null,
        )
        updateState {
            copy(
                composerText = "",
                editingTurnId = null,
                editingTurnText = null,
                attachments = emptyList(),
                submittingDerivedTurn = true,
                derivedTurnNonce = derivedTurnNonce + 1L,
                error = null,
                runStatus = AgentRunStatus.Working,
                authoritativeIdleAtSeq = 0L,
                serverRunActivity = null,
            )
        }
        viewModelScope.launch {
            var attempted = false
            var submitted = false
            try {
                val key = Triple(repositoryAtStart, sessionId, "edit:$parentRequestId")
                val retained = repositoryAtStart.reconcileDerivedTurn(sessionId, parentRequestId, edited = true)
                if (retained || unresolvedDerivedTurns.remove(key)) {
                    if (selectedRepository === repositoryAtStart && isCurrentSession(sessionId, generation)) {
                        updateState {
                            val untouched = composerText.isBlank() && editingTurnId == null && attachments.isEmpty()
                            copy(composerText = if (untouched) prompt else composerText,
                                editingTurnId = if (untouched) parentRequestId else editingTurnId,
                                editingTurnText = if (untouched) editingSourceText else editingTurnText,
                                attachments = if (untouched) replacementAttachments else attachments,
                                error = "The previous edit is being checked. Refresh before submitting it again.")
                        }
                    }
                    return@launch
                }
                val outboundAttachments = replacementAttachments.map { attachment ->
                    OutboundAttachment(
                        contentUri = attachment.localPath.orEmpty(),
                        originalName = attachment.name,
                        mimeType = attachment.mimeType,
                        sizeBytes = attachment.sizeBytes,
                        assetId = attachment.assetId,
                    )
                }
                sessionRiskModeUpdateJob?.join()
                if (selection.effort == null && selection.model != null) repositoryAtStart.updateRuntimeSelection(
                    sessionId, selection.tool, selection.providerProfile, selection.model, null, selection.serviceTier,
                )
                attempted = true
                repositoryAtStart.resendEditedMessage(
                    sessionId = sessionId,
                    parentRequestId = parentRequestId,
                    prompt = prompt,
                    selection = selection,
                    attachments = outboundAttachments,
                )
                submitted = true
                acceptPlanSelection(planRevision, previousRun)
                if (selectedRepository === repositoryAtStart && isCurrentSession(sessionId, generation)) refreshSession(sessionId, generation)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (attempted && (error.isAmbiguousApprovalSubmission() || isRecoverableConnectionError(error))) {
                    unresolvedDerivedTurns.add(Triple(repositoryAtStart, sessionId, "edit:$parentRequestId"))
                }
                if (selectedRepository === repositoryAtStart && isCurrentSession(sessionId, generation)) {
                    updateState {
                        val untouched = composerText.isBlank() && editingTurnId == null && attachments.isEmpty()
                        if (untouched) copy(composerText = prompt, editingTurnId = parentRequestId,
                            editingTurnText = editingSourceText, attachments = replacementAttachments) else this
                    }
                    showError(error, "Edited message could not be resent")
                }
            } finally {
                if (selectedRepository === repositoryAtStart && isCurrentSession(sessionId, generation)) {
                    if (submitted) {
                        updateState { copy(submittingDerivedTurn = false) }
                    } else {
                        val status = knownSessions.firstOrNull { it.id == sessionId }?.status?.toAgentStatus()
                            ?: AgentRunStatus.Idle
                        updateState { copy(submittingDerivedTurn = false, runStatus = status) }
                    }
                }
            }
        }
    }

    private fun sendMessage() {
        val current = mutableState.value
        if (current.runtimeResolving) return
        val rawText = current.composerText.trim()
        if (rawText.isBlank() && current.attachments.isEmpty()) return
        val fixed = activeRepository()
        if (fixed == null || ((current.sessionId != null || newSessionRequested) && selectedRepository !== fixed)) {
            publishError("Connect a computer before sending a message.", clearWhenConnected = true)
            return
        }
        // Keep one in-flight optimistic turn per session. For an active run,
        // the server owns the durable follow-up queue. A follow-up composed
        // before the first POST returns is retained and submitted immediately
        // after acknowledgement, preserving request order and its local echo.
        if (current.pendingTurn != null) {
            if (current.pendingTurn.state == PendingTurnState.Sending) {
                sendAfterPendingTurn = true
            }
            return
        }
        if (current.connection != AgentConnectionStatus.Connected || fixed.connectionState.value != RuntimeConnectionState.Connected) {
            publishError("Connect a computer before sending a message.", clearWhenConnected = true)
            return
        }
        rememberCurrentRuntime()

        val isPendingGoal = current.goalMode && current.goalText.isBlank()
        val effectiveGoalText = if (isPendingGoal) rawText else current.goalText
        val nextAutoContinue = if (isPendingGoal) true else current.autoContinue

        val textToSend = rawText.ifBlank { "(attachment)" }
        val selection = RuntimeSelection(
            tool = current.runtimeTool,
            providerProfile = current.runtimeProvider,
            model = current.runtimeModel,
            effort = current.selectedEffort,
            serviceTier = current.serviceTier,
            interactionMode = if (current.planMode) "plan" else "agent",
            permissionMode = if (current.planMode && (current.runtimeTool == "claude" || current.runtimeTool == "claude-bidi")) "plan" else null,
        )
        val pendingTurn = PendingTurnUiState(
            requestId = newRequestId(),
            text = textToSend,
            attachments = current.attachments,
            harnessCapabilityIds = current.selectedHarnessCapabilities.map { it.id },
            selection = selection,
            agentId = current.selectedAgentId,
            goalToPersist = effectiveGoalText.takeIf { isPendingGoal && it.isNotBlank() },
            riskMode = normalizeSelectableRiskMode(current.sessionRiskMode),
        )
        if (current.sessionId != null) sessionPendingTurns[fixed to current.sessionId] = pendingTurn
        else {
            selectedRepository = fixed
            newSessionRequested = true
        }
        selectedRepository?.let { fixed -> current.sessionId?.let { sessionDrafts.remove(fixed to it) } }
        updateState {
            copy(
                composerText = "",
                attachments = emptyList(),
                selectedHarnessCapabilities = emptyList(),
                editingTurnId = null,
                editingTurnText = null,
                isLoading = true,
                error = null,
                clearErrorWhenConnected = false,
                runStatus = AgentRunStatus.Working,
                authoritativeIdleAtSeq = 0L,
                goalText = effectiveGoalText,
                autoContinue = nextAutoContinue,
                pendingTurn = pendingTurn,
            )
        }
        deliverPendingTurn(
            pendingTurn = pendingTurn,
            initialSessionId = current.sessionId,
            initialProjectId = newSessionProjectId,
        )
    }

    private fun retryPendingTurn() {
        val pendingTurn = mutableState.value.pendingTurn ?: return
        if (pendingTurn.state != PendingTurnState.Failed) return
        val fixed = activeRepository() ?: return
        if (selectedRepository !== fixed) return
        val sessionId = mutableState.value.sessionId
        if (sessionId != null && sessionPendingTurns[fixed to sessionId]?.requestId != pendingTurn.requestId) return
        val sending = pendingTurn.copy(state = PendingTurnState.Sending, error = null, errorRecoverable = false, attachmentUploadProgress = null)
        if (sessionId != null) sessionPendingTurns[fixed to sessionId] = sending
        updateState { copy(pendingTurn = sending, error = null, clearErrorWhenConnected = false, authoritativeIdleAtSeq = 0L, isLoading = true) }
        deliverPendingTurn(
            pendingTurn = sending,
            initialSessionId = sessionId,
            initialProjectId = newSessionProjectId,
        )
    }

    private fun deliverPendingTurn(
        pendingTurn: PendingTurnUiState,
        initialSessionId: String?,
        initialProjectId: String?,
    ) {
        val fixed = activeRepository() ?: return
        // Resolve once before launching, and use this computer for every stage.
        // The UI proxy is allowed to change while a goal/upload/POST is awaiting.
        if (initialSessionId != null && fixed !== selectedRepository) return
        val initialGeneration = sessionGeneration
        var planRevision = planEditGeneration
        val previousRun = latestTurnScopedRunId(mutableState.value.timelineItems)
        viewModelScope.launch {
            var sessionId = initialSessionId
            var generation = initialGeneration
            try {
                if (sessionId != null) {
                    sessionRiskModeUpdateJob?.join()
                }
                val resolvedSessionId = sessionId
                    ?: fixed.createSessionInProject(initialProjectId, name = "", tool = pendingTurn.selection.tool,
                        interactionMode = pendingTurn.selection.interactionMode).id.also {
                        uncommittedNewSessions[fixed to it] = pendingTurn.requestId
                        sessionPendingTurns[fixed to it] = pendingTurn
                        // Reserving an id for upload does not publish a conversation.
                        if (selectedRepository === fixed) updateState { this }
                        val initialRiskMode = normalizeSelectableRiskMode(pendingTurn.riskMode)
                        val persistedRiskMode = if (initialRiskMode != null) {
                            // A failed permission update must never send the first turn under
                            // a different server default. This provisional session has no messages.
                            try {
                                fixed.updateSessionRiskMode(it, initialRiskMode) ?: initialRiskMode
                            } catch (error: Exception) {
                                scheduleProvisionalSessionCleanup(fixed, it)
                                throw error
                            }
                        } else {
                            null
                        }
                        if (activeRepository() === fixed && sessionGeneration == initialGeneration) {
                            val followUpRequested = sendAfterPendingTurn
                            val nextPlan = mutableState.value.planMode.takeIf { planRevision != planEditGeneration }
                            selectSession(it)
                            sendAfterPendingTurn = followUpRequested
                            generation = sessionGeneration
                            planRevision = planEditGeneration
                            if (nextPlan != null) setPlanMode(nextPlan)
                            if (persistedRiskMode != null) {
                                updateState { copy(sessionRiskMode = persistedRiskMode) }
                            }
                        }
                    }
                sessionId = resolvedSessionId
                if (!pendingTurn.agentId.isNullOrBlank()
                    && knownSessionsRepository === fixed
                    && knownSessions.firstOrNull { it.id == resolvedSessionId }?.latestSeq == 0L
                ) {
                    runCatching { fixed.bindAgent(resolvedSessionId, pendingTurn.agentId) }
                        .onFailure { error ->
                            if ((error as? SessionRepositoryException)?.statusCode != 409) throw error
                        }
                }
                // Persisting a picker choice normally only updates the session
                // default and must not delay the message POST. A newly selected
                // model without effort levels is different: the API treats a
                // missing effort as inheritance, so clear the old session value
                // before sending to avoid applying it to this run.
                suspend fun persistRuntimeSelection() {
                    sessionPreferenceMutex.withLock {
                        fixed.updateRuntimeSelection(
                            resolvedSessionId,
                            pendingTurn.selection.tool,
                            pendingTurn.selection.providerProfile,
                            pendingTurn.selection.model,
                            pendingTurn.selection.effort,
                            pendingTurn.selection.serviceTier,
                        )
                    }
                    fixed.runtimeTargetId?.let { id -> runCatching { writeRuntimeCache(id, resolvedSessionId, pendingTurn.selection) } }
                }
                if (pendingTurn.selection.effort == null && pendingTurn.selection.model != null) {
                    persistRuntimeSelection()
                } else if (pendingTurn.selection.effort != null || pendingTurn.selection.model != null) launch {
                    runCatching {
                        persistRuntimeSelection()
                    }
                }
                if (pendingTurn.goalToPersist != null) {
                    runCatching {
                        fixed.updateSessionGoal(resolvedSessionId, pendingTurn.goalToPersist, autoContinue = true)
                    }
                }
                val outboundAttachments = pendingTurn.attachments.map { attachment ->
                    OutboundAttachment(
                        contentUri = attachment.localPath.orEmpty(),
                        originalName = attachment.name,
                        mimeType = attachment.mimeType,
                        sizeBytes = attachment.sizeBytes,
                        assetId = attachment.assetId,
                    )
                }
                fixed.sendMessage(
                    sessionId = resolvedSessionId,
                    text = pendingTurn.text,
                    selection = pendingTurn.selection,
                    requestId = pendingTurn.requestId,
                    agentId = pendingTurn.agentId,
                    attachments = outboundAttachments,
                    harnessCapabilityIds = pendingTurn.harnessCapabilityIds,
                )
                if (uncommittedNewSessions.remove(fixed to resolvedSessionId, pendingTurn.requestId) &&
                    selectedRepository === fixed
                ) updateState { this }
                discardedInitialTurnRequests.remove(pendingTurn.requestId)
                // Once the POST succeeds, this one-shot guard has completed
                // its job. Keeping it through an active run hides Stop and
                // rejects every subsequent follow-up, even though the server
                // has already accepted the message. Timeline observation
                // reconciles the durable local echo by request id.
                val acceptedRequestId = pendingTurn.requestId
                val key = fixed to resolvedSessionId
                val queuedIds = knownSessions.takeIf { knownSessionsRepository === fixed }
                    ?.firstOrNull { it.id == resolvedSessionId }?.queuedMessages?.map { it.requestId }.orEmpty()
                if (acceptedRequestId !in sessionObservedRequests[key].orEmpty()) {
                    sessionAcceptedTurns[key] = (sessionAcceptedTurns[key].orEmpty() + pendingTurn.copy(state = PendingTurnState.Accepted, error = null))
                        .distinctBy { it.requestId }
                }
                if (sessionPendingTurns[key]?.requestId == acceptedRequestId) {
                    sessionPendingTurns.remove(fixed to resolvedSessionId)
                    pendingTurnChange.tryEmit(Triple(fixed, resolvedSessionId, acceptedRequestId))
                }
                if (isCurrentSession(resolvedSessionId, generation) && selectedRepository === fixed) {
                    acceptPlanSelection(planRevision, previousRun)
                    updateState {
                        val clearedError = if (clearErrorWhenConnected || error?.startsWith("Message could not be sent:") == true) null else error
                        if (this.pendingTurn?.requestId == acceptedRequestId) {
                            copy(
                                pendingTurn = null,
                                acceptedTurns = sessionAcceptedTurns[key].orEmpty().filterNot { it.requestId in queuedIds },
                                historyLoading = false,
                                error = clearedError,
                                clearErrorWhenConnected = if (clearedError == null) false else clearErrorWhenConnected,
                            )
                        } else if (clearedError != error) {
                            copy(error = clearedError, clearErrorWhenConnected = false)
                        } else {
                            this
                        }
                    }
                }
                if (isCurrentSession(resolvedSessionId, generation) && selectedRepository === fixed && sendAfterPendingTurn) {
                    sendAfterPendingTurn = false
                    onEvent(ChatEvent.SendMessage)
                }
                // The repository already refreshes session metadata after the
                // POST. Timeline reconciliation runs off the socket; this
                // background pull only covers endpoint-less foreground use.
                launch { runCatching { fixed.refreshTimeline(resolvedSessionId) } }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                val recoverable = isRecoverableConnectionError(error) ||
                    fixed.connectionState.value != RuntimeConnectionState.Connected
                val failed = pendingTurn.copy(
                    state = PendingTurnState.Failed,
                    error = error.message?.takeIf { it.isNotBlank() } ?: "Message could not be sent",
                    errorRecoverable = recoverable,
                )
                val failedSessionId = sessionId
                if (discardedInitialTurnRequests.remove(pendingTurn.requestId)) {
                    if (failedSessionId != null &&
                        uncommittedNewSessions[fixed to failedSessionId] == pendingTurn.requestId
                    ) {
                        scheduleProvisionalSessionCleanup(fixed, failedSessionId)
                    }
                    return@launch
                }
                if (failedSessionId != null) {
                    if (sessionPendingTurns[fixed to failedSessionId]?.requestId != pendingTurn.requestId) return@launch
                    sessionPendingTurns[fixed to failedSessionId] = failed
                    pendingTurnChange.tryEmit(Triple(fixed, failedSessionId, pendingTurn.requestId))
                }
                if (activeRepository() !== fixed || selectedRepository !== fixed ||
                    (failedSessionId != null && !isCurrentSession(failedSessionId, generation)) ||
                    (failedSessionId == null && (sessionGeneration != generation || mutableState.value.sessionId != null)) ||
                    mutableState.value.pendingTurn?.requestId != pendingTurn.requestId) return@launch
                sendAfterPendingTurn = false
                updateState(preserveClearErrorWhenConnected = true) {
                    copy(
                        pendingTurn = failed,
                        error = "Message could not be sent: ${failed.error}",
                        clearErrorWhenConnected = recoverable,
                    )
                }
            } finally {
                if (activeRepository() === fixed && selectedRepository === fixed &&
                    (sessionId != null && isCurrentSession(sessionId, generation) ||
                        sessionId == null && mutableState.value.sessionId == null && sessionGeneration == generation)) {
                    val currentStatus = knownSessions.firstOrNull { it.id == sessionId }?.status?.toAgentStatus() ?: AgentRunStatus.Idle
                    updateState { copy(isLoading = this.pendingTurn?.state == PendingTurnState.Sending,
                        runStatus = if (this.pendingTurn?.state == PendingTurnState.Failed) currentStatus else runStatus) }
                }
            }
        }
    }

    private fun steerQueuedMessage(messageId: String) {
        val current = mutableState.value
        val target = current.queuedMessages.firstOrNull { it.id == messageId } ?: return
        val sessionId = current.sessionId ?: return

        viewModelScope.launch {
            try {
                repository.steerQueuedFollowUp(sessionId, target.id)
                refreshSession(sessionId)
            } catch (error: Throwable) {
                showError(error, "Queued follow-up could not be steered")
            }
        }
    }

    private fun forgetAcceptedQueuedMessage(fixed: SessionRepository, sessionId: String, requestId: String, generation: Long? = null) {
        val key = fixed to sessionId
        sessionAcceptedTurns[key] = sessionAcceptedTurns[key].orEmpty().filterNot { it.requestId == requestId }
        if (selectedRepository === fixed && (generation == null && mutableState.value.sessionId == sessionId ||
                generation != null && isCurrentSession(sessionId, generation))) updateState {
            copy(acceptedTurns = acceptedTurns.filterNot { it.requestId == requestId })
        }
    }

    private fun removeQueuedMessage(messageId: String) {
        val sessionId = mutableState.value.sessionId ?: return
        val fixed = activeRepository() ?: return
        if (selectedRepository !== fixed || messageId.isBlank()) return
        val generation = sessionGeneration
        viewModelScope.launch {
            try {
                fixed.updateQueuedFollowUp(
                    sessionId = sessionId,
                    action = com.andysagent.ragent.core.domain.QueuedFollowUpAction.Delete,
                    requestId = messageId,
                )
                forgetAcceptedQueuedMessage(fixed, sessionId, messageId, generation)
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) refreshSession(sessionId, generation)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) showError(error, "Queued follow-up could not be removed")
            }
        }
    }

    /**
     * The current server contract has no edit-in-place mutation for queued
     * follow-ups. Keep the durable item untouched while the composer is open;
     * after Send, remove it and submit the edited draft through the normal
     * message path. Cancelling the editor therefore cannot lose the queue item.
     */
    private fun resendQueuedMessage(
        messageId: String,
        editedText: String,
        replacementAttachments: List<ComposerAttachment>,
    ) {
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = activeRepository() ?: return
        if (messageId.isBlank() || (editedText.trim().isBlank() && replacementAttachments.isEmpty())) return
        if (current.queuedMessages.none { it.id == messageId }) return
        if (current.connection != AgentConnectionStatus.Connected) {
            publishError("Connect a computer before resending a queued message.", clearWhenConnected = true)
            return
        }

        updateState {
            copy(
                composerText = editedText,
                attachments = replacementAttachments,
                editingTurnId = null,
                editingTurnText = null,
                error = null,
            )
        }
        viewModelScope.launch {
            try {
                fixed.updateQueuedFollowUp(
                    sessionId = sessionId,
                    action = com.andysagent.ragent.core.domain.QueuedFollowUpAction.Delete,
                    requestId = messageId,
                )
                forgetAcceptedQueuedMessage(fixed, sessionId, messageId)
                if (mutableState.value.sessionId != sessionId || activeRepository() !== fixed) return@launch
                // sendMessage owns optimistic state, attachment publishing and
                // the server queue projection for active and idle runs alike.
                sendMessage()
            } catch (error: Throwable) {
                showError(error, "Queued message could not be replaced")
            }
        }
    }

    private fun selectDecisionOption(questionId: String, optionIndex: Int, questionIndex: Int = 0) {
        val current = mutableState.value.activeDecision ?: return
        if (current.id != questionId || current.isSubmitted || current.isSubmitting) return

        if (current.questionGroups.size > 1 || current.questionGroups.any { it.isMultiSelect }) {
            if (questionIndex !in current.questionGroups.indices || optionIndex !in current.questionGroups[questionIndex].options.indices) return
            if (current.questionGroups[questionIndex].isMultiSelect) {
                val selected = current.multiSelectedByQuestion[questionIndex].orEmpty()
                val next = if (optionIndex in selected) selected - optionIndex else selected + optionIndex
                updateState { copy(activeDecision = current.copy(multiSelectedByQuestion = current.multiSelectedByQuestion + (questionIndex to next))) }
                return
            }
            updateState { copy(activeDecision = current.copy(
                selectedByQuestion = current.selectedByQuestion + (questionIndex to optionIndex),
                customByQuestion = current.customByQuestion - questionIndex,
            )) }
            return
        }

        val newIndices = if (current.isMultiSelect) {
            if (current.selectedIndices.contains(optionIndex)) {
                current.selectedIndices - optionIndex
            } else {
                current.selectedIndices + optionIndex
            }
        } else {
            setOf(optionIndex)
        }
        updateState {
            copy(
                activeDecision = current.copy(
                    selectedIndices = newIndices,
                    writeInText = if (!current.isMultiSelect) "" else current.writeInText,
                ),
            )
        }
    }

    private fun submitDecision(questionId: String) {
        val currentDecision = mutableState.value.activeDecision ?: return
        if (currentDecision.id != questionId || currentDecision.isSubmitted || currentDecision.isSubmitting) return
        val sessionId = mutableState.value.sessionId ?: return
        val fixed = selectedRepository ?: return
        if (fixed !== activeRepository() || currentDecision.approvalId in uncertainApprovals[fixed to sessionId].orEmpty()) return
        val generation = sessionGeneration

        if (currentDecision.questionGroups.size > 1 || currentDecision.questionGroups.any { it.isMultiSelect }) {
            val choices = currentDecision.questionGroups.indices.map { currentDecision.selectedByQuestion[it] ?: -1 }
            val selections = currentDecision.questionGroups.indices.map { index ->
                if (currentDecision.questionGroups[index].isMultiSelect) currentDecision.multiSelectedByQuestion[index].orEmpty().sorted()
                else currentDecision.selectedByQuestion[index]?.let { listOf(it) }.orEmpty()
            }
            val answers = currentDecision.questionGroups.indices.map { currentDecision.customByQuestion[it].orEmpty().trim() }
            if (selections.indices.any { selections[it].isEmpty() && answers[it].isBlank() }) return
            updateState { copy(activeDecision = currentDecision.copy(isSubmitting = true, submissionError = null)) }
            viewModelScope.launch {
                val coordinator = ApprovalResolutionCoordinator(fixed)
                val outcome = if (currentDecision.questionGroups.any { it.isMultiSelect })
                    coordinator.resolveMultiChoiceQuestions(sessionId, currentDecision.approvalId, selections, answers)
                else coordinator.resolveQuestionsApproval(sessionId, currentDecision.approvalId, choices, customAnswers = answers)
                if (outcome is ApprovalResolutionCoordinator.Outcome.Failed && outcome.outcomeUnknown) {
                    uncertainApprovals.getOrPut(fixed to sessionId) { mutableSetOf() }.add(currentDecision.approvalId)
                }
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation) || mutableState.value.activeDecision?.id != questionId) return@launch
                when (outcome) {
                    ApprovalResolutionCoordinator.Outcome.Submitted -> {
                        updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false, isSubmitted = true)) }
                        launch { refreshSession(sessionId, generation) }
                    }
                    ApprovalResolutionCoordinator.Outcome.Stale -> {
                        updateState {
                            copy(
                                activeDecision = activeDecision?.takeUnless { it.id == questionId },
                                approval = approval?.takeUnless { it.id == questionId },
                                resolvingApprovalId = resolvingApprovalId?.takeUnless { it == questionId },
                                error = null,
                            )
                        }
                    }
                    is ApprovalResolutionCoordinator.Outcome.Failed -> {
                        if (outcome.outcomeUnknown) {
                            updateState { copy(approvalOutcomeUnknownId = currentDecision.approvalId, error = null) }
                            launch { refreshSession(sessionId, generation) }
                        } else {
                            updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false, submissionError = outcome.message)) }
                        }
                    }
                    else -> {
                        val message = when (outcome) {
                            ApprovalResolutionCoordinator.Outcome.Stale -> "This request is no longer pending."
                            else -> "This request requires additional verification."
                        }
                        updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false, submissionError = message)) }
                    }
                }
            }
            return
        }

        if (currentDecision.selectedIndices.size > 1) {
            updateState { copy(activeDecision = currentDecision.copy(submissionError = "This question requires a supported multiple-choice response.")) }
            return
        }
        // Runtime approvals expect one positional option index per question,
        // not the option label or value shown in the interface.
        val selectedChoices = currentDecision.selectedIndices.singleOrNull()?.let { listOf(it.toString()) }.orEmpty()
        val customAnswer = currentDecision.writeInText.trim().takeIf { it.isNotBlank() }
        if (selectedChoices.isEmpty() && customAnswer == null) return

        updateState {
            copy(
                activeDecision = currentDecision.copy(isSubmitting = true, submissionError = null),
                error = null,
            )
        }
        viewModelScope.launch {
            try {
                val requestId = newRequestId()
                val runId = currentDecision.runId
                if (runId != null) {
                    fixed.resolveRuntimeApproval(
                        runId = runId,
                        approvalId = currentDecision.approvalId,
                        decision = "approve",
                        choices = selectedChoices,
                        customAnswer = customAnswer,
                        requestId = requestId,
                    )
                } else {
                    fixed.decideConfirmation(
                        sessionId = sessionId,
                        confirmationId = currentDecision.approvalId,
                        decision = "approve",
                        requestId = requestId,
                    )
                }
                try {
                    fixed.retireStaleApproval(sessionId, currentDecision.approvalId)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Throwable) {
                    // The server already accepted the answer; cache cleanup is best-effort.
                }
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation) || mutableState.value.activeDecision?.id != questionId) return@launch
                updateState {
                    copy(activeDecision = currentDecision.copy(isSubmitting = false, isSubmitted = true))
                }
                launch { refreshSession(sessionId, generation) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (error.isTerminalApprovalFailure()) {
                    try { fixed.retireStaleApproval(sessionId, currentDecision.approvalId) }
                    catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Throwable) {}
                    if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
                    updateState {
                        copy(
                            activeDecision = activeDecision?.takeUnless { it.id == questionId },
                            approval = approval?.takeUnless { it.id == questionId },
                            resolvingApprovalId = resolvingApprovalId?.takeUnless { it == questionId },
                            error = null,
                        )
                    }
                    launch { refreshSession(sessionId, generation) }
                    return@launch
                }
                if (error.isAmbiguousApprovalSubmission() || isRecoverableConnectionError(error)) {
                    uncertainApprovals.getOrPut(fixed to sessionId) { mutableSetOf() }.add(currentDecision.approvalId)
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState { copy(approvalOutcomeUnknownId = currentDecision.approvalId, error = null) }
                        launch { refreshSession(sessionId, generation) }
                    }
                    return@launch
                }
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation) || mutableState.value.activeDecision?.id != questionId) return@launch
                updateState {
                    copy(
                        activeDecision = currentDecision.copy(
                            isSubmitting = false,
                            submissionError = error.message ?: "Decision could not be submitted",
                        ),
                    )
                }
                showError(error, "Decision answer could not be sent")
            }
        }
    }

    private fun skipDecision(questionId: String) {
        val currentDecision = mutableState.value.activeDecision ?: return
        if (currentDecision.id != questionId || currentDecision.isSubmitted || currentDecision.isSubmitting || currentDecision.isBlocking) return
        val sessionId = mutableState.value.sessionId ?: return
        val fixed = selectedRepository ?: return
        if (fixed !== activeRepository() || currentDecision.approvalId in uncertainApprovals[fixed to sessionId].orEmpty()) return
        val generation = sessionGeneration

        updateState { copy(activeDecision = currentDecision.copy(isSubmitting = true, submissionError = null), error = null) }
        viewModelScope.launch {
            val outcome = ApprovalResolutionCoordinator(fixed).skipNonBlockingQuestion(sessionId, currentDecision.approvalId)
            if (outcome is ApprovalResolutionCoordinator.Outcome.Failed && outcome.outcomeUnknown) {
                uncertainApprovals.getOrPut(fixed to sessionId) { mutableSetOf() }.add(currentDecision.approvalId)
            }
            if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation) || mutableState.value.activeDecision?.id != questionId) return@launch
            when (outcome) {
                ApprovalResolutionCoordinator.Outcome.Submitted -> {
                    updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false, isSubmitted = true)) }
                    launch { refreshSession(sessionId, generation) }
                }
                ApprovalResolutionCoordinator.Outcome.Stale -> updateState {
                    copy(
                        activeDecision = activeDecision?.takeUnless { it.id == questionId },
                        approval = approval?.takeUnless { it.id == questionId },
                        resolvingApprovalId = resolvingApprovalId?.takeUnless { it == questionId },
                        error = null,
                    )
                }
                is ApprovalResolutionCoordinator.Outcome.Failed -> {
                    if (outcome.outcomeUnknown) {
                        updateState { copy(approvalOutcomeUnknownId = currentDecision.approvalId, error = null) }
                        launch { refreshSession(sessionId, generation) }
                    } else {
                        updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false, submissionError = outcome.message)) }
                    }
                }
                else -> updateState { copy(activeDecision = currentDecision.copy(isSubmitting = false)) }
            }
        }
    }

    private fun submitElicitation(approvalId: String, action: String, contentJson: String?) {
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = selectedRepository ?: return
        if (fixed !== activeRepository() || approvalId in uncertainApprovals[fixed to sessionId].orEmpty()) return
        if (current.approval?.id != approvalId || current.resolvingApprovalId != null) return
        val generation = sessionGeneration

        updateState { copy(resolvingApprovalId = approvalId, error = null) }
        viewModelScope.launch {
            val outcome = ApprovalResolutionCoordinator(fixed).resolveElicitation(sessionId, approvalId, action, contentJson)
            if (outcome is ApprovalResolutionCoordinator.Outcome.Failed && outcome.outcomeUnknown) {
                uncertainApprovals.getOrPut(fixed to sessionId) { mutableSetOf() }.add(approvalId)
            }
            if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
            when (outcome) {
                ApprovalResolutionCoordinator.Outcome.Submitted,
                ApprovalResolutionCoordinator.Outcome.Stale,
                -> {
                    updateState {
                        copy(
                            approval = approval?.takeUnless { it.id == approvalId },
                            resolvingApprovalId = resolvingApprovalId?.takeUnless { it == approvalId },
                        )
                    }
                    launch { refreshSession(sessionId, generation) }
                }
                is ApprovalResolutionCoordinator.Outcome.Failed -> {
                    if (outcome.outcomeUnknown) {
                        updateState { copy(resolvingApprovalId = null, approvalOutcomeUnknownId = approvalId, error = null) }
                        launch { refreshSession(sessionId, generation) }
                    } else {
                        updateState { copy(resolvingApprovalId = null, error = outcome.message) }
                    }
                }
                else -> updateState { copy(resolvingApprovalId = null) }
            }
        }
    }

    private fun submitAsyncQuestionReplies(event: ChatEvent.SubmitAsyncQuestionReplies) {
        val (replies, trailingText, followupId) = event
        // A Codex notification has no question item. Its local card id only tracks
        // submission state, and the provider receives the user's plain text.
        if (replies.isEmpty() && (followupId.isNullOrBlank() || trailingText.isBlank())) return
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = selectedRepository ?: return
        if (fixed !== activeRepository()) return
        val generation = sessionGeneration
        val answers = replies.associate { it.questionItemId to it.answer }.toMutableMap()
        if (followupId != null) answers[followupId] = ""
        val ids = answers.keys
        if (ids.any { it in current.submittingAsyncQuestionIds || it in current.optimisticallyAnsweredAsyncQuestions }) return
        // Reuse the outbox identity when a transport failure left acceptance uncertain.
        val requestId = asyncReplyRetries[event] ?: newRequestId()
        val planRevision = planEditGeneration
        val previousRun = latestTurnScopedRunId(current.timelineItems)

        val selection = RuntimeSelection(
            tool = current.runtimeTool,
            providerProfile = current.runtimeProvider,
            model = current.runtimeModel,
            effort = current.selectedEffort,
            serviceTier = current.serviceTier,
            interactionMode = if (current.planMode) "plan" else "agent",
        )
        updateState { copy(submittingAsyncQuestionIds = submittingAsyncQuestionIds + ids, error = null) }
        viewModelScope.launch {
            try {
                fixed.sendAsyncQuestionReplies(
                    sessionId = sessionId,
                    replies = replies,
                    trailingText = trailingText,
                    selection = selection,
                    steerIfRunning = true,
                    requestId = requestId,
                )
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
                acceptPlanSelection(planRevision, previousRun)
                asyncReplyRetries.keys.removeAll { retry ->
                    (retry.followupId != null && retry.followupId in ids) || retry.replies.any { it.questionItemId in ids }
                }
                updateState {
                    copy(
                        submittingAsyncQuestionIds = submittingAsyncQuestionIds - ids,
                        optimisticallyAnsweredAsyncQuestions = optimisticallyAnsweredAsyncQuestions + answers,
                    )
                }
                launch { refreshSession(sessionId, generation) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
                asyncReplyRetries[event] = requestId
                updateState { copy(submittingAsyncQuestionIds = submittingAsyncQuestionIds - ids) }
                showError(error, "Async reply could not be sent")
            }
        }
    }

    /** Bind the newly created project only if the same unsent draft is still active. */
    fun projectSelectionForDraft(): ((String) -> Unit)? {
        if (!newSessionRequested || mutableState.value.pendingTurn != null || mutableState.value.sessionId != null) return null
        val generation = sessionGeneration
        val owner = selectedRepository ?: return null
        return { id ->
            if (sessionGeneration == generation && selectedRepository === owner) {
                onEvent(ChatEvent.ChooseDraftProject(id))
            }
        }
    }

    private fun createSession(projectId: String?) {
        val fixed = activeRepository() ?: return
        val restoreComputerRuntime = mutableState.value.run {
            sessionId != null && (runtimeModel != null || runtimeProvider != null || runtimeCatalog.tools.isNotEmpty())
        }
        saveSelectedDraft()
        selectedSessionJob?.cancel()
        selectedSessionJob = null
        sessionGeneration++
        resetPlanSelection()
        asyncReplyRetries.clear()
        selectedRepository = fixed
        newSessionRequested = true
        newSessionProjectId = projectId?.takeIf { it.isNotBlank() }
        sendAfterPendingTurn = false
        updateState {
            copy(
                sessionId = null,
                sessionRiskMode = null,
                workbenchExecutionPolicyLocked = false,
                selectedAgentId = null,
                goalMode = false,
                goalDialogOpen = false,
                autoContinue = false,
                planMode = false,
                pendingTurn = null,
                acceptedTurns = emptyList(),
                composerText = "",
                goalText = "",
                sessionTitle = "New session",
                runStatus = AgentRunStatus.Idle,
                timelineItems = emptyList(),
                historyLoading = false,
                timelineSessionId = null,
                messageCount = 0,
                unseenCount = 0,
                loadingOlder = false,
                hasOlder = false,
                approval = null,
                resolvingApprovalId = null,
                approvalOutcomeUnknownId = null,
                approvalRechecking = false,
                error = null,
                isLoading = false,
                queuedMessages = emptyList(),
                activeDecision = null,
                submittingAsyncQuestionIds = emptySet(),
                optimisticallyAnsweredAsyncQuestions = emptyMap(),
                attachments = emptyList(),
                editingTurnId = null,
                editingTurnText = null,
                runSheetOpen = false,
                selectedDiffFile = null,
                stepTraces = emptyList(),
                changedFiles = emptyList(),
                sessionDeliverables = emptyList(),
                runMetrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 0L,
            )
        }
        // A previously opened session can have its own provider and model.
        // A blank draft belongs to the computer's defaults, never that session.
        if (restoreComputerRuntime) {
            runtimeModelLoadJob?.cancel()
            runtimePickerSnapshot = null
            val editGeneration = ++runtimeEditGeneration
            val generation = sessionGeneration
            updateState { copy(runtimeTool = "", runtimeProvider = null, runtimeModel = null,
                selectedEffort = null, serviceTier = "standard", runtimeSelectionDisplay = null,
                runtimePickerOpen = false, runtimeModelsLoading = false, runtimeModelsError = null,
                runtimeResolving = true) }
            showCachedRuntime(fixed, null, generation, editGeneration)
            viewModelScope.launch {
                if (generation == sessionGeneration && runtimeEditGeneration == editGeneration)
                    loadAndResolveRuntimeWithRetry(fixed, expectedGeneration = generation, expectedEditGeneration = editGeneration)
            }
        }
    }

    private fun discardUnsentNewSession() {
        val current = mutableState.value
        val fixed = selectedRepository
        val sessionId = current.sessionId
        if (sessionId != null && fixed != null) {
            val key = fixed to sessionId
            val initialRequestId = uncommittedNewSessions[key]
            if (initialRequestId != null && current.pendingTurn?.requestId == initialRequestId) {
                if (current.pendingTurn.state == PendingTurnState.Sending) {
                    discardedInitialTurnRequests += initialRequestId
                } else {
                    scheduleProvisionalSessionCleanup(fixed, sessionId)
                }
                clearNewSessionDraft()
            }
            return
        }
        if (!newSessionRequested) return
        current.pendingTurn?.takeIf { it.state == PendingTurnState.Sending }?.let {
            discardedInitialTurnRequests += it.requestId
        }
        clearNewSessionDraft()
    }

    private fun scheduleProvisionalSessionCleanup(fixed: SessionRepository, sessionId: String) {
        val key = fixed to sessionId
        uncommittedNewSessions.remove(key)
        sessionPendingTurns.remove(key)
        if (provisionalCleanupJobs[key]?.isActive == true) return
        provisionalCleanupJobs[key] = viewModelScope.launch {
            try {
                while (true) {
                    try {
                        if (fixed.connectionState.value != RuntimeConnectionState.Connected) {
                            fixed.connectionState.first { it == RuntimeConnectionState.Connected }
                        }
                        fixed.deleteSession(sessionId)
                        return@launch
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Throwable) {
                        if ((error as? SessionRepositoryException)?.statusCode == 404) return@launch
                        delay(2_000)
                    }
                }
            } finally {
                provisionalCleanupJobs.remove(key)
            }
        }
    }

    private fun clearNewSessionDraft() {
        newSessionRequested = false
        newSessionProjectId = null
        sendAfterPendingTurn = false
        selectedSessionJob?.cancel()
        selectedSessionJob = null
        sessionGeneration++
        resetPlanSelection()
        asyncReplyRetries.clear()
        updateState {
            copy(
                sessionId = null,
                sessionRiskMode = null,
                workbenchExecutionPolicyLocked = false,
                selectedAgentId = null,
                goalMode = false,
                goalDialogOpen = false,
                autoContinue = false,
                planMode = false,
                pendingTurn = null,
                acceptedTurns = emptyList(),
                composerText = "",
                goalText = "",
                sessionTitle = "New session",
                runStatus = AgentRunStatus.Idle,
                timelineItems = emptyList(),
                historyLoading = false,
                timelineSessionId = null,
                messageCount = 0,
                unseenCount = 0,
                loadingOlder = false,
                hasOlder = false,
                approval = null,
                resolvingApprovalId = null,
                approvalOutcomeUnknownId = null,
                approvalRechecking = false,
                error = null,
                isLoading = false,
                queuedMessages = emptyList(),
                activeDecision = null,
                submittingAsyncQuestionIds = emptySet(),
                optimisticallyAnsweredAsyncQuestions = emptyMap(),
                attachments = emptyList(),
                editingTurnId = null,
                editingTurnText = null,
                runSheetOpen = false,
                selectedDiffFile = null,
                stepTraces = emptyList(),
                changedFiles = emptyList(),
                sessionDeliverables = emptyList(),
                runMetrics = RunMetricsUiState(),
                authoritativeIdleAtSeq = 0L,
            )
        }
    }

    private fun selectSession(sessionId: String) {
        val fixed = activeRepository() ?: return
        if (selectedRepository === fixed && mutableState.value.sessionId == sessionId && selectedSessionJob?.isActive == true) return
        val computerChanged = selectedRepository !== fixed
        selectedRepository?.let { oldRepository ->
            mutableState.value.sessionId?.let { oldSession ->
                val state = mutableState.value
                sessionRuntimeSelections[oldRepository to oldSession] = RuntimeSelection(
                    state.runtimeTool, state.runtimeProvider, state.runtimeModel,
                    effort = state.selectedEffort, serviceTier = state.serviceTier,
                )
            }
        }
        saveSelectedDraft()
        selectedSessionJob?.cancel()
        sessionRiskModeUpdateJob?.cancel()
        sessionRiskModeUpdateJob = null
        riskModeEditGeneration++
        val generation = ++sessionGeneration
        durationFetchJob?.cancel()
        durationFetchJob = null
        durationAttempts.clear()
        val editGeneration = ++runtimeEditGeneration
        lastRunProjectionRequest = null
        selectedRepository = fixed
        newSessionRequested = false
        newSessionProjectId = null
        sendAfterPendingTurn = false
        capabilityCatalogJob?.cancel()
        capabilityCatalogKey = null
        if (computerChanged) {
            sendAfterPendingTurn = false
            runtimeModelLoadJob?.cancel()
            runtimeModelSelectionGeneration++
            runtimeModelCache.clear()
            runtimePickerSnapshot = null
        }
        val restoredDraft = sessionDrafts[fixed to sessionId].orEmpty()
        val restoredPendingTurn = sessionPendingTurns[fixed to sessionId]
        resetPlanSelection()
        planEdited = restoredPendingTurn != null
        // Creating the first turn assigns its server session ID while the
        // same message is already visible locally. Do not cover that pending
        // message with the history transition while its initial sync runs.
        val initialTurnVisible = restoredPendingTurn != null &&
            uncommittedNewSessions[fixed to sessionId] == restoredPendingTurn.requestId
        val selectedSession = knownSessions.takeIf { knownSessionsRepository === fixed }?.firstOrNull { it.id == sessionId }
        val queuedRequestIds = selectedSession?.queuedMessages.orEmpty().map { it.requestId }.toSet()
        val restoredAcceptedTurns = sessionAcceptedTurns[fixed to sessionId].orEmpty()
            .filterNot { it.requestId in queuedRequestIds }
        val selectedStatus = selectedSession?.status?.toAgentStatus() ?: AgentRunStatus.Idle
        val initialRunStatus = when {
            selectedStatus == AgentRunStatus.WaitingApproval -> selectedStatus
            restoredPendingTurn?.state == PendingTurnState.Sending ||
                (restoredPendingTurn?.state == PendingTurnState.Accepted && restoredPendingTurn.requestId !in queuedRequestIds) ||
                restoredAcceptedTurns.isNotEmpty() -> AgentRunStatus.Working
            else -> selectedStatus
        }
        lastCatchUpRequested = selectedSession?.let { Triple(fixed, sessionId, it.latestSeq) }
        inFlightRunProjections.clear()
        updateState {
            copy(
                sessionId = sessionId,
                planMode = restoredPendingTurn?.selection?.interactionMode == "plan",
                runtimeSelectionDisplay = null,
                runtimeResolving = true,
                sessionRiskMode = null,
                workbenchExecutionPolicyLocked = false,
                sessionTitle = selectedSession?.title?.ifBlank { "New session" } ?: "Session",
                selectedAgentId = selectedSession?.templateId,
                runStatus = initialRunStatus,
                composerText = restoredDraft,
                harnessCapabilities = emptyList(),
                selectedHarnessCapabilities = emptyList(),
                harnessCapabilitiesLoading = false,
                harnessCapabilitiesError = null,
                pendingTurn = restoredPendingTurn,
                acceptedTurns = restoredAcceptedTurns,
                isLoading = restoredPendingTurn?.state == PendingTurnState.Sending,
                submittingDerivedTurn = false,
                goalText = "",
                goalMode = false,
                goalDialogOpen = false,
                autoContinue = false,
                // Never display another session's messages under the newly selected title.
                // Show the history loading state until this session's snapshot arrives.
                timelineItems = emptyList(),
                timelineSessionId = null,
                initialTurnEntry = initialTurnVisible,
                messageCount = 0,
                historyLoading = !initialTurnVisible,
                visibleHistoryLoaded = false,
                visibleHistoryPageLoaded = false,
                visibleHistoryPageEmpty = false,
                visibleHistoryRefreshFailed = false,
                visibleHistoryConfirmedSeq = 0L,
                visibleHistoryStale = false,
                approval = null,
                resolvingApprovalId = null,
                approvalOutcomeUnknownId = uncertainApprovals[fixed to sessionId]?.firstOrNull(),
                approvalRechecking = false,
                error = null,
                queuedMessages = selectedSession?.queuedMessages?.map(::toQueuedMessageUiState).orEmpty(),
                activeDecision = null,
                attachments = emptyList(),
                editingTurnId = null,
                editingTurnText = null,
                runSheetOpen = false,
                selectedDiffFile = null,
                stepTraces = emptyList(),
                changedFiles = emptyList(),
                sessionDeliverables = emptyList(),
                runMetrics = RunMetricsUiState(status = initialRunStatus),
                runDurations = emptyMap(),
                serverRunActivity = null,
                authoritativeIdleAtSeq = 0L,
                loadingOlder = false,
                hasOlder = false,
            )
        }
        showCachedRuntime(fixed, sessionId, generation, editGeneration)
        selectedSessionJob = viewModelScope.launch {
            var remoteDeliverables = emptyList<AttachmentItem>()
            var timelineDeliverables = emptyList<AttachmentItem>()
            fun mergedDeliverables(): List<AttachmentItem> = (remoteDeliverables + timelineDeliverables)
                .distinctBy { it.assetId?.takeIf(String::isNotBlank) ?: it.downloadUrl ?: it.url ?: it }
            val deliverableRefresh = Channel<Unit>(Channel.CONFLATED)
            var deliverablesRequested = false
            launch {
                deliverableRefreshRequests.collect { (repository, requestedSession) ->
                    if (repository === fixed && requestedSession == sessionId && isCurrentSession(sessionId, generation)) {
                        deliverablesRequested = true
                        deliverableRefresh.trySend(Unit)
                    }
                }
            }
            launch {
                for (ignored in deliverableRefresh) {
                    delay(300)
                    while (deliverableRefresh.tryReceive().isSuccess) { /* Coalesce changes while waiting. */ }
                    try {
                        val fetched = fixed.loadSessionDeliverables(sessionId).map { item ->
                            AttachmentItem(assetId = item.assetId, filename = item.filename, originalName = item.originalName,
                                mimeType = item.mimeType, sizeBytes = item.sizeBytes, downloadUrl = item.downloadUrl,
                                url = item.url, caption = item.caption)
                        }
                        if (isCurrentSession(sessionId, generation) && remoteDeliverables != fetched) {
                            remoteDeliverables = fetched
                            updateState { copy(sessionDeliverables = mergedDeliverables()) }
                        }
                    } catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { /* Timeline attachments remain available offline or on older servers. */ }
                }
            }
            var previousActivityState: String? = null
            launch {
                pendingTurnChange.collectLatest { changed ->
                    if (changed.first !== fixed || changed.second != sessionId || !isCurrentSession(sessionId, generation)) return@collectLatest
                    val key = fixed to sessionId
                    updateState(preserveClearErrorWhenConnected = true) {
                        if (pendingTurn?.requestId != changed.third) this else {
                            val pending = sessionPendingTurns[key]?.takeIf { it.requestId == changed.third }
                            val nextError = if (pending?.state == PendingTurnState.Failed) {
                                "Message could not be sent: ${pending.error}"
                            } else {
                                error
                            }
                            val nextClear = if (pending?.state == PendingTurnState.Failed) {
                                pending.errorRecoverable
                            } else {
                                clearErrorWhenConnected
                            }
                            copy(
                                pendingTurn = pending,
                                isLoading = pending?.state == PendingTurnState.Sending,
                                acceptedTurns = sessionAcceptedTurns[key].orEmpty(),
                                error = nextError,
                                clearErrorWhenConnected = nextClear,
                            )
                        }
                    }
                }
            }
            launch {
                try {
                    val pending = fixed.pendingDerivedTurns(sessionId)
                    if (pending.isNotEmpty() && selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState { if (error == null) copy(error = "A previous edit or regeneration is awaiting confirmation. Recheck this session before repeating it.") else this }
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
            }
            launch {
                loadAndResolveRuntimeWithRetry(
                    fixed = fixed,
                    expectedSessionId = sessionId,
                    expectedGeneration = generation,
                    expectedEditGeneration = editGeneration,
                )
            }
            launch {
                fixed.observeAuthoritativeIdleAtSeq(sessionId).collectLatest { idleSeq ->
                    if (isCurrentSession(sessionId, generation)) {
                        updateState { copy(authoritativeIdleAtSeq = if (submittingDerivedTurn) 0L else idleSeq) }
                    }
                }
            }
            launch {
                fixed.observeRunActivity(sessionId).collectLatest { activity ->
                    if (isCurrentSession(sessionId, generation)) {
                        val activityStatus = activeRunActivityStatus(activity)
                        updateState {
                            val activityRunId = activity?.stringValue("runId")
                            val terminalStatus = (activity?.stringValue("state") ?: activity?.stringValue("status"))?.toRunStatus()
                            val scopedRunId = latestTurnScopedRunId(timelineItems)
                            val previousActiveId = serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
                            val noUserTurn = timelineItems.none { it is TimelineItem.Message && it.role == com.andysagent.ragent.core.timeline.TimelineRole.User }
                            val matchesTurn = activityRunId != null && (activityRunId == scopedRunId ||
                                (scopedRunId == null && noUserTurn && activityRunId == previousActiveId))
                            val terminal = terminalStatus in setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)
                            copy(serverRunActivity = activity,
                                runStatus = activityStatus ?: if (!submittingDerivedTurn && terminal && matchesTurn && pendingTurn == null &&
                                    acceptedTurns.isEmpty() && queuedMessages.isEmpty()) terminalStatus!! else runStatus)
                        }
                        if (activityStatus != null) {
                            activity?.stringValue("runId")?.let { loadRunProjection(sessionId, it, generation) }
                        }
                        // A terminal status may arrive after the last timeline
                        // item without changing the timeline itself. Refresh
                        // the run when the server transitions to idle so the
                        // final message cannot retain a stale live cursor.
                        val activityState = activity?.get("state")?.jsonPrimitive?.contentOrNull
                        if (activityState == "idle" && previousActivityState != null && previousActivityState != "idle") {
                            if (deliverablesRequested) deliverableRefresh.trySend(Unit)
                        }
                        previousActivityState = activityState
                        if (activity?.get("state")?.jsonPrimitive?.contentOrNull == "idle") {
                            latestTimelineRunId(mutableState.value.timelineItems)?.let { runId ->
                                loadRunProjection(sessionId, runId, generation)
                            }
                        }
                    }
                }
            }
            launch {
                fixed.observeRunDurations(sessionId).collectLatest { durations ->
                    if (isCurrentSession(sessionId, generation)) updateState { copy(runDurations = durations) }
                }
            }
            launch {
                fixed.observeAttachmentUploadProgress(sessionId).collectLatest { progressByRequestId ->
                    if (!isCurrentSession(sessionId, generation)) return@collectLatest
                    val pending = sessionPendingTurns[fixed to sessionId] ?: mutableState.value.pendingTurn
                    val requestId = pending?.requestId ?: return@collectLatest
                    val progress = progressByRequestId[requestId]
                    if (pending.attachmentUploadProgress == progress) return@collectLatest
                    val updated = pending.copy(attachmentUploadProgress = progress)
                    sessionPendingTurns[fixed to sessionId] = updated
                    updateState {
                        if (pendingTurn?.requestId == requestId) copy(pendingTurn = updated) else this
                    }
                }
            }
            launch {
                fixed.observeTimeline(sessionId).collectLatest { items ->
                    if (!isCurrentSession(sessionId, generation)) return@collectLatest
                    val operationTextLength = items.sumOf { item ->
                        (item as? TimelineItem.Operation)?.detail?.length ?: 0
                    }
                    val parsedArtifacts = if (
                        items.size >= ARTIFACT_PARSE_OFFLOAD_ITEM_COUNT
                            || operationTextLength >= ARTIFACT_PARSE_OFFLOAD_TEXT_LENGTH
                    ) {
                        withContext(Dispatchers.Default) { parseTimelineArtifacts(sessionId, items, fixed) }
                    } else {
                        parseTimelineArtifacts(sessionId, items, fixed)
                    }
                    val (traces, files) = parsedArtifacts
                    if (!isCurrentSession(sessionId, generation)) return@collectLatest
                    val nextDeliverables = items.asSequence().filterIsInstance<TimelineItem.Message>()
                        .filter { it.role == TimelineRole.Agent }.flatMap { it.attachments.asSequence() }
                        .distinctBy { it.assetId?.takeIf(String::isNotBlank) ?: it.downloadUrl ?: it.url ?: it }.toList()
                    if (timelineDeliverables != nextDeliverables) {
                        timelineDeliverables = nextDeliverables
                        if (deliverablesRequested) deliverableRefresh.trySend(Unit)
                        updateState { copy(sessionDeliverables = mergedDeliverables()) }
                    }
                    val observedRequests = items.filterIsInstance<TimelineItem.Message>()
                        .filter { it.role == com.andysagent.ragent.core.timeline.TimelineRole.User }
                        .mapNotNull { it.requestId }.toSet()
                    sessionObservedRequests[fixed to sessionId] = observedRequests
                    sessionAcceptedTurns[fixed to sessionId] = sessionAcceptedTurns[fixed to sessionId].orEmpty()
                        .filterNot { it.requestId in observedRequests }
                    val acknowledgedPendingTurn = mutableState.value.pendingTurn
                        ?.takeIf { pending ->
                            items.any { item ->
                                item is TimelineItem.Message &&
                                    item.role == com.andysagent.ragent.core.timeline.TimelineRole.User &&
                                    item.requestId == pending.requestId
                            }
                        }
                    if (acknowledgedPendingTurn != null &&
                        sessionPendingTurns[fixed to sessionId]?.requestId == acknowledgedPendingTurn.requestId) {
                        sessionPendingTurns.remove(fixed to sessionId)
                    }
                    updateState {
                        copy(
                            timelineItems = items,
                            timelineSessionId = sessionId,
                            visibleHistoryLoaded = visibleHistoryPageLoaded && (visibleHistoryPageEmpty || items.isNotEmpty()),
                            historyLoading = if (items.isNotEmpty()) false else historyLoading,
                            acceptedTurns = sessionAcceptedTurns[fixed to sessionId].orEmpty().filterNot { accepted -> queuedMessages.any { it.id == accepted.requestId } },
                            pendingTurn = pendingTurn?.takeUnless { it == acknowledgedPendingTurn },
                            messageCount = items.size,
                            stepTraces = traces,
                            changedFiles = files,
                            runMetrics = runMetrics.copy(
                                toolCallsCount = traces.size,
                                filesChangedCount = files.size,
                            ),
                        )
                    }
                    // Session metadata and run details can arrive before Room
                    // has projected the user message that anchors the decision.
                    if (!planEdited && sessionPlanIsNewer() && sessionPlan != mutableState.value.planMode) {
                        updateState { copy(planMode = sessionPlan == true) }
                    }
                    fetchHistoricalDurations(fixed, sessionId, generation, items)
                    val activityRunId = mutableState.value.serverRunActivity
                        ?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
                    (activityRunId ?: items.asSequence().mapNotNull { item -> when (item) {
                        is TimelineItem.Message -> item.runId
                        is TimelineItem.Operation -> item.runId
                        is TimelineItem.Plan -> item.runId
                        is TimelineItem.Notice -> null
                    } }
                        .lastOrNull())
                        ?.let { runId ->
                            val stateNow = mutableState.value
                            val lastUserIdx = items.indexOfLast { it is TimelineItem.Message && it.role == com.andysagent.ragent.core.timeline.TimelineRole.User }
                            val latestTurnSlice = if (lastUserIdx >= 0) items.subList(lastUserIdx, items.size) else items
                            val latestTurnHasUnsettledItems = latestTurnSlice.any { item ->
                                when (item) {
                                    is TimelineItem.Message -> item.role == com.andysagent.ragent.core.timeline.TimelineRole.Agent && !item.completed
                                    is TimelineItem.Operation -> item.status in setOf(
                                        com.andysagent.ragent.core.timeline.TimelineOperationStatus.Pending,
                                        com.andysagent.ragent.core.timeline.TimelineOperationStatus.InProgress,
                                    )
                                    else -> false
                                }
                            }
                            val terminalStatuses = setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)
                            val metricsUnsettled = stateNow.runMetrics.runId != runId || stateNow.runMetrics.status !in terminalStatuses
                            val latestTurnUnsettled = latestTurnHasUnsettledItems || metricsUnsettled
                            val now = System.currentTimeMillis()
                            val last = lastRunProjectionRequest
                            val bypassThrottle = latestTurnUnsettled && (sessionId to runId) !in inFlightRunProjections
                            if (last?.first != runId || now - last.second >= 1_000L || bypassThrottle) {
                                lastRunProjectionRequest = runId to now
                                loadRunProjection(sessionId, runId, generation)
                            }
                        }
                }
            }
            launch {
                fixed.observePendingApprovals(sessionId).collectLatest { receivedApprovals ->
                    if (!isCurrentSession(sessionId, generation)) return@collectLatest
                    val approvals = com.andysagent.ragent.core.model.withoutBatchApprovalShadows(receivedApprovals)
                    approvalRunIds.keys.removeAll { it.first === fixed && it.second == sessionId }
                    approvals.forEach { approval ->
                        approval.runId?.takeIf { it.isNotBlank() }?.let { approvalRunIds[Triple(fixed, sessionId, approval.id)] = it }
                    }
                    val key = fixed to sessionId
                    val retainedIds = fixed.pendingApprovalIds(sessionId, approvals.map { it.id })
                    if (!isCurrentSession(sessionId, generation)) return@collectLatest
                    val uncertainIds = uncertainApprovals.getOrPut(key) { mutableSetOf() }
                    uncertainIds.addAll(retainedIds)
                    uncertainIds.retainAll(approvals.map { it.id }.toSet())
                    if (uncertainIds.isEmpty()) uncertainApprovals.remove(key)
                    val decisionApproval = approvals.firstOrNull { it.toDecisionQuestionUiState() != null }
                    val approval = approvals.firstOrNull { it.id != decisionApproval?.id }?.toUiState()
                    val decision = decisionApproval?.toDecisionQuestionUiState()
                    updateState {
                        val previous = activeDecision?.takeIf {
                            decision != null && it.id == decision.id && it.questionGroups == decision.questionGroups && it.question == decision.question && it.options == decision.options
                        }
                        copy(
                            approval = approval?.retainBatchSelection(this.approval),
                            activeDecision = decision?.let { next ->
                                val merged = previous?.let {
                                    next.copy(selectedIndices = it.selectedIndices, writeInText = it.writeInText,
                                        selectedByQuestion = it.selectedByQuestion, multiSelectedByQuestion = it.multiSelectedByQuestion, customByQuestion = it.customByQuestion,
                                        isSubmitted = it.isSubmitted, isSubmitting = it.isSubmitting, submissionError = it.submissionError)
                                } ?: next
                                if (next.approvalId in uncertainIds) merged.copy(isSubmitting = true) else merged
                            },
                            resolvingApprovalId = resolvingApprovalId?.takeIf { it == approval?.id },
                            approvalOutcomeUnknownId = approval?.id?.takeIf { it in uncertainIds }
                                ?: decision?.approvalId?.takeIf { it in uncertainIds }
                                ?: uncertainIds.firstOrNull(),
                        )
                    }
                }
            }
            launch {
                fixed.observeTimelinePaging(sessionId).collectLatest { paging ->
                    if (isCurrentSession(sessionId, generation)) {
                        updateState {
                            copy(
                                visibleHistoryPageLoaded = paging.initialPageLoaded,
                                visibleHistoryPageEmpty = paging.initialPageEmpty,
                                visibleHistoryRefreshFailed = paging.latestRefreshFailed,
                                visibleHistoryConfirmedSeq = paging.latestSeq,
                                visibleHistoryStale = paging.latestRefreshFailed &&
                                    (knownSessions.takeIf { knownSessionsRepository === fixed }
                                        ?.firstOrNull { it.id == sessionId }?.latestSeq ?: 0L) > paging.latestSeq,
                                visibleHistoryLoaded = paging.initialPageLoaded &&
                                    (paging.initialPageEmpty || (timelineSessionId == sessionId && timelineItems.isNotEmpty())),
                                loadingOlder = paging.loadingOlder,
                                hasOlder = paging.hasOlder,
                                error = paging.error ?: error,
                            )
                        }
                    }
                }
            }
            refreshSession(sessionId, generation)
        }
    }

    private fun isCurrentSession(sessionId: String, generation: Long? = null): Boolean =
        selectedRepository != null && selectedRepository === activeRepository() && mutableState.value.sessionId == sessionId &&
            (generation == null || sessionGeneration == generation)

    private fun parseTimelineArtifacts(
        sessionId: String,
        items: List<TimelineItem>,
        fixed: SessionRepository,
    ): Pair<List<StepTraceItem>, List<FileDiffDetail>> = synchronized(artifactProjectionLock) {
        if (artifactProjectionRepository === fixed && artifactProjectionSessionId == sessionId && onlyNonOperationTailChanged(items)) {
            artifactProjectionTimeline = items
            return@synchronized cachedStepTraces to cachedChangedFiles
        }
        val traces = mutableListOf<StepTraceItem>()
        val files = mutableListOf<FileDiffDetail>()
        var stepIndex = 1
        val currentTurnStart = items.indexOfLast { it is TimelineItem.Message && it.role == TimelineRole.User }.coerceAtLeast(0)

        for ((index, item) in items.withIndex()) {
            if (item is TimelineItem.Operation) {
                traces.add(
                    StepTraceItem(
                        stepIndex = stepIndex++,
                        toolName = item.kind.name,
                        title = item.title,
                        detail = item.detail,
                        status = item.status.name.lowercase(),
                    )
                )
                if (index >= currentTurnStart && (item.kind == TimelineOperationKind.FileEdit || item.kind == TimelineOperationKind.Diff) &&
                    item.status == com.andysagent.ragent.core.timeline.TimelineOperationStatus.Completed &&
                    !item.requiresApproval && (item.exitCode == null || item.exitCode == 0)) {
                    val explicitChanges = item.fileChanges.filter { it.path.isNotBlank() }
                    if (explicitChanges.isNotEmpty()) {
                        files += explicitChanges.map { change ->
                            FileDiffDetail(
                                path = change.path,
                                additions = change.additions,
                                deletions = change.deletions,
                                diffContent = item.detail.ifBlank { change.diffSummary },
                            )
                        }
                    }
                }
            }
        }
        artifactProjectionSessionId = sessionId
        artifactProjectionRepository = fixed
        artifactProjectionTimeline = items
        cachedStepTraces = traces
        cachedChangedFiles = files.distinctBy { it.path }
        traces to cachedChangedFiles
    }

    /** Live text deltas normally replace only the final assistant message. */
    private fun onlyNonOperationTailChanged(items: List<TimelineItem>): Boolean {
        val previous = artifactProjectionTimeline
        if (previous.isEmpty() || items.isEmpty()) return false
        val previousTurn = previous.lastOrNull { it is TimelineItem.Message && it.role == TimelineRole.User }?.id
        val currentTurn = items.lastOrNull { it is TimelineItem.Message && it.role == TimelineRole.User }?.id
        if (previousTurn != currentTurn) return false
        val sharedCount = minOf(previous.size, items.size)
        var changedAt = sharedCount
        for (index in 0 until sharedCount) {
            if (previous[index] !== items[index]) {
                changedAt = index
                break
            }
        }
        if (changedAt == sharedCount && previous.size == items.size) return true
        for (index in changedAt until previous.size) {
            if (previous[index] is TimelineItem.Operation) return false
        }
        for (index in changedAt until items.size) {
            if (items[index] is TimelineItem.Operation) return false
        }
        return true
    }

    private fun loadRunProjection(sessionId: String, runId: String, expectedGeneration: Long? = null) {
        val fixed = selectedRepository ?: return
        val generation = expectedGeneration ?: sessionGeneration
        val key = sessionId to runId
        inFlightRunProjections += key
        viewModelScope.launch {
            try {
                if (!isCurrentSession(sessionId, generation)) return@launch
                val requestedActivity = mutableState.value.serverRunActivity
                val projection = fixed.loadRunProjection(runId)
                if (projection.stringValue("state")?.lowercase() in setOf("completed", "finished", "succeeded", "success", "failed", "error", "interrupted", "cancelled", "canceled")) {
                    stopRequests.remove(Triple(fixed, sessionId, runId))
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) updateState { this }
                }
                val state = mutableState.value
                val activeRunId = state.serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
                if (isCurrentSession(sessionId, generation) && (activeRunId ?: latestTurnScopedRunId(state.timelineItems)) == runId) {
                    val projectedStatus = (projection.stringValue("state") ?: projection.stringValue("status"))?.toRunStatus()
                    if (projectedStatus in setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)) {
                        updateState {
                            val currentActiveId = serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
                            if (serverRunActivity == requestedActivity &&
                                activeRunActivityStatus(serverRunActivity) != AgentRunStatus.WaitingApproval &&
                                approval == null && activeDecision == null && (currentActiveId == null || currentActiveId == runId) &&
                                !submittingDerivedTurn && pendingTurn == null && acceptedTurns.isEmpty() && queuedMessages.isEmpty() &&
                                latestTurnScopedRunId(timelineItems) == runId) {
                                copy(runStatus = projectedStatus!!, serverRunActivity = null)
                            } else this
                        }
                    }
                    updateRunMetricsFromProjection(projection, runId)
                    completedRunDuration(projection)?.let { fixed.saveRunDuration(sessionId, runId, it) }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Throwable) {
                // The timeline remains usable when a completed run has expired.
            } finally {
                inFlightRunProjections.remove(key)
            }
        }
    }

    private fun fetchHistoricalDurations(fixed: SessionRepository, sessionId: String, generation: Long, items: List<TimelineItem>) {
        if (durationFetchJob?.isActive == true) return
        val known = mutableState.value.runDurations
        val runIds = items.mapNotNull { item -> when (item) {
            is TimelineItem.Message -> item.runId
            is TimelineItem.Operation -> item.runId
            is TimelineItem.Plan -> item.runId
            is TimelineItem.Notice -> null
        } }.filter(String::isNotBlank).distinct().asReversed().filter { runId ->
            val now = System.nanoTime() / 1_000_000L
            runId !in known && durationAttempts[runId]?.let { now - it < 30_000L } != true
        }
        if (runIds.isEmpty()) return
        val job = viewModelScope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
            for (runId in runIds) {
                if (!isCurrentSession(sessionId, generation)) return@launch
                if (runId in known || runId in mutableState.value.runDurations) continue
                val now = System.nanoTime() / 1_000_000L
                if (durationAttempts[runId]?.let { now - it < 30_000L } == true) continue
                durationAttempts[runId] = now
                try {
                    val projection = fixed.loadRunProjection(runId)
                    if (isCurrentSession(sessionId, generation)) {
                        val timelineNow = mutableState.value.timelineItems
                        val targetLatestRun = com.andysagent.ragent.core.timeline.latestTurnScopedRunId(timelineNow)
                        if (runId == targetLatestRun ||
                            (targetLatestRun == null && runIds.firstOrNull() == runId &&
                                timelineNow.none { it is TimelineItem.Message && it.role == com.andysagent.ragent.core.timeline.TimelineRole.User })
                        ) {
                            updateRunMetricsFromProjection(projection, runId)
                        }
                        val duration = completedRunDuration(projection)
                        if (duration != null) {
                            fixed.saveRunDuration(sessionId, runId, duration)
                        }
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Throwable) {
                    // Offline or expired runs retain any previously saved duration.
                }
            }
        }
        durationFetchJob = job
        job.invokeOnCompletion {
            if (durationFetchJob === job) {
                durationFetchJob = null
                if (isCurrentSession(sessionId, generation)) {
                    fetchHistoricalDurations(fixed, sessionId, generation, mutableState.value.timelineItems)
                }
            }
        }
        job.start()
    }

    private fun completedRunDuration(projection: JsonObject): Long? {
        val state = projection.stringValue("state") ?: projection.stringValue("status")
        if (state?.lowercase() !in setOf("completed", "finished", "succeeded", "success", "failed", "error", "interrupted", "cancelled", "canceled")) return null
        val started = projection.timestampValue("startedAt") ?: projection.timestampValue("createdAt")
        val ended = projection.timestampValue("finishedAt") ?: projection.timestampValue("completedAt") ?: projection.timestampValue("finalizedAt")
        return (projection.longValue("durationMs") ?: if (started != null && ended != null) ended - started else null)?.takeIf { it >= 0 }
    }

    private fun updateRunMetricsFromProjection(projection: JsonObject, runId: String) {
        applyRunPlan(projection, runId)
        val state = projection.stringValue("state") ?: projection.stringValue("status")
        val started = projection.timestampValue("startedAt") ?: projection.timestampValue("createdAt")
        val finished = projection.timestampValue("finishedAt")
            ?: projection.timestampValue("completedAt")
            ?: projection.timestampValue("finalizedAt")
        val duration = projection.longValue("durationMs") ?: if (started != null && finished != null) finished - started else null
        val usage = projection["usage"] as? JsonObject
        val tokenUsage = projection["tokenUsage"] as? JsonObject
        val nextPromptTokens = (projection.longValue("promptTokens")
            ?: projection.longValue("inputTokens")
            ?: usage?.longValue("promptTokens")
            ?: usage?.longValue("inputTokens")
            ?: usage?.longValue("prompt_tokens")
            ?: tokenUsage?.longValue("promptTokens")
            ?: tokenUsage?.longValue("inputTokens"))?.toInt()
        val nextCompletionTokens = (projection.longValue("completionTokens")
            ?: projection.longValue("outputTokens")
            ?: usage?.longValue("completionTokens")
            ?: usage?.longValue("outputTokens")
            ?: usage?.longValue("completion_tokens")
            ?: tokenUsage?.longValue("completionTokens")
            ?: tokenUsage?.longValue("outputTokens"))?.toInt()
        val nextTotalTokens = (projection.longValue("totalTokens")
            ?: usage?.longValue("totalTokens")
            ?: usage?.longValue("total_tokens")
            ?: tokenUsage?.longValue("totalTokens"))?.toInt()
        updateState {
            val activeRunId = serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
            val incomingStatus = state?.toRunStatus()
            if (activeRunId != runId && !shouldAcceptRunProjection(runMetrics, runId, incomingStatus)) return@updateState this
            val previous = if (runMetrics.runId == runId) runMetrics else RunMetricsUiState()
            val resolvedPrompt = nextPromptTokens ?: previous.promptTokens
            val resolvedCompletion = nextCompletionTokens ?: previous.completionTokens
            val resolvedTotal = nextTotalTokens ?: maxOf(previous.totalTokens, resolvedPrompt + resolvedCompletion)
            copy(runMetrics = previous.copy(
                runId = runId,
                phase = projection.stringValue("phase"),
                provider = projection.stringValue("provider"),
                model = projection.stringValue("model"),
                runtimeFamily = projection.stringValue("runtimeFamily"),
                failureReason = projection.stringValue("failureReason") ?: projection.stringValue("error"),
                durationFormatted = duration?.let(::formatDuration) ?: previous.durationFormatted,
                promptTokens = resolvedPrompt,
                completionTokens = resolvedCompletion,
                totalTokens = resolvedTotal,
                status = (if (activeRunId == runId) activeRunActivityStatus(serverRunActivity) else null)
                    ?: incomingStatus ?: previous.status,
            ))
        }
    }

    private fun JsonObject.stringValue(key: String): String? = this[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }

    private fun JsonObject.longValue(key: String): Long? = this[key]?.jsonPrimitive?.longOrNull

    private fun JsonObject.timestampValue(key: String): Long? = stringValue(key)?.let { value ->
        value.toLongOrNull() ?: runCatching { java.time.Instant.parse(value).toEpochMilli() }.getOrNull()
    }

    private fun formatDuration(durationMs: Long): String {
        val totalSeconds = (durationMs.coerceAtLeast(0L) / 1000L)
        return "%02d:%02d".format(totalSeconds / 60L, totalSeconds % 60L)
    }

    private fun String.toRunStatus(): AgentRunStatus = activeRunStatus(this) ?: when (lowercase()) {
        "completed", "finished", "success", "succeeded" -> AgentRunStatus.Completed
        "failed", "error" -> AgentRunStatus.Failed
        "cancelled", "canceled", "interrupted" -> AgentRunStatus.Cancelled
        else -> AgentRunStatus.Idle
    }

    private fun refreshRuntimeCatalog() {
        val fixed = activeRepository() ?: return
        viewModelScope.launch {
            runCatching { fixed.loadRuntimeCatalog() }
                .onSuccess { catalog ->
                    if (activeRepository() !== fixed) return@onSuccess
                    val mergedCatalog = mergeRuntimeCatalog(catalog, mutableState.value.runtimeCatalog)
                    updateState { copy(runtimeCatalog = mergedCatalog) }
                    if (!mutableState.value.runtimePickerOpen) resolveDefaultRuntime(fixed, mergedCatalog)
                }
                .onFailure { error ->
                    if (error is CancellationException) throw error
                    if (activeRepository() === fixed) showError(error, "Runtime catalog could not be refreshed")
                }
        }
    }

    private fun selectRuntimeProvider(provider: String?) {
        val fixed = activeRepository() ?: return
        runtimeModelLoadJob?.cancel()
        capabilityCatalogJob?.cancel()
        capabilityCatalogKey = null
        val selectionGeneration = ++runtimeModelSelectionGeneration
        val toolId = mutableState.value.runtimeTool
        val normalizedProvider = provider?.trim()?.takeIf { it.isNotEmpty() }
        val retry = mutableState.value.runtimeProvider == normalizedProvider && mutableState.value.runtimeModelsError != null
        updateState {
            copy(
                runtimeProvider = normalizedProvider,
                selectedHarnessCapabilities = emptyList(),
                harnessCapabilities = emptyList(),
                harnessCapabilitiesLoading = false,
                harnessCapabilitiesError = null,
                // Provider selection clears the previous model. The model
                // remains unset until the user explicitly chooses one.
                runtimeModel = null,
                runtimeModelsLoading = normalizedProvider != null,
                runtimeStaleAt = null,
                runtimeModelsError = null,
                serviceTier = "standard",
            )
        }
        if (normalizedProvider == null) return
        updateRuntimeModels(toolId, emptyList())
        runtimeModelLoadJob = viewModelScope.launch {
            try {
                val snapshot = fixed.observeRuntimeModelSnapshot(toolId, normalizedProvider, retry) { partial ->
                    if (activeRepository() === fixed && selectionGeneration == runtimeModelSelectionGeneration &&
                        mutableState.value.runtimeTool == toolId && mutableState.value.runtimeProvider == normalizedProvider) {
                        updateRuntimeModels(toolId, partial.models)
                        updateState { copy(runtimeStaleAt = partial.staleAt, runtimeModelsLoading = false) }
                    }
                }
                val models = snapshot.models
                if (activeRepository() !== fixed || selectionGeneration != runtimeModelSelectionGeneration
                    || mutableState.value.runtimeTool != toolId
                    || mutableState.value.runtimeProvider != normalizedProvider
                ) return@launch
                if (snapshot.errorCode != null) {
                    runtimeModelCache.remove(toolId to normalizedProvider)
                    if (snapshot.errorCode.equals("auth_failed", ignoreCase = true)) updateRuntimeModels(toolId, emptyList())
                    updateState { copy(runtimeModelsLoading = false, runtimeModelsError = snapshot.errorCode,
                        runtimeStaleAt = snapshot.staleAt) }
                    return@launch
                }
                runtimeModelCache[toolId to normalizedProvider] = models
                updateRuntimeModels(toolId, models)
                updateState {
                    copy(
                        runtimeStaleAt = snapshot.staleAt,
                        runtimeModelsLoading = false,
                        runtimeModelsError = null,
                        runtimeModel = null,
                        serviceTier = "standard",
                    )
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                if (activeRepository() !== fixed || selectionGeneration != runtimeModelSelectionGeneration
                    || mutableState.value.runtimeTool != toolId
                    || mutableState.value.runtimeProvider != normalizedProvider
                ) return@launch
                updateState {
                    copy(
                        runtimeModelsLoading = false,
                        runtimeModelsError = "Models could not be loaded",
                    )
                }
                runtimeModelCache.remove(toolId to normalizedProvider)
            }
        }
    }

    private fun updateRuntimeModels(toolId: String, models: List<RuntimeModelOption>) {
        if (mutableState.value.runtimeCatalog.tools.firstOrNull { it.id == toolId }?.models == models) return
        updateState {
            copy(
                runtimeCatalog = runtimeCatalog.copy(
                    tools = runtimeCatalog.tools.map { tool ->
                        if (tool.id == toolId) tool.copy(models = models) else tool
                    },
                ),
            )
        }
    }

    private fun rememberCurrentRuntime() {
        val current = mutableState.value
        if (current.runtimeModel == null) return
        val selection = RuntimeSelection(current.runtimeTool, current.runtimeProvider, current.runtimeModel,
            effort = current.selectedEffort, serviceTier = current.serviceTier)
        selectedRepository?.let { fixed -> current.sessionId?.let { sessionRuntimeSelections[fixed to it] = selection } }
        val fixed = activeRepository() ?: return
        viewModelScope.launch { runtimeSaveMutex.withLock { runCatching {
            fixed.saveGlobalRuntimeSelection(selection)
            fixed.runtimeTargetId?.let { writeRuntimeCache(it, null, selection) }
        } } }
    }

    private fun showCachedRuntime(fixed: SessionRepository, sessionId: String?, generation: Long, editGeneration: Long) {
        val target = fixed.runtimeTargetId ?: return
        viewModelScope.launch {
            val cached = sessionId?.let { runCatching { readRuntimeCache(target, it) }.getOrNull() }
                ?: runCatching { readRuntimeCache(target, null) }.getOrNull() ?: return@launch
            if (activeRepository() !== fixed || generation != sessionGeneration || runtimeEditGeneration != editGeneration ||
                mutableState.value.sessionId != sessionId || !mutableState.value.runtimeResolving || mutableState.value.runtimePickerOpen) return@launch
            updateState {
                val model = runtimeCatalog.tools.firstOrNull { it.id == cached.tool }?.models
                    ?.firstOrNull { it.id == cached.model && it.provider == cached.providerProfile }
                copy(runtimeTool = cached.tool, runtimeProvider = cached.providerProfile,
                    runtimeModel = cached.model, selectedEffort = cached.effort, serviceTier = cached.serviceTier,
                    thinkingEffort = model?.effortPosition(cached.effort) ?: thinkingEffort)
            }
        }
    }

    private suspend fun loadAndResolveRuntimeWithRetry(
        fixed: SessionRepository,
        expectedSessionId: String? = null,
        expectedGeneration: Long? = null,
        expectedEditGeneration: Long? = null,
        maxRetries: Int = 2,
        backoffMs: LongArray = longArrayOf(350L, 750L),
    ) {
        var attempt = 0
        while (attempt <= maxRetries) {
            if (activeRepository() !== fixed) return
            if (expectedGeneration != null && expectedGeneration != sessionGeneration) return
            if (expectedSessionId != null && !isCurrentSession(expectedSessionId, expectedGeneration ?: sessionGeneration)) return
            if (expectedEditGeneration != null && runtimeEditGeneration != expectedEditGeneration) return
            if (mutableState.value.runtimePickerOpen) return
            if (fixed.connectionState.value != RuntimeConnectionState.Connected && attempt > 0) return

            val currentCatalog = mutableState.value.runtimeCatalog
            val loadedCatalog = if (attempt == 0 && currentCatalog.tools.isNotEmpty()) {
                currentCatalog
            } else {
                try {
                    fixed.loadRuntimeCatalog()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Throwable) {
                    null
                }
            }

            if (loadedCatalog != null) {
                if (activeRepository() !== fixed) return
                if (expectedGeneration != null && expectedGeneration != sessionGeneration) return
                if (expectedSessionId != null && !isCurrentSession(expectedSessionId, expectedGeneration ?: sessionGeneration)) return
                if (expectedEditGeneration != null && runtimeEditGeneration != expectedEditGeneration) return
                val mergedCatalog = mergeRuntimeCatalog(loadedCatalog, mutableState.value.runtimeCatalog)
                updateState { copy(runtimeCatalog = mergedCatalog) }
                if (!mutableState.value.runtimePickerOpen) {
                    resolveDefaultRuntime(fixed, mergedCatalog).join()
                } else {
                    if (expectedSessionId != null && mutableState.value.sessionRiskMode == null) {
                        val riskGen = riskModeEditGeneration
                        runCatching { fixed.loadSessionRuntimeSelection(expectedSessionId) }.getOrNull()?.let { sel ->
                            if (activeRepository() === fixed && isCurrentSession(expectedSessionId, expectedGeneration ?: sessionGeneration) && riskModeEditGeneration == riskGen) {
                                updateState {
                                    copy(
                                        sessionRiskMode = normalizeSelectableRiskMode(sel.riskMode) ?: sessionRiskMode,
                                        workbenchExecutionPolicyLocked = sel.workbenchExecutionPolicyLocked,
                                    )
                                }
                            }
                        }
                    }
                    return
                }
            } else if (expectedSessionId != null && mutableState.value.sessionRiskMode == null) {
                val riskGen = riskModeEditGeneration
                runCatching { fixed.loadSessionRuntimeSelection(expectedSessionId) }.getOrNull()?.let { sel ->
                    if (activeRepository() === fixed && isCurrentSession(expectedSessionId, expectedGeneration ?: sessionGeneration) && riskModeEditGeneration == riskGen) {
                        updateState {
                            copy(
                                sessionRiskMode = normalizeSelectableRiskMode(sel.riskMode) ?: sessionRiskMode,
                                workbenchExecutionPolicyLocked = sel.workbenchExecutionPolicyLocked,
                            )
                        }
                    }
                }
            }

            val current = mutableState.value
            val needsRetry = loadedCatalog == null ||
                current.runtimeCatalog.tools.isEmpty() ||
                current.runtimeModel == null ||
                current.runtimeModelsError != null
            if (!needsRetry) {
                clearRecoverableErrorOnSuccess()
                return
            }
            if (attempt == maxRetries) {
                if (loadedCatalog == null && current.runtimeCatalog.tools.isEmpty() &&
                    (expectedSessionId == null || isCurrentSession(expectedSessionId, expectedGeneration ?: sessionGeneration)) &&
                    (expectedEditGeneration == null || runtimeEditGeneration == expectedEditGeneration)
                ) {
                    updateState { copy(runtimeResolving = false, runtimeModelsError = "Runtime settings could not be loaded") }
                }
                return
            }
            if (fixed.connectionState.value != RuntimeConnectionState.Connected) return
            delay(backoffMs.getOrElse(attempt) { backoffMs.last() })
            attempt++
        }
    }

    private fun resolveDefaultRuntime(fixed: SessionRepository, catalog: RuntimeCatalog, sessionChoice: RuntimeSelection? = null): Job {
        val editGeneration = runtimeEditGeneration
        val riskEditGeneration = riskModeEditGeneration
        val generation = sessionGeneration
        val sessionId = mutableState.value.sessionId
        val requestGeneration = ++runtimeDefaultGeneration
        updateState { copy(runtimeResolving = true) }
        return viewModelScope.launch {
            val cached = fixed.runtimeTargetId?.let { id ->
                sessionId?.let { runCatching { readRuntimeCache(id, it) }.getOrNull() }
                    ?: runCatching { readRuntimeCache(id, null) }.getOrNull()
            }
            if (cached != null && sessionChoice == null && activeRepository() === fixed &&
                generation == sessionGeneration && runtimeDefaultGeneration == requestGeneration && runtimeEditGeneration == editGeneration &&
                !mutableState.value.runtimePickerOpen) {
                updateState {
                    val cachedModel = runtimeCatalog.tools.firstOrNull { it.id == cached.tool }?.models
                        ?.firstOrNull { it.id == cached.model && it.provider == cached.providerProfile }
                    copy(runtimeTool = cached.tool, runtimeProvider = cached.providerProfile,
                        runtimeModel = cached.model, selectedEffort = cached.effort, serviceTier = cached.serviceTier,
                        thinkingEffort = cachedModel?.effortPosition(cached.effort) ?: thinkingEffort)
                }
            }
            val currentSessionResult = runCatching { sessionChoice ?: sessionId?.let {
                fixed.loadSessionRuntimeSelection(it)
            } }
            if (currentSessionResult.isFailure) {
                if (activeRepository() === fixed && generation == sessionGeneration && runtimeDefaultGeneration == requestGeneration &&
                    runtimeEditGeneration == editGeneration) updateState { copy(runtimeResolving = false,
                        runtimeModelsError = "Session settings could not be loaded") }
                return@launch
            }
            val currentSession = currentSessionResult.getOrNull()
            if (currentSession != null && activeRepository() === fixed && generation == sessionGeneration &&
                riskModeEditGeneration == riskEditGeneration && mutableState.value.sessionId == sessionId) {
                if (sessionPlan == null && sessionChoice == null && sessionId != null) {
                    applySessionPlan(currentSession.interactionMode, currentSession.interactionModeAfterSeq)
                }
                updateState {
                    copy(
                        sessionRiskMode = normalizeSelectableRiskMode(currentSession.riskMode) ?: sessionRiskMode,
                        workbenchExecutionPolicyLocked = currentSession.workbenchExecutionPolicyLocked,
                    )
                }
            }
            val lastResult = runCatching { fixed.loadGlobalRuntimeSelection() }
            if (lastResult.isFailure) {
                if (activeRepository() === fixed && generation == sessionGeneration && runtimeDefaultGeneration == requestGeneration &&
                    runtimeEditGeneration == editGeneration) updateState { copy(runtimeResolving = false,
                        runtimeModelsError = "Runtime settings could not be loaded") }
                return@launch
            }
            val last = lastResult.getOrNull()
            runtimeSaveMutex.withLock {
                if (activeRepository() === fixed && generation == sessionGeneration && runtimeDefaultGeneration == requestGeneration &&
                    runtimeEditGeneration == editGeneration) {
                    if (last?.model != null) fixed.runtimeTargetId?.let { id -> runCatching { writeRuntimeCache(id, null, last) } }
                    if (currentSession?.model != null && sessionId != null) fixed.runtimeTargetId?.let { id ->
                        runCatching { writeRuntimeCache(id, sessionId, currentSession) }
                    }
                }
            }
            val choices = listOfNotNull(currentSession, last).filter { it.tool.isNotBlank() && !it.model.isNullOrBlank() }
            val priority = listOf("codex", "codex-cli", "claude", "claude-bidi", "agy", "qwen", "opencode", "kimi", "goose", "pi", "deepseek", "openhands")
            val ordered = catalog.tools.sortedWith(compareBy({ priority.indexOf(it.id).let { n -> if (n < 0) priority.size else n } }, { it.id }))
            var lookupFailed = ordered.any { it.catalog.status == com.andysagent.ragent.core.model.RuntimeCatalogStatus.Error }
            suspend fun select(choice: RuntimeSelection?, tool: com.andysagent.ragent.core.model.RuntimeToolOption): Pair<RuntimeModelOption, List<RuntimeModelOption>>? {
                val providers: List<String?> = if (choice?.providerProfile != null) listOf(choice.providerProfile)
                    else if (tool.providerSelectionRequired) tool.providers.map { it.id } else listOf(null)
                for (provider in providers) {
                    if (tool.providerSelectionRequired && tool.providers.none { it.id == provider }) continue
                    val models = if (provider != null) try { fixed.loadRuntimeModels(tool.id, provider) }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Throwable) { lookupFailed = true; continue }
                    else tool.models
                    val requestedModel = choice?.model
                    val model = if (requestedModel != null) models.firstOrNull { it.id == requestedModel && it.provider == provider }
                        else models.firstOrNull { it.isDefault } ?: models.firstOrNull()
                    if (model != null) return model to models
                }
                return null
            }
            var selected: Pair<RuntimeModelOption, List<RuntimeModelOption>>? = null
            var chosenTool: String? = null
            var preferred: RuntimeSelection? = null
            // Only a removed global preference may fall back during initial setup.
            // A bound session or an existing provider must keep its identity.
            val preferredChoice = choices.firstOrNull()?.takeIf { choice ->
                currentSession?.model != null || lookupFailed || ordered.any { tool ->
                    tool.id == choice.tool && (choice.providerProfile == null || tool.providers.any { it.id == choice.providerProfile })
                }
            }
            for (choice in listOfNotNull(preferredChoice)) {
                val tool = ordered.firstOrNull { it.id == choice.tool } ?: continue
                val found = select(choice, tool) ?: continue
                selected = found; chosenTool = tool.id; preferred = choice; break
            }
            if (selected == null && preferredChoice == null) for (tool in ordered) {
                val found = select(null, tool) ?: continue
                selected = found; chosenTool = tool.id; break
            }
            if (activeRepository() !== fixed || generation != sessionGeneration || runtimeDefaultGeneration != requestGeneration || runtimeEditGeneration != editGeneration ||
                mutableState.value.sessionId != sessionId || mutableState.value.runtimePickerOpen) return@launch
            val model = selected?.first
            if (model == null || chosenTool == null) {
                val missing = preferredChoice
                updateState { copy(runtimeTool = missing?.tool.orEmpty(), runtimeProvider = missing?.providerProfile, runtimeModel = null,
                    selectedEffort = null, runtimeUnavailable = !lookupFailed && missing == null, runtimeResolving = false,
                    runtimeModelsError = if (missing != null || lookupFailed) "MODEL_LIST_UNAVAILABLE" else null) }
                return@launch
            }
            val provider = model.provider
            if (provider != null) runtimeModelCache[chosenTool to provider] = selected.second
            updateRuntimeModels(chosenTool, selected.second)
            val effort = model.resolveEffort(preferred?.effort)
            updateState { copy(runtimeTool = chosenTool, runtimeProvider = model.provider, runtimeModel = model.id,
                selectedEffort = effort, thinkingEffort = model.effortPosition(effort),
                serviceTier = if (model.supportsFast) preferred?.serviceTier ?: "standard" else "standard",
                runtimeUnavailable = false, runtimeResolving = false, runtimeModelsError = null) }
        }
    }

    private fun mergeRuntimeCatalog(fresh: RuntimeCatalog, previous: RuntimeCatalog): RuntimeCatalog =
        fresh.copy(tools = fresh.tools.map { tool ->
            val prior = previous.tools.firstOrNull { it.id == tool.id }
            if (tool.models.isEmpty() && tool.providerSelectionRequired && prior != null) {
                val validProviders = tool.providers.map { it.id }.toSet()
                tool.copy(models = prior.models.filter { it.provider in validProviders })
            } else tool
        })

    /** Remote goal controls keep the clicked target; only the original selection receives UI feedback. */
    private fun runGoalAction(
        sessionId: String,
        fixed: SessionRepository,
        generation: Long,
        fallback: String,
        refresh: Boolean = false,
        action: suspend () -> Unit,
    ) {
        viewModelScope.launch {
            try {
                action()
                if (refresh && selectedRepository === fixed) refreshSession(sessionId, generation)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) showError(error, fallback)
            }
        }
    }

    private suspend fun refreshSessions() {
        try {
            repository.refreshSessions()
            clearRecoverableErrorOnSuccess()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            showError(error, "Sessions could not be loaded")
        }
    }

    private suspend fun refreshSession(
        sessionId: String,
        expectedGeneration: Long? = null,
        allowConnectedRecoveryRetry: Boolean = true,
    ) {
        val fixed = selectedRepository ?: return
        val generation = expectedGeneration ?: sessionGeneration
        // Do not allow an invalidation for a session that is no longer visible
        // to mutate the current conversation's error or loading state.
        if (!isCurrentSession(sessionId, generation)) return
        val lock = synchronized(sessionRefreshLocks) {
            sessionRefreshLocks.getOrPut(fixed to sessionId) { Mutex() }
        }
        lock.withLock {
            if (!isCurrentSession(sessionId, generation)) return
            try {
                val result = fixed.refreshTimeline(sessionId)
                if (!isCurrentSession(sessionId, generation)) return
                val planRevision = planEditGeneration
                val detail = fixed.refreshSessionDetail(sessionId)
                if (isCurrentSession(sessionId, generation)) {
                    if (planRevision == planEditGeneration && detail?.id == sessionId) {
                        applySessionPlan(detail.interactionMode, detail.interactionModeAfterSeq)
                    }
                    updateState {
                        val clearRecoverable = result !is RefreshResult.ResetRequired && clearErrorWhenConnected
                        copy(
                            historyLoading = false,
                            error = if (result is RefreshResult.ResetRequired) {
                                result.reason ?: "Session history needs to be refreshed"
                            } else if (clearRecoverable) {
                                null
                            } else {
                                error
                            },
                            clearErrorWhenConnected = if (clearRecoverable) false else clearErrorWhenConnected,
                        )
                    }
                }
            } catch (error: CancellationException) {
                lastCatchUpRequested = null
                // Switching sessions deliberately cancels the old refresh.
                // Cancellation is not a failed load and must never surface in
                // the new session's error banner.
                throw error
            } catch (error: Throwable) {
                lastCatchUpRequested = null
                if (isCurrentSession(sessionId, generation)) {
                    val connectionInterrupted = fixed.connectionState.value != RuntimeConnectionState.Connected
                    val recoverable = isRecoverableConnectionError(error) || connectionInterrupted
                    val sessionDeleted = (error is SessionRepositoryException && error.statusCode == 404) ||
                        (error is com.andysagent.ragent.core.network.ApiException && error.statusCode == 404)
                    updateState {
                        val preserveTimeline = !sessionDeleted && timelineSessionId == sessionId
                        copy(
                            historyLoading = false,
                            timelineItems = if (preserveTimeline) timelineItems else emptyList(),
                            timelineSessionId = if (preserveTimeline) timelineSessionId else null,
                            messageCount = if (preserveTimeline) messageCount else 0,
                        )
                    }
                    showSessionRefreshError(error, recoverable)
                    // A request may report a carrier failure after the transport
                    // already emitted Connected. In that ordering the connection
                    // collector has no later transition to trigger a reload.
                    if (recoverable && !connectionInterrupted && allowConnectedRecoveryRetry) {
                        viewModelScope.launch {
                            kotlinx.coroutines.delay(500)
                            if (isCurrentSession(sessionId, generation) &&
                                fixed.connectionState.value == RuntimeConnectionState.Connected) {
                                refreshSession(sessionId, generation, allowConnectedRecoveryRetry = false)
                            }
                        }
                    }
                }
            } finally {
                if (isCurrentSession(sessionId, generation)) {
                    updateState { copy(historyLoading = false) }
                }
            }
        }
    }

    private fun showSessionRefreshError(error: Throwable, recoverable: Boolean) {
        if (requiresDeviceReauthentication(error)) {
            updateState { copy(connection = AgentConnectionStatus.AuthenticationRequired, error = "Authentication required. Pair this Android device again.") }
            return
        }
        val detail = error.message?.takeIf { it.isNotBlank() } ?: "Session could not be refreshed"
        publishError("Session could not be refreshed: $detail", clearWhenConnected = recoverable)
    }

    private fun loadOlderTimeline() {
        val fixed = selectedRepository ?: return
        val sessionId = mutableState.value.sessionId ?: return
        if (mutableState.value.loadingOlder || !mutableState.value.hasOlder) return
        val generation = sessionGeneration
        updateState { copy(loadingOlder = true, error = null) }
        viewModelScope.launch {
            try {
                if (!isCurrentSession(sessionId, generation)) return@launch
                val result = fixed.loadOlderTimeline(sessionId)
                if (!isCurrentSession(sessionId, generation)) return@launch
                if (result is RefreshResult.ResetRequired) {
                    updateState { copy(error = result.reason ?: "Session history needs to be refreshed") }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                if (isCurrentSession(sessionId, generation)) showError(error, "Earlier messages could not be loaded")
            } finally {
                if (isCurrentSession(sessionId, generation)) {
                    updateState { copy(loadingOlder = false) }
                }
            }
        }
    }

    private fun cancelRun() {
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = activeRepository() ?: return
        if (fixed !== selectedRepository || current.connection != AgentConnectionStatus.Connected ||
            (current.runStatus !in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval) &&
                current.approval == null && current.activeDecision?.isSubmitted != false)) return
        val runId = currentStopRunId(current, fixed, sessionId)
        if (runId == null) {
            updateState { copy(error = "The active run could not be identified. Refresh and try again.") }
            return
        }
        val key = Triple(fixed, sessionId, runId)
        if (key in stopRequests) return
        val pending = PendingStopRequest(StopRequestState.AwaitingConfirmation)
        stopRequests[key] = pending
        updateState { this }
        viewModelScope.launch {
            try {
                fixed.cancelRun(sessionId, runId)
                // Refresh the captured computer, even if the user navigates
                // elsewhere. Only its authoritative task state ends waiting.
                fixed.refreshSessions()
                fixed.refreshTimeline(sessionId)
                // An acknowledgement without a terminal task update must not
                // leave the user waiting forever. Recheck never replays work.
                kotlinx.coroutines.delay(15_000)
                if (stopRequests[key] === pending) {
                    stopRequests[key] = PendingStopRequest(StopRequestState.OutcomeUnknown)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (error is SessionRepositoryException && !error.retryable && error.statusCode in 400..499) {
                    if (stopRequests[key] === pending) stopRequests.remove(key)
                    if (selectedRepository === fixed && mutableState.value.sessionId == sessionId) {
                        showError(error, "The run could not be stopped")
                    }
                } else if (stopRequests[key] === pending) {
                    stopRequests[key] = PendingStopRequest(StopRequestState.OutcomeUnknown)
                }
            } finally {
                if (selectedRepository === fixed && mutableState.value.sessionId == sessionId) updateState { this }
            }
        }
    }

    private fun selectApprovalAction(event: ChatEvent.SelectApprovalAction) {
        val current = mutableState.value.approval ?: return
        if (current.id != event.approvalId || current.resolving || mutableState.value.resolvingApprovalId != null) return
        updateState {
            copy(
                approval = current.copy(
                    actions = current.actions.map { action ->
                        if (action.id == event.actionId && action.state in selectableApprovalActionStates)
                            action.copy(selected = event.selected) else action
                    },
                ),
            )
        }
    }

    private fun normalizeSelectableRiskMode(raw: String?): String? =
        raw?.trim()?.takeIf { it in setOf("recommended", "safe", "conservative-auto", "full-auto") }

    private fun resetPlanSelection() {
        planEditGeneration++
        preferenceSaveJob = null
        preferenceRevision++
        effortEditGeneration++
        confirmedEffort = null
        planEdited = false
        sessionPlan = null
        sessionPlanAfterSeq = null
        projectedPlan = null
        planHeldThroughRun = null
    }

    private fun planRunId(): String? {
        val state = mutableState.value
        return state.serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
            ?: latestTurnScopedRunId(state.timelineItems)
    }

    private fun acceptPlanSelection(revision: Long, previousRun: String?) {
        if (revision != planEditGeneration) return
        planEdited = false
        planHeldThroughRun = previousRun
    }

    // A session preference is a fallback for hosts without per-run modes.
    // An actual change on another device can also select the next turn's mode
    // while the last run still reports the mode it was started with.
    private fun sessionPlanIsNewer(): Boolean {
        val marker = sessionPlanAfterSeq ?: return false
        val userSeq = mutableState.value.timelineItems.lastOrNull { it is TimelineItem.Message && it.role == TimelineRole.User }?.seq
            ?: return false
        return userSeq > 0L && userSeq <= marker
    }

    private fun applySessionPlan(mode: String?, afterSeq: Long?) {
        if (planEdited || (mode != "plan" && mode != "agent")) return
        val enabled = mode == "plan"
        val runId = planRunId()
        val changedOnOlderHost = afterSeq == null && sessionPlan != null && sessionPlan != enabled
        if (changedOnOlderHost) planHeldThroughRun = runId
        sessionPlan = enabled
        sessionPlanAfterSeq = afterSeq
        if (!sessionPlanIsNewer() && !changedOnOlderHost && runId != null &&
            (projectedPlan?.first == runId || planHeldThroughRun == runId)) return
        if (mutableState.value.planMode != enabled) updateState { copy(planMode = enabled) }
    }

    private fun applyRunPlan(projection: JsonObject, runId: String) {
        val mode = projection.stringValue("interactionMode")
        if (mode != "agent" && mode != "plan") return
        if (projection.stringValue("id")?.let { it != runId } == true ||
            projection.stringValue("sessionId")?.let { it != mutableState.value.sessionId } == true ||
            planRunId() != runId) return
        projectedPlan = runId to (mode == "plan")
        if (planEdited || planHeldThroughRun == runId) return
        planHeldThroughRun = null
        val enabled = if (sessionPlanIsNewer()) sessionPlan == true else mode == "plan"
        if (mutableState.value.planMode != enabled) updateState { copy(planMode = enabled) }
    }

    private fun saveSessionPreference(
        interactionMode: String? = null,
        effort: String? = null,
        onSuccess: () -> Unit,
        onFailure: (Throwable) -> Unit,
    ) {
        val sessionId = mutableState.value.sessionId ?: return
        val fixed = selectedRepository ?: return
        val generation = sessionGeneration
        val previous = preferenceSaveJob
        preferenceRevision++
        // A cancelled write can still reach the computer after the next one.
        // Serialize user changes and only update the UI of their originating session.
        preferenceSaveJob = viewModelScope.launch {
            previous?.join()
            if (fixed !== activeRepository()) return@launch
            try {
                sessionPreferenceMutex.withLock {
                    fixed.updateSessionPreference(sessionId, interactionMode, effort)
                }
                if (isCurrentSession(sessionId, generation)) onSuccess()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (!isCurrentSession(sessionId, generation)) return@launch
                preferenceRevision++
                onFailure(error)
            }
        }
    }

    private fun setEffort(position: Float) {
        val current = mutableState.value
        val model = current.currentRuntimeModel() ?: return
        val levels = model.effortLevels
        val index = kotlin.math.round(position.coerceIn(0f, 1f) * levels.lastIndex.coerceAtLeast(0)).toInt()
        val selected = levels.getOrNull(index) ?: return
        if (selected == current.selectedEffort) return
        val revision = ++effortEditGeneration
        fun select(value: String?) {
            updateState { copy(thinkingEffort = model.effortPosition(value), selectedEffort = value) }
            // Closing the model browser must not undo an explicit effort choice.
            runtimePickerSnapshot?.takeIf { it.tool == current.runtimeTool &&
                it.providerProfile == current.runtimeProvider && it.model == current.runtimeModel
            }?.let { runtimePickerSnapshot = it.copy(effort = value) }
        }
        select(selected)
        rememberCurrentRuntime()
        if (current.sessionId == null) return
        if (confirmedEffort == null || preferenceSaveJob?.isActive != true) confirmedEffort = current.selectedEffort
        saveSessionPreference(effort = selected, onSuccess = {
            confirmedEffort = selected
        }, onFailure = { error ->
            val state = mutableState.value
            if (revision == effortEditGeneration && state.runtimeTool == current.runtimeTool &&
                state.runtimeProvider == current.runtimeProvider && state.runtimeModel == current.runtimeModel) {
                select(confirmedEffort)
                showError(error, "Reasoning effort could not be updated")
            }
        })
    }

    private fun setPlanMode(enabled: Boolean) {
        val current = mutableState.value
        if (current.planMode == enabled) return
        val revision = ++planEditGeneration
        planEdited = true
        updateState { copy(planMode = enabled) }
        saveSessionPreference(interactionMode = if (enabled) "plan" else "agent", onSuccess = {
            sessionPlan = enabled
            sessionPlanAfterSeq = null
        }, onFailure = { error ->
            if (revision == planEditGeneration) {
                planEditGeneration++
                planEdited = false
                val fallback = sessionPlan ?: projectedPlan?.takeIf { it.first == planRunId() }?.second ?: current.planMode
                updateState { copy(planMode = fallback) }
                showError(error, "Plan mode could not be updated")
            }
        })
    }

    private fun setSessionRiskMode(riskMode: String) {
        val normalized = normalizeSelectableRiskMode(riskMode) ?: return
        val current = mutableState.value
        if (current.workbenchExecutionPolicyLocked) return
        val previous = current.sessionRiskMode
        if (previous == normalized) return
        val sessionId = current.sessionId
        val fixed = selectedRepository ?: activeRepository()
        val generation = sessionGeneration
        val reqEditGeneration = ++riskModeEditGeneration
        updateState { copy(sessionRiskMode = normalized) }
        if (sessionId == null || fixed == null || fixed !== activeRepository()) return
        sessionRiskModeUpdateJob?.cancel()
        sessionRiskModeUpdateJob = viewModelScope.launch {
            try {
                val effective = normalizeSelectableRiskMode(fixed.updateSessionRiskMode(sessionId, normalized))
                    ?: normalized
                if (activeRepository() === fixed && sessionGeneration == generation && riskModeEditGeneration == reqEditGeneration) {
                    val policyLocked = effective == "safe" && normalized != "safe"
                    updateState {
                        copy(
                            sessionRiskMode = effective,
                            workbenchExecutionPolicyLocked = workbenchExecutionPolicyLocked || policyLocked,
                        )
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (activeRepository() === fixed && sessionGeneration == generation && riskModeEditGeneration == reqEditGeneration) {
                    updateState { copy(sessionRiskMode = previous) }
                    showError(error, "Approval mode could not be updated")
                }
            }
        }
    }

    private fun resolveApproval(approvalId: String, approve: Boolean, decisionOverride: String? = null) {
        val sessionId = mutableState.value.sessionId ?: return
        val fixed = selectedRepository ?: return
        if (fixed !== activeRepository()) return
        val generation = sessionGeneration
        val visibleApproval = synchronized(approvalResolutionLock) {
            val current = mutableState.value
            if (current.resolvingApprovalId != null || approvalId in uncertainApprovals[fixed to sessionId].orEmpty() ||
                (current.approval?.id != approvalId && current.activeDecision?.id != approvalId)) {
                return
            } else {
                mutableState.value = current.copy(resolvingApprovalId = approvalId, error = null,
                    activeDecision = current.activeDecision?.let {
                        if (it.id == approvalId) it.copy(isSubmitting = true, submissionError = null) else it
                    })
                current.approval?.takeIf { it.id == approvalId }
            }
        }
        viewModelScope.launch {
            var decisionSent = false
            try {
                val decision = decisionOverride?.takeIf { it.isNotBlank() } ?: if (approve) "approve" else "deny"
                val confirmationDecision = if (approve) "approve" else "deny"
                val pending = fixed.findPendingApproval(sessionId, approvalId)
                    ?.takeIf { it.status == "pending" } ?: error("This request is no longer pending.")
                val runId = pending.runId
                val batchId = pending.batchId
                if (batchId != null || visibleApproval?.batchId != null) {
                    val latest = pending.toUiState()
                    require(!runId.isNullOrBlank() && !batchId.isNullOrBlank() && visibleApproval != null &&
                        latest.retainBatchSelection(visibleApproval) == visibleApproval) {
                        "The approval changed. Review the current request before deciding."
                    }
                    // A category endpoint interprets an empty selection as a denial.
                    // Structured decisions have a separate intent and are validated by the repository.
                    if (approve && pending.kind == "privileged_batch_request") {
                        require(visibleApproval.actions.any { it.selected }) { "Select an operation to approve." }
                    }
                }
                if (runId != null && batchId != null && pending.kind == "approved_action_batch_request") {
                    val decisions = pending.actions.map { action ->
                        ApprovalActionDecision(
                            actionId = action.id,
                            decision = if (approve && visibleApproval?.actions?.firstOrNull { it.id == action.id }?.selected == true) {
                                "approve"
                            } else {
                                "deny"
                            },
                        )
                    }
                    // The passkey checkpoint follows the server-projected
                    // needsPasskey flag, not the execution class: with the
                    // owner-click policy a host action is approved by the
                    // explicit owner click alone.
                    val selectedHostActionIds = if (approve) {
                        decisions.filter { it.decision == "approve" }
                            .mapNotNull { decision ->
                                pending.actions.firstOrNull { it.id == decision.actionId }
                                    ?.takeIf { it.needsPasskey }
                                    ?.id
                            }
                    } else emptyList()
                    val resolutionRequestId = newRequestId()
                    val proof = if (selectedHostActionIds.isNotEmpty()) {
                        val provider = passkeyProvider ?: error("Passkey approval requires the Android system credential provider")
                        val challenge = fixed.createApprovedActionWebAuthnChallenge(
                            runId = runId,
                            batchId = batchId,
                            selectedActionIds = selectedHostActionIds,
                            requestId = resolutionRequestId,
                        )
                        provider(challenge.toString())
                    } else null
                    decisionSent = true
                    fixed.resolveApprovedActionBatchWithProof(
                        sessionId = sessionId,
                        runId = runId,
                        batchId = batchId,
                        decisions = decisions,
                        approvalIntent = if (approve) "approve" else "deny",
                        webauthnProof = proof,
                        requestId = resolutionRequestId,
                    )
                } else if (runId != null && batchId != null) {
                    require(!approve || pending.executorUnavailableReasonCode != "macos_administrator_unavailable") {
                        "Managed administrator execution is not available on this Mac"
                    }
                    val categoryActions = pending.actions.filter { it.state in setOf("proposed", "classified", "waiting_user") }.groupBy { action ->
                        action.category?.takeIf { it.isNotBlank() } ?: "privileged_other"
                    }.filterKeys { it == "privileged_other" || it == "destructive_delete" }
                    if (categoryActions.isEmpty()) {
                        // In-scope software installs are resolved by the
                        // server's install-auto path. They may briefly be
                        // present in a replayed request event, but they are
                        // not a user approval category.
                        refreshSession(sessionId)
                        return@launch
                    }
                    for ((category, actions) in categoryActions) {
                        val checkedOpIds = if (approve) {
                            actions.filter { action ->
                                visibleApproval?.actions?.firstOrNull { it.id == action.id }?.selected == true
                            }.map { it.id }
                        } else emptyList()
                        val resolutionRequestId = newRequestId()
                        // Legacy privileged-category batches carry a
                        // server-projected passkeyRequired flag; absent means
                        // required (safe default for persisted approvals).
                        val proof = if (checkedOpIds.isNotEmpty() && pending.passkeyRequired) {
                            val provider = passkeyProvider ?: error("Passkey approval requires the Android system credential provider")
                            val challenge = fixed.createPrivilegedCategoryWebAuthnChallenge(
                                runId = runId,
                                batchId = batchId,
                                category = category,
                                checkedOpIds = checkedOpIds,
                                requestId = resolutionRequestId,
                            )
                            provider(challenge.toString())
                        } else null
                        decisionSent = true
                        fixed.resolvePrivilegedCategory(
                            sessionId = sessionId,
                            runId = runId,
                            batchId = batchId,
                            category = category,
                            checkedOpIds = checkedOpIds,
                            webauthnProof = proof,
                            requestId = resolutionRequestId,
                        )
                    }
                } else if (runId != null) {
                    decisionSent = true
                    fixed.resolveRuntimeApproval(runId, approvalId, decision)
                } else {
                    decisionSent = true
                    fixed.decideConfirmation(sessionId, approvalId, confirmationDecision)
                }
                try {
                    fixed.retireStaleApproval(sessionId, approvalId)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Throwable) {
                    // Keep the acknowledged server decision successful even if local cleanup fails.
                }
                if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                    updateState {
                        copy(approval = approval?.takeUnless { it.id == approvalId },
                            activeDecision = activeDecision?.takeUnless { it.id == approvalId },
                            resolvingApprovalId = resolvingApprovalId?.takeUnless { it == approvalId })
                    }
                    launch { refreshSession(sessionId, generation) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (error.isTerminalApprovalFailure()) {
                    try {
                        fixed.retireStaleApproval(sessionId, approvalId)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Throwable) {
                        // The terminal server result still makes this local approval unusable.
                    }
                    if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
                    updateState {
                        copy(
                            approval = approval?.takeUnless { it.id == approvalId },
                            activeDecision = activeDecision?.takeUnless { it.id == approvalId },
                            resolvingApprovalId = null,
                            error = null,
                        )
                    }
                    try { fixed.refreshEvents(sessionId) } catch (cancelled: CancellationException) { throw cancelled } catch (_: Throwable) {}
                    return@launch
                }
                if (decisionSent && (error.isAmbiguousApprovalSubmission() || isRecoverableConnectionError(error))) {
                    uncertainApprovals.getOrPut(fixed to sessionId) { mutableSetOf() }.add(approvalId)
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState { copy(approvalOutcomeUnknownId = approvalId, error = null) }
                        launch { refreshSession(sessionId, generation) }
                    }
                    return@launch
                }
                if (selectedRepository !== fixed || !isCurrentSession(sessionId, generation)) return@launch
                mutableState.update { state ->
                    state.copy(activeDecision = state.activeDecision?.let {
                        if (it.id == approvalId) it.copy(submissionError = error.message ?: "Approval could not be resolved") else it
                    })
                }
                showError(error, "Approval could not be resolved")
            } finally {
                mutableState.update { state ->
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation) && state.resolvingApprovalId == approvalId) state.copy(resolvingApprovalId = null,
                        activeDecision = state.activeDecision?.let {
                            if (it.id == approvalId) it.copy(isSubmitting = false) else it
                        }) else state
                }
            }
        }
    }

    private fun retry() {
        val fixed = activeRepository() ?: return
        val sessionId = mutableState.value.sessionId
        val generation = sessionGeneration
        val hasUncertainApproval = sessionId != null && uncertainApprovals.containsKey(fixed to sessionId)
        if (hasUncertainApproval && mutableState.value.approvalRechecking) return
        updateState { copy(error = null, approvalRechecking = hasUncertainApproval) }
        viewModelScope.launch {
            try {
                if (sessionId != null) {
                    val key = fixed to sessionId
                    val cleared = mutableSetOf<String>()
                    for (uncertainId in uncertainApprovals[key]?.toList().orEmpty()) {
                        when (fixed.recoverPendingApproval(sessionId, uncertainId)) {
                            ApprovalRecoveryResult.Submitted -> {
                                fixed.retireStaleApproval(sessionId, uncertainId)
                                uncertainApprovals[key]?.remove(uncertainId)
                                cleared.add(uncertainId)
                            }
                            ApprovalRecoveryResult.Stale -> {
                                fixed.retireStaleApproval(sessionId, uncertainId)
                                uncertainApprovals[key]?.remove(uncertainId)
                                cleared.add(uncertainId)
                            }
                            ApprovalRecoveryResult.Partial -> {
                                // A privileged batch can contain further unresolved categories.
                                if (fixed.refreshEvents(sessionId) is RefreshResult.Applied) {
                                    fixed.refreshSessionDetail(sessionId)
                                    uncertainApprovals[key]?.remove(uncertainId)
                                    cleared.add(uncertainId)
                                }
                            }
                            ApprovalRecoveryResult.Rejected -> {
                                // A definite client rejection did not accept the retained decision.
                                // Refresh first so a request resolved elsewhere is not offered again.
                                if (fixed.refreshEvents(sessionId) is RefreshResult.Applied) {
                                    fixed.refreshSessionDetail(sessionId)
                                    uncertainApprovals[key]?.remove(uncertainId)
                                    cleared.add(uncertainId)
                                }
                            }
                            ApprovalRecoveryResult.Missing -> {
                                // Absence of a local operation says nothing about server acceptance.
                                if (fixed.refreshEvents(sessionId) is RefreshResult.Applied) {
                                    fixed.refreshSessionDetail(sessionId)
                                    if (fixed.findPendingApproval(sessionId, uncertainId)?.status != "pending") {
                                        uncertainApprovals[key]?.remove(uncertainId)
                                        cleared.add(uncertainId)
                                    }
                                }
                            }
                            ApprovalRecoveryResult.Sending, ApprovalRecoveryResult.Unknown -> Unit
                        }
                    }
                    if (uncertainApprovals[key].isNullOrEmpty()) uncertainApprovals.remove(key)
                    if (selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState {
                            val remaining = uncertainApprovals[key].orEmpty()
                            copy(approvalOutcomeUnknownId = approval?.id?.takeIf { it in remaining }
                                ?: activeDecision?.approvalId?.takeIf { it in remaining } ?: remaining.firstOrNull(),
                                activeDecision = activeDecision?.let { decision ->
                                    if (decision.approvalId in cleared) decision.copy(isSubmitting = false) else decision
                                })
                        }
                    }
                }
                if (sessionId != null) {
                    for (turn in fixed.pendingDerivedTurns(sessionId)) {
                        fixed.reconcileDerivedTurn(sessionId, turn.parentRequestId, turn.edited)
                    }
                    if (fixed.pendingDerivedTurns(sessionId).isNotEmpty() && selectedRepository === fixed && isCurrentSession(sessionId, generation)) {
                        updateState { copy(error = "A previous edit or regeneration is still awaiting confirmation.") }
                    }
                }
                fixed.refreshSessions()
                clearRecoverableErrorOnSuccess()
                val current = mutableState.value
                if (!current.runtimePickerOpen && (
                        current.runtimeCatalog.tools.isEmpty() ||
                            current.runtimeModel == null ||
                            current.runtimeModelsError != null
                    )
                ) {
                    loadAndResolveRuntimeWithRetry(fixed)
                }
                // A successful explicit recheck restores the ability to stop
                // a task that the computer still reports as running. It never
                // replays either the original message or the stop command.
                sessionId?.let { id ->
                    val unknownRuns = stopRequests.filter { (key, value) ->
                        key.first === fixed && key.second == id && value.state == StopRequestState.OutcomeUnknown
                    }.keys.toList()
                    for (key in unknownRuns) {
                        fixed.loadRunProjection(key.third)
                        if (stopRequests[key]?.state == StopRequestState.OutcomeUnknown) stopRequests.remove(key)
                    }
                    if (selectedRepository === fixed && isCurrentSession(id, generation)) {
                        updateState { this }
                        refreshSession(id, generation)
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (activeRepository() === fixed && sessionGeneration == generation) showError(error, "Sessions could not be loaded")
            } finally {
                if (selectedRepository === fixed && sessionGeneration == generation && mutableState.value.sessionId == sessionId) {
                    updateState { copy(approvalRechecking = false) }
                }
            }
        }
    }

    private fun submitPlanAction(event: ChatEvent.PlanAction) {
        val (planId, action, text) = event
        val feedback = if (action == "revise") text.trim() else ""
        if (planId.isBlank() || (action != "execute" && (action != "revise" || feedback.isEmpty()))) return
        val current = mutableState.value
        val sessionId = current.sessionId ?: return
        val fixed = selectedRepository ?: return
        val key = fixed to sessionId
        if (fixed !== activeRepository() || key in planSubmissions) return
        if (current.connection != AgentConnectionStatus.Connected) {
            publishError("Connect a computer before submitting a plan.", clearWhenConnected = true)
            return
        }
        val plan = current.planForAction()?.takeIf { it.planId == planId } ?: return
        val generation = sessionGeneration
        val revision = planEditGeneration
        val previousRun = planRunId()
        // A replay after a lost response (including an outbox retry) must
        // address the same decision, even after the screen has been reopened.
        val identity = listOf(sessionId, planId, plan.revision, plan.stateSeq, action, feedback)
            .joinToString(separator = "") { "${it.toString().length}:$it" }
        val requestId = "android:${java.util.UUID.nameUUIDFromBytes(identity.toByteArray())}"
        val submission = PlanSubmission(planId, plan.stateSeq)
        planSubmissions[key] = submission
        updateState { copy(error = null) }
        viewModelScope.launch {
            try {
                fixed.submitPlanAction(
                    sessionId = sessionId,
                    planId = planId,
                    action = action,
                    text = feedback,
                    requestId = requestId,
                )
                // Keep the buttons locked through the gap between the POST
                // acknowledgement and Room projecting the new plan state.
                planSubmissions[key] = submission.copy(accepted = true)
                if (!isCurrentSession(sessionId, generation)) return@launch
                if (revision == planEditGeneration) {
                    acceptPlanSelection(revision, previousRun)
                    updateState { copy(planMode = action == "revise") }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Throwable) {
                if (isCurrentSession(sessionId, generation)) showError(error, "Plan action could not be submitted")
                return@launch
            } finally {
                if (planSubmissions[key] === submission) planSubmissions.remove(key)
                if (selectedRepository === fixed && isCurrentSession(sessionId)) updateState { this }
            }
            refreshSession(sessionId, generation)
        }
    }

    private fun ChatUiState.planForAction(): TimelineItem.Plan? {
        if (sessionId == null || timelineSessionId != sessionId || historyLoading ||
            connection != AgentConnectionStatus.Connected || pendingPlanId != null ||
            submittingDerivedTurn || runtimeResolving || pendingTurn?.state == PendingTurnState.Sending ||
            acceptedTurns.isNotEmpty() || queuedMessages.isNotEmpty() || submittingAsyncQuestionIds.isNotEmpty() ||
            approval != null || resolvingApprovalId != null || approvalOutcomeUnknownId != null ||
            activeDecision != null || runStatus == AgentRunStatus.Working) return null
        val plan = timelineItems.lastOrNull { it is TimelineItem.Plan && !it.planIntent.equals("progress", true) }
            as? TimelineItem.Plan ?: return null
        if (!plan.awaitsPlanDecision()) return null
        // WaitingApproval also represents a plan decision. Only that state
        // may coexist with an active projection, never a tool approval.
        val activity = serverRunActivity
        if (activity != null && activeRunActivityStatus(activity) != null &&
            (activity.stringValue("state") != "awaiting_decision" ||
                activity.stringValue("runId")?.let { it != plan.runId } == true ||
                activity.stringValue("planId")?.let { it != plan.planId } == true)) return null
        return plan
    }

    private fun ChatUiState.currentPendingPlanId(): String? {
        val fixed = selectedRepository ?: return null
        val id = sessionId ?: return null
        val key = fixed to id
        val submission = planSubmissions[key] ?: return null
        if (submission.accepted && timelineSessionId == id && !historyLoading &&
            timelineItems.none { it is TimelineItem.Plan && it.planId == submission.planId &&
                it.stateSeq == submission.sequence && it.awaitsPlanDecision() }) {
            planSubmissions.remove(key)
            return null
        }
        return submission.planId
    }

    private fun updateConnection(connection: RuntimeConnectionState) {
        updateState {
            val recovered = connection == RuntimeConnectionState.Connected && clearErrorWhenConnected
            copy(
                connection = connection.toAgentConnectionStatus(),
                error = if (recovered) null else error,
                clearErrorWhenConnected = if (recovered) false else clearErrorWhenConnected,
            )
        }
    }

    private fun showError(error: Throwable, fallback: String) {
        if (requiresDeviceReauthentication(error)) {
            updateState { copy(connection = AgentConnectionStatus.AuthenticationRequired, error = "Authentication required. Pair this Android device again.") }
            return
        }
        val detail = error.message?.takeIf { it.isNotBlank() } ?: fallback
        publishError(
            "$fallback: $detail",
            clearWhenConnected = isRecoverableConnectionError(error),
        )
    }

    private fun clearRecoverableErrorOnSuccess() {
        if (!mutableState.value.clearErrorWhenConnected) return
        updateState {
            copy(error = null, clearErrorWhenConnected = false)
        }
    }

    private fun isRecoverableConnectionError(error: Throwable): Boolean {
        var current: Throwable? = error
        repeat(4) {
            val candidate = current ?: return false
            val recoverable = candidate is java.io.IOException ||
                (candidate is SessionRepositoryException && (
                    candidate.code in RECOVERABLE_CONNECTION_ERROR_CODES ||
                        (candidate.retryable && candidate.statusCode in setOf(0, 408, 429, 500, 502, 503, 504))
                    )) ||
                (candidate is com.andysagent.ragent.core.network.ApiException && (
                    candidate.code in RECOVERABLE_CONNECTION_ERROR_CODES ||
                        candidate.statusCode in setOf(0, 408, 429, 500, 502, 503, 504)
                    )) ||
                RECOVERABLE_CONNECTION_ERROR_MESSAGES.any { marker ->
                    candidate.message.orEmpty().contains(marker, ignoreCase = true)
                }
            if (recoverable) return true
            current = candidate.cause
        }
        return false
    }

    private fun publishError(detail: String, clearWhenConnected: Boolean) {
        mutableState.update { state ->
            state.copy(
                error = detail,
                clearErrorWhenConnected = clearWhenConnected,
            ).projectCurrentAction()
        }
    }

    private fun currentStopRunId(state: ChatUiState, fixed: SessionRepository, sessionId: String): String? {
        val approvalId = state.activeDecision?.takeUnless { it.isSubmitted }?.approvalId ?: state.approval?.id
        return if (approvalId != null) approvalRunIds[Triple(fixed, sessionId, approvalId)]
        else state.serverRunActivity?.takeIf { activeRunActivityStatus(it) != null }?.stringValue("runId")
    }

    private fun updateState(
        preserveClearErrorWhenConnected: Boolean = false,
        transform: ChatUiState.() -> ChatUiState,
    ) {
        val previous = mutableState.value
        val transformed = previous.transform().copy(
            draftProjectId = newSessionProjectId,
            provisionalSessionIds = uncommittedNewSessions.keys
                .filter { it.first === selectedRepository }.mapTo(mutableSetOf()) { it.second },
        )
        val next = transformed.copy(pendingPlanId = transformed.currentPendingPlanId(), stopRequest = transformed.sessionId?.let { id ->
            selectedRepository?.let { fixed ->
                currentStopRunId(transformed, fixed, id)?.let { runId -> stopRequests[Triple(fixed, id, runId)]?.state }
            }
        } ?: StopRequestState.None)
        // A normal error must never inherit the auto-dismiss behavior of an
        // earlier connectivity error merely because an intermediate action
        // cleared the banner first.
        val normalized = when {
            next.error == null -> next.copy(clearErrorWhenConnected = false)
            next.error != previous.error && !preserveClearErrorWhenConnected -> next.copy(clearErrorWhenConnected = false)
            else -> next
        }
        val idleEvidenceChanged = normalized.sessionId != previous.sessionId ||
            normalized.timelineItems !== previous.timelineItems ||
            normalized.pendingTurn?.state != previous.pendingTurn?.state ||
            normalized.submittingDerivedTurn != previous.submittingDerivedTurn ||
            normalized.acceptedTurns != previous.acceptedTurns || normalized.queuedMessages != previous.queuedMessages ||
            normalized.serverRunActivity != previous.serverRunActivity ||
            normalized.authoritativeIdleAtSeq != previous.authoritativeIdleAtSeq || normalized.runStatus != previous.runStatus ||
            normalized.approval != previous.approval || normalized.activeDecision != previous.activeDecision
        val pending = normalized.submittingDerivedTurn ||
            normalized.pendingTurn?.state in setOf(PendingTurnState.Sending, PendingTurnState.Accepted)
        val settled = if (idleEvidenceChanged &&
            normalized.runStatus in setOf(AgentRunStatus.Working, AgentRunStatus.WaitingApproval) &&
            normalized.authoritativeIdleAtSeq > 0L && !pending &&
            normalized.acceptedTurns.isEmpty() && normalized.queuedMessages.isEmpty() &&
            normalized.approval == null && normalized.activeDecision == null &&
            activeRunActivityStatus(normalized.serverRunActivity) == null &&
            latestTurnSettledByIdleCursor(normalized.timelineItems, normalized.authoritativeIdleAtSeq, allowEmpty = true)) {
            normalized.copy(runStatus = AgentRunStatus.Idle)
        } else normalized
        mutableState.value = settled.copy(actionablePlanId = settled.planForAction()?.planId).projectCurrentAction()
    }

    private fun ChatUiState.projectCurrentAction(): ChatUiState {
        // Run metrics may still describe the previous turn until the first
        // tool projection arrives. Bind activity to the current turn instead.
        val currentRunId = com.andysagent.ragent.core.timeline.latestTurnScopedRunId(timelineItems)
        val latestPrompt = timelineItems.filterIsInstance<TimelineItem.Message>()
            .lastOrNull { it.role == com.andysagent.ragent.core.timeline.TimelineRole.User }
        val scopedActivity = serverRunActivity?.takeIf { activity ->
            currentRunId != null || latestPrompt == null ||
                (!latestPrompt.requestId.isNullOrBlank() && latestPrompt.requestId == activity.stringValue("requestId"))
        }
        return copy(
            currentAction = RunActionFormatter.project(
                status = when (runStatus) {
                    AgentRunStatus.Working -> RunActionFormatter.RunActionStatus.Working
                    AgentRunStatus.WaitingApproval -> RunActionFormatter.RunActionStatus.WaitingApproval
                    else -> RunActionFormatter.RunActionStatus.Other
                },
                phase = runMetrics.phase, items = timelineItems,
                activity = scopedActivity, runId = currentRunId,
            ),
    )
    }

    private fun ChatUiState.currentRuntimeModel(): RuntimeModelOption? =
        runtimeCatalog.tools.firstOrNull { it.id == runtimeTool }?.models
            ?.firstOrNull { it.id == runtimeModel && it.provider == runtimeProvider }

    private fun RuntimeModelOption.resolveEffort(previous: String?): String? =
        previous?.takeIf { it in effortLevels } ?: defaultEffort?.takeIf { it in effortLevels } ?: effortLevels.firstOrNull()

    private fun RuntimeModelOption.effortPosition(value: String?): Float {
        if (effortLevels.size < 2) return 0f
        return effortLevels.indexOf(value).coerceAtLeast(0).toFloat() / (effortLevels.size - 1)
    }
}

@Immutable
data class ProjectsUiState(
    val projects: List<Project> = emptyList(),
    val sessions: List<Session> = emptyList(),
    val selectedProjectId: String? = null,
    val projectDialogOpen: Boolean = false,
    val projectName: String = "",
    val projectRootPath: String = "",
    val projectFolderParentPath: String? = null,
    val projectFolderChildren: List<ProjectFolder> = emptyList(),
    val projectFoldersLoading: Boolean = false,
    val projectFolderError: String? = null,
    val projectFolderCreateOpen: Boolean = false,
    val projectFolderName: String = "",
    val projectFolderCreating: Boolean = false,
    val projectInProgress: Boolean = false,
    val error: String? = null,
    /** False until the repository emits its first catalog, so surfaces can
     *  show skeletons instead of mistaking a cold start for an empty account. */
    val hydrated: Boolean = false,
    /** True only for an explicit user refresh; background invalidations stay quiet. */
    val refreshing: Boolean = false,
)

sealed interface ProjectsEvent {
    data class SelectProject(val projectId: String) : ProjectsEvent
    data object OpenProjectDialog : ProjectsEvent
    data object DismissProjectDialog : ProjectsEvent
    data class ProjectNameChanged(val value: String) : ProjectsEvent
    data class ProjectRootPathChanged(val value: String) : ProjectsEvent
    data class BrowseProjectFolder(val path: String) : ProjectsEvent
    data object BrowseProjectFolderParent : ProjectsEvent
    data object RetryProjectFolderBrowse : ProjectsEvent
    data object ToggleProjectFolderCreate : ProjectsEvent
    data class ProjectFolderNameChanged(val value: String) : ProjectsEvent
    data object CreateProjectFolder : ProjectsEvent
    data object CreateProject : ProjectsEvent
    data class MarkSessionRead(val sessionId: String, val targetId: String, val assistantAt: Long) : ProjectsEvent
    data object Refresh : ProjectsEvent
    data object Retry : ProjectsEvent
    data object DismissError : ProjectsEvent
}

class ProjectsViewModel(private val repository: SessionRepository) : ViewModel() {
    private val mutableState = MutableStateFlow(ProjectsUiState())
    val state: StateFlow<ProjectsUiState> = mutableState.asStateFlow()
    private var projectsHydrated = false
    private var sessionsHydrated = false
    private var projectFolderRequestId = 0L
    private var projectNameEdited = false
    private var projectDialogRepository: SessionRepository? = null
    private fun projectRepository() = if (repository is SwitchingSessionRepository) repository.delegate.value else repository
    private var refreshError: String? = null
    private val sessionSnapshots = mutableMapOf<String, Session>()

    init {
        viewModelScope.launch {
            repository.observeProjects().collectLatest { projects ->
                projectsHydrated = true
                updateState {
                    copy(
                        projects = projects,
                        selectedProjectId = selectedProjectId?.takeIf { id -> projects.any { it.id == id } }
                            ?: projects.firstOrNull()?.id,
                        hydrated = projectsHydrated && sessionsHydrated,
                    )
                }
            }
        }
        viewModelScope.launch {
            combine(
                repository.observeSessions(),
                repository.observeAcceptedFirstTurnSessionIds(),
            ) { sessions, acceptedIds -> sessions to acceptedIds }.collectLatest { (sessions, acceptedIds) ->
                sessionsHydrated = true
                sessions.forEach { sessionSnapshots[it.id] = it }
                val presentIds = sessions.mapTo(mutableSetOf()) { it.id }
                val retainedAccepted = acceptedIds.mapNotNull { id ->
                    if (id in presentIds) null else sessionSnapshots[id]
                }
                sessionSnapshots.keys.retainAll(presentIds + acceptedIds)
                // The server list contains authorized user-addressable root
                // sessions, including real roots with no chat messages yet.
                // An unsent new-chat draft remains in memory and has no ID.
                val listedSessions = (sessions + retainedAccepted).distinctBy { it.id }
                updateState {
                    copy(
                        sessions = listedSessions,
                        hydrated = projectsHydrated && sessionsHydrated,
                    )
                }
            }
        }
        viewModelScope.launch {
            repository.invalidations.collectLatest { hint ->
                if (hint.type in setOf("projects_invalidated", "project_invalidated", "sessions_invalidated", "session_invalidated")) refresh()
            }
        }
        viewModelScope.launch {
            var lastDelegate: SessionRepository? = null
            var hasObservedDelegate = false
            var pendingDelegateRefresh = false
            repository.observeScopedConnectionStates().collectLatest { (fixed, connection) ->
                val delegateChanged = hasObservedDelegate && fixed !== lastDelegate
                hasObservedDelegate = true
                lastDelegate = fixed
                if (delegateChanged) {
                    refreshError = null
                    sessionSnapshots.clear()
                    if (projectDialogRepository !== fixed && mutableState.value.projectDialogOpen) {
                        onEvent(ProjectsEvent.DismissProjectDialog)
                    }
                    pendingDelegateRefresh = repository is SwitchingSessionRepository && fixed != null
                    updateState { copy(error = null) }
                }
                if (fixed != null && connection == RuntimeConnectionState.Connected &&
                    (refreshError != null || pendingDelegateRefresh)) {
                    pendingDelegateRefresh = false
                    refresh(fixed)
                }
            }
        }
    }

    fun onEvent(event: ProjectsEvent) {
        when (event) {
            is ProjectsEvent.SelectProject -> updateState { copy(selectedProjectId = event.projectId) }
            ProjectsEvent.OpenProjectDialog -> {
                projectDialogRepository = projectRepository()
                projectNameEdited = false
                updateState {
                    copy(
                        projectDialogOpen = true,
                        projectInProgress = false,
                        projectName = "",
                        projectRootPath = "",
                        projectFolderParentPath = null,
                        projectFolderChildren = emptyList(),
                        projectFoldersLoading = true,
                        projectFolderError = null,
                        projectFolderCreateOpen = false,
                        projectFolderName = "",
                        projectFolderCreating = false,
                        error = null,
                    )
                }
                browseProjectFolder("~")
            }
            ProjectsEvent.DismissProjectDialog -> {
                projectDialogRepository = null
                projectFolderRequestId += 1
                updateState { copy(projectDialogOpen = false, projectFoldersLoading = false, projectFolderCreateOpen = false) }
            }
            is ProjectsEvent.ProjectNameChanged -> {
                projectNameEdited = event.value.isNotBlank()
                updateState { copy(projectName = event.value) }
            }
            is ProjectsEvent.ProjectRootPathChanged -> {
                // A late response for the initial home folder must not replace the user's selection.
                projectFolderRequestId += 1
                updateState {
                    copy(
                        projectRootPath = event.value,
                        projectName = if (projectNameEdited) projectName else event.value.folderDisplayName(),
                        projectFoldersLoading = false,
                        projectFolderError = null,
                    )
                }
            }
            is ProjectsEvent.BrowseProjectFolder -> browseProjectFolder(event.path)
            ProjectsEvent.BrowseProjectFolderParent -> mutableState.value.projectFolderParentPath?.let(::browseProjectFolder)
            ProjectsEvent.RetryProjectFolderBrowse -> browseProjectFolder(mutableState.value.projectRootPath)
            ProjectsEvent.ToggleProjectFolderCreate -> updateState {
                copy(projectFolderCreateOpen = !projectFolderCreateOpen, projectFolderName = "", projectFolderError = null)
            }
            is ProjectsEvent.ProjectFolderNameChanged -> updateState { copy(projectFolderName = event.value) }
            ProjectsEvent.CreateProjectFolder -> createProjectFolder()
            ProjectsEvent.CreateProject -> createProject()
            is ProjectsEvent.MarkSessionRead -> {
                val fixed = if (repository is SwitchingSessionRepository) repository.delegate.value else repository
                if (fixed == null || fixed.runtimeTargetId != event.targetId) return
                viewModelScope.launch { fixed.markSessionReviewed(event.sessionId, event.assistantAt) }
            }
            ProjectsEvent.Refresh -> requestRefresh()
            ProjectsEvent.Retry -> requestRefresh()
            ProjectsEvent.DismissError -> updateState { copy(error = null) }
        }
    }

    fun createProject(onCreated: ((String) -> Unit)? = null) {
        val fixed = projectDialogRepository?.takeIf { it === projectRepository() } ?: return
        val current = mutableState.value
        val rootPath = current.projectRootPath.trim()
        if (rootPath.isBlank()) { updateState { copy(error = "Enter a project folder before creating it.") }; return }
        updateState { copy(projectInProgress = true, error = null) }
        viewModelScope.launch {
            try {
                val created = fixed.createProject(current.projectName.trim(), rootPath)
                if (fixed !== projectDialogRepository) return@launch
                projectDialogRepository = null
                updateState { copy(projectDialogOpen = false, projectName = "", projectRootPath = "", projectInProgress = false) }
                onCreated?.invoke(created.id)
                refresh()
            } catch (error: Throwable) {
                updateState { copy(projectInProgress = false, error = error.message ?: "Project could not be created") }
            }
        }
    }

    private fun requestRefresh() {
        if (mutableState.value.refreshing) return
        updateState { copy(error = null, refreshing = true) }
        viewModelScope.launch {
            refresh()
            updateState { copy(refreshing = false) }
        }
    }

    private fun browseProjectFolder(path: String) {
        val fixed = projectDialogRepository?.takeIf { it === projectRepository() } ?: return
        val requestedPath = path.trim().ifBlank { "~" }
        val requestId = ++projectFolderRequestId
        updateState {
            copy(
                projectRootPath = requestedPath,
                projectFolderParentPath = null,
                projectFolderChildren = emptyList(),
                projectFoldersLoading = true,
                projectFolderError = null,
            )
        }
        viewModelScope.launch {
            try {
                val browser = fixed.browseProjectFolders(requestedPath)
                if (requestId != projectFolderRequestId || !mutableState.value.projectDialogOpen) return@launch
                updateState {
                    copy(
                        projectRootPath = browser.path,
                        projectFolderParentPath = browser.parentPath,
                        projectFolderChildren = browser.children,
                        projectFoldersLoading = false,
                        projectFolderError = null,
                        projectName = if (projectNameEdited) projectName else browser.path.folderDisplayName(),
                    )
                }
            } catch (error: Throwable) {
                if (requestId != projectFolderRequestId || !mutableState.value.projectDialogOpen) return@launch
                updateState {
                    copy(
                        projectFoldersLoading = false,
                        projectFolderError = error.message ?: "Folder list could not be loaded",
                    )
                }
            }
        }
    }

    private fun createProjectFolder() {
        val fixed = projectDialogRepository?.takeIf { it === projectRepository() } ?: return
        val current = mutableState.value
        val name = current.projectFolderName.trim()
        if (name.isBlank() || name == "." || name == ".." || name.contains('/') || name.contains('\\')) {
            updateState { copy(projectFolderError = "Enter a single folder name.") }
            return
        }
        val parentPath = current.projectRootPath.trim()
        if (parentPath.isBlank()) return
        updateState { copy(projectFolderCreating = true, projectFolderError = null) }
        viewModelScope.launch {
            try {
                val folder = fixed.createProjectFolder(parentPath, name)
                if (fixed !== projectDialogRepository) return@launch
                updateState { copy(projectFolderCreateOpen = false, projectFolderName = "", projectFolderCreating = false) }
                browseProjectFolder(folder.path)
            } catch (error: Throwable) {
                updateState {
                    copy(
                        projectFolderCreating = false,
                        projectFolderError = error.message ?: "Folder could not be created",
                    )
                }
            }
        }
    }

    private suspend fun refresh(
        target: SessionRepository = repository,
        allowRecoveryRetry: Boolean = true,
    ) {
        try {
            coroutineScope {
                val projectsRefresh = async { target.refreshProjects() }
                val sessionsRefresh = async { target.refreshSessions() }
                awaitAll(projectsRefresh, sessionsRefresh)
            }
            if (repository is SwitchingSessionRepository && repository.delegate.value !== target) return
            val previous = refreshError
            refreshError = null
            if (previous != null) updateState { if (error == previous) copy(error = null) else this }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Throwable) {
            if (repository is SwitchingSessionRepository && repository.delegate.value !== target) return
            val message = failure.message ?: "Projects could not be loaded"
            refreshError = message
            updateState { copy(error = message) }
            // A failed call may finish after the Connected event has already
            // arrived. Recheck once, without an unbounded retry loop.
            if (allowRecoveryRetry && target.connectionState.value == RuntimeConnectionState.Connected) {
                viewModelScope.launch { kotlinx.coroutines.delay(500); refresh(target = target, allowRecoveryRetry = false) }
            }
        }
    }

    private fun updateState(transform: ProjectsUiState.() -> ProjectsUiState) {
        mutableState.value = mutableState.value.transform()
    }
}

private fun String.folderDisplayName(): String {
    val trimmed = trim().trimEnd('/', '\\')
    return trimmed.substringAfterLast('/', trimmed.substringAfterLast('\\')).ifBlank { "Project" }
}

@Immutable
data class ComputersUiState(
    val connection: AgentConnectionStatus = AgentConnectionStatus.Disconnected,
    val computers: List<Computer> = emptyList(),
    val pairingOpen: Boolean = false,
    val pairingUri: String = "",
    val pairingDeviceName: String = "Android device",
    val pairingInProgress: Boolean = false,
    val error: String? = null,
)

sealed interface ComputersEvent {
    data object OpenPairing : ComputersEvent
    data object DismissPairing : ComputersEvent
    data class PairingUriChanged(val value: String) : ComputersEvent
    data class PairingDeviceNameChanged(val value: String) : ComputersEvent
    data object Pair : ComputersEvent
    data object Retry : ComputersEvent
    data object DismissError : ComputersEvent
}

class ComputersViewModel(
    private val repository: SessionRepository,
    private val pairAction: suspend (pairingUri: String, deviceName: String) -> Unit = { _, _ -> },
) : ViewModel() {
    private val mutableState = MutableStateFlow(ComputersUiState())
    val state: StateFlow<ComputersUiState> = mutableState.asStateFlow()
    private var refreshError: String? = null

    init {
        viewModelScope.launch { repository.observeComputers().collectLatest { computers -> updateState { copy(computers = computers) } } }
        viewModelScope.launch { repository.connectionState.collectLatest { connection ->
            updateState { copy(connection = connection.toAgentConnectionStatus()) }
            if (connection == RuntimeConnectionState.Connected && refreshError != null) refresh()
        } }
        viewModelScope.launch {
            repository.invalidations.collectLatest { hint ->
                if (hint.type in setOf("computers_invalidated", "devices_invalidated", "device_invalidated")) refresh()
                if (hint.type == "authentication_required") updateState { copy(connection = AgentConnectionStatus.AuthenticationRequired) }
            }
        }
    }

    fun onEvent(event: ComputersEvent) {
        when (event) {
            ComputersEvent.OpenPairing -> updateState { copy(pairingOpen = true, error = null) }
            ComputersEvent.DismissPairing -> updateState { copy(pairingOpen = false) }
            is ComputersEvent.PairingUriChanged -> updateState { copy(pairingUri = event.value) }
            is ComputersEvent.PairingDeviceNameChanged -> updateState { copy(pairingDeviceName = event.value) }
            ComputersEvent.Pair -> pair()
            ComputersEvent.Retry -> { updateState { copy(error = null) }; viewModelScope.launch { refresh() } }
            ComputersEvent.DismissError -> updateState { copy(error = null) }
        }
    }

    private fun pair() {
        val current = mutableState.value
        val uri = current.pairingUri.trim()
        val name = current.pairingDeviceName.trim()
        if (uri.isBlank() || name.isBlank()) { updateState { copy(error = "Enter the pairing URI and device name.") }; return }
        updateState { copy(pairingInProgress = true, error = null) }
        viewModelScope.launch {
            try {
                pairAction(uri, name)
                updateState { copy(pairingOpen = false, pairingUri = "", pairingInProgress = false) }
                refresh()
            } catch (error: Throwable) {
                updateState { copy(pairingInProgress = false, error = error.message ?: "Pairing failed") }
            }
        }
    }

    private suspend fun refresh(allowRecoveryRetry: Boolean = true) {
        try {
            repository.refreshComputers()
            val previous = refreshError
            refreshError = null
            if (previous != null) updateState { if (error == previous) copy(error = null) else this }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Throwable) {
            val message = failure.message ?: "Computers could not be loaded"
            refreshError = message
            updateState { copy(error = message) }
            if (allowRecoveryRetry && repository.connectionState.value == RuntimeConnectionState.Connected) {
                viewModelScope.launch { kotlinx.coroutines.delay(500); refresh(allowRecoveryRetry = false) }
            }
        }
    }

    private fun updateState(transform: ComputersUiState.() -> ComputersUiState) {
        mutableState.value = mutableState.value.transform()
    }
}

class AppShellViewModelFactory(private val repository: SessionRepository) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T = AppShellViewModel(repository) as T

    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>, extras: CreationExtras): T =
        AppShellViewModel(repository, extras.createSavedStateHandle()) as T
}

class ChatViewModelFactory(
    private val repository: SessionRepository,
    private val passkeyProvider: (suspend (String) -> WebAuthnProofDto)? = null,
    private val readRuntimeCache: suspend (String, String?) -> RuntimeSelection? = { _, _ -> null },
    private val writeRuntimeCache: suspend (String, String?, RuntimeSelection) -> Unit = { _, _, _ -> },
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T = ChatViewModel(repository, passkeyProvider, readRuntimeCache, writeRuntimeCache) as T
}

/** Dispatches a listed project/session event when the target matches, or surfaces a list-action error instead of dropping it. */
fun ChatViewModel.dispatchListedActionForTarget(
    eventTargetId: String?,
    currentTargetId: String?,
    actionName: String,
    entityId: String,
    mismatchMessage: String,
    event: ChatEvent,
): Boolean {
    if (eventTargetId == currentTargetId) {
        onEvent(event)
        return true
    }
    runCatching {
        Log.w(
            "WorkbenchListActions",
            "Rejected listed action due to target mismatch: action=$actionName entityId=$entityId " +
                "eventTarget=${eventTargetId ?: "none"} currentTarget=${currentTargetId ?: "none"}",
        )
    }
    onEvent(ChatEvent.ReportListActionError(mismatchMessage))
    return false
}

class ProjectsViewModelFactory(private val repository: SessionRepository) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T = ProjectsViewModel(repository) as T
}

class ComputersViewModelFactory(
    private val repository: SessionRepository,
    private val pairAction: suspend (String, String) -> Unit = { _, _ -> },
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T = ComputersViewModel(repository, pairAction) as T
}

private fun RuntimeConnectionState.toAgentConnectionStatus(): AgentConnectionStatus = when (this) {
    RuntimeConnectionState.Connected -> AgentConnectionStatus.Connected
    RuntimeConnectionState.Connecting -> AgentConnectionStatus.Connecting
    RuntimeConnectionState.Reconnecting -> AgentConnectionStatus.Reconnecting
    RuntimeConnectionState.AuthenticationRequired -> AgentConnectionStatus.AuthenticationRequired
    RuntimeConnectionState.Error -> AgentConnectionStatus.Error
    RuntimeConnectionState.Disconnected -> AgentConnectionStatus.Disconnected
}

internal val selectableApprovalActionStates = setOf("proposed", "classified", "waiting_user")

// Room can emit the same batch again as run activity changes. Retain choices
// only for the same operation, including its command, risk and manifest.
private fun PermissionRequestUiState.retainBatchSelection(previous: PermissionRequestUiState?): PermissionRequestUiState {
    if (batchId == null || previous == null || previous.id != id || previous.batchId != batchId ||
        previous.runId != runId || previous.selectionManifestHash != selectionManifestHash) return this
    val byId = previous.actions.associateBy { it.id }
    return copy(actions = actions.map { action ->
        byId[action.id]?.takeIf { it.copy(selected = action.selected) == action } ?: action
    })
}

private fun com.andysagent.ragent.core.model.ApprovalExplanation.toUiState() =
    com.andysagent.ragent.core.agentui.ApprovalExplanationUiState(summary, reason, saferAlternative, operation, targets, conditional, partial, riskCode, providerConflict, elevated)

private fun Approval.toUiState(): PermissionRequestUiState = PermissionRequestUiState(
    id = id,
    runId = runId,
    title = title,
    reason = reason ?: "The agent is waiting for your decision before continuing.",
    saferAlternative = saferAlternative,
    approveLabel = approveLabel,
    denyLabel = denyLabel,
    batchId = batchId,
    selectionManifestHash = selectionManifestHash,
    permissionMode = permissionMode,
    expiresAt = expiresAt,
    riskLevel = riskLevel,
    command = command,
    cwd = cwd,
    filePaths = filePaths,
    grantRoot = grantRoot,
    permissionsJson = permissionsJson,
    explanation = explanation?.toUiState(),
    executorUnavailableReasonCode = executorUnavailableReasonCode,
    isBlocking = isBlocking,
    elicitation = elicitation,
    canApproveForSession = runId != null &&
        batchId == null &&
        kind == "approval_request" &&
        requestKind !in setOf("question", "plan") &&
        executorUnavailableReasonCode != "macos_administrator_unavailable" &&
        (elicitation?.resolvedKind == null || elicitation?.resolvedKind == com.andysagent.ragent.core.model.ElicitationKind.CompactToolApproval),
    canApproveAlways = canApproveAlways &&
        runId != null &&
        batchId == null &&
        kind == "approval_request" &&
        requestKind !in setOf("question", "plan") &&
        executorUnavailableReasonCode != "macos_administrator_unavailable" &&
        (elicitation?.resolvedKind == null || elicitation?.resolvedKind == com.andysagent.ragent.core.model.ElicitationKind.CompactToolApproval),
    actions = actions.filterNot { kind == "privileged_batch_request" && it.category == "software_install" }.map { action ->
        ApprovalActionUiState(
            id = action.id,
            manifestHash = action.manifestHash,
            description = action.description,
            explanation = action.explanation?.toUiState(),
            summary = action.summary ?: action.reason,
            command = action.command,
            cwd = action.cwd,
            category = action.category,
            executionClass = action.executionClass,
            state = action.state,
            risk = action.risk,
            needsPasskey = action.needsPasskey,
            selected = action.state in selectableApprovalActionStates
                && (action.category?.let { defaultSelectedByCategory[it] }?.contains(action.id)
                    ?: (action.category != "destructive_delete")),
        )
    },
)

private fun com.andysagent.ragent.core.model.SessionStatus.toAgentStatus(): AgentRunStatus = when (this) {
    com.andysagent.ragent.core.model.SessionStatus.Idle -> AgentRunStatus.Idle
    com.andysagent.ragent.core.model.SessionStatus.Working -> AgentRunStatus.Working
    com.andysagent.ragent.core.model.SessionStatus.WaitingApproval -> AgentRunStatus.WaitingApproval
    com.andysagent.ragent.core.model.SessionStatus.Completed -> AgentRunStatus.Completed
    com.andysagent.ragent.core.model.SessionStatus.Failed -> AgentRunStatus.Failed
    com.andysagent.ragent.core.model.SessionStatus.Cancelled -> AgentRunStatus.Cancelled
}
