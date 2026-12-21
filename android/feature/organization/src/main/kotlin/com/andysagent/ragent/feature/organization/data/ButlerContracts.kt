package com.andysagent.ragent.feature.organization.data

import com.andysagent.ragent.core.protocol.AttachmentItemDto
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

enum class ButlerBucket(val key: String) {
    IN_PROGRESS("inProgress"),
    AWAITING_DECISION("awaitingDecision"),
    DELIVERED_ARTIFACTS("deliveredArtifacts"),
    BLOCKED_AND_ALERTS("blockedAndAlerts"),
}

@Serializable
data class ButlerOverviewCountsDto(
    val inProgress: Int = 0,
    val awaitingDecision: Int = 0,
    val deliveredArtifacts: Int = 0,
    val blockedAndAlerts: Int = 0,
    val unknownOutcomeCount: Int = 0,
    val total: Int = 0,
)

@Serializable
data class ButlerDiagnosticsDto(
    val code: String? = null,
    val message: String? = null,
    val rootCause: String? = null,
    val repairAttempt: JsonElement? = null,
    val safeToRetry: Boolean = false,
    val requiresVerification: Boolean = false,
)

@Serializable
data class ButlerArtifactDto(
    val packetId: String? = null,
    val candidateDigest: String? = null,
    val milestone: String? = null,
    val target: String? = null,
    val summary: String? = null,
    val artifactLinks: List<JsonElement> = emptyList(),
    val deliveredAt: String? = null,
)

@Serializable
data class ButlerActionTargetDto(
    val kind: String? = null,
    val planId: String? = null,
    val proposalDigest: String? = null,
    val workItemId: String? = null,
    val approvalId: String? = null,
    val conflictGroupId: String? = null,
    val expectedVersion: Long? = null,
    val target: String? = null,
    val impactSummary: String? = null,
    val confirmationPath: String? = null,
    val confirmationMethod: String? = null,
)

@Serializable
data class ButlerOverviewItemDto(
    val itemId: String = "",
    val itemType: String = "responsibility",
    val bucket: String = "",
    val responsibilityId: String? = null,
    val organizationId: String? = null,
    val projectId: String? = null,
    val responsibilityObjective: String = "",
    val responsibilityLifecycle: String? = null,
    val responsibilityRowVersion: Long? = null,
    val title: String = "",
    val summary: String = "",
    val status: String = "",
    val state: String = "",
    val controlState: String? = null,
    val stopStatus: String? = null,
    val isUnknownOutcome: Boolean = false,
    val severity: String = "info",
    val updatedAt: String? = null,
    val diagnostics: ButlerDiagnosticsDto? = null,
    val artifact: ButlerArtifactDto? = null,
    val actionTarget: ButlerActionTargetDto? = null,
) {
    val resolvedResponsibilityId: String get() = responsibilityId.orEmpty()
}

@Serializable
data class ButlerOverviewResponseDto(
    val schemaVersion: Int = 1,
    val asOf: String? = null,
    val counts: ButlerOverviewCountsDto = ButlerOverviewCountsDto(),
    val inProgress: List<ButlerOverviewItemDto> = emptyList(),
    val awaitingDecision: List<ButlerOverviewItemDto> = emptyList(),
    val deliveredArtifacts: List<ButlerOverviewItemDto> = emptyList(),
    val blockedAndAlerts: List<ButlerOverviewItemDto> = emptyList(),
)

@Serializable
data class VoiceAdapterDescriptorDto(
    val id: String = "",
    val name: String? = null,
    val label: String? = null,
    val kind: String? = null,
    val mode: String? = null,
    val providerKind: String? = null,
    val model: String? = null,
    val supportsStreaming: Boolean? = null,
    val supportsTools: Boolean? = null,
    val available: Boolean = true,
    @SerialName("default")
    val isDefault: Boolean = false,
    val metadata: JsonObject? = null,
) {
    val displayLabel: String
        get() = label?.takeIf { it.isNotBlank() }
            ?: name?.takeIf { it.isNotBlank() }
            ?: listOfNotNull(id.takeIf { it.isNotBlank() }, mode?.takeIf { it.isNotBlank() }).joinToString(" · ")
}

@Serializable
data class VoiceAdaptersResponseDto(
    val schemaVersion: Int = 1,
    val asr: List<VoiceAdapterDescriptorDto> = emptyList(),
    val reasoner: List<VoiceAdapterDescriptorDto> = emptyList(),
    val tts: List<VoiceAdapterDescriptorDto> = emptyList(),
)

@Serializable
data class VoiceSessionDto(
    val id: String = "",
    val ownerPrincipalId: String = "",
    val organizationId: String? = null,
    val projectId: String? = null,
    val responsibilityId: String? = null,
    val rootSessionId: String? = null,
    val activeDeviceId: String? = null,
    val activeDeviceType: String? = null,
    val activeDeviceLabel: String? = null,
    val asrEngineId: String? = null,
    val reasonerEngineId: String? = null,
    val ttsEngineId: String? = null,
    val language: String? = null,
    val state: String = "idle",
    val turnSeq: Long = 0L,
    val playbackGeneration: Long = 0L,
    val activeTurnId: String? = null,
    val lastInterruptedGeneration: Long? = null,
    val contextSummary: JsonObject? = null,
    val rowVersion: Long = 0L,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val lastTurnAt: String? = null,
)

@Serializable
data class VoiceApprovalEndpointDto(
    val method: String = "POST",
    val path: String = "",
    val bodyTemplate: JsonObject? = null,
)

@Serializable
data class VoiceApprovalCardDto(
    val schemaVersion: Int = 1,
    val approvalId: String = "",
    val kind: String = "",
    val title: String = "",
    val target: String = "",
    val impactSummary: String = "",
    val diffSummary: String? = null,
    val actionDigest: String? = null,
    val responsibilityId: String? = null,
    val expectedVersion: Long? = null,
    val planId: String? = null,
    val proposalDigest: String? = null,
    val workItemId: String? = null,
    val connectorId: String? = null,
    val riskLevel: String? = null,
    val confirmationPolicy: String = "require_visual_approval",
    val confirmationEndpoint: VoiceApprovalEndpointDto? = null,
    val requiresExplicitConfirm: Boolean = true,
    val executableViaVoice: Boolean = false,
    val status: String = "pending_visual_confirmation",
    val createdAt: String? = null,
)

@Serializable
data class AssistantTimelineItemDto(
    val id: String,
    val role: String,
    val text: String = "",
    val attachments: List<AttachmentItemDto> = emptyList(),
)

@Serializable
data class VoiceTurnDto(
    val id: String = "",
    val voiceSessionId: String = "",
    val sessionId: String = "",
    val turnSeq: Long = 0L,
    val playbackGeneration: Long? = null,
    val deviceId: String? = null,
    val deviceType: String? = null,
    val deviceLabel: String? = null,
    val responsibilityId: String? = null,
    val status: String = "",
    val intent: String? = null,
    val transcript: String? = null,
    val responseText: String? = null,
    val asr: VoiceAsrResultDto? = null,
    val ttsStream: VoiceTtsStreamDto? = null,
    val confidence: Double? = null,
    val asrStatus: String? = null,
    val outcome: String? = null,
    val safetyDecision: String? = null,
    val interrupted: Boolean = false,
    val approvalCard: VoiceApprovalCardDto? = null,
    val draft: JsonObject? = null,
    val diagnostics: JsonObject? = null,
    val interruptedAt: String? = null,
    val interruptReason: String? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    val timeline: List<AssistantTimelineItemDto>? = null,
    val attachments: List<AttachmentItemDto> = emptyList(),
) {
    val resolvedConfidence: Double? get() = confidence ?: asr?.confidence
    val resolvedAsrStatus: String? get() = asrStatus ?: asr?.status
    val resolvedSafetyDecision: String?
        get() = safetyDecision
            ?: diagnostics?.get("safetyDecision")?.jsonPrimitive?.contentOrNull
    val isInterrupted: Boolean
        get() = interrupted ||
            status == "interrupted" ||
            ttsStream?.interrupted == true ||
            !interruptedAt.isNullOrBlank()
}

@Serializable
data class VoiceHandoffDto(
    val id: String = "",
    val voiceSessionId: String = "",
    val sessionId: String = "",
    val fromDeviceId: String? = null,
    val fromDeviceType: String? = null,
    val fromDeviceLabel: String? = null,
    val toDeviceId: String? = null,
    val toDeviceType: String? = null,
    val toDeviceLabel: String? = null,
    val responsibilityId: String? = null,
    val rootSessionId: String? = null,
    val targetRootSessionId: String? = null,
    val turnSeq: Long = 0L,
    val turnSeqAtHandoff: Long? = null,
    val playbackGeneration: Long = 0L,
    val handoffDigest: String? = null,
    val reason: String? = null,
    val createdAt: String? = null,
) {
    val resolvedTurnSeq: Long get() = turnSeqAtHandoff ?: turnSeq
}

@Serializable
data class ResponsibilitySnapshotDto(
    val responsibility: JsonObject? = null,
    val workSummary: List<JsonObject> = emptyList(),
    val pendingPlans: List<JsonObject> = emptyList(),
    val workLinksCount: Int = 0,
    val failureDiagnostics: JsonElement? = null,
    val deliveredArtifacts: List<JsonObject> = emptyList(),
    val budgetStatus: JsonObject? = null,
    val latestPlanningOutcome: JsonObject? = null,
    val sessionContext: JsonObject? = null,
)

@Serializable
data class AssistantBrowserCapabilityDto(
    val available: Boolean = false,
    val reason: String? = null,
)

@Serializable
data class AssistantWebSearchCapabilityDto(
    val available: Boolean = false,
    val mode: String = "none",
)

@Serializable
data class AssistantMcpSkillsCapabilityDto(
    val available: Boolean = false,
    val count: Int = 0,
)

@Serializable
data class AssistantCapabilitiesDto(
    val mode: String = "unconfigured",
    val executionSession: Boolean = false,
    val workspaceFiles: Boolean = false,
    val commands: Boolean = false,
    val browser: AssistantBrowserCapabilityDto = AssistantBrowserCapabilityDto(),
    val webSearch: AssistantWebSearchCapabilityDto = AssistantWebSearchCapabilityDto(),
    val mcpAndSkills: AssistantMcpSkillsCapabilityDto = AssistantMcpSkillsCapabilityDto(),
    val shortcuts: List<String> = emptyList(),
)

@Serializable
data class AssistantPendingApprovalDto(
    val approvalId: String = "",
    val runId: String = "",
    val kind: String = "approval",
    val title: String = "",
    val command: String = "",
    val reason: String = "",
    val status: String = "pending",
)

@Serializable
data class AssistantReadinessDto(
    val schemaVersion: Int = 1,
    val requestId: String? = null,
    val configVersion: Long = 0L,
    val mode: String = "unconfigured",
    val runtime: JsonObject? = null,
    val ready: Boolean = false,
    val failureStage: String? = null,
    val reasonCode: String? = null,
    val invalidField: String? = null,
    val retryable: Boolean = false,
    val nextAction: String? = null,
    val capabilities: AssistantCapabilitiesDto? = null,
)

data class AssistantRuntimeIssue(
    val statusCode: Int = 409,
    val code: String? = null,
    val failureStage: String? = null,
    val reasonCode: String? = null,
    val invalidField: String? = null,
    val retryable: Boolean = false,
    val nextAction: String? = null,
    val requestId: String? = null,
)

@Serializable
data class VoiceSessionListResponseDto(
    val schemaVersion: Int = 1,
    val sessions: List<VoiceSessionDto> = emptyList(),
    val readiness: AssistantReadinessDto? = null,
    val capabilities: AssistantCapabilitiesDto? = null,
)

@Serializable
data class VoiceSessionDetailResponseDto(
    val schemaVersion: Int = 1,
    val replayed: Boolean = false,
    val handoff: VoiceHandoffDto? = null,
    val session: VoiceSessionDto = VoiceSessionDto(),
    val readiness: AssistantReadinessDto? = null,
    val turns: List<VoiceTurnDto> = emptyList(),
    val handoffs: List<VoiceHandoffDto> = emptyList(),
    val responsibilitySnapshot: ResponsibilitySnapshotDto? = null,
    val capabilities: AssistantCapabilitiesDto? = null,
)

@Serializable
data class CreateVoiceSessionRequestDto(
    val assistantHome: Boolean? = null,
    val responsibilityId: String? = null,
    val rootSessionId: String? = null,
    val deviceId: String? = null,
    val deviceType: String = "android",
    val deviceLabel: String? = null,
    val language: String? = null,
    val asrEngineId: String? = null,
    val reasonerEngineId: String? = null,
    val ttsEngineId: String? = null,
    val idempotencyKey: String? = null,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val runtime: JsonElement? = null,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val expectedConfigVersion: Long? = null,
)

@Serializable
data class VoiceAsrInputDto(
    val transcript: String = "",
    val confidence: Double? = null,
    val language: String? = null,
    val status: String = "ok",
    val errorCode: String? = null,
    val errorMessage: String? = null,
    val engineId: String? = null,
    val mode: String? = null,
    val audioBase64: String? = null,
    val mimeType: String? = null,
)

@Serializable
data class VoiceAsrResultDto(
    val ok: Boolean = false,
    val status: String = "empty",
    val confidence: Double? = null,
    val language: String? = null,
    val engineId: String? = null,
    val mode: String? = null,
    val errorCode: String? = null,
    val errorMessage: String? = null,
)

@Serializable
data class VoiceTtsChunkDto(
    val chunkIndex: Int = 0,
    val text: String = "",
    val audioChunkBase64: String? = null,
    val mimeType: String? = null,
    val isFinal: Boolean = false,
)

@Serializable
data class VoiceTtsStreamDto(
    val generation: Long = 0L,
    val turnSeq: Long = 0L,
    val engineId: String? = null,
    val mode: String? = null,
    val interrupted: Boolean = false,
    val completed: Boolean = false,
    val chunks: List<VoiceTtsChunkDto> = emptyList(),
)

// A pending choice belongs only to the current assistant and is never
// persisted on the phone. An explicit null restores the built-in responder.
data class AssistantRuntime(
    val tool: String,
    val providerProfile: String = "",
    val model: String = "",
    val effort: String = "",
) {
    fun payload(): JsonElement = if (tool == "builtin") JsonNull else buildJsonObject {
        put("tool", tool)
        put("providerProfile", providerProfile)
        put("model", model)
        put("effort", effort)
    }
}

private fun VoiceTurnDto.steeringMessages(): List<String> =
    (diagnostics?.get("steering") as? JsonArray)?.mapNotNull { value ->
        (value as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf(String::isNotEmpty)
    }.orEmpty()

// A present timeline, even an empty one, is authoritative. Only older hosts
// provide a merged answer with no boundaries between follow-ups and replies.
fun VoiceTurnDto.assistantTimeline(): List<AssistantTimelineItemDto> =
    timeline ?: legacyAssistantTimeline(responseText, steeringMessages())

internal fun legacyAssistantTimeline(reply: String?, steering: List<String> = emptyList()) = buildList {
    steering.forEachIndexed { index, text ->
        add(AssistantTimelineItemDto("legacy-user-$index", "user", text))
    }
    if (!reply.isNullOrBlank()) add(AssistantTimelineItemDto("legacy-assistant", "assistant", reply))
}

fun VoiceSessionDto.assistantMode(): String? =
    (contextSummary?.get("assistantMode") as? JsonPrimitive)?.contentOrNull

fun VoiceSessionDto.assistantAgentSessionId(): String? =
    (contextSummary?.get("agentSessionId") as? JsonPrimitive)?.contentOrNull

fun VoiceSessionDto.assistantRuntime(): AssistantRuntime? {
    val selection = contextSummary?.get("runtime") as? JsonObject ?: return null
    fun field(name: String) = (selection[name] as? kotlinx.serialization.json.JsonPrimitive)?.contentOrNull.orEmpty()
    return AssistantRuntime(field("tool"), field("providerProfile"), field("model"), field("effort"))
        .takeIf { it.tool in setOf("codex", "claude") && it.providerProfile.isNotBlank() && it.model.isNotBlank() }
}

fun AssistantReadinessDto.toRuntimeIssue(): AssistantRuntimeIssue? = if (mode == "model" && !ready) {
    AssistantRuntimeIssue(
        statusCode = if (reasonCode == "EFFORT_UNSUPPORTED") 400 else 409,
        code = if (reasonCode == "EFFORT_UNSUPPORTED") "ASSISTANT_RUNTIME_INVALID" else "ASSISTANT_RUNTIME_UNAVAILABLE",
        failureStage = failureStage,
        reasonCode = reasonCode,
        invalidField = invalidField,
        retryable = retryable,
        nextAction = nextAction,
        requestId = requestId,
    )
} else null

@Serializable
data class AssistantAttachmentRef(
    val assetId: String,
    val originalName: String,
    val mimeType: String,
    val sizeBytes: Long,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val renderAs: String? = null,
)

@Serializable
data class VoiceTurnRequestDto(
    val asr: VoiceAsrInputDto,
    val minConfidence: Double = 0.55,
    val responsibilityId: String? = null,
    val deviceId: String? = null,
    val deviceType: String = "android",
    val deviceLabel: String? = null,
    val interruptCurrent: Boolean = false,
    val expectedGeneration: Long? = null,
    val streamTts: Boolean = true,
    val asrEngineId: String? = null,
    val reasonerEngineId: String? = null,
    val ttsEngineId: String? = null,
    val idempotencyKey: String? = null,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val runtime: JsonElement? = null,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val promptForRuntime: Boolean = false,
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val attachments: List<AssistantAttachmentRef> = emptyList(),
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val useAgentSession: Boolean? = null,
)

@Serializable
data class AssistantTurnPreviewDto(
    val schemaVersion: Int,
    val revision: Long,
    val responseText: String = "",
    val activity: String = "",
    val timeline: List<AssistantTimelineItemDto>? = null,
)

@Serializable
data class VoiceTurnResponseDto(
    val schemaVersion: Int = 1,
    val replayed: Boolean = false,
    val session: VoiceSessionDto = VoiceSessionDto(),
    val turn: VoiceTurnDto? = null,
    val outcome: String = "answered",
    val safetyDecision: String = "read_only_allowed",
    val mutated: Boolean = false,
    val dispatched: Boolean = false,
    val transcript: String = "",
    val asrResult: VoiceAsrResultDto? = null,
    val responseText: String = "",
    val ttsStream: VoiceTtsStreamDto? = null,
    val approvalCard: VoiceApprovalCardDto? = null,
    val draft: JsonObject? = null,
    val clarificationPrompt: String? = null,
    val responsibilitySnapshot: ResponsibilitySnapshotDto? = null,
    val agentSessionId: String? = null,
    val agentRunId: String? = null,
    val pendingApprovals: List<AssistantPendingApprovalDto> = emptyList(),
    val capabilities: AssistantCapabilitiesDto? = null,
)

// Only inspect the reply to the current home POST. A transcript or a model
// quoting the built-in instructions must never open a configuration sheet.
internal fun VoiceTurnResponseDto.requiresRuntimeSetup(): Boolean {
    if (schemaVersion != 1 || replayed || mutated || dispatched || safetyDecision != "read_only_allowed" ||
        approvalCard != null || draft != null || clarificationPrompt != null) return false
    if (outcome == "runtime_setup_required") return turn == null && responseText.isBlank()

    // Pre-prompt hosts persisted this exact answer as a normal assistant turn.
    if (outcome != "answered" || turn == null || turn.approvalCard != null || turn.draft != null ||
        turn.interrupted || turn.responseText != responseText ||
        session.contextSummary?.get("runtime")?.let { it != JsonNull } == true) return false
    val reasoner = turn.diagnostics?.get("reasonerMeta") ?: session.contextSummary?.get("reasonerMeta")
    if (reasoner != null && (reasoner !is JsonObject ||
            reasoner["engineId"] != kotlinx.serialization.json.JsonPrimitive("deterministic-butler"))) return false
    return responseText == "我是 Ragent。你可以在「Ragent 助手设置」中选择 Codex 或 Claude Code 来问我问题。需要让电脑执行任务时，请前往「对话」新建会话。" ||
        responseText == "I’m Ragent. Choose Codex or Claude Code in Ragent assistant settings to ask me a question. To run a task on your computer, start a new chat."
}

@Serializable
data class VoiceInterruptRequestDto(
    val targetGeneration: Long? = null,
    val targetTurnSeq: Long? = null,
    val interruptedChunkIndex: Int? = null,
    val reason: String? = null,
    val deviceId: String? = null,
    val deviceType: String? = null,
)

@Serializable
data class VoiceInterruptResponseDto(
    val schemaVersion: Int = 1,
    val interrupted: Boolean = false,
    val alreadySuperseded: Boolean = false,
    val previousGeneration: Long = 0L,
    val playbackGeneration: Long = 0L,
    val turnSeq: Long = 0L,
    val session: VoiceSessionDto = VoiceSessionDto(),
    val interruptedTurn: VoiceTurnDto? = null,
)

@Serializable
data class VoiceHandoffRequestDto(
    val targetDeviceId: String,
    val targetDeviceType: String,
    val targetDeviceLabel: String? = null,
    val targetRootSessionId: String? = null,
    val expectedRowVersion: Long? = null,
    val reason: String? = null,
    val idempotencyKey: String? = null,
)

@Serializable
data class VoiceHandoffResponseDto(
    val schemaVersion: Int = 1,
    val replayed: Boolean = false,
    val handoff: VoiceHandoffDto? = null,
    val session: VoiceSessionDto = VoiceSessionDto(),
    val turns: List<VoiceTurnDto> = emptyList(),
    val responsibilitySnapshot: ResponsibilitySnapshotDto? = null,
)
