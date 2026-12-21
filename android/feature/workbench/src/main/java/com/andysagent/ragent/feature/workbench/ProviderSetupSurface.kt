package com.andysagent.ragent.feature.workbench

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.andysagent.ragent.core.designsystem.*

internal fun runtimeMark(id: String) = when (id) {
    "codex" -> AgentoWebGlyph.MarkCodex
    "claude" -> AgentoWebGlyph.MarkClaude
    else -> AgentoWebGlyph.Terminal
}

@Composable
internal fun RuntimeGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().padding(vertical = 8.dp).clip(AgentoShapes.AssistantBubble)
        .background(LocalRagentColors.current.quietSurface).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}


internal fun ProviderHarnessChoice.runtimeName(): String = when (id) {
    "claude" -> "Claude Code"
    "codex" -> "Codex"
    else -> label
}

private fun providerProtocolName(protocol: String): String = when (protocol) {
    "responses" -> "Responses"
    "chat" -> "Chat Completions"
    "anthropic" -> "Anthropic Messages"
    "github-copilot" -> "GitHub Copilot"
    else -> protocol
}

// The real target picker, saves and error recovery are exercised by
// ProviderManagementChoicesTest, ProviderOAuthDialogTest and ProviderInstancesUiTest.
@Preview(widthDp = 320, heightDp = 640)
@Preview(widthDp = 840, heightDp = 900, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun EmptyProviderSetupPreview() {
    RagentTheme {
        WebParitySurface(WebParityPage.ModelProviders, WebParityUiState(page = WebParityPage.ModelProviders), {}, {})
    }
}

@Composable
private fun ProviderProtocolLine(value: String, values: List<String>, enabled: Boolean, onSelect: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        AgentoSettingRow(title = stringResource(R.string.setup_protocol), showDivider = false,
            contentHorizontalPadding = 0.dp, enabled = enabled, showChevron = false,
            trailing = {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(providerProtocolName(value), style = MaterialTheme.typography.bodyMedium, color = LocalRagentColors.current.secondaryContent)
                    AgentoWebIcon(AgentoWebGlyph.ChevronDown, null, Modifier.size(16.dp))
                }
            }, onClick = { expanded = true })
        AgentoDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }, opaqueFallback = true) {
            values.forEach { option ->
                AgentoDropdownMenuItem(text = providerProtocolName(option), selected = value == option, onClick = {
                    expanded = false
                    onSelect(option)
                })
            }
        }
    }
}

@Composable
internal fun ProviderSetupSurface(
    state: WebParityUiState,
    current: WebProvider?,
    choices: List<ProviderHarnessChoice>,
    initialTool: ProviderHarnessChoice?,
    targetLabel: String?,
    writable: Boolean,
    onDismiss: () -> Unit,
    onManage: (() -> Unit)?,
    installTargetId: String? = null,
    firstConnection: Boolean = false,
    onSubmit: (WebParityEvent) -> Unit,
) {
    val colors = LocalRagentColors.current
    val uriHandler = LocalUriHandler.current
    val editing = current != null
    val existingTool = current?.let { provider ->
        choices.find { it.id == provider.agentType }
            ?: ProviderHarnessChoice(provider.agentType, providerRuntimeLabel(provider.agentType), emptyList())
    }
    val selectedInitially = existingTool ?: initialTool ?: choices.singleOrNull()
    var selected by remember { mutableStateOf(selectedInitially) }
    val tool = selected
    val modeForEdit = when {
        current?.agentType == "claude" && current.authType in setOf("oauth", "oauth-token") -> "oauth-token"
        else -> current?.authType?.ifBlank { "api-key" }
    }
    var pickedMode by remember { mutableStateOf(modeForEdit) }
    val agent = tool?.id.orEmpty()
    val harness = state.harnesses.firstOrNull { it.id == agent }
    val official = agent in setOf("codex", "agy") && harness?.installed == true
    val modes = tool?.methods().orEmpty()
    val mode = pickedMode ?: modes.singleOrNull()
    val currentTargetId = installTargetId ?: state.providerTargetId
    val boundTargetId = remember { currentTargetId }
    val targetSwitched = boundTargetId != null && currentTargetId != boundTargetId
    val selectedSnapshot = state.providerInstances.firstOrNull { it.instance.id == (boundTargetId ?: currentTargetId) }
    val hasUsableSnapshot = state.providerHarnessesLoaded || state.harnesses.isNotEmpty() || state.providers.isNotEmpty() ||
        selectedSnapshot?.available == true || selectedSnapshot?.stale == true
    val instanceRefreshing = state.refreshing || selectedSnapshot?.loading == true
    val busy = state.actionInProgress
    val canWrite = writable && !busy && !targetSwitched && !LocalRestrictedDemoEnvironment.current
    val host = targetLabel ?: stringResource(R.string.sp_this_computer)
    val needsInstallation = !editing && harness != null && !harness.installed &&
        (firstConnection || mode == "oauth" || !harness.globallyInstalled)
    val canInstall = !(boundTargetId ?: installTargetId).isNullOrBlank() && harness?.supportedOnPlatform == true
    if (tool == null) {
        ToolChoices(choices, state.harnesses, canWrite, { selected = it }, false, "provider-harness",
            sheetDismiss = onDismiss) {
            if (targetSwitched) {
                AgentoErrorText(stringResource(R.string.pi_target_switched_abort, host))
            }
            if (!hasUsableSnapshot && instanceRefreshing) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AgentoProgress(modifier = Modifier.size(18.dp))
                    Text(stringResource(R.string.pi_loading), color = colors.secondaryContent,
                        style = MaterialTheme.typography.bodySmall)
                }
            }
            if (choices.isEmpty() || installTargetId.isNullOrBlank()) {
                Text(stringResource(if (state.providerHarnessesLoaded) R.string.sp_provider_installed_harness_hint
                    else R.string.sp_provider_harness_status_unavailable), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodySmall)
            }
            if (choices.isEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AgentoButton(stringResource(R.string.settings_save), {}, enabled = false,
                        actionWidth = AgentoActionWidth.Short)
                    if (!hasUsableSnapshot || !state.providerHarnessesLoaded) {
                        OnboardingTextAction(stringResource(R.string.pi_retry), {
                            val retryId = boundTargetId ?: currentTargetId
                            if (retryId != null && state.providerCrossInstance) {
                                onSubmit(WebParityEvent.RetryProviderInstance(retryId))
                            } else {
                                onSubmit(WebParityEvent.Refresh)
                            }
                        })
                    }
                }
            }
            onManage?.let { ManagementAction(stringResource(R.string.settings_harnesses), it, emphasized = true) }
        }
        return
    }
    if (mode == null) {
        ConnectionSheet(stringResource(R.string.first_connect_tool, tool.runtimeName()), onDismiss, runtimeMark(agent)) {
            ConnectionRows {
                modes.forEachIndexed { index, item ->
                    val hint = when (item) {
                        "oauth" -> stringResource(R.string.first_authorize, if (agent == "agy") "Google" else "ChatGPT")
                        "oauth-token" -> stringResource(R.string.first_claude_token)
                        else -> if (agent == "codex" || agent == "claude") stringResource(
                            R.string.first_compatible, if (agent == "claude") "Anthropic" else "OpenAI")
                            else stringResource(R.string.first_custom_key)
                    }
                    val icon = when (item) {
                        "oauth" -> AgentoWebGlyph.User
                        "oauth-token" -> AgentoWebGlyph.ShieldSolid
                        else -> AgentoWebGlyph.Key
                    }
                    AgentoSetupRow(methodName(item), icon, hint, { pickedMode = item },
                        enabled = canWrite && (!needsInstallation || canInstall), divider = index < modes.lastIndex)
                }
            }
            if (needsInstallation) Text(stringResource(R.string.first_install_note, host),
                Modifier.padding(horizontal = 12.dp), color = colors.secondaryContent,
                style = MaterialTheme.typography.bodySmall)
            if (modes.isEmpty()) {
                Text(stringResource(R.string.pi_harness_missing))
                if (canInstall) ManagementAction(stringResource(R.string.first_install_continue), {
                    val installId = boundTargetId ?: installTargetId
                    if (canWrite && installId != null) onSubmit(WebParityEvent.InstallHarness(agent, listOf(installId)))
                }, emphasized = true)
            }
            if (initialTool == null && choices.size > 1) ManagementAction(stringResource(R.string.setup_choose_tool), { selected = null })
        }
        return
    }
    if (needsInstallation) {
        var attempted by remember(agent) { mutableStateOf(false) }
        ConnectionSheet(stringResource(R.string.first_install_title, tool.runtimeName()), onDismiss) {
            Text(stringResource(R.string.first_install_detail, host, methodName(mode)),
                color = colors.secondaryContent, style = MaterialTheme.typography.bodyLarge)
            if (busy) AgentoProgress(modifier = Modifier.size(24.dp).align(Alignment.CenterHorizontally))
            if (attempted && !busy) AgentoErrorText(state.error?.let { localizedParityError(it) }
                ?: stringResource(R.string.pi_harness_missing))
            AgentoSetupAction(stringResource(R.string.first_install_continue), {
                if (canWrite && canInstall && installTargetId != null) {
                    attempted = true
                    onSubmit(WebParityEvent.InstallHarness(agent, listOf(installTargetId)))
                }
            }, enabled = canWrite && canInstall)
            if (modes.size > 1) OnboardingTextAction(stringResource(R.string.journey_previous),
                { if (!busy) pickedMode = null }, Modifier.align(Alignment.CenterHorizontally), quiet = true)
        }
        return
    }
    // The credentials belong only to this target, tool and method. Back,
    // changing the selection, rotation or dismissal discards the in-memory draft.
    key(boundTargetId, agent, mode, current?.id) {
        val token = mode == "oauth-token"
        val api = mode == "api-key"
        val login = mode == "oauth" && !editing
        val keep = current?.ready == true && current.authType == mode
        val protocols = tool.protocols
        val defaultProtocol = when (current?.protocol) {
            "openai-responses" -> "responses"
            "openai-chat" -> "chat"
            "anthropic-messages" -> "anthropic"
            else -> current?.protocol?.takeIf { it.isNotBlank() } ?: protocols.firstOrNull().orEmpty()
        }
        var name by remember { mutableStateOf(current?.name ?: tool.runtimeName()) }
        var secret by remember { mutableStateOf("") }
        var model by remember { mutableStateOf(current?.defaultModel.orEmpty()) }
        var endpoint by remember { mutableStateOf(current?.baseUrl.orEmpty()) }
        var protocol by remember { mutableStateOf(defaultProtocol) }
        var consoleError by remember { mutableStateOf(false) }
        val anthropic = agent == "claude" || protocol == "anthropic"
        val defaultUrl = if (anthropic) "https://api.anthropic.com" else "https://api.openai.com/v1"
        val github = protocol == "github-copilot"
        val canSave = canWrite && (editing || choices.any { it.id == agent }) &&
            (!login || official) && (!(api || token) || keep || secret.isNotBlank())
        val title = stringResource(when {
            editing -> R.string.sp_edit_model_provider
            login -> R.string.provider_oauth_title
            token -> R.string.setup_add_token
            else -> R.string.setup_add_key
        })
        AgentoCredentialForm(
            title = title,
            subtitle = "${tool.runtimeName()} · $host",
            icon = runtimeMark(agent),
            closeLabel = stringResource(R.string.settings_cancel),
            onClose = onDismiss,
            onBack = when {
                editing -> null
                modes.size > 1 -> { { pickedMode = null } }
                initialTool == null && choices.size > 1 -> { { selected = null; pickedMode = null } }
                else -> null
            },
            backLabel = stringResource(if (modes.size > 1) R.string.setup_choose_method else R.string.setup_choose_tool),
            submitLabel = stringResource(when {
                login -> R.string.sp_start_login
                firstConnection -> R.string.first_save
                else -> R.string.settings_save
            }),
            submitModifier = Modifier.testTag("provider-save"),
            submitWidth = if (login || firstConnection) AgentoActionWidth.Primary else AgentoActionWidth.Short,
            canSubmit = canSave,
            busy = busy,
            onSubmit = {
                if (canSave) {
                    val url = if (!api || github) "" else endpoint.trim().ifBlank { defaultUrl }
                    val event = when {
                        token -> WebParityEvent.SaveClaudeSetupTokenProvider(current?.id, name, secret, model, boundTargetId)
                        current != null -> WebParityEvent.UpdateProvider(current.id, name, url, secret, model, protocol, current.enabled, boundTargetId)
                        login -> WebParityEvent.StartProviderOAuth(agent, name, targetId = boundTargetId)
                        else -> WebParityEvent.CreateProviderApiKey(agent, name, url, secret, model, protocol, boundTargetId)
                    }
                    onSubmit(event)
                }
            },
            footer = {
                if (busy) AgentoProgress(modifier = Modifier.size(24.dp))
                if (targetSwitched) AgentoErrorText(stringResource(R.string.pi_target_switched_abort, host))
                state.error?.let { AgentoErrorText(localizedParityError(it)) }
                Text(stringResource(if (api) R.string.pi_shared_change else R.string.pi_local_change, host),
                    textAlign = TextAlign.Center, color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
            },
        ) {
            if (api || token) {
                AgentoCredentialGroup {
                    AgentoCredentialField(secret, { secret = it }, if (token) "Setup Token" else stringResource(R.string.sp_api_key),
                        enabled = canWrite, secret = true,
                        inputModifier = Modifier.testTag(if (token) "provider-setup-token" else "provider-api-key"),
                        trailing = if (secret.isEmpty()) null else ({
                            AgentoIconButton({ secret = "" }, stringResource(R.string.setup_clear_input), enabled = canWrite) {
                                AgentoWebIcon(AgentoWebGlyph.Close, null, Modifier.size(16.dp), tint = colors.secondaryContent)
                            }
                        }))
                    if (api && !github) {
                        AgentoCredentialDivider()
                        AgentoCredentialField(endpoint, { endpoint = it }, stringResource(R.string.setup_service_url),
                            enabled = canWrite, stacked = true, keyboard = KeyboardType.Uri, placeholder = defaultUrl)
                    }
                    if (api && protocols.size > 1) {
                        AgentoCredentialDivider()
                        ProviderProtocolLine(protocol, protocols, canWrite) { protocol = it }
                    }
                }
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (keep) Text(stringResource(if (token) R.string.sp_claude_setup_token_keep else R.string.setup_keep_existing),
                        color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
                    if (!github) Text(if (token) stringResource(R.string.sp_claude_setup_token_hint)
                        else stringResource(R.string.setup_service_compatibility, if (anthropic) "Anthropic" else "OpenAI"),
                        color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
                    if (api && agent == "claude" && !firstConnection) {
                        ManagementAction(stringResource(R.string.sp_claude_console_open), {
                            consoleError = runCatching { uriHandler.openUri("https://platform.claude.com/settings/keys") }.isFailure
                        }, enabled = !busy, emphasized = true)
                        if (consoleError) AgentoErrorText(stringResource(R.string.sp_claude_console_open_failed))
                    }
                }
            }
            AgentoCredentialGroup {
                AgentoCredentialField(name, { name = it }, stringResource(R.string.sp_display_name),
                    enabled = canWrite, inputModifier = Modifier.testTag("provider-name"))
                if (api || token) {
                    AgentoCredentialDivider()
                    AgentoCredentialField(model, { model = it }, stringResource(R.string.sp_default_model),
                        enabled = canWrite, placeholder = stringResource(R.string.setup_model_default))
                }
            }
            if (login) Text(stringResource(R.string.sp_oauth_hint), Modifier.padding(16.dp),
                color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall)
        }
    }
}
