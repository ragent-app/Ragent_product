package com.andysagent.ragent.feature.workbench

import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.andysagent.ragent.core.agentui.R as AgentUiR
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.domain.SessionRepository
import com.andysagent.ragent.core.model.RuntimeModelOption
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.feature.organization.data.AssistantRuntime
import com.andysagent.ragent.feature.organization.data.assistantRuntime
import com.andysagent.ragent.feature.organization.presentation.ButlerViewModel
import kotlinx.coroutines.CancellationException

private enum class InferenceField(val title: Int) {
    Tool(R.string.ct_tool),
    Provider(R.string.ct_provider),
    Model(R.string.ml_assistant_model),
    Effort(R.string.ml_assistant_effort),
}

@Composable
private fun effortName(id: String): String = when (id) {
    "low" -> stringResource(AgentUiR.string.agentui_effort_low)
    "medium" -> stringResource(AgentUiR.string.agentui_effort_standard)
    "high" -> stringResource(AgentUiR.string.agentui_effort_high)
    "xhigh" -> stringResource(AgentUiR.string.agentui_effort_maximum)
    else -> id.ifBlank { "—" }
}

private fun assistantToolName(tool: String) = if (tool == "claude") "Claude Code" else providerRuntimeLabel(tool)

@Composable
internal fun AssistantInferenceSettings(
    model: ButlerViewModel?,
    transport: RagentTransport?,
    sessions: SessionRepository?,
    onEvent: (WorkbenchEvent) -> Unit,
) {
    val ui = model?.uiState?.collectAsStateWithLifecycle()?.value
    val enabled = ui?.assistantRuntimeSupported == true && transport != null && sessions != null &&
        !LocalRestrictedDemoEnvironment.current
    val selected = ui?.pendingAssistantRuntime ?: ui?.voiceSession?.assistantRuntime() ?: AssistantRuntime("builtin")
    val builtIn = selected.tool == "builtin"
    val builtinName = stringResource(R.string.ml_assistant_builtin)
    var page by remember(enabled) { mutableStateOf<InferenceField?>(null) }
    var draft by remember { mutableStateOf(selected) }
    var providers by remember { mutableStateOf<List<WebProvider>?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(model) { model?.refreshHome() }
    LaunchedEffect(enabled, retry) {
        if (!enabled || transport == null) return@LaunchedEffect
        failed = false
        providers = null
        try {
            providers = WebParityRepository(transport).assistantProviders()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
    }
    fun manage(target: SettingsPage) {
        page = null
        onEvent(WorkbenchEvent.OpenSettingsPage(target, returnToOrigin = true))
    }
    val current = providers?.firstOrNull { it.agentType == selected.tool && it.id == selected.providerProfile }
    Column(Modifier.fillMaxWidth()) {
        MobileList.Label(stringResource(R.string.ct_inference))
        InferenceField.entries.forEach { field ->
            val value = when (field) {
                InferenceField.Tool -> if (builtIn) builtinName else assistantToolName(selected.tool)
                InferenceField.Provider -> current?.name ?: selected.providerProfile.ifBlank { "—" }
                InferenceField.Model -> selected.model.removeSuffix("@${selected.providerProfile}").ifBlank { "—" }
                InferenceField.Effort -> effortName(selected.effort)
            }
            val legacyTarget = when (field) {
                InferenceField.Tool -> SettingsPage.Harnesses
                InferenceField.Provider -> SettingsPage.ModelProviders
                else -> null
            }
            val open: (() -> Unit)? = when {
                enabled -> ({
                    draft = selected
                    page = if (builtIn || current == null) InferenceField.Tool else field
                })
                legacyTarget != null -> ({ manage(legacyTarget) })
                else -> null
            }
            MobileList.Item(null, stringResource(field.title), value = value, assistant = true,
                index = field.ordinal, count = InferenceField.entries.size, chevron = open != null, onClick = open)
        }
        Text(stringResource(if (builtIn) R.string.ml_assistant_note else R.string.ml_assistant_runtime_note),
            Modifier.padding(start = 12.dp, top = 10.dp, end = 12.dp),
            color = LocalRagentColors.current.secondaryContent, style = MaterialTheme.typography.bodySmall.copy(
                fontSize = 13.sp, lineHeight = 20.sp, letterSpacing = (-.28).sp))
    }

    val stage = page ?: return
    if (model == null || sessions == null || !enabled) return
    val provider = providers?.firstOrNull { it.agentType == draft.tool && it.id == draft.providerProfile }
    val needsModels = stage == InferenceField.Model || stage == InferenceField.Effort
    var models by remember(draft.tool, draft.providerProfile, retry) { mutableStateOf<List<RuntimeModelOption>?>(null) }
    var modelFailure by remember(draft.tool, draft.providerProfile, retry) { mutableStateOf(false) }
    LaunchedEffect(provider, needsModels, retry) {
        if (!needsModels || provider == null || models != null) return@LaunchedEffect
        try {
            models = sessions.loadRuntimeModels(provider.agentType, provider.id).filter { it.provider == provider.id }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { modelFailure = true }
    }
    val pickedModel = models?.firstOrNull { it.id == draft.model }
    val back: (() -> Unit)? = if (stage == InferenceField.Tool) null else ({
        page = InferenceField.entries[stage.ordinal - 1]
    })
    ConnectionSheet(stringResource(stage.title), { page = null }, onBack = back) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: { page = null }
        fun choose(runtime: AssistantRuntime) {
            model.selectAssistantRuntime(runtime)
            dismiss()
        }
        if (stage == InferenceField.Tool) {
            MobileList.Item(null, builtinName, assistant = true, chevron = false, selected = builtIn,
                onClick = { choose(AssistantRuntime("builtin")) })
        }
        when {
            failed || (needsModels && modelFailure) ->
                ManagementAction(stringResource(R.string.runtime_retry_load_error), { retry++ }, emphasized = true)
            providers == null || (needsModels && provider != null && models == null) ->
                AgentoProgress(modifier = Modifier.size(24.dp).align(Alignment.CenterHorizontally))
            else -> {
                val options: List<Pair<String, String>> = when (stage) {
                    InferenceField.Tool -> providers.orEmpty().map { it.agentType }.distinct().map { it to assistantToolName(it) }
                    InferenceField.Provider -> providers.orEmpty().filter { it.agentType == draft.tool }.map { it.id to it.name }
                    InferenceField.Model -> models.orEmpty().map { it.id to it.label.removeSuffix("@${draft.providerProfile}") }
                    InferenceField.Effort -> pickedModel?.effortLevels.orEmpty().map { it to effortName(it) }
                }
                if (options.isEmpty()) {
                    if (stage == InferenceField.Effort && pickedModel != null) {
                        Text(stringResource(R.string.ml_assistant_fixed_effort), color = LocalRagentColors.current.secondaryContent)
                    } else {
                        Text(stringResource(R.string.runtime_provider_none_detail), color = LocalRagentColors.current.secondaryContent)
                        ManagementAction(stringResource(R.string.runtime_provider_none_settings),
                            { manage(SettingsPage.ModelProviders) }, emphasized = true)
                    }
                } else {
                    Column(Modifier.fillMaxWidth()) {
                        options.forEachIndexed { index, (id, label) ->
                            val active = when (stage) {
                                InferenceField.Tool -> selected.tool
                                InferenceField.Provider -> draft.providerProfile
                                InferenceField.Model -> draft.model
                                InferenceField.Effort -> draft.effort
                            }
                            MobileList.Item(if (stage == InferenceField.Tool) runtimeMark(id) else null, label,
                                index = index, count = options.size, selected = active == id, assistant = true,
                                chevron = stage != InferenceField.Effort, onClick = {
                                    when (stage) {
                                        InferenceField.Tool -> {
                                            if (draft.tool != id) draft = AssistantRuntime(id)
                                            page = InferenceField.Provider
                                        }
                                        InferenceField.Provider -> {
                                            if (draft.providerProfile != id) draft = AssistantRuntime(draft.tool, id)
                                            page = InferenceField.Model
                                        }
                                        InferenceField.Model -> {
                                            val option = models.orEmpty().first { it.id == id }
                                            draft = draft.copy(model = id, effort = draft.effort.takeIf { it in option.effortLevels }
                                                ?: option.defaultEffort.orEmpty())
                                            if (option.effortLevels.isEmpty()) choose(draft) else page = InferenceField.Effort
                                        }
                                        InferenceField.Effort -> choose(draft.copy(effort = id))
                                    }
                                })
                        }
                    }
                    Text(stringResource(R.string.ml_assistant_runtime_note),
                        color = LocalRagentColors.current.secondaryContent, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}
