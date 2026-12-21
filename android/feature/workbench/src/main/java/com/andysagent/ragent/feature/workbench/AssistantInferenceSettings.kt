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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.andysagent.ragent.core.agentui.runtimeEffortLabel
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.model.RuntimeModelOption
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.feature.organization.data.AssistantRuntime
import com.andysagent.ragent.feature.organization.data.AssistantRuntimeIssue
import com.andysagent.ragent.feature.organization.data.assistantRuntime
import com.andysagent.ragent.feature.organization.presentation.ButlerViewModel
import com.andysagent.ragent.feature.organization.presentation.ButlerUiState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

internal enum class InferenceField(val title: Int) {
    Tool(R.string.ct_tool),
    Provider(R.string.ct_provider),
    Model(R.string.ml_assistant_model),
    Effort(R.string.ml_assistant_effort),
}

internal fun localizedAssistantRuntimeIssue(issue: AssistantRuntimeIssue): Int = when (issue.reasonCode ?: issue.code) {
    "PROVIDER_MISSING", "PROVIDER_DISABLED", "PROVIDER_HARNESS_MISMATCH" -> R.string.ragent_home_err_provider
    "AUTH_MISSING", "AUTH_EXPIRED" -> R.string.ragent_home_err_auth
    "MODEL_CATALOG_FETCH_FAILED" -> R.string.ragent_home_err_catalog
    "MODEL_MISSING" -> R.string.ragent_home_err_model
    "EFFORT_UNSUPPORTED", "ASSISTANT_RUNTIME_INVALID" -> R.string.ragent_home_err_effort
    "CODEX_CONTROL_BROKER_REQUIRED" -> R.string.ragent_home_err_broker
    "CODEX_CONTROL_ACCOUNT_UNVERIFIED" -> R.string.ragent_home_err_codex_account
    "ISOLATED_THREAD_UNSUPPORTED", "HARNESS_NOT_INSTALLED" -> R.string.ragent_home_err_isolated
    "ASSISTANT_CONFIG_CONFLICT" -> R.string.ragent_home_err_conflict
    "ASSISTANT_INFERENCE_FAILED", "INFERENCE_EMPTY", "INFERENCE_FAILED" -> R.string.ragent_home_err_inference
    else -> R.string.ragent_home_err_provider
}

private fun AssistantRuntimeIssue.initialInferenceField(): InferenceField? = when (nextAction) {
    "configure_provider", "reauthorize_provider" -> InferenceField.Provider
    "select_model", "retry_catalog" -> InferenceField.Model
    "select_effort" -> InferenceField.Effort
    "install_harness", "switch_runtime", "select_harness" -> InferenceField.Tool
    else -> null
}

@Composable
private fun effortName(id: String): String = runtimeEffortLabel(id).ifBlank { "—" }

private fun assistantToolName(tool: String) = if (tool == "claude") "Claude Code" else providerRuntimeLabel(tool)

internal fun ButlerUiState.assistantUnavailableText(): Int = when {
    assistantLookupFailed -> R.string.ml_assistant_lookup_failed
    assistantLegacyHost || assistantAvailable == true -> R.string.ml_assistant_update
    else -> R.string.ragent_home_unavailable
}

@Composable
internal fun AssistantInferenceSettings(
    model: ButlerViewModel?,
    transport: RagentTransport?,
    onEvent: (WorkbenchEvent) -> Unit,
    onGuideClosed: (() -> Unit)? = null,
    initialIssue: AssistantRuntimeIssue? = null,
) {
    val ui = model?.uiState?.collectAsStateWithLifecycle()?.value
    val repository = remember(transport) { transport?.let { WebParityRepository(it) } }
    val connected = model != null && repository != null
    val available = connected && ui?.assistantRuntimeSupported == true
    val selected = ui?.pendingAssistantRuntime ?: ui?.voiceSession?.assistantRuntime() ?: AssistantRuntime("builtin")
    val builtIn = selected.tool == "builtin"
    val builtinName = stringResource(R.string.ml_assistant_builtin)
    val defaultName = stringResource(R.string.settings_permission_default)
    var page by remember(initialIssue) { mutableStateOf(initialIssue?.initialInferenceField()) }
    var draft by remember(initialIssue) { mutableStateOf(selected) }
    var tools by remember { mutableStateOf<List<WebHarness>?>(null) }
    var providers by remember { mutableStateOf<List<WebProvider>?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    val guided = onGuideClosed != null
    val introduction = guided && page == null
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, guided, available, introduction, model) {
        var leftForeground = false
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) {
                leftForeground = true
            } else if (event == Lifecycle.Event.ON_RESUME && leftForeground) {
                leftForeground = false
                if (!guided) model?.refreshHome()
                if (!introduction && available) retry += 1
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(model) { if (!guided) model?.refreshHome() }
    LaunchedEffect(available, retry, introduction) {
        if (introduction || !available || repository == null) return@LaunchedEffect
        failed = false
        providers = null
        tools = null
        try {
            coroutineScope {
                val accounts = async { repository.assistantProviders() }
                val harnesses = repository.loadHarnesses().filter { it.id == "codex" || it.id == "claude" }
                tools = harnesses
                providers = accounts.await().filter { p -> harnesses.any { it.id == p.agentType && it.installed } }
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
    }
    fun close() {
        page = null
        onGuideClosed?.invoke()
    }
    fun manage(target: SettingsPage) {
        close()
        onEvent(WorkbenchEvent.OpenSettingsPage(target, returnToOrigin = true))
    }
    val current = providers?.firstOrNull { it.agentType == selected.tool && it.id == selected.providerProfile }
    val saving = ui?.assistantRuntimeSaving == true
    if (!guided) Column(Modifier.fillMaxWidth()) {
        MobileList.Label(stringResource(R.string.ct_inference))
        InferenceField.entries.forEach { field ->
            val value = when (field) {
                InferenceField.Tool -> if (builtIn) builtinName else assistantToolName(selected.tool)
                InferenceField.Provider -> current?.name ?: selected.providerProfile.ifBlank { "—" }
                InferenceField.Model -> selected.model.removeSuffix("@${selected.providerProfile}").ifBlank { "—" }
                InferenceField.Effort -> when {
                    builtIn -> "—"
                    selected.effort.isBlank() -> defaultName
                    else -> effortName(selected.effort)
                }
            }
            MobileList.Item(null, stringResource(field.title), value = value, assistant = true,
                index = field.ordinal, count = InferenceField.entries.size, enabled = !saving && ui?.pendingHomeTurn == null,
                onClick = {
                    if (!connected) onEvent(WorkbenchEvent.OpenComputerSetup)
                    else {
                        // A removed profile must not confine the picker to a tool with no usable accounts.
                        draft = if (current == null && field != InferenceField.Tool) AssistantRuntime("builtin") else selected
                        page = when {
                            field == InferenceField.Tool -> field
                            builtIn || current == null -> InferenceField.Provider
                            else -> field
                        }
                    }
                })
        }
        val runtimeIssue = ui?.assistantRuntimeIssue
        val note = when {
            !connected -> R.string.workbench_connect_device_detail
            ui?.assistantAvailable != null && !available -> ui.assistantUnavailableText()
            runtimeIssue != null -> localizedAssistantRuntimeIssue(runtimeIssue)
            ui?.assistantRuntimeFailure != null -> R.string.ml_assistant_save_failed
            builtIn -> R.string.ml_assistant_note
            else -> R.string.ml_assistant_runtime_note
        }
        Text(stringResource(note), Modifier.padding(start = 12.dp, top = 10.dp, end = 12.dp),
            color = LocalRagentColors.current.secondaryContent, style = MaterialTheme.typography.bodySmall.copy(
                fontSize = 13.sp, lineHeight = 20.sp, letterSpacing = (-.28).sp))
        if (saving) AgentoProgress(modifier = Modifier.size(24.dp).align(Alignment.CenterHorizontally))
        else ui?.assistantRuntimeFailure?.let { choice ->
            ManagementAction(stringResource(R.string.ragent_home_retry), { model?.selectAssistantRuntime(choice) }, emphasized = true)
        }
    }

    val stage = page
    if ((!guided && stage == null) || model == null || repository == null) return
    val provider = providers?.firstOrNull { it.agentType == draft.tool && it.id == draft.providerProfile }
    val needsModels = stage == InferenceField.Model || stage == InferenceField.Effort
    var models by remember(draft.tool, draft.providerProfile, retry) { mutableStateOf<List<RuntimeModelOption>?>(null) }
    var modelFailure by remember(draft.tool, draft.providerProfile, retry) { mutableStateOf(false) }
    LaunchedEffect(provider, needsModels, retry) {
        if (!needsModels || provider == null || models != null) return@LaunchedEffect
        try {
            models = repository.assistantModels(provider)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { modelFailure = true }
    }
    val pickedModel = models?.firstOrNull { it.id == draft.model }
    val back: (() -> Unit)? = if (stage == null || stage == InferenceField.Tool) null else ({
        page = InferenceField.entries[stage.ordinal - 1]
    })
    ConnectionSheet(stringResource(stage?.title ?: R.string.ragent_home_model_title), ::close, onBack = back) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: { close() }
        val activeIssue = initialIssue ?: ui?.assistantRuntimeIssue
        if (activeIssue != null) {
            Text(stringResource(localizedAssistantRuntimeIssue(activeIssue)),
                color = LocalRagentColors.current.error, style = MaterialTheme.typography.bodySmall)
        }
        if (stage == null) {
            if (activeIssue?.nextAction in setOf("check_codex_broker", "verify_codex_account")) {
                AgentoButton(stringResource(R.string.settings_model_providers), { manage(SettingsPage.ModelProviders) },
                    modifier = Modifier.align(Alignment.CenterHorizontally).padding(top = 8.dp))
                AgentoTextAction(stringResource(R.string.ragent_home_retry), { model.refreshHome(); close() },
                    Modifier.align(Alignment.CenterHorizontally))
            } else {
                Text(stringResource(R.string.ragent_home_model_detail),
                    color = LocalRagentColors.current.secondaryContent, style = MaterialTheme.typography.bodyMedium)
                AgentoButton(stringResource(R.string.ragent_home_model_choose), { page = InferenceField.Tool },
                    modifier = Modifier.align(Alignment.CenterHorizontally).padding(top = 8.dp))
                AgentoTextAction(stringResource(R.string.welcome_not_now), dismiss, Modifier.align(Alignment.CenterHorizontally))
            }
            return@ConnectionSheet
        }
        if (stage == InferenceField.Provider && draft.tool == "builtin") {
            Text(stringResource(R.string.ml_assistant_note), color = LocalRagentColors.current.secondaryContent)
        }
        fun choose(runtime: AssistantRuntime) {
            model.selectAssistantRuntime(runtime)
            dismiss()
        }
        if (stage == InferenceField.Tool && available && !guided) {
            MobileList.Item(null, builtinName, assistant = true, chevron = false, selected = builtIn,
                onClick = { choose(AssistantRuntime("builtin")) })
        }
        val loading = providers == null || (needsModels && provider != null && models == null)
        when {
            !available && ui?.assistantAvailable != null -> {
                Text(stringResource(ui.assistantUnavailableText()),
                    color = LocalRagentColors.current.secondaryContent)
                ManagementAction(stringResource(R.string.ragent_home_retry), { model.refreshHome() }, emphasized = true)
            }
            failed || (needsModels && modelFailure) -> {
                Text(stringResource(R.string.ragent_home_err_catalog), color = LocalRagentColors.current.error,
                    style = MaterialTheme.typography.bodySmall)
                ManagementAction(stringResource(R.string.runtime_retry_load_error), {
                    modelFailure = false
                    retry++
                }, emphasized = true)
            }
            !available || loading ->
                AgentoProgress(modifier = Modifier.size(24.dp).align(Alignment.CenterHorizontally))
            else -> {
                val choices = providers.orEmpty().filter { draft.tool == "builtin" || it.agentType == draft.tool }
                val options: List<Pair<String, String>> = when (stage) {
                    InferenceField.Tool -> tools.orEmpty().map { it.id to assistantToolName(it.id) }
                    InferenceField.Provider -> choices.map {
                        it.id to if (draft.tool == "builtin") "${it.name} · ${assistantToolName(it.agentType)}" else it.name
                    }
                    InferenceField.Model -> models.orEmpty().map { it.id to it.label.removeSuffix("@${draft.providerProfile}") }
                    InferenceField.Effort -> pickedModel?.effortLevels.orEmpty().takeIf { it.isNotEmpty() }?.let { levels ->
                        listOf("" to defaultName) + levels.map { it to effortName(it) }
                    }.orEmpty()
                }
                if (options.isEmpty()) {
                    when {
                        stage == InferenceField.Effort && pickedModel != null ->
                            Text(stringResource(R.string.ml_assistant_fixed_effort), color = LocalRagentColors.current.secondaryContent)
                        stage == InferenceField.Effort && !models.isNullOrEmpty() ->
                            ManagementAction(stringResource(R.string.ml_assistant_model), { page = InferenceField.Model }, emphasized = true)
                        tools.orEmpty().none { it.installed } ->
                            ManagementAction(stringResource(R.string.runtime_none_settings), { manage(SettingsPage.Harnesses) }, emphasized = true)
                        else -> {
                            Text(stringResource(R.string.runtime_provider_none_detail), color = LocalRagentColors.current.secondaryContent)
                            ManagementAction(stringResource(R.string.runtime_provider_none_settings),
                                { manage(SettingsPage.ModelProviders) }, emphasized = true)
                        }
                    }
                    if (stage == InferenceField.Provider) {
                        ManagementAction(stringResource(R.string.sp_add_provider), { manage(SettingsPage.ModelProviders) }, emphasized = true)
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
                            val install = stage == InferenceField.Tool && tools.orEmpty().none { it.id == id && it.installed }
                            MobileList.Item(if (stage == InferenceField.Tool) runtimeMark(id) else null, label,
                                value = if (install) stringResource(R.string.runtime_none_settings) else null,
                                index = index, count = options.size, selected = active == id, assistant = true,
                                chevron = stage != InferenceField.Effort, onClick = {
                                    when (stage) {
                                        InferenceField.Tool -> if (install) manage(SettingsPage.Harnesses) else {
                                            if (draft.tool != id) draft = AssistantRuntime(id)
                                            page = InferenceField.Provider
                                        }
                                        InferenceField.Provider -> {
                                            val next = choices.first { it.id == id }
                                            if (draft.providerProfile != id || draft.tool != next.agentType)
                                                draft = AssistantRuntime(next.agentType, id)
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
