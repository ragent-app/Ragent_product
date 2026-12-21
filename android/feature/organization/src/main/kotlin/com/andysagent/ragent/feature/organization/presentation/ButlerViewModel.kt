package com.andysagent.ragent.feature.organization.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.andysagent.ragent.core.domain.OutboundAttachment
import com.andysagent.ragent.core.network.ApiException
import com.andysagent.ragent.feature.organization.data.AssistantAttachmentRef
import com.andysagent.ragent.feature.organization.data.AssistantCapabilitiesDto
import com.andysagent.ragent.feature.organization.data.AssistantPendingApprovalDto
import com.andysagent.ragent.feature.organization.data.AssistantReadinessDto
import com.andysagent.ragent.feature.organization.data.AssistantRuntimeIssue
import com.andysagent.ragent.feature.organization.data.ButlerBucket
import com.andysagent.ragent.feature.organization.data.ButlerOverviewItemDto
import com.andysagent.ragent.feature.organization.data.ButlerOverviewResponseDto
import com.andysagent.ragent.feature.organization.data.ButlerRepository
import com.andysagent.ragent.feature.organization.data.CreateVoiceSessionRequestDto
import com.andysagent.ragent.feature.organization.data.ResponsibilitySnapshotDto
import com.andysagent.ragent.feature.organization.data.VoiceAdaptersResponseDto
import com.andysagent.ragent.feature.organization.data.AssistantRuntime
import com.andysagent.ragent.feature.organization.data.AssistantTimelineItemDto
import com.andysagent.ragent.feature.organization.data.AssistantTurnPreviewDto
import com.andysagent.ragent.feature.organization.data.assistantAgentSessionId
import com.andysagent.ragent.feature.organization.data.assistantMode
import com.andysagent.ragent.feature.organization.data.assistantRuntime
import com.andysagent.ragent.feature.organization.data.legacyAssistantTimeline
import com.andysagent.ragent.feature.organization.data.requiresRuntimeSetup
import com.andysagent.ragent.feature.organization.data.toRuntimeIssue
import com.andysagent.ragent.feature.organization.data.VoiceApprovalCardDto
import com.andysagent.ragent.feature.organization.data.VoiceAsrInputDto
import com.andysagent.ragent.feature.organization.data.VoiceHandoffDto
import com.andysagent.ragent.feature.organization.data.VoiceHandoffRequestDto
import com.andysagent.ragent.feature.organization.data.VoiceInterruptRequestDto
import com.andysagent.ragent.feature.organization.data.VoiceSessionDto
import com.andysagent.ragent.feature.organization.data.VoiceTurnDto
import com.andysagent.ragent.feature.organization.data.VoiceTurnRequestDto
import com.andysagent.ragent.feature.organization.data.VoiceTurnResponseDto
import com.andysagent.ragent.feature.organization.data.overviewItemToApprovalCard
import com.andysagent.ragent.feature.organization.voice.AsrCaptureOutcome
import com.andysagent.ragent.feature.organization.voice.ButlerAsrAdapter
import com.andysagent.ragent.feature.organization.voice.ButlerDeviceIdentity
import com.andysagent.ragent.feature.organization.voice.ButlerTtsAdapter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.UUID

enum class ButlerFilter {
    ALL,
    IN_PROGRESS,
    AWAITING_DECISION,
    DELIVERED_ARTIFACTS,
    BLOCKED_AND_ALERTS,
}

enum class ButlerVoicePhase {
    IDLE,
    CREATING_SESSION,
    LISTENING,
    THINKING,
    SPEAKING,
    INTERRUPTED,
    ASR_ERROR,
    AWAITING_APPROVAL,
}

data class AssistantDraftMessage(
    val text: String,
    val attachments: List<OutboundAttachment>,
    val id: String = UUID.randomUUID().toString(),
)

// Local until POST /turn returns. Never insert a provisional turn into server history.
class HomeTurn(
    val key: String,
    val text: String,
    val fromVoice: Boolean,
    val runtime: AssistantRuntime?,
    val attachments: List<OutboundAttachment> = emptyList(),
) {
    // A follow-up belongs to this request, even while its home session is being created.
    internal val steerSession = CompletableDeferred<String?>()
    internal var followUp: AssistantDraftMessage? = null

    // Token updates do not invalidate the shell or history. A user node at the
    // tail starts a new wait within this answer, without a new scroll anchor.
    private val response = MutableStateFlow<List<AssistantTimelineItemDto>>(emptyList())
    val preview = response.asStateFlow()
    private val currentActivity = MutableStateFlow<String?>("")
    val activity = currentActivity.asStateFlow()
    internal fun showPreview(snapshot: AssistantTurnPreviewDto) {
        if (snapshot.timeline != null) response.value = snapshot.timeline
        else if (snapshot.responseText.isNotBlank()) response.value = legacyAssistantTimeline(snapshot.responseText)
        currentActivity.value = when (response.value.lastOrNull { it.text.isNotBlank() || it.attachments.isNotEmpty() }?.role) {
            "assistant" -> null
            "user" -> ""
            else -> when (val action = snapshot.activity) {
                "overview", "sessions", "runtime", "approval" -> action
                else -> ""
            }
        }
    }
}

data class ButlerUiState(
    val assistantAvailable: Boolean? = null,
    val assistantLegacyHost: Boolean = false,
    val assistantLookupFailed: Boolean = false,
    val assistantRuntimeSupported: Boolean = false,
    val assistantSteerSupported: Boolean = false,
    val assistantAttachmentsSupported: Boolean = false,
    val draftAttachments: List<OutboundAttachment> = emptyList(),
    val attachmentLimitExceeded: Boolean = false,
    val attachmentUploadFailed: Boolean = false,
    val optimisticSteers: List<AssistantDraftMessage> = emptyList(),
    val failedSteer: AssistantDraftMessage? = null,
    val steeringInFlight: Boolean = false,
    val steeringFailed: Boolean = false,
    val assistantRuntimeWritable: Boolean = false,
    val assistantRuntimeSaving: Boolean = false,
    val assistantRuntimeFailure: AssistantRuntime? = null,
    val assistantRuntimeIssue: AssistantRuntimeIssue? = null,
    val assistantMode: String? = null,
    val assistantConfigVersion: Long? = null,
    val assistantReadiness: AssistantReadinessDto? = null,
    val supportsAgentSession: Boolean = false,
    val assistantCapabilities: AssistantCapabilitiesDto? = null,
    val assistantAgentSessionId: String? = null,
    val assistantAgentRunId: String? = null,
    val pendingAgentApprovals: List<AssistantPendingApprovalDto> = emptyList(),
    val pendingAssistantRuntime: AssistantRuntime? = null,
    val needsProvider: Boolean = false,
    val organizationId: String = "",
    val rootSessionId: String = "",
    val overviewLoading: Boolean = false,
    val overviewError: String? = null,
    val overview: ButlerOverviewResponseDto? = null,
    val activeFilter: ButlerFilter = ButlerFilter.ALL,
    val voiceSheetOpen: Boolean = false,
    val voicePhase: ButlerVoicePhase = ButlerVoicePhase.IDLE,
    val continuousMode: Boolean = true,
    val boundResponsibilityId: String? = null,
    val boundResponsibilityTitle: String? = null,
    val voiceSession: VoiceSessionDto? = null,
    val availableSessions: List<VoiceSessionDto> = emptyList(),
    val turns: List<VoiceTurnDto> = emptyList(),
    val pendingHomeTurn: HomeTurn? = null,
    val failedHomeTurn: HomeTurn? = null,
    val handoffs: List<VoiceHandoffDto> = emptyList(),
    val responsibilitySnapshot: ResponsibilitySnapshotDto? = null,
    val adapters: VoiceAdaptersResponseDto? = null,
    val selectedAsrEngineId: String? = null,
    val selectedReasonerEngineId: String? = null,
    val selectedTtsEngineId: String? = null,
    val minConfidence: Double = 0.55,
    val rmsLevel: Float = 0f,
    val asrErrorBanner: String? = null,
    val clarificationPrompt: String? = null,
    val voiceError: String? = null,
    val handoffNotice: String? = null,
    val draftText: String = "",
    val lastInterruptedGeneration: Long? = null,
    val bargeInCount: Int = 0,
    val pendingApprovalCard: VoiceApprovalCardDto? = null,
    val pendingApprovalIdempotencyKey: String? = null,
    val approvalConfirmBusy: Boolean = false,
    val approvalConfirmError: String? = null,
    val approvalConfirmNotice: String? = null,
)

class ButlerViewModel(
    private val repository: ButlerRepository,
    private val asrAdapter: ButlerAsrAdapter,
    private val ttsAdapter: ButlerTtsAdapter,
    private val deviceIdentity: ButlerDeviceIdentity,
    private val assistantHome: Boolean = false,
    private val readReplies: () -> Boolean = { true },
) : ViewModel() {

    private val _uiState = MutableStateFlow(ButlerUiState())
    val uiState: StateFlow<ButlerUiState> = _uiState.asStateFlow()
    // Keep the draft across navigation. Never replay the prompt on a later visit.
    private val runtimeSetup = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val runtimeSetupRequests = runtimeSetup.asSharedFlow()
    private val runtimeRecovery = MutableSharedFlow<AssistantRuntimeIssue>(extraBufferCapacity = 1)
    val runtimeRecoveryRequests = runtimeRecovery.asSharedFlow()

    private val voiceMutex = Mutex()
    private var activeListenJob: Job? = null
    private var latestExpectedGeneration: Long = 0L
    private var lastSubmittedOrganizationId: String? = null

    // Only the voice controls and the ring need audio samples. A partial is
    // transient display text, never a draft or a turn sent to the computer.
    val homeVoiceLevel = asrAdapter.rmsLevel
    val homeDictation = asrAdapter.partialTranscript

    init {
        if (!assistantHome) viewModelScope.launch {
            asrAdapter.rmsLevel.collect { level ->
                _uiState.update { it.copy(rmsLevel = level) }
            }
        }
    }

    private var loadingHome: Job? = null
    private var homeConnectionGeneration = 0L
    private var supportsTurnPreview = false
    private var restoredSteer: AssistantDraftMessage? = null
    private var deferredSetup: Job? = null

    private fun ApiException.toRuntimeIssue(): AssistantRuntimeIssue? {
        val code = code
        val reason = errorDetails["reasonCode"]
        val next = errorDetails["nextAction"]
        val isAssistantError = code in setOf(
            "ASSISTANT_RUNTIME_UNAVAILABLE", "ASSISTANT_RUNTIME_INVALID",
            "ASSISTANT_INFERENCE_FAILED", "ASSISTANT_CONFIG_CONFLICT",
        ) || reason != null || next != null
        if (!isAssistantError) return null
        return AssistantRuntimeIssue(
            statusCode = statusCode,
            code = code,
            failureStage = errorDetails["failureStage"],
            reasonCode = reason ?: code,
            invalidField = errorDetails["invalidField"],
            retryable = errorDetails["retryable"] == "true" || retryable,
            nextAction = next,
            requestId = errorDetails["requestId"],
        )
    }

    fun refreshHome() {
        val state = _uiState.value
        if (!assistantHome || loadingHome?.isActive == true || state.assistantRuntimeSaving ||
            state.pendingHomeTurn != null || state.voiceSheetOpen) return
        val generation = ++homeConnectionGeneration
        loadingHome = viewModelScope.launch {
            repository.assistantConnection().onSuccess { connection ->
                currentCoroutineContext().ensureActive()
                if (generation != homeConnectionGeneration) return@onSuccess
                supportsTurnPreview = connection.supportsTurnPreview
                val idle = _uiState.value.voicePhase == ButlerVoicePhase.IDLE
                // On cold open, don't expose an empty, sendable transcript while fetching existing turns.
                val loadHistoryFirst = idle && connection.sessionId != null && state.assistantAvailable == null
                if (loadHistoryFirst) resumeVoiceSessionInternal(requireNotNull(connection.sessionId))
                val readiness = connection.readiness
                val resolvedMode = readiness?.mode ?: connection.session?.assistantMode()
                val resolvedIssue = readiness?.toRuntimeIssue()
                _uiState.update {
                    it.copy(assistantAvailable = connection.available, needsProvider = connection.needsProvider,
                        assistantLegacyHost = connection.legacyHost, assistantLookupFailed = false,
                        assistantRuntimeSupported = connection.supportsRuntime,
                        assistantSteerSupported = connection.supportsTurnSteer,
                        assistantAttachmentsSupported = connection.supportsAttachments,
                        assistantRuntimeWritable = connection.savesRuntime,
                        assistantMode = resolvedMode ?: it.assistantMode,
                        assistantConfigVersion = readiness?.configVersion ?: connection.session?.rowVersion ?: it.assistantConfigVersion,
                        assistantReadiness = readiness ?: it.assistantReadiness,
                        assistantRuntimeIssue = if (readiness != null) resolvedIssue else it.assistantRuntimeIssue,
                        supportsAgentSession = connection.supportsAgentSession,
                        assistantCapabilities = readiness?.capabilities ?: connection.capabilities ?: it.assistantCapabilities,
                        assistantAgentSessionId = connection.session?.assistantAgentSessionId() ?: it.assistantAgentSessionId,
                        voiceSession = it.voiceSession ?: connection.session.takeIf { idle },
                        pendingAssistantRuntime = it.pendingAssistantRuntime.takeIf { connection.supportsRuntime })
                }
                if (connection.sessionId != null && idle && !loadHistoryFirst) resumeVoiceSessionInternal(connection.sessionId)
            }.onFailure { error ->
                currentCoroutineContext().ensureActive()
                if (error is CancellationException) throw error
                if (generation != homeConnectionGeneration) return@onFailure
                _uiState.update {
                    val keepReady = it.assistantAvailable == true && it.voiceSession != null
                    it.copy(voiceError = error.message,
                        assistantAvailable = if (keepReady) true else false,
                        assistantLookupFailed = true, assistantLegacyHost = false,
                        assistantRuntimeSupported = if (keepReady) it.assistantRuntimeSupported else false,
                        assistantRuntimeWritable = if (keepReady) it.assistantRuntimeWritable else false,
                        assistantSteerSupported = if (keepReady) it.assistantSteerSupported else false,
                        assistantAttachmentsSupported = if (keepReady) it.assistantAttachmentsSupported else false)
                }
            }
        }
    }

    fun selectAssistantRuntime(runtime: AssistantRuntime) {
        val state = _uiState.value
        if (!assistantHome || !state.assistantRuntimeSupported || state.assistantRuntimeSaving ||
            state.pendingHomeTurn != null) return
        if (!state.assistantRuntimeWritable) {
            _uiState.update { it.copy(pendingAssistantRuntime = runtime, assistantRuntimeFailure = null, assistantRuntimeIssue = null) }
            return
        }
        _uiState.update { it.copy(assistantRuntimeSaving = true, assistantRuntimeFailure = null) }
        viewModelScope.launch {
            loadingHome?.join()
            voiceMutex.withLock {
                val result = repository.createVoiceSession(CreateVoiceSessionRequestDto(
                    assistantHome = true, language = java.util.Locale.getDefault().toLanguageTag(),
                    deviceId = deviceIdentity.deviceId, deviceType = deviceIdentity.deviceType,
                    deviceLabel = deviceIdentity.deviceLabel, runtime = runtime.payload(),
                    expectedConfigVersion = _uiState.value.assistantConfigVersion,
                ))
                val detail = result.getOrElse { if (it is CancellationException) throw it else null }
                val session = detail?.session
                val saved = session != null && session.id.isNotBlank() &&
                    session.assistantRuntime() == runtime.takeUnless { it.tool == "builtin" }
                val issue = (result.exceptionOrNull() as? ApiException)?.toRuntimeIssue()
                _uiState.update { current ->
                    if (saved) current.copy(
                        voiceSession = session,
                        assistantRuntimeSaving = false,
                        pendingAssistantRuntime = null,
                        assistantRuntimeFailure = null,
                        assistantRuntimeIssue = detail?.readiness?.toRuntimeIssue(),
                        assistantMode = detail?.readiness?.mode ?: session?.assistantMode() ?: (if (runtime.tool == "builtin") "builtin" else "model"),
                        assistantConfigVersion = detail?.readiness?.configVersion ?: session?.rowVersion ?: current.assistantConfigVersion,
                        assistantReadiness = detail?.readiness ?: current.assistantReadiness,
                        assistantCapabilities = detail?.readiness?.capabilities ?: detail?.capabilities ?: current.assistantCapabilities,
                        assistantAgentSessionId = session?.assistantAgentSessionId() ?: current.assistantAgentSessionId,
                    ) else current.copy(
                        assistantRuntimeSaving = false,
                        assistantRuntimeFailure = runtime,
                        assistantRuntimeIssue = issue ?: current.assistantRuntimeIssue,
                    )
                }
                if (issue?.code == "ASSISTANT_CONFIG_CONFLICT") refreshHome()
            }
        }
    }

    fun pauseHomeVoice() {
        if (!assistantHome) return
        closeVoiceButler()
        _uiState.update { it.copy(voiceSheetOpen = true, voicePhase = ButlerVoicePhase.INTERRUPTED) }
    }

    fun listenOnHome() {
        val state = _uiState.value
        if (!assistantHome || state.assistantAvailable != true || state.pendingHomeTurn != null || state.steeringInFlight || state.failedSteer != null ||
            state.assistantRuntimeSaving) return
        loadingHome?.cancel()
        _uiState.update { it.copy(voiceSheetOpen = true, continuousMode = false) }
        startListeningOrBargeIn()
    }

    fun initialize(organizationId: String, rootSessionId: String) {
        val changed = _uiState.value.organizationId != organizationId || _uiState.value.rootSessionId != rootSessionId
        _uiState.update { it.copy(organizationId = organizationId, rootSessionId = rootSessionId) }
        if (changed || lastSubmittedOrganizationId != organizationId) {
            lastSubmittedOrganizationId = organizationId
            refreshOverview()
            loadVoiceMetadata()
        }
    }

    fun setFilter(filter: ButlerFilter) {
        _uiState.update { it.copy(activeFilter = filter) }
    }

    fun setContinuousMode(enabled: Boolean) {
        _uiState.update { it.copy(continuousMode = enabled) }
    }

    fun setDraftText(text: String) {
        if (text != _uiState.value.draftText) restoredSteer = null
        _uiState.update { it.copy(draftText = text, steeringFailed = it.failedSteer != null) }
    }

    fun setDraftAttachments(attachments: List<OutboundAttachment>) {
        if (!assistantHome) return
        if (attachments != _uiState.value.draftAttachments) restoredSteer = null
        _uiState.update { state ->
            when {
                attachments.size > 8 -> state.copy(attachmentLimitExceeded = true)
                !state.assistantAttachmentsSupported && attachments.isNotEmpty() -> state
                else -> state.copy(draftAttachments = attachments.toList(), attachmentLimitExceeded = false,
                    attachmentUploadFailed = false, steeringFailed = state.failedSteer != null)
            }
        }
    }

    fun selectAdapters(asrId: String? = null, reasonerId: String? = null, ttsId: String? = null) {
        _uiState.update {
            it.copy(
                selectedAsrEngineId = asrId ?: it.selectedAsrEngineId,
                selectedReasonerEngineId = reasonerId ?: it.selectedReasonerEngineId,
                selectedTtsEngineId = ttsId ?: it.selectedTtsEngineId,
            )
        }
    }

    fun refreshOverview() {
        val orgId = _uiState.value.organizationId
        viewModelScope.launch {
            _uiState.update { it.copy(overviewLoading = true, overviewError = null) }
            repository.getButlerOverview(organizationId = orgId.takeIf { it.isNotBlank() })
                .onSuccess { data ->
                    _uiState.update {
                        it.copy(
                            overviewLoading = false,
                            overviewError = null,
                            overview = data,
                        )
                    }
                }
                .onFailure { err ->
                    if (err is CancellationException) throw err
                    _uiState.update {
                        it.copy(
                            overviewLoading = false,
                            overviewError = err.message ?: "Unable to load butler overview",
                        )
                    }
                }
        }
    }

    fun loadVoiceMetadata(responsibilityId: String? = _uiState.value.boundResponsibilityId) {
        viewModelScope.launch {
            repository.getVoiceAdapters().onSuccess { adapters ->
                _uiState.update { current ->
                    current.copy(
                        adapters = adapters,
                        selectedAsrEngineId = current.selectedAsrEngineId
                            ?: adapters.asr.firstOrNull { it.isDefault && it.available }?.id
                            ?: adapters.asr.firstOrNull { it.available }?.id,
                        selectedReasonerEngineId = current.selectedReasonerEngineId
                            ?: adapters.reasoner.firstOrNull { it.isDefault && it.available }?.id
                            ?: adapters.reasoner.firstOrNull { it.available }?.id,
                        selectedTtsEngineId = current.selectedTtsEngineId
                            ?: adapters.tts.firstOrNull { it.isDefault && it.available }?.id
                            ?: adapters.tts.firstOrNull { it.available }?.id,
                    )
                }
            }
            repository.listVoiceSessions(responsibilityId = responsibilityId).onSuccess { list ->
                _uiState.update { it.copy(availableSessions = list.sessions) }
            }
        }
    }

    fun openVoiceButler(
        responsibilityId: String? = null,
        responsibilityTitle: String? = null,
        existingVoiceSessionId: String? = null,
        autoStartListening: Boolean = false,
    ) {
        _uiState.update {
            it.copy(
                voiceSheetOpen = true,
                boundResponsibilityId = responsibilityId ?: it.boundResponsibilityId,
                boundResponsibilityTitle = responsibilityTitle ?: it.boundResponsibilityTitle,
                asrErrorBanner = null,
                clarificationPrompt = null,
                voiceError = null,
                handoffNotice = null,
            )
        }
        viewModelScope.launch {
            loadVoiceMetadata(responsibilityId)
            val currentSession = _uiState.value.voiceSession
            val targetSessionId = existingVoiceSessionId
                ?: currentSession?.takeIf {
                    responsibilityId == null || it.responsibilityId == responsibilityId
                }?.id
            if (!targetSessionId.isNullOrBlank()) {
                resumeVoiceSessionInternal(targetSessionId)
            } else {
                createNewVoiceSessionInternal(responsibilityId)
            }
            if (autoStartListening && _uiState.value.voiceSession != null && _uiState.value.pendingApprovalCard == null) {
                startListeningOrBargeIn()
            }
        }
    }

    fun closeVoiceButler() {
        if (assistantHome && !_uiState.value.voiceSheetOpen) return
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        ttsAdapter.stopImmediately("sheet_closed")
        _uiState.update {
            it.copy(
                voiceSheetOpen = false,
                voicePhase = when {
                    it.pendingHomeTurn != null -> ButlerVoicePhase.THINKING
                    it.pendingApprovalCard != null -> ButlerVoicePhase.AWAITING_APPROVAL
                    else -> ButlerVoicePhase.IDLE
                },
                rmsLevel = 0f,
            )
        }
    }

    fun startNewVoiceSession(responsibilityId: String? = _uiState.value.boundResponsibilityId, title: String? = null) {
        ttsAdapter.stopImmediately("new_session")
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        if (title != null) {
            _uiState.update { it.copy(boundResponsibilityTitle = title) }
        }
        viewModelScope.launch {
            createNewVoiceSessionInternal(responsibilityId)
        }
    }

    fun resumeVoiceSession(sessionId: String) {
        ttsAdapter.stopImmediately("resume_session")
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        viewModelScope.launch {
            resumeVoiceSessionInternal(sessionId)
        }
    }

    fun refreshActiveVoiceSession() {
        if (assistantHome) return refreshHome()
        val sessionId = _uiState.value.voiceSession?.id ?: return
        viewModelScope.launch {
            resumeVoiceSessionInternal(sessionId)
        }
    }

    fun startListeningOrBargeIn() {
        val current = _uiState.value
        if (assistantHome && (current.pendingHomeTurn != null || current.steeringInFlight)) return
        if (current.pendingApprovalCard != null) {
            _uiState.update {
                it.copy(
                    voicePhase = ButlerVoicePhase.AWAITING_APPROVAL,
                    voiceError = "Review or dismiss the pending visual approval card before continuing.",
                )
            }
            return
        }
        if (current.voicePhase == ButlerVoicePhase.LISTENING) {
            asrAdapter.stopListening()
            return
        }
        val wasSpeaking = current.voicePhase == ButlerVoicePhase.SPEAKING || ttsAdapter.isSpeaking.value
        activeListenJob?.cancel()
        activeListenJob = viewModelScope.launch {
            if (wasSpeaking) {
                performBargeInLocked(reason = "user_barge_in")
            }
            captureAndSubmitVoiceTurn(interruptCurrent = wasSpeaking)
        }
    }

    fun interruptSpeakingOnly(reason: String = "user_interrupt") {
        val session = _uiState.value.voiceSession
        val wasSpeaking = _uiState.value.voicePhase == ButlerVoicePhase.SPEAKING || ttsAdapter.isSpeaking.value
        val (stoppedGen, stoppedChunk) = ttsAdapter.stopImmediately(reason)
        if (!wasSpeaking && stoppedGen <= 0L) return
        _uiState.update {
            it.copy(
                voicePhase = ButlerVoicePhase.INTERRUPTED,
                lastInterruptedGeneration = stoppedGen.takeIf { g -> g > 0L } ?: it.lastInterruptedGeneration,
                bargeInCount = it.bargeInCount + 1,
            )
        }
        if (session != null) {
            viewModelScope.launch {
                voiceMutex.withLock {
                    callServerInterrupt(session, stoppedGen, stoppedChunk, reason)
                }
            }
        }
    }

    private fun beginHomeTurn(text: String, fromVoice: Boolean, attachments: List<OutboundAttachment> = emptyList()) {
        loadingHome?.cancel()
        val state = _uiState.value
        val runtime = state.pendingAssistantRuntime ?: state.voiceSession?.assistantRuntime()
        val retry = state.failedHomeTurn?.takeIf {
            !fromVoice && !it.fromVoice && it.text.trim() == text.trim() && it.runtime == runtime && it.attachments == attachments
        }
        val pending = HomeTurn(retry?.key ?: UUID.randomUUID().toString(), text, fromVoice, runtime, attachments)
        val consumeDraft = !fromVoice && state.failedSteer == null &&
            state.draftText.trim() == text.trim() && state.draftAttachments == attachments
        restoredSteer = null
        _uiState.update {
            it.copy(
                pendingHomeTurn = pending,
                failedHomeTurn = null,
                steeringFailed = false,
                optimisticSteers = emptyList(), failedSteer = null,
                attachmentLimitExceeded = false, attachmentUploadFailed = false,
                draftText = if (consumeDraft) "" else it.draftText,
                draftAttachments = if (consumeDraft) emptyList() else it.draftAttachments,
                voicePhase = ButlerVoicePhase.THINKING,
                asrErrorBanner = null, voiceError = null, clarificationPrompt = null, rmsLevel = 0f,
            )
        }
    }

    private fun ButlerUiState.recoverHomeTurn(): ButlerUiState {
        val pending = pendingHomeTurn ?: return this
        pending.steerSession.complete(null)
        val restore = !pending.fromVoice && draftText.isEmpty() && draftAttachments.isEmpty()
        return copy(
            pendingHomeTurn = null,
            failedHomeTurn = pending.takeUnless { it.fromVoice },
            optimisticSteers = if (pending.fromVoice) emptyList() else optimisticSteers,
            draftText = if (restore) pending.text else draftText,
            draftAttachments = if (restore) pending.attachments else draftAttachments,
        )
    }

    fun retryFailedHomeTurn() {
        val failed = _uiState.value.failedHomeTurn ?: return
        if (_uiState.value.failedSteer == null) {
            submitTypedOrSimulatedTurn(failed.text.trim(), confidence = 1.0, attachments = failed.attachments)
        }
    }

    fun submitHomeDraft(): HomeTurn? {
        val state = _uiState.value
        if (!assistantHome || state.pendingHomeTurn != null || state.steeringInFlight || state.failedSteer != null) return null
        submitTypedOrSimulatedTurn(state.draftText.trim(), confidence = 1.0, attachments = state.draftAttachments)
        return _uiState.value.pendingHomeTurn
    }

    fun steerHomeDraft(target: HomeTurn) {
        val state = _uiState.value
        if (!assistantHome || !state.assistantSteerSupported || state.steeringInFlight || state.failedSteer != null ||
            (state.draftText.isBlank() && state.draftAttachments.isEmpty())) return
        // The primary answer can win the race with a tap. Never silently start a new turn.
        if (state.pendingHomeTurn !== target) {
            _uiState.update { it.copy(steeringFailed = true) }
            return
        }
        val message = restoredSteer?.takeIf { it === target.followUp }
            ?: AssistantDraftMessage(state.draftText, state.draftAttachments)
        sendSteer(target, message, consumeDraft = true)
    }

    fun retryFailedSteer() {
        val state = _uiState.value
        val message = state.failedSteer ?: return
        if (state.steeringInFlight) return
        val target = state.pendingHomeTurn
        if (target != null) sendSteer(target, message, consumeDraft = false)
        else submitTypedOrSimulatedTurn(message.text.trim(), confidence = 1.0, attachments = message.attachments)
    }

    fun dismissFailedSteer() {
        _uiState.update { it.copy(failedSteer = null, steeringFailed = false, attachmentUploadFailed = false) }
    }

    private fun sendSteer(target: HomeTurn, message: AssistantDraftMessage, consumeDraft: Boolean) {
        if (message.attachments.isNotEmpty() && (target.runtime == null || target.runtime.tool == "builtin")) {
            // The active answer owns its runtime. Keep the draft editable and
            // offer configuration once the current turn releases that choice.
            deferredSetup?.cancel()
            deferredSetup = viewModelScope.launch {
                val idle = uiState.first { it.pendingHomeTurn !== target }
                if (idle.pendingHomeTurn == null && idle.pendingApprovalCard == null &&
                    (idle.draftAttachments == message.attachments || idle.failedSteer === message)) {
                    runtimeSetup.tryEmit(Unit)
                }
            }
            return
        }
        target.followUp = message
        restoredSteer = null
        // Move the whole draft synchronously. A subsequent edit belongs to the next send.
        _uiState.update {
            it.copy(steeringInFlight = true, steeringFailed = false, failedSteer = null,
                attachmentLimitExceeded = false, attachmentUploadFailed = false,
                draftText = if (consumeDraft) "" else it.draftText,
                draftAttachments = if (consumeDraft) emptyList() else it.draftAttachments,
                optimisticSteers = it.optimisticSteers + message)
        }
        viewModelScope.launch {
            val sessionId = target.steerSession.await()
            fun stillOpen() = _uiState.value.let {
                it.voiceSession?.id == sessionId && it.pendingHomeTurn === target && it.assistantSteerSupported
            }
            if (sessionId == null || !stillOpen()) {
                finishSteer(target, message, accepted = false)
                return@launch
            }
            val refs = uploadAttachments(sessionId, message.id, message.attachments).getOrNull()
            currentCoroutineContext().ensureActive()
            val accepted = refs != null && stillOpen() && repository.steerAssistantTurn(
                sessionId, target.key, message.text.trim(), message.id, refs,
            ).isSuccess
            currentCoroutineContext().ensureActive()
            finishSteer(target, message, accepted, uploadFailed = refs == null)
        }
    }

    private suspend fun uploadAttachments(sessionId: String, requestId: String, files: List<OutboundAttachment>):
        Result<List<AssistantAttachmentRef>> = if (files.isEmpty()) Result.success(emptyList())
        else repository.uploadAssistantAttachments(sessionId, requestId, files)

    // A receipt releases the send slot. Only a timeline node with the same id replaces
    // the local bubble; the original assistant paragraph can grow above it meanwhile.
    private fun confirmSteer(target: HomeTurn, timeline: List<AssistantTimelineItemDto>?) {
        if (timeline.isNullOrEmpty()) return
        val message = target.followUp ?: return
        if (timeline.any { it.role == "user" && it.id == message.id }) {
            finishSteer(target, message, accepted = true)
        }
    }

    private fun finishSteer(target: HomeTurn, message: AssistantDraftMessage, accepted: Boolean, uploadFailed: Boolean = false) {
        if (target.followUp !== message) return
        if (accepted) {
            target.followUp = null
            // A late preview may confirm a failed receipt. Never erase subsequent edits.
            val clear = restoredSteer === message
            restoredSteer = null
            _uiState.update {
                it.copy(steeringInFlight = false, steeringFailed = false, failedSteer = null,
                    draftText = if (clear) "" else it.draftText,
                    draftAttachments = if (clear) emptyList() else it.draftAttachments)
            }
        } else {
            val state = _uiState.value
            val restore = state.draftText.isEmpty() && state.draftAttachments.isEmpty()
            restoredSteer = message.takeIf { restore }
            _uiState.update {
                it.copy(steeringInFlight = false, steeringFailed = true, attachmentUploadFailed = uploadFailed,
                    optimisticSteers = it.optimisticSteers.filterNot { entry -> entry.id == message.id },
                    failedSteer = message.takeUnless { restore },
                    draftText = if (restore) message.text else it.draftText,
                    draftAttachments = if (restore) message.attachments else it.draftAttachments)
            }
        }
    }

    fun submitTypedOrSimulatedTurn(
        transcript: String,
        confidence: Double = 0.96,
        asrStatus: String = "ok",
        errorCode: String? = null,
        errorMessage: String? = null,
        attachments: List<OutboundAttachment> = emptyList(),
    ) {
        val current = _uiState.value
        if (assistantHome && ((transcript.isBlank() && attachments.isEmpty()) || current.assistantAvailable != true ||
            current.pendingHomeTurn != null || current.voiceSheetOpen || current.assistantRuntimeSaving ||
            current.steeringInFlight)) return
        if (current.pendingApprovalCard != null) {
            _uiState.update {
                it.copy(voiceError = "Confirm or cancel the pending visual approval card first.")
            }
            return
        }
        if (attachments.isNotEmpty()) {
            if (!assistantHome || !current.assistantAttachmentsSupported || attachments.size > 8) return
            val runtime = current.pendingAssistantRuntime ?: current.voiceSession?.assistantRuntime()
            // Do not upload private files just to discover that no model is selected.
            if (runtime == null || runtime.tool == "builtin") {
                runtimeSetup.tryEmit(Unit)
                return
            }
        }
        val wasSpeaking = current.voicePhase == ButlerVoicePhase.SPEAKING || ttsAdapter.isSpeaking.value
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        if (assistantHome) {
            // Own the draft synchronously, before session creation, lock acquisition or any I/O.
            val text = current.draftText.takeIf { it.trim() == transcript } ?: transcript
            beginHomeTurn(text, fromVoice = false, attachments = attachments)
        }
        viewModelScope.launch {
            if (_uiState.value.voiceSession == null) {
                createNewVoiceSessionInternal(_uiState.value.boundResponsibilityId)
            }
            if (_uiState.value.voiceSession == null) return@launch
            if (wasSpeaking) {
                performBargeInLocked(reason = "user_barge_in")
            }
            submitTurnInternal(
                asr = VoiceAsrInputDto(
                    transcript = if (assistantHome) transcript.trim() else transcript,
                    confidence = confidence,
                    status = asrStatus,
                    errorCode = errorCode,
                    errorMessage = errorMessage,
                    engineId = _uiState.value.selectedAsrEngineId ?: "local",
                    mode = "local",
                ),
                interruptCurrent = wasSpeaking,
                allowContinuousRestart = false,
            )
        }
    }

    fun requestHandoff(
        targetDeviceId: String,
        targetDeviceType: String,
        targetDeviceLabel: String? = null,
        targetRootSessionId: String? = null,
        reason: String = "user_requested_cross_device_handoff",
    ) {
        val session = _uiState.value.voiceSession ?: return
        val cleanTargetId = targetDeviceId.trim()
        if (cleanTargetId.isEmpty()) {
            _uiState.update { it.copy(voiceError = "Target device ID is required for handoff.") }
            return
        }
        ttsAdapter.stopImmediately("handoff")
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        viewModelScope.launch {
            voiceMutex.withLock {
                repository.handoffVoiceSession(
                    sessionId = session.id,
                    request = VoiceHandoffRequestDto(
                        targetDeviceId = cleanTargetId,
                        targetDeviceType = targetDeviceType.trim().ifEmpty { "desktop" },
                        targetDeviceLabel = targetDeviceLabel?.trim()?.takeIf { it.isNotEmpty() },
                        targetRootSessionId = targetRootSessionId?.trim()?.takeIf { it.isNotEmpty() },
                        expectedRowVersion = session.rowVersion,
                        reason = reason,
                        idempotencyKey = UUID.randomUUID().toString(),
                    ),
                ).onSuccess { res ->
                    latestExpectedGeneration = res.session.playbackGeneration
                    _uiState.update { state ->
                        val updatedHandoffs = res.handoff?.let { h ->
                            (state.handoffs + h).distinctBy { it.id }
                        } ?: state.handoffs
                        state.copy(
                            voiceSession = res.session,
                            turns = if (res.turns.isNotEmpty()) res.turns else state.turns,
                            handoffs = updatedHandoffs,
                            responsibilitySnapshot = res.responsibilitySnapshot ?: state.responsibilitySnapshot,
                            voicePhase = ButlerVoicePhase.IDLE,
                            voiceError = null,
                            handoffNotice = "Synced to ${res.session.activeDeviceLabel ?: res.session.activeDeviceType ?: cleanTargetId}",
                        )
                    }
                }.onFailure { err ->
                    if (err is CancellationException) throw err
                    _uiState.update {
                        it.copy(voiceError = err.message ?: "Cross-device handoff failed")
                    }
                }
            }
        }
    }

    fun openApprovalFromOverviewItem(item: ButlerOverviewItemDto) {
        val card = overviewItemToApprovalCard(item)
        openVisualApprovalCard(card)
    }

    fun openVisualApprovalCard(card: VoiceApprovalCardDto) {
        ttsAdapter.stopImmediately("approval_open")
        activeListenJob?.cancel()
        activeListenJob = null
        asrAdapter.cancel()
        _uiState.update {
            it.copy(
                pendingApprovalCard = card,
                pendingApprovalIdempotencyKey = UUID.randomUUID().toString(),
                approvalConfirmBusy = false,
                approvalConfirmError = null,
                approvalConfirmNotice = null,
                voicePhase = ButlerVoicePhase.AWAITING_APPROVAL,
            )
        }
    }

    fun dismissVisualApprovalCard() {
        _uiState.update {
            it.copy(
                pendingApprovalCard = null,
                pendingApprovalIdempotencyKey = null,
                approvalConfirmBusy = false,
                approvalConfirmError = null,
                voicePhase = ButlerVoicePhase.IDLE,
            )
        }
    }

    fun confirmPendingApproval() {
        val state = _uiState.value
        val card = state.pendingApprovalCard ?: return
        if (state.approvalConfirmBusy) return
        val key = state.pendingApprovalIdempotencyKey ?: UUID.randomUUID().toString()
        _uiState.update {
            it.copy(
                pendingApprovalIdempotencyKey = key,
                approvalConfirmBusy = true,
                approvalConfirmError = null,
                approvalConfirmNotice = null,
            )
        }
        viewModelScope.launch {
            repository.confirmVisualApproval(card, key)
                .onSuccess {
                    _uiState.update { current ->
                        current.copy(
                            pendingApprovalCard = null,
                            pendingApprovalIdempotencyKey = null,
                            approvalConfirmBusy = false,
                            approvalConfirmError = null,
                            approvalConfirmNotice = "Confirmed: ${card.title.ifBlank { card.kind }}",
                            voicePhase = ButlerVoicePhase.IDLE,
                        )
                    }
                    refreshOverview()
                    refreshActiveVoiceSession()
                }
                .onFailure { err ->
                    if (err is CancellationException) throw err
                    _uiState.update { current ->
                        current.copy(
                            approvalConfirmBusy = false,
                            approvalConfirmError = err.message ?: "Confirmation failed; retry uses the same key.",
                        )
                    }
                }
        }
    }

    fun clearNotices() {
        _uiState.update {
            it.copy(
                asrErrorBanner = null,
                clarificationPrompt = null,
                voiceError = null,
                handoffNotice = null,
                approvalConfirmNotice = null,
            )
        }
    }

    private suspend fun createNewVoiceSessionInternal(responsibilityId: String?) {
        _uiState.update { it.copy(voicePhase = ButlerVoicePhase.CREATING_SESSION, voiceError = null) }
        val state = _uiState.value
        repository.createVoiceSession(
            CreateVoiceSessionRequestDto(
                assistantHome = true.takeIf { assistantHome },
                language = java.util.Locale.getDefault().toLanguageTag().takeIf { assistantHome },
                responsibilityId = responsibilityId?.takeIf { it.isNotBlank() },
                rootSessionId = state.rootSessionId.takeIf { it.isNotBlank() },
                deviceId = deviceIdentity.deviceId,
                deviceType = deviceIdentity.deviceType,
                deviceLabel = deviceIdentity.deviceLabel,
                asrEngineId = state.selectedAsrEngineId,
                reasonerEngineId = state.selectedReasonerEngineId,
                ttsEngineId = state.selectedTtsEngineId,
                idempotencyKey = UUID.randomUUID().toString(),
            ),
        ).onSuccess { detail ->
            currentCoroutineContext().ensureActive()
            latestExpectedGeneration = detail.session.playbackGeneration
            _uiState.update { current ->
                current.copy(
                    voiceSession = detail.session,
                    assistantMode = detail.readiness?.mode ?: detail.session.assistantMode() ?: current.assistantMode,
                    assistantConfigVersion = detail.readiness?.configVersion ?: detail.session.rowVersion.takeIf { it > 0L } ?: current.assistantConfigVersion,
                    assistantReadiness = detail.readiness ?: current.assistantReadiness,
                    assistantCapabilities = detail.readiness?.capabilities ?: detail.capabilities ?: current.assistantCapabilities,
                    assistantAgentSessionId = detail.session.assistantAgentSessionId() ?: current.assistantAgentSessionId,
                    assistantRuntimeIssue = detail.readiness?.toRuntimeIssue() ?: current.assistantRuntimeIssue,
                    boundResponsibilityId = detail.session.responsibilityId ?: current.boundResponsibilityId,
                    turns = detail.turns,
                    handoffs = detail.handoffs,
                    responsibilitySnapshot = detail.responsibilitySnapshot,
                    voicePhase = if (current.pendingHomeTurn != null) ButlerVoicePhase.THINKING else ButlerVoicePhase.IDLE,
                    voiceError = null,
                )
            }
        }.onFailure { err ->
            currentCoroutineContext().ensureActive()
            _uiState.update {
                it.recoverHomeTurn().copy(
                    voicePhase = ButlerVoicePhase.IDLE,
                    voiceError = err.message ?: "Unable to start voice session",
                )
            }
        }
    }

    private suspend fun resumeVoiceSessionInternal(sessionId: String) {
        repository.getVoiceSession(sessionId).onSuccess { detail ->
            currentCoroutineContext().ensureActive()
            if (assistantHome && (detail.session.id != sessionId ||
                    detail.session.turnSeq < (_uiState.value.voiceSession?.takeIf { it.id == sessionId }?.turnSeq ?: 0L))) return
            latestExpectedGeneration = detail.session.playbackGeneration
            _uiState.update { current ->
                current.copy(
                    voiceSession = detail.session,
                    assistantMode = detail.readiness?.mode ?: detail.session.assistantMode() ?: current.assistantMode,
                    assistantConfigVersion = detail.readiness?.configVersion ?: detail.session.rowVersion.takeIf { it > 0L } ?: current.assistantConfigVersion,
                    assistantReadiness = detail.readiness ?: current.assistantReadiness,
                    assistantCapabilities = detail.readiness?.capabilities ?: detail.capabilities ?: current.assistantCapabilities,
                    assistantAgentSessionId = detail.session.assistantAgentSessionId() ?: current.assistantAgentSessionId,
                    assistantRuntimeIssue = detail.readiness?.toRuntimeIssue() ?: current.assistantRuntimeIssue,
                    boundResponsibilityId = detail.session.responsibilityId ?: current.boundResponsibilityId,
                    turns = detail.turns,
                    handoffs = detail.handoffs,
                    responsibilitySnapshot = detail.responsibilitySnapshot,
                    voicePhase = if (current.pendingApprovalCard != null) ButlerVoicePhase.AWAITING_APPROVAL else ButlerVoicePhase.IDLE,
                    voiceError = null,
                )
            }
        }.onFailure { err ->
            currentCoroutineContext().ensureActive()
            if (err is CancellationException) throw err
            _uiState.update {
                it.copy(voiceError = err.message ?: "Unable to resume voice session")
            }
        }
    }

    private suspend fun performBargeInLocked(reason: String) {
        val (stoppedGen, stoppedChunk) = ttsAdapter.stopImmediately(reason)
        _uiState.update {
            it.copy(
                voicePhase = ButlerVoicePhase.INTERRUPTED,
                lastInterruptedGeneration = stoppedGen.takeIf { g -> g > 0L } ?: it.lastInterruptedGeneration,
                bargeInCount = it.bargeInCount + 1,
            )
        }
        val session = _uiState.value.voiceSession ?: return
        voiceMutex.withLock {
            callServerInterrupt(session, stoppedGen, stoppedChunk, reason)
        }
    }

    private suspend fun callServerInterrupt(
        session: VoiceSessionDto,
        stoppedGen: Long,
        stoppedChunk: Int,
        reason: String,
    ) {
        val targetGen = stoppedGen.takeIf { it > 0L } ?: session.playbackGeneration
        repository.interruptVoiceSession(
            sessionId = session.id,
            request = VoiceInterruptRequestDto(
                targetGeneration = targetGen,
                targetTurnSeq = session.turnSeq,
                interruptedChunkIndex = stoppedChunk.coerceAtLeast(0),
                reason = reason,
                deviceId = deviceIdentity.deviceId,
                deviceType = deviceIdentity.deviceType,
            ),
        ).onSuccess { res ->
            latestExpectedGeneration = res.playbackGeneration
            _uiState.update { current ->
                val updatedTurns = res.interruptedTurn?.let { interrupted ->
                    current.turns.map { if (it.id == interrupted.id) interrupted else it }
                } ?: current.turns
                current.copy(
                    voiceSession = res.session,
                    turns = updatedTurns,
                    lastInterruptedGeneration = res.previousGeneration.takeIf { it > 0L } ?: current.lastInterruptedGeneration,
                )
            }
        }.onFailure { err ->
            if (err is CancellationException) throw err
            _uiState.update { it.copy(voiceError = err.message ?: "Interrupt sync error") }
        }
    }

    private suspend fun captureAndSubmitVoiceTurn(interruptCurrent: Boolean) {
        val state = _uiState.value
        val session = state.voiceSession
        if (session == null) {
            createNewVoiceSessionInternal(state.boundResponsibilityId)
        }
        if (_uiState.value.voiceSession == null) return

        _uiState.update {
            it.copy(
                voicePhase = ButlerVoicePhase.LISTENING,
                asrErrorBanner = null,
                clarificationPrompt = null,
                voiceError = null,
            )
        }

        when (val outcome = asrAdapter.captureOnce(_uiState.value.selectedAsrEngineId, _uiState.value.voiceSession?.language)) {
            is AsrCaptureOutcome.Cancelled -> {
                _uiState.update {
                    if (it.voicePhase == ButlerVoicePhase.LISTENING) it.copy(voicePhase = ButlerVoicePhase.IDLE, rmsLevel = 0f)
                    else it
                }
            }
            is AsrCaptureOutcome.Failed -> {
                // Hardware/permission errors stay purely local with retry prompt & zero writes.
                val reportToServer = outcome.status == "empty" || outcome.errorCode == "asr_no_match"
                if (reportToServer) {
                    submitTurnInternal(
                        asr = VoiceAsrInputDto(
                            transcript = "",
                            confidence = 0.0,
                            status = outcome.status,
                            errorCode = outcome.errorCode,
                            errorMessage = outcome.errorMessage,
                            engineId = outcome.engineId,
                            mode = outcome.mode,
                        ),
                        interruptCurrent = interruptCurrent,
                        allowContinuousRestart = false,
                        fallbackRetryPrompt = outcome.retryPrompt,
                    )
                } else {
                    _uiState.update {
                        it.copy(
                            voicePhase = ButlerVoicePhase.ASR_ERROR,
                            rmsLevel = 0f,
                            asrErrorBanner = outcome.retryPrompt,
                            clarificationPrompt = null,
                        )
                    }
                }
            }
            is AsrCaptureOutcome.Success -> {
                currentCoroutineContext().ensureActive()
                val asr = VoiceAsrInputDto(
                    transcript = outcome.transcript,
                    confidence = outcome.confidence,
                    language = outcome.language,
                    status = "ok",
                    engineId = outcome.engineId,
                    mode = outcome.mode,
                    audioBase64 = outcome.audioBase64,
                    mimeType = outcome.mimeType,
                )
                if (assistantHome) {
                    // Closing the microphone stops capture and playback, not an already submitted answer.
                    if (!_uiState.value.voiceSheetOpen || _uiState.value.pendingHomeTurn != null) return
                    beginHomeTurn(outcome.transcript, fromVoice = true)
                    viewModelScope.launch { submitTurnInternal(asr, interruptCurrent, allowContinuousRestart = false) }
                } else submitTurnInternal(asr, interruptCurrent, _uiState.value.continuousMode)
            }
        }
    }

    private fun previewHomeTurn(sessionId: String, turn: HomeTurn): Job = viewModelScope.launch {
        // A sibling of the POST so that cancelling a long poll never delays completion.
        delay(200)
        var after = 0L
        while (isActive && _uiState.value.pendingHomeTurn === turn) {
            val preview = repository.assistantTurnPreview(sessionId, turn.key, after)
            currentCoroutineContext().ensureActive()
            val state = _uiState.value
            if (state.pendingHomeTurn !== turn || state.voiceSession?.id != sessionId) return@launch
            // A positive revision confirms registration on the host. A failed
            // optional preview read must not disable a separately advertised send.
            if (preview == null || preview.revision > 0) turn.steerSession.complete(sessionId)
            if (preview == null) return@launch
            if (preview.revision > after) {
                after = preview.revision
                turn.showPreview(preview)
                confirmSteer(turn, preview.timeline)
            }
            delay(150)
        }
    }

    private suspend fun submitTurnInternal(
        asr: VoiceAsrInputDto,
        interruptCurrent: Boolean,
        allowContinuousRestart: Boolean,
        fallbackRetryPrompt: String? = null,
    ) {
        val initial = _uiState.value
        val supportsRuntime = assistantHome && initial.assistantRuntimeSupported
        val selection = initial.pendingAssistantRuntime.takeIf { supportsRuntime }
        val pending = initial.pendingHomeTurn
        var uploadFailed = false
        val result: Result<VoiceTurnResponseDto> = voiceMutex.withLock {
            val state = _uiState.value
            val session = state.voiceSession ?: return@withLock Result.failure(IllegalStateException("No active voice session"))
            _uiState.update {
                it.copy(
                    voicePhase = ButlerVoicePhase.THINKING,
                    rmsLevel = 0f,
                    asrErrorBanner = null,
                    clarificationPrompt = null,
                    voiceError = null,
                )
            }
            val expectedGen = latestExpectedGeneration.takeIf { it > 0L } ?: session.playbackGeneration
            val requestId = pending?.key ?: UUID.randomUUID().toString()
            val refs = uploadAttachments(session.id, requestId, pending?.attachments.orEmpty()).getOrElse {
                uploadFailed = true
                return@withLock Result.failure(it)
            }
            currentCoroutineContext().ensureActive()
            val request = VoiceTurnRequestDto(
                asr = asr,
                minConfidence = state.minConfidence,
                responsibilityId = state.boundResponsibilityId,
                deviceId = deviceIdentity.deviceId,
                deviceType = deviceIdentity.deviceType,
                deviceLabel = deviceIdentity.deviceLabel,
                interruptCurrent = interruptCurrent,
                expectedGeneration = expectedGen,
                streamTts = true,
                asrEngineId = state.selectedAsrEngineId,
                reasonerEngineId = state.selectedReasonerEngineId,
                ttsEngineId = state.selectedTtsEngineId,
                runtime = selection?.payload(),
                promptForRuntime = supportsRuntime && pending != null,
                idempotencyKey = requestId,
                attachments = refs,
                useAgentSession = true.takeIf {
                    assistantHome && state.supportsAgentSession && state.assistantCapabilities?.executionSession == true
                },
            )
            val poll = if (supportsTurnPreview && pending != null) previewHomeTurn(session.id, pending) else null
            try {
                if (pending != null && state.assistantSteerSupported && poll == null) coroutineScope {
                    // Start the original POST up to its first suspension before
                    // releasing a follow-up queued during session creation.
                    val original = async(start = CoroutineStart.UNDISPATCHED) { repository.submitVoiceTurn(session.id, request) }
                    pending.steerSession.complete(session.id)
                    original.await()
                } else repository.submitVoiceTurn(session.id, request)
            } finally {
                poll?.cancel()
                pending?.steerSession?.complete(null)
            }
        }

        currentCoroutineContext().ensureActive()
        if (pending != null && pending !== _uiState.value.pendingHomeTurn) return
        result.onFailure { err ->
            if (err is CancellationException && !assistantHome) throw err
            val issue = (err as? ApiException)?.toRuntimeIssue()
            _uiState.update {
                it.recoverHomeTurn().copy(
                    voicePhase = if (fallbackRetryPrompt != null) ButlerVoicePhase.ASR_ERROR else ButlerVoicePhase.IDLE,
                    asrErrorBanner = fallbackRetryPrompt,
                    attachmentUploadFailed = uploadFailed,
                    assistantRuntimeIssue = issue ?: it.assistantRuntimeIssue,
                    voiceError = when {
                        uploadFailed || fallbackRetryPrompt != null -> null
                        issue != null -> null
                        else -> err.message ?: "Voice request failed"
                    },
                )
            }
            if (issue != null && issue.nextAction != null && issue.nextAction != "retry_turn") {
                runtimeRecovery.tryEmit(issue)
            }
            if (assistantHome && (err as? ApiException)?.code == "VOICE_GENERATION_CONFLICT") refreshHome()
            return
        }

        val response = result.getOrThrow()
        if (pending != null) confirmSteer(pending, response.turn?.timeline)
        latestExpectedGeneration = response.session.playbackGeneration
        val isAsrRejected = response.outcome == "asr_failed" || response.outcome == "clarification_required"
        val approvalCard = response.approvalCard
        val needsVisualApproval = response.outcome == "requires_visual_approval" || approvalCard != null
        val setupRequired = supportsRuntime && pending != null && initial.pendingApprovalCard == null &&
            response.session.id == initial.voiceSession?.id && response.requiresRuntimeSetup() &&
            (response.outcome == "runtime_setup_required" || (pending.runtime?.tool ?: "builtin") == "builtin")

        _uiState.update { current ->
            // Older hosts persisted the setup prompt as an answer. Show this
            // submission as a draft and sheet only, leaving history intact.
            val confirmed = response.turn?.takeUnless { setupRequired }?.let { turn ->
                if (pending == null) turn else turn.copy(
                    transcript = turn.transcript?.takeIf(String::isNotBlank) ?: response.transcript.ifBlank { pending.text.trim() },
                    responseText = turn.responseText?.takeIf(String::isNotBlank) ?: response.responseText,
                )
            }
            val nextTurns = confirmed?.let { turn ->
                val withoutDup = current.turns.filterNot { it.id == turn.id && turn.id.isNotBlank() }
                (withoutDup + turn).sortedBy { it.turnSeq }
            } ?: current.turns

            val retryBanner = when {
                isAsrRejected -> response.clarificationPrompt?.takeIf { it.isNotBlank() }
                    ?: fallbackRetryPrompt
                    ?: "Voice input was unclear; please repeat. No changes were executed."
                else -> null
            }

            val restore = (setupRequired || isAsrRejected && pending?.fromVoice == false) &&
                current.draftText.isEmpty() && current.draftAttachments.isEmpty()
            current.copy(
                voiceSession = response.session,
                assistantMode = response.capabilities?.mode ?: response.session.assistantMode() ?: current.assistantMode,
                assistantConfigVersion = response.session.rowVersion.takeIf { it > 0L } ?: current.assistantConfigVersion,
                assistantCapabilities = response.capabilities ?: current.assistantCapabilities,
                assistantAgentSessionId = response.agentSessionId ?: response.session.assistantAgentSessionId() ?: current.assistantAgentSessionId,
                assistantAgentRunId = response.agentRunId ?: current.assistantAgentRunId,
                pendingAgentApprovals = response.pendingApprovals,
                assistantRuntimeIssue = if (!setupRequired && !isAsrRejected) null else current.assistantRuntimeIssue,
                pendingAssistantRuntime = current.pendingAssistantRuntime.takeUnless {
                    it == selection && !isAsrRejected &&
                        response.session.assistantRuntime() == selection?.takeUnless { choice -> choice.tool == "builtin" }
                },
                turns = nextTurns,
                responsibilitySnapshot = response.responsibilitySnapshot ?: current.responsibilitySnapshot,
                boundResponsibilityId = response.session.responsibilityId ?: current.boundResponsibilityId,
                pendingHomeTurn = null,
                optimisticSteers = emptyList(),
                failedHomeTurn = pending?.takeIf { (setupRequired || isAsrRejected) && !restore && !it.fromVoice },
                draftAttachments = if (restore) pending?.attachments.orEmpty() else current.draftAttachments,
                draftText = when {
                    restore -> pending?.text ?: response.transcript
                    !assistantHome && asr.status == "ok" && !isAsrRejected -> ""
                    else -> current.draftText
                },
                asrErrorBanner = retryBanner,
                clarificationPrompt = response.clarificationPrompt,
                pendingApprovalCard = approvalCard ?: current.pendingApprovalCard,
                pendingApprovalIdempotencyKey = if (approvalCard != null) UUID.randomUUID().toString() else current.pendingApprovalIdempotencyKey,
                approvalConfirmError = if (approvalCard != null) null else current.approvalConfirmError,
                voiceSheetOpen = current.voiceSheetOpen && !setupRequired,
                voicePhase = when {
                    needsVisualApproval -> ButlerVoicePhase.AWAITING_APPROVAL
                    setupRequired -> ButlerVoicePhase.IDLE
                    isAsrRejected -> ButlerVoicePhase.ASR_ERROR
                    else -> ButlerVoicePhase.SPEAKING
                },
            )
        }

        if (setupRequired) {
            runtimeSetup.tryEmit(Unit)
            return
        }

        // Text turns are silent. A reply that arrives after closing voice stays in the transcript.
        if (assistantHome && (pending?.fromVoice == false || !_uiState.value.voiceSheetOpen || !readReplies())) {
            _uiState.update { state ->
                if (state.voicePhase == ButlerVoicePhase.SPEAKING) state.copy(voicePhase = ButlerVoicePhase.IDLE) else state
            }
            return
        }

        // Strict safety: never auto-execute and never loop on ASR error or pending approval.
        if (needsVisualApproval) {
            if (response.responseText.isNotBlank()) {
                val gen = response.ttsStream?.generation?.takeIf { it > 0L } ?: response.session.playbackGeneration
                ttsAdapter.speakChunks(
                    generation = gen,
                    chunks = response.ttsStream?.chunks.orEmpty(),
                    fallbackText = response.responseText,
                    onFinished = {
                        _uiState.update { state ->
                            if (state.pendingApprovalCard != null) state.copy(voicePhase = ButlerVoicePhase.AWAITING_APPROVAL)
                            else state
                        }
                    },
                    onInterrupted = { _, _ -> },
                )
            }
            return
        }

        if (isAsrRejected) {
            // Speak clarification prompt optionally, without auto-restarting capture in an error loop.
            val prompt = response.responseText.ifBlank { response.clarificationPrompt.orEmpty() }
            if (prompt.isNotBlank() && ttsAdapter.ready.value) {
                val gen = response.ttsStream?.generation?.takeIf { it > 0L } ?: response.session.playbackGeneration
                ttsAdapter.speakChunks(
                    generation = gen,
                    chunks = response.ttsStream?.chunks.orEmpty(),
                    fallbackText = prompt,
                    onFinished = { _ ->
                        _uiState.update { state ->
                            if (state.voicePhase == ButlerVoicePhase.SPEAKING) state.copy(voicePhase = ButlerVoicePhase.ASR_ERROR)
                            else state
                        }
                    },
                    onInterrupted = { _, _ -> },
                )
            }
            return
        }

        val stream = response.ttsStream
        val gen = stream?.generation?.takeIf { it > 0L } ?: response.session.playbackGeneration
        val speakText = response.responseText
        if (speakText.isBlank() && stream?.chunks.isNullOrEmpty()) {
            _uiState.update { it.copy(voicePhase = ButlerVoicePhase.IDLE) }
            if (allowContinuousRestart && _uiState.value.continuousMode && _uiState.value.voiceSheetOpen && _uiState.value.pendingApprovalCard == null) {
                startListeningOrBargeIn()
            }
            return
        }

        ttsAdapter.speakChunks(
            generation = gen,
            chunks = stream?.chunks.orEmpty(),
            fallbackText = speakText,
            onFinished = { finishedGen ->
                viewModelScope.launch {
                    val cur = _uiState.value
                    if (cur.voicePhase == ButlerVoicePhase.SPEAKING && latestExpectedGeneration <= finishedGen) {
                        _uiState.update { it.copy(voicePhase = ButlerVoicePhase.IDLE) }
                        if (allowContinuousRestart && cur.continuousMode && cur.voiceSheetOpen && cur.pendingApprovalCard == null) {
                            startListeningOrBargeIn()
                        }
                    }
                }
            },
            onInterrupted = { interruptedGen, _ ->
                viewModelScope.launch {
                    _uiState.update { state ->
                        if (state.voicePhase == ButlerVoicePhase.SPEAKING) {
                            state.copy(
                                voicePhase = ButlerVoicePhase.INTERRUPTED,
                                lastInterruptedGeneration = interruptedGen,
                            )
                        } else state
                    }
                }
            },
        )
    }

    override fun onCleared() {
        super.onCleared()
        activeListenJob?.cancel()
        asrAdapter.shutdown()
        ttsAdapter.shutdown()
    }
}
