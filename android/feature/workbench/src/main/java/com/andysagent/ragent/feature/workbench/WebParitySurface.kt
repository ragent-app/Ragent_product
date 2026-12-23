package com.andysagent.ragent.feature.workbench

import androidx.compose.material.ExperimentalMaterialApi
import androidx.compose.material.pullrefresh.PullRefreshIndicator
import androidx.compose.material.pullrefresh.pullRefresh
import androidx.compose.material.pullrefresh.rememberPullRefreshState
import androidx.compose.foundation.lazy.itemsIndexed
import com.andysagent.ragent.core.designsystem.AgentoFrostedModalBottomSheet
import com.andysagent.ragent.core.designsystem.MobileList
import com.andysagent.ragent.core.designsystem.mobileListEdges

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Checkbox
import androidx.compose.material3.RadioButton
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.key
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.Role
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.text.NumberFormat
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.Color
import com.andysagent.ragent.core.designsystem.AgentoFrostedGlassBox
import com.andysagent.ragent.core.designsystem.AgentoGlassSurface
import com.andysagent.ragent.core.designsystem.AgentoGlassMaterial
import com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens
import com.andysagent.ragent.core.designsystem.AgentoActionWidth
import com.andysagent.ragent.core.designsystem.AgentoButton
import com.andysagent.ragent.core.designsystem.RagentCard
import com.andysagent.ragent.core.designsystem.AgentoDialog
import com.andysagent.ragent.core.designsystem.AgentoDropdownMenu
import com.andysagent.ragent.core.designsystem.AgentoDropdownMenuItem
import com.andysagent.ragent.core.designsystem.AgentoEmptyState
import com.andysagent.ragent.core.designsystem.AgentoErrorText
import com.andysagent.ragent.core.designsystem.AgentoListItem
import com.andysagent.ragent.core.designsystem.AgentoProgress
import com.andysagent.ragent.core.designsystem.AgentoSettingBadge
import com.andysagent.ragent.core.designsystem.AgentoStatus
import com.andysagent.ragent.core.designsystem.AgentoStatusTone
import com.andysagent.ragent.core.designsystem.AgentoSurface
import com.andysagent.ragent.core.designsystem.AgentoTextField
import com.andysagent.ragent.core.designsystem.AgentoToolbarIconButton
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.RagentSizes
import com.andysagent.ragent.core.designsystem.RagentSpacing
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.protocol.RagentProtocol
import com.andysagent.ragent.core.model.RuntimeConnectionState
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull

@Composable
fun WebParitySurface(
    page: WebParityPage,
    state: WebParityUiState,
    onEvent: (WebParityEvent) -> Unit,
    onBack: () -> Unit,
    fallbackDevices: List<WebDevice> = emptyList(),
    connectedTargetId: String? = null,
    targetConnectionStates: Map<String, RuntimeConnectionState> = emptyMap(),
    connectingTargetId: String? = null,
    onConnectComputer: ((String) -> Unit)? = null,
    onDisconnectComputer: ((String) -> Unit)? = null,
    onAddComputer: (() -> Unit)? = null,
    targetId: String? = null,
    targetLabel: String? = null,
    projectId: String? = null,
    backContentDescription: String? = null,
    backProgress: Float = 0f,
    connectionAvailable: Boolean = true,
    modifier: Modifier = Modifier,
    onManageHarnesses: (() -> Unit)? = null,
    onConnectionHelp: (() -> Unit)? = null,
    onThisPhone: (() -> Unit)? = null,
    onMoreDevices: (() -> Unit)? = null,
) {
    LaunchedEffect(page, targetId, projectId) {
        onEvent(WebParityEvent.OpenPage(page, projectId.takeIf { page == WebParityPage.Files }))
    }
    val navigateBack: () -> Unit = {
        when {
            state.selectedFile != null -> onEvent(WebParityEvent.CloseFile)
            page == WebParityPage.Files && state.fileDirectory.isNotBlank() -> onEvent(WebParityEvent.ParentDirectory)
            else -> onBack()
        }
    }
    androidx.activity.compose.BackHandler(enabled = page == WebParityPage.Files && projectId != null, onBack = navigateBack)
    val title = stringResource(page.titleRes())
    // Harness actions route to explicit computers, independently of the active session.
    val crossProviders = page == WebParityPage.ModelProviders && state.providerCrossInstance
    val selectedProviderInstance = state.providerInstances.firstOrNull { it.instance.id == state.providerTargetId }
    val providerLabel = if (crossProviders) selectedProviderInstance?.instance?.label else targetLabel
    val connectedForWrites = page == WebParityPage.Harnesses || connectionAvailable
    val writable = if (crossProviders) selectedProviderInstance?.available == true && !state.actionInProgress
        else connectedForWrites && !(page == WebParityPage.Connectors && state.actionInProgress)
    CompositionLocalProvider(LocalRemoteSettingsWritable provides writable) {
    AgentoSurface(modifier.fillMaxSize(), color = if (page == WebParityPage.Harnesses)
        LocalRagentColors.current.surfaceLow else LocalRagentColors.current.canvas) {
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            if (page != WebParityPage.Devices) SettingsWebHeader(
                onBack = navigateBack,
                title = title, subtitle = when (page) {
                    WebParityPage.Harnesses -> stringResource(R.string.settings_scope_account_computers)
                    WebParityPage.ModelProviders -> if (crossProviders) null else providerLabel?.let { stringResource(R.string.settings_provider_via, it) }
                    else -> targetLabel
                },
                backDescription = when {
                    state.selectedFile != null || page == WebParityPage.Files && state.fileDirectory.isNotBlank() -> stringResource(R.string.settings_back_files)
                    page == WebParityPage.Files && projectId != null -> stringResource(R.string.projects_back_to_projects)
                    else -> backContentDescription
                },
                backTag = if (state.selectedFile != null) "web-parity-back" else "settings-back",
                onRefresh = { onEvent(WebParityEvent.Refresh) },
                refreshDescription = stringResource(R.string.settings_refresh_page, title),
                refreshing = state.refreshing,
            )
            if (!connectedForWrites && !crossProviders) Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
                Text(stringResource(R.string.settings_config_offline),
                    color = LocalRagentColors.current.secondaryContent, style = MaterialTheme.typography.bodyMedium)
            }
            WorkbenchBackStackTransition(
                isOpen = state.selectedFile != null,
                backProgress = backProgress,
                modifier = Modifier.weight(1f).widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth(),
                parentContent = {
                    if (state.loading && page != WebParityPage.Devices) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { AgentoProgress(modifier = Modifier.size(24.dp)) }
                    } else {
                        when (page) {
                            WebParityPage.Agents -> AgentsAppsPage(state, onEvent, projectId)
                            WebParityPage.Connectors -> ConnectorsPage(state, onEvent)
                            WebParityPage.ModelProviders -> if (crossProviders) ProviderDirectory(
                                state, selectedProviderInstance, onEvent, targetConnectionStates, onManageHarnesses,
                            ) else ProvidersPage(restrictDemoParityState(state, LocalRestrictedDemoEnvironment.current), onEvent, targetLabel,
                                onManageHarnesses = onManageHarnesses, targetId = targetId)
                            WebParityPage.Harnesses -> HarnessesPage(restrictDemoParityState(state, LocalRestrictedDemoEnvironment.current), onEvent, targetId)
                            WebParityPage.Devices -> DevicesPage(
                                state = state,
                                onEvent = onEvent,
                                onBack = onBack,
                                onConnectionHelp = onConnectionHelp,
                                onThisPhone = onThisPhone,
                                onMoreDevices = onMoreDevices,
                                fallbackDevices = fallbackDevices,
                                connectedTargetId = connectedTargetId,
                                targetConnectionStates = targetConnectionStates,
                                connectingTargetId = connectingTargetId,
                                onConnectComputer = onConnectComputer,
                                onDisconnectComputer = onDisconnectComputer,
                                onAddComputer = onAddComputer,
                            )
                            WebParityPage.Files -> FilesPage(state, onEvent)
                            WebParityPage.Triggers -> TriggersPage(state, onEvent)
                            WebParityPage.Usage -> UsageStatsPage(
                                usage = state.usage,
                                providers = state.providers,
                                selectedDays = state.usageDays,
                                selectedDate = state.usageSelectedDate,
                                onSelectDays = { onEvent(WebParityEvent.SelectUsageDays(it)) },
                                onSelectDate = { onEvent(WebParityEvent.SelectUsageDate(it)) },
                            )
                        }
                    }
                },
                childContent = {
                    if (state.selectedFile != null) {
                        FileDetailSurface(state, onEvent)
                    }
                },
            )
            if (page == WebParityPage.ModelProviders) ProviderOAuthLaunchEffect(state, onEvent)
            if (crossProviders && !LocalRestrictedDemoEnvironment.current) ProviderOAuthDialog(state, onEvent)
            state.error?.let { AgentoErrorText(localizedParityError(it), Modifier.fillMaxWidth().padding(RagentSpacing.Gutter)) }
        }
    }
}

}

@Composable
internal fun ProviderOAuthLaunchEffect(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    val uriHandler = LocalUriHandler.current
    val clipboard = LocalClipboardManager.current
    LaunchedEffect(state.externalUrl) {
        state.externalUrl?.let { url ->
            state.providerOAuthJob?.takeIf { it.agentType != "agy" && it.url == url && it.code.isNotBlank() }?.let {
                clipboard.setText(AnnotatedString(it.code))
            }
            runCatching { uriHandler.openUri(url) }.onFailure { onEvent(WebParityEvent.ProviderOAuthBrowserFailed) }
            onEvent(WebParityEvent.ClearExternalUrl)
        }
    }
}

private val LocalRemoteSettingsWritable = staticCompositionLocalOf { true }

@Composable
private fun RemoteSettingsAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    enabled: Boolean = true, secondary: Boolean = false, leadingIcon: (@Composable () -> Unit)? = null,
    actionWidth: AgentoActionWidth? = null) {
    AgentoButton(text, onClick, modifier, enabled = enabled && LocalRemoteSettingsWritable.current,
        secondary = secondary, leadingIcon = leadingIcon, actionWidth = actionWidth)
}

@Composable
private fun RemoteManagementAction(text: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    enabled: Boolean = true, secondary: Boolean = true, emphasized: Boolean = false) {
    ManagementAction(text, onClick, modifier, enabled && LocalRemoteSettingsWritable.current, secondary, emphasized)
}

@Composable
private fun RemoteSettingsDialog(title: String, confirmLabel: String, onConfirm: () -> Unit, onDismiss: () -> Unit,
    dismissLabel: String, confirmEnabled: Boolean = true, dismissEnabled: Boolean = true,
    confirmModifier: Modifier = Modifier, destructive: Boolean = false, content: @Composable () -> Unit) {
    AgentoDialog(title, confirmLabel, onConfirm, onDismiss, dismissLabel = dismissLabel,
        confirmEnabled = confirmEnabled && LocalRemoteSettingsWritable.current,
        dismissEnabled = dismissEnabled, confirmModifier = confirmModifier, destructive = destructive,
        opaqueFallback = true, textureAlpha = 0f, content = content)
}

/** Translate app-owned fallback messages while preserving unrecognized server diagnostics. */
@Composable
internal fun localizedParityError(message: String): String {
    val resource = when (message) {
        "Account device actions require a verified account session." -> R.string.sp_error_account_required
        "Only account devices can be renamed." -> R.string.sp_error_rename_account_only
        "Unable to open the official page. Use Open login page to retry." -> R.string.sp_error_open_login
        "Cancellation is unconfirmed. Check login status before starting another login." -> R.string.sp_error_cancel_unconfirmed
        "Login status is not confirmed. Check status to continue; no new login was started." -> R.string.sp_error_login_unconfirmed
        "Login status could not be checked. Check status after reconnecting; no new login was started." -> R.string.sp_error_login_check
        "Web feature could not be loaded" -> R.string.sp_error_load
        "Action failed" -> R.string.sp_error_action
        "Harness action failed" -> R.string.sp_error_harness
        "Connector login failed" -> R.string.sp_error_connector_login
        "Provider login failed" -> R.string.sp_error_provider_login
        "Credential submission failed" -> R.string.sp_error_credentials
        "Callback is invalid, expired, or unsupported" -> R.string.sp_mcp_oauth_invalid_callback
        "Provider rotation update failed" -> R.string.sp_error_rotation
        "Provider selection update failed" -> R.string.sp_error_selection
        "File could not be opened" -> R.string.sp_error_file
        "Folder could not be opened" -> R.string.sp_error_folder
        else -> null
    }
    return resource?.let { stringResource(it) } ?: message
}

@Composable
internal fun SettingsContentCard(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val colors = LocalRagentColors.current
    val cardColor = if (colors.canvas.red < 0.5f) colors.surfaceHighest else colors.surfaceLow
    Box(modifier.clip(RoundedCornerShape(16.dp)).background(cardColor)) { content() }
}

@Composable
private fun FileDetailSurface(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val shareTitle = stringResource(R.string.sp_share_file)
    val payload = state.filePayload
    var fileActionError by remember(payload) { mutableStateOf<String?>(null) }
    var openingOrSharing by remember(payload) { mutableStateOf(false) }
    val saveLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(payload?.mimeType ?: "application/octet-stream")) { uri: Uri? ->
        if (uri != null && payload != null) runCatching {
            context.contentResolver.openOutputStream(uri)?.use { it.write(payload.bytes) }
        }
    }
    suspend fun writeSharedUri(): Uri? = payload?.let { item ->
        withContext(Dispatchers.IO) {
            val directory = File(context.cacheDir, "shared").apply { mkdirs() }
            val file = File(directory, item.name.replace(Regex("[^A-Za-z0-9._-]"), "_"))
            file.writeBytes(item.bytes)
            FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        }
    }
    fun shareFile() {
        if (openingOrSharing) return
        openingOrSharing = true
        fileActionError = null
        scope.launch {
            try {
                val uri = runCatching { writeSharedUri() }.getOrElse { err ->
                    fileActionError = err.localizedMessage ?: "Failed to prepare file."
                    return@launch
                } ?: return@launch
                val intent = Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                    type = payload?.mimeType ?: "application/octet-stream"
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }, shareTitle)
                runCatching { context.startActivity(intent) }.onFailure { err ->
                    fileActionError = err.localizedMessage ?: "No app available to share this file."
                }
            } finally {
                openingOrSharing = false
            }
        }
    }
    fun openFile() {
        if (openingOrSharing) return
        openingOrSharing = true
        fileActionError = null
        scope.launch {
            try {
                val uri = runCatching { writeSharedUri() }.getOrElse { err ->
                    fileActionError = err.localizedMessage ?: "Failed to prepare file."
                    return@launch
                } ?: return@launch
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, payload?.mimeType ?: "application/octet-stream")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val resolved = context.packageManager?.let { intent.resolveActivity(it) } != null
                if (!resolved) {
                    fileActionError = "No app installed to open ${payload?.mimeType ?: "this file"}."
                    return@launch
                }
                try {
                    context.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                    fileActionError = "No app installed to open ${payload?.mimeType ?: "this file"}."
                } catch (err: Exception) {
                    fileActionError = err.localizedMessage ?: "Unable to open file."
                }
            } finally {
                openingOrSharing = false
            }
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(RagentSpacing.Gutter),
        verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
    ) {
        AgentoButton(stringResource(R.string.settings_back_files), { onEvent(WebParityEvent.CloseFile) }, secondary = true, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Back, null) })
        Text(state.selectedFile.orEmpty(), style = MaterialTheme.typography.titleMedium)
        if (payload == null && state.fileReadInProgress) {
            AgentoProgress()
        } else if (state.fileContent != null) {
            Text(state.fileContent, style = MaterialTheme.typography.bodySmall)
        } else if (payload != null) {
            Text("${payload.name} · ${payload.mimeType} · ${payload.bytes.size} bytes", style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.sp_binary_file_ready), style = MaterialTheme.typography.bodySmall)
        }
        fileActionError?.let { AgentoErrorText(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
            AgentoButton(stringResource(R.string.sp_save_file), { payload?.let { saveLauncher.launch(it.name) } }, enabled = payload != null, secondary = true, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.File, null) })
            AgentoButton(stringResource(R.string.sp_share), { shareFile() }, enabled = payload != null && !openingOrSharing, secondary = true, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Share, null) })
            AgentoButton(stringResource(R.string.sp_open), { openFile() }, enabled = payload != null && !openingOrSharing, secondary = true)
        }
    }
}

@Composable
fun AgentsAppsPage(
    state: WebParityUiState,
    onEvent: (WebParityEvent) -> Unit,
    projectId: String? = null,
) {
    var dialog by remember { mutableStateOf(false) }
    var editingAgent by remember { mutableStateOf<WebAgent?>(null) }
    var name by remember { mutableStateOf("") }
    var prompt by remember { mutableStateOf("") }
    var welcomeMessage by remember { mutableStateOf("") }
    var skillsText by remember { mutableStateOf("") }
    var perMessagePromptText by remember { mutableStateOf("") }
    var templateContextText by remember { mutableStateOf("") }
    var collaborationPolicyText by remember { mutableStateOf("") }
    var tool by remember { mutableStateOf(state.availableTools.firstOrNull() ?: "codex") }
    var advancedConfigurationExpanded by remember { mutableStateOf(false) }
    LazyColumn(contentPadding = navigationContentPadding(), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
        item {
            AgentoButton(stringResource(R.string.sp_agent_new), {
                editingAgent = null
                name = ""
                prompt = ""
                welcomeMessage = ""
                skillsText = ""
                perMessagePromptText = ""
                templateContextText = ""
                collaborationPolicyText = ""
                tool = state.availableTools.firstOrNull() ?: "codex"
                advancedConfigurationExpanded = false
                dialog = true
            }, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Plus, null) })
        }
        if (state.agents.isEmpty()) item { AgentoEmptyState(stringResource(R.string.sp_agent_empty), stringResource(R.string.sp_agent_hint)) }
        items(state.agents, key = { it.id }) { agent ->
            RagentCard(Modifier.fillMaxWidth()) {
                Column(Modifier.fillMaxWidth().padding(RagentSpacing.Standard), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        AgentoWebIcon(AgentoWebGlyph.Agent, null, Modifier.size(24.dp))
                        val displayName = when {
                            !agent.builtin -> agent.name
                            agent.name == "Chat" -> stringResource(R.string.sp_agent_chat)
                            agent.name == "Email" -> stringResource(R.string.sp_agent_email)
                            else -> agent.name
                        }
                        Text(displayName, modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                        AgentoStatus(if (agent.builtin) stringResource(R.string.ml_assistant_builtin) else agent.tool, if (agent.builtin) AgentoStatusTone.Neutral else AgentoStatusTone.Running)
                    }
                    if (agent.description.isNotBlank()) Text(agent.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        AgentoButton(
                            stringResource(R.string.sp_agent_start),
                            { onEvent(WebParityEvent.StartAgent(agent.id, projectId)) },
                            modifier = Modifier.weight(1f),
                            actionWidth = if (agent.builtin) AgentoActionWidth.Primary else null,
                        )
                        if (!agent.builtin) {
                            AgentoButton(stringResource(R.string.sp_edit), {
                                editingAgent = agent
                                name = agent.name
                                prompt = agent.description
                                welcomeMessage = agent.welcomeMessage
                                skillsText = agent.skills.joinToString(", ")
                                perMessagePromptText = agent.perMessageSystemPrompt?.toString().orEmpty()
                                templateContextText = agent.templateContext?.toString().orEmpty()
                                collaborationPolicyText = agent.collaborationPolicy?.toString().orEmpty()
                                tool = agent.tool
                                advancedConfigurationExpanded = agent.skills.isNotEmpty() ||
                                    agent.perMessageSystemPrompt != null ||
                                    agent.templateContext != null ||
                                    agent.collaborationPolicy != null
                                dialog = true
                            }, modifier = Modifier.weight(1f), secondary = true)
                            AgentoButton(stringResource(R.string.sp_delete), { onEvent(WebParityEvent.DeleteAgent(agent.id)) }, modifier = Modifier.weight(1f), secondary = true)
                        }
                    }
                }
            }
        }
    }
    if (dialog) {
        AgentoDialog(
            title = if (editingAgent == null) stringResource(R.string.sp_agent_new) else stringResource(R.string.sp_agent_edit),
            dismissLabel = stringResource(R.string.settings_cancel),
            confirmLabel = if (editingAgent == null) stringResource(R.string.project_create) else stringResource(R.string.settings_save),
            onDismiss = {
                dialog = false
                editingAgent = null
                advancedConfigurationExpanded = false
            },
            onConfirm = {
                dialog = false
                val skills = skillsText.split(",", "\n").map(String::trim).filter(String::isNotEmpty).distinct()
                val existing = editingAgent
                fun jsonObjectOrNull(value: String): JsonObject? = value.trim().takeIf { it.isNotEmpty() }?.let { raw ->
                    runCatching { RagentProtocol.json.parseToJsonElement(raw).jsonObject }.getOrNull()
                }
                val perMessage = jsonObjectOrNull(perMessagePromptText)
                val context = jsonObjectOrNull(templateContextText)
                val policy = jsonObjectOrNull(collaborationPolicyText)
                if (existing == null) onEvent(WebParityEvent.CreateAgent(name, prompt, tool, welcomeMessage, skills, perMessage, context, policy))
                else onEvent(WebParityEvent.UpdateAgent(existing.id, name, prompt, tool, welcomeMessage, skills, perMessage, context, policy))
                editingAgent = null
                advancedConfigurationExpanded = false
            },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard)) {
                AgentoTextField(name, { name = it }, stringResource(R.string.sp_name), Modifier.fillMaxWidth())
                AgentoTextField(prompt, { prompt = it }, stringResource(R.string.sp_agent_prompt), Modifier.fillMaxWidth(), singleLine = false)
                AgentoTextField(welcomeMessage, { welcomeMessage = it }, stringResource(R.string.sp_agent_greeting), Modifier.fillMaxWidth(), singleLine = false)
                if (state.availableTools.isNotEmpty()) {
                    Text(
                        stringResource(R.string.ct_tool),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        state.availableTools.forEach { option ->
                            AgentoButton(
                                option,
                                { tool = option },
                                modifier = Modifier.weight(1f),
                                secondary = tool != option,
                            )
                        }
                    }
                }
                AgentoButton(
                    text = if (advancedConfigurationExpanded) stringResource(R.string.sp_agent_less) else stringResource(R.string.sp_agent_advanced),
                    onClick = { advancedConfigurationExpanded = !advancedConfigurationExpanded },
                    actionWidth = AgentoActionWidth.Primary,
                    secondary = true,
                )
                AnimatedVisibility(
                    visible = advancedConfigurationExpanded,
                    enter = fadeIn(tween(160)) + expandVertically(tween(180)),
                    exit = fadeOut(tween(120)) + shrinkVertically(tween(140)),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        Text(
                            stringResource(R.string.sp_agent_advanced),
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        AgentoTextField(skillsText, { skillsText = it }, stringResource(R.string.sp_agent_skills), Modifier.fillMaxWidth())
                        AgentoTextField(perMessagePromptText, { perMessagePromptText = it }, stringResource(R.string.sp_agent_message_json), Modifier.fillMaxWidth(), singleLine = false)
                        AgentoTextField(templateContextText, { templateContextText = it }, stringResource(R.string.sp_agent_context_json), Modifier.fillMaxWidth(), singleLine = false)
                        AgentoTextField(collaborationPolicyText, { collaborationPolicyText = it }, stringResource(R.string.sp_agent_policy_json), Modifier.fillMaxWidth(), singleLine = false)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ConnectorsPage(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    val uriHandler = LocalUriHandler.current
    val clipboard = LocalClipboardManager.current
    LaunchedEffect(state.externalUrl) {
        state.externalUrl?.let { url -> runCatching { uriHandler.openUri(url) }; onEvent(WebParityEvent.ClearExternalUrl) }
    }
    var dialog by remember { mutableStateOf(false) }
    var family by remember { mutableStateOf("codex") }
    var mcpProviderId by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var command by remember { mutableStateOf("") }
    var commandArgs by remember { mutableStateOf("") }
    var deletingServer by remember { mutableStateOf<WebMcpServer?>(null) }
    LazyColumn(contentPadding = navigationContentPadding(), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
        item { RemoteSettingsAction(stringResource(R.string.sp_add_mcp), {
            name = ""; command = ""; commandArgs = ""; family = "codex"
            mcpProviderId = state.codexManagementProviderId ?: state.codexPluginPreference?.providerId ?: state.codexSyncState?.providerId.orEmpty()
            dialog = true
        }, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Plus, null) }) }
        item { Text(stringResource(R.string.sp_connected_services), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = RagentSpacing.Compact)) }
        items(state.connectors, key = { it.id }) { connector ->
            val isGithub = connector.id.contains("github", ignoreCase = true)
            val isGoogle = connector.id.contains("google", ignoreCase = true) || connector.id.contains("calendar", ignoreCase = true)
            SettingsContentCard(Modifier.fillMaxWidth()) {
              Column(Modifier.fillMaxWidth().padding(RagentSpacing.Standard), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), verticalAlignment = Alignment.CenterVertically) {
                    AgentoWebIcon(AgentoWebGlyph.Share, null)
                    Column(Modifier.weight(1f)) {
                        Text(connector.name, style = MaterialTheme.typography.titleSmall)
                        Text(connector.detail, style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent)
                    }
                    AgentoStatus(stringResource(if (connector.ready) R.string.sp_ready else R.string.sp_not_connected), if (connector.ready) AgentoStatusTone.Success else AgentoStatusTone.Neutral)
                }
                if (connector.description.isNotBlank()) Text(connector.description, style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                    if (!connector.ready && (isGithub || isGoogle)) RemoteSettingsAction(stringResource(R.string.settings_connect), { onEvent(WebParityEvent.StartConnectorOAuth(connector.id)) }, secondary = true)
                    if (connector.ready && isGithub) RemoteSettingsAction(stringResource(R.string.settings_disconnect), { onEvent(WebParityEvent.DisconnectConnector(connector.id)) }, secondary = true)
                    if (connector.entryUrl.isNotBlank()) RemoteSettingsAction(stringResource(R.string.sp_open), { runCatching { uriHandler.openUri(connector.entryUrl) } }, secondary = true)
                }
              }
            }
        }
        item { Text(stringResource(R.string.sp_mcp_servers), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = RagentSpacing.Compact)) }
        if (state.mcpServers.isEmpty()) item { AgentoEmptyState(stringResource(R.string.sp_no_mcp), stringResource(R.string.sp_no_mcp_detail)) }
        items(state.mcpServers, key = { "${it.family}:${it.providerId}:${it.name}" }) { server ->
            SettingsContentCard(Modifier.fillMaxWidth()) {
                Column {
                    val authLabel = if (server.family != "codex") "" else " · " + stringResource(when (server.authState) {
                        "connected" -> R.string.sp_mcp_auth_connected
                        "authorization_required" -> R.string.sp_mcp_auth_required
                        "credential_configured" -> R.string.sp_mcp_auth_configured
                        "unsupported" -> R.string.sp_mcp_auth_unsupported
                        else -> R.string.sp_mcp_auth_unknown
                    })
                    AgentoListItem(title = server.name, supportingText = "${state.providers.firstOrNull { it.id == server.providerId }?.name ?: server.family} · ${server.detail}$authLabel", leading = { AgentoWebIcon(AgentoWebGlyph.Terminal, null) })
                    FlowRow(Modifier.fillMaxWidth().padding(horizontal = RagentSpacing.Standard, vertical = RagentSpacing.Compact),
                        horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                        verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        if (server.family == "codex" && server.providerId.isNotBlank() && server.detail in listOf("http", "streamable_http", "sse")) {
                            RemoteSettingsAction(stringResource(R.string.settings_connect), { onEvent(WebParityEvent.StartMcpOAuth(server.providerId, server.name)) }, secondary = true)
                        }
                        RemoteSettingsAction(stringResource(R.string.sp_delete), { deletingServer = server }, secondary = true)
                    }
                }
            }
        }
        val codexAccounts = state.providers.filter { it.agentType == "codex" }
        if (codexAccounts.isNotEmpty()) {
            item(key = "codex-management-account") {
                Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                    Text(stringResource(R.string.sp_codex_management_account), style = MaterialTheme.typography.titleMedium)
                    val selected = state.codexManagementProviderId?.takeIf { id -> codexAccounts.any { it.id == id } }
                        ?: state.codexPluginPreference?.providerId ?: state.codexSyncState?.providerId
                        ?: codexAccounts.firstOrNull()?.id
                    codexAccounts.forEach { account ->
                        AgentoListItem(title = account.name, selected = selected == account.id,
                            onClick = { onEvent(WebParityEvent.SelectCodexManagementProvider(account.id)) },
                            leading = { RadioButton(selected = selected == account.id, onClick = null) })
                    }
                    if (!state.loading && !state.refreshing && state.codexPluginPreference == null) {
                        Text(stringResource(R.string.sp_codex_management_unavailable), style = MaterialTheme.typography.bodySmall,
                            color = LocalRagentColors.current.secondaryContent)
                    }
                }
            }
        }
        state.codexSyncState?.let { sync ->
            item(key = "codex-capability-sync") {
                SettingsContentCard(Modifier.fillMaxWidth()) {
                    val status = if (sync.mode == "disabled") R.string.sp_codex_sync_disabled else when (sync.status) {
                        "discovered" -> R.string.sp_codex_sync_discovered
                        "waiting_for_runtime" -> R.string.sp_codex_sync_waiting
                        "partial" -> R.string.sp_codex_sync_partial
                        else -> R.string.sp_codex_sync_unchecked
                    }
                    Column {
                        AgentoListItem(title = stringResource(R.string.sp_codex_sync), supportingText = stringResource(status),
                            leading = { AgentoWebIcon(AgentoWebGlyph.Terminal, null) })
                        FlowRow(Modifier.fillMaxWidth().padding(horizontal = RagentSpacing.Standard, vertical = RagentSpacing.Compact),
                            horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                            verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                            listOf("approved-auto" to R.string.sp_codex_sync_auto, "manual" to R.string.sp_codex_sync_manual,
                                "disabled" to R.string.sp_codex_sync_off).forEach { (mode, label) ->
                                RemoteSettingsAction(stringResource(label), { onEvent(WebParityEvent.SetCodexSyncPolicy(sync.providerId, mode)) },
                                    modifier = Modifier.semantics { selected = sync.mode == mode }, secondary = sync.mode != mode)
                            }
                            RemoteSettingsAction(stringResource(R.string.sp_codex_sync_refresh), {
                                onEvent(WebParityEvent.RefreshCodexSync(sync.providerId))
                            }, enabled = sync.mode != "disabled", secondary = true)
                        }
                    }
                }
            }
        }
        state.codexPluginPreference?.let { preference ->
            item(key = "codex-plugin-preference") {
                SettingsContentCard(Modifier.fillMaxWidth()) {
                    Column {
                        AgentoListItem(title = stringResource(R.string.sp_codex_plugin_loading),
                            supportingText = stringResource(if (preference.desiredEnabled) R.string.sp_codex_plugin_pending_on else R.string.sp_codex_plugin_pending_off),
                            leading = { AgentoWebIcon(AgentoWebGlyph.Terminal, null) })
                        FlowRow(Modifier.fillMaxWidth().padding(horizontal = RagentSpacing.Standard, vertical = RagentSpacing.Compact),
                            horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                            verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                                RemoteSettingsAction(stringResource(if (preference.desiredEnabled) R.string.sp_skill_disable else R.string.sp_skill_enable), {
                                    onEvent(WebParityEvent.SetCodexPluginPreference(preference.providerId, !preference.desiredEnabled))
                                }, secondary = true)
                                RemoteSettingsAction(stringResource(R.string.sp_codex_plugin_apply), {
                                    onEvent(WebParityEvent.SetCodexPluginPreference(preference.providerId, preference.desiredEnabled))
                                }, secondary = true)
                        }
                    }
                }
            }
        }
        if (state.codexApps.isNotEmpty() && !state.openSessionId.isNullOrBlank()) {
            item { Text(stringResource(R.string.sp_codex_apps), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = RagentSpacing.Compact)) }
            items(state.codexApps, key = { "${it.providerId}:${it.id}" }) { app ->
                val runtime = stringResource(when (app.runtime) {
                    "callable" -> R.string.sp_codex_app_callable
                    "unavailable" -> R.string.sp_codex_app_unavailable
                    else -> R.string.sp_codex_app_unknown
                })
                val configuration = when (app.configuration) {
                    "enabled" -> stringResource(R.string.sp_codex_app_enabled)
                    "disabled" -> stringResource(R.string.sp_codex_app_disabled)
                    else -> stringResource(R.string.sp_codex_app_configuration_unknown)
                }
                val account = if (app.accessible == false) " · ${stringResource(R.string.sp_codex_app_account_unavailable)}" else ""
                SettingsContentCard(Modifier.fillMaxWidth()) {
                    AgentoListItem(title = app.name, supportingText = "$configuration · $runtime$account",
                        leading = { AgentoWebIcon(AgentoWebGlyph.Share, null) })
                }
            }
            item { Text(stringResource(R.string.sp_codex_app_authorization_hint), style = MaterialTheme.typography.bodySmall,
                color = LocalRagentColors.current.secondaryContent) }
        } else if (codexAccounts.isNotEmpty() && !state.loading && !state.refreshing) {
            item(key = "codex-apps-guidance") {
                Text(stringResource(R.string.sp_codex_apps_guidance), style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.secondaryContent)
            }
        }
        if (state.codexSkills.isNotEmpty() && !state.openSessionId.isNullOrBlank()) {
            item { Text(stringResource(R.string.sp_codex_skills), style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = RagentSpacing.Compact)) }
            items(state.codexSkills, key = { "${it.providerId}:${it.id}" }) { skill ->
                val status = stringResource(if (skill.enabled) R.string.sp_skill_enabled else R.string.sp_skill_disabled)
                val pending = if (skill.enabled != skill.desiredEnabled) " · ${stringResource(if (skill.desiredEnabled) R.string.sp_skill_pending_enable else R.string.sp_skill_pending_disable)}" else ""
                SettingsContentCard(Modifier.fillMaxWidth()) {
                    Column {
                        AgentoListItem(title = skill.name, supportingText = "$status$pending", leading = { AgentoWebIcon(AgentoWebGlyph.Terminal, null) })
                        RemoteSettingsAction(stringResource(if (skill.enabled != skill.desiredEnabled) R.string.sp_skill_undo else if (skill.desiredEnabled) R.string.sp_skill_disable else R.string.sp_skill_enable), {
                            onEvent(WebParityEvent.SetCodexSkill(state.openSessionId!!, skill, !skill.desiredEnabled))
                        }, modifier = Modifier.padding(start = RagentSpacing.Standard, end = RagentSpacing.Standard, bottom = RagentSpacing.Compact), secondary = true)
                    }
                }
            }
        }
        if (codexAccounts.isNotEmpty() && state.codexSkills.isEmpty()) {
            item(key = "codex-skills-guidance") {
                Text(stringResource(R.string.sp_codex_skills_guidance), style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.secondaryContent)
            }
        }
    }
    state.mcpOAuthJob?.let { job ->
        RemoteSettingsDialog(
            title = stringResource(R.string.sp_mcp_oauth_title),
            confirmLabel = stringResource(R.string.sp_mcp_oauth_check),
            dismissLabel = stringResource(R.string.sp_mcp_oauth_stop),
            onConfirm = { onEvent(WebParityEvent.CheckMcpOAuth) },
            onDismiss = { onEvent(WebParityEvent.ClearMcpOAuth) },
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                Text(stringResource(R.string.sp_mcp_oauth_account_server,
                    state.providers.firstOrNull { it.id == job.providerId }?.name?.ifBlank { job.providerId } ?: job.providerId,
                    job.serverName), style = MaterialTheme.typography.bodyMedium)
                Text(stringResource(when {
                    job.callbackSubmitted -> R.string.sp_mcp_oauth_submitted
                    job.mobileCallbackSupported -> R.string.sp_mcp_oauth_mobile
                    else -> R.string.sp_mcp_oauth_host
                }))
                Text(stringResource(when (job.state) {
                    "connected" -> R.string.sp_mcp_oauth_connected
                    "failed", "expired" -> R.string.sp_mcp_oauth_failed
                    "completed_unverified" -> R.string.sp_mcp_oauth_unverified
                    else -> R.string.sp_mcp_oauth_pending
                }))
                state.error?.let { Text(localizedParityError(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
                if (job.mobileCallbackSupported && !job.callbackSubmitted && job.state == "pending") {
                    RemoteSettingsAction(stringResource(R.string.sp_mcp_oauth_open), { runCatching { uriHandler.openUri(job.url) } }, secondary = true)
                    RemoteSettingsAction(stringResource(R.string.sp_mcp_oauth_submit), {
                        onEvent(WebParityEvent.SubmitMcpOAuthCallback(clipboard.getText()?.text.orEmpty()))
                    }, secondary = true)
                }
                RemoteSettingsAction(stringResource(R.string.sp_mcp_oauth_copy), { clipboard.setText(AnnotatedString(job.url)) }, secondary = true)
            }
        }
    }
    deletingServer?.let { server ->
        RemoteSettingsDialog(
            title = stringResource(R.string.sp_delete_mcp_title),
            confirmLabel = stringResource(R.string.sp_delete),
            confirmModifier = Modifier.testTag("mcp-delete-confirm"),
            dismissLabel = stringResource(R.string.settings_cancel),
            destructive = true,
            onDismiss = { deletingServer = null },
            onConfirm = { deletingServer = null; onEvent(WebParityEvent.DeleteMcpServer(server.family, server.name, server.providerId)) },
        ) { Text(stringResource(R.string.sp_delete_mcp_body, server.name)) }
    }
    if (dialog) RemoteSettingsDialog(
        title = stringResource(R.string.sp_add_mcp),
        confirmLabel = stringResource(R.string.sp_add),
        dismissLabel = stringResource(R.string.settings_cancel),
        confirmEnabled = name.isNotBlank() && command.isNotBlank() && (family == "claude" || state.providers.any { it.id == mcpProviderId && it.agentType == "codex" }),
        onDismiss = { dialog = false },
        onConfirm = { dialog = false; onEvent(WebParityEvent.AddMcpServer(family, name, command, mcpProviderId,
            commandArgs.lineSequence().map(String::trim).filter(String::isNotEmpty).toList())) },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
            Text(stringResource(if (family == "codex") R.string.sp_codex_command_hint else R.string.sp_command_hint), style = MaterialTheme.typography.bodySmall)
            Text(stringResource(R.string.sp_runtime_label), style = MaterialTheme.typography.bodySmall)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                RemoteSettingsAction("Codex", { family = "codex" }, secondary = family != "codex")
                RemoteSettingsAction("Claude", { family = "claude" }, secondary = family != "claude")
            }
            if (family == "codex") {
                Text(stringResource(R.string.sp_codex_mcp_account), style = MaterialTheme.typography.bodySmall)
                Column(Modifier.selectableGroup()) {
                    state.providers.filter { it.agentType == "codex" }.forEach { provider ->
                        Row(
                            modifier = Modifier.fillMaxWidth().selectable(
                                selected = mcpProviderId == provider.id,
                                role = Role.RadioButton,
                                onClick = { mcpProviderId = provider.id },
                            ),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = mcpProviderId == provider.id, onClick = null)
                            Text(provider.name)
                        }
                    }
                }
            }
            AgentoTextField(name, { name = it }, stringResource(R.string.sp_name), Modifier.fillMaxWidth())
            AgentoTextField(command, { command = it }, stringResource(R.string.sp_command_url), Modifier.fillMaxWidth())
            if (family == "codex" && !command.trim().startsWith("http://", true) && !command.trim().startsWith("https://", true)) {
                AgentoTextField(commandArgs, { commandArgs = it }, stringResource(R.string.sp_codex_command_args), Modifier.fillMaxWidth(), singleLine = false)
            }
        }
    }
}

internal data class ProviderHarnessChoice(
    val id: String,
    val label: String,
    val protocols: List<String>,
    val offersOfficialLogin: Boolean = false,
)

internal fun installedProviderHarnessChoices(harnesses: List<WebHarness>): List<ProviderHarnessChoice> {
    return advertisedProviderHarnessChoices(harnesses, allowInstall = false)
}

internal fun advertisedProviderHarnessChoices(
    harnesses: List<WebHarness>,
    allowInstall: Boolean = true,
    firstConnection: Boolean = false,
): List<ProviderHarnessChoice> {
    return harnesses.mapNotNull { harness ->
        // Shared profiles can be managed from another computer. First use and
        // official sign-in require an executable on the selected computer.
        val local = harness.installed || (allowInstall && harness.supportedOnPlatform)
        if (!local && (firstConnection || !harness.globallyInstalled || harness.id == "agy")) return@mapNotNull null
        // Older instances lack this capability field; retain their known
        // native clients without inventing support for other runtimes.
        val advertised = harness.providerProtocols ?: when (harness.id) {
            "codex" -> listOf("openai-responses", "openai-chat")
            "claude" -> listOf("anthropic-messages")
            "agy" -> listOf("agy")
            else -> emptyList()
        }
        val protocols = advertised.mapNotNull { protocol -> when (protocol) {
            "openai-responses" -> "responses"
            "openai-chat" -> "chat"
            "anthropic-messages" -> "anthropic"
            "github-copilot" -> "github-copilot"
            else -> null
        } }.distinct()
        if (protocols.isEmpty() && !(harness.id == "agy" && "agy" in advertised)) null
        else ProviderHarnessChoice(harness.id, harness.name.ifBlank { harness.id }, protocols,
            offersOfficialLogin = local && harness.id in setOf("codex", "agy"))
    }
}

@Composable
internal fun ProviderQuotaSection(snapshot: JsonObject) {
    val quota = remember(snapshot) { parseProviderQuota(snapshot) }
    Column(Modifier.fillMaxWidth().testTag("provider-quota"), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
        quota.planName?.let { Text(it, style = MaterialTheme.typography.labelMedium) }
        val stamp = quota.fetchedAt?.let { raw ->
            runCatching { DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").format(Instant.parse(raw).atZone(ZoneId.systemDefault())) }.getOrNull()
        }
        val details = listOfNotNull(quota.source, stamp).joinToString(" · ")
        if (details.isNotBlank()) Text(details, style = MaterialTheme.typography.bodySmall)
        if (quota.refreshing) Text(stringResource(R.string.sp_runtime_checking), style = MaterialTheme.typography.bodySmall)
        val reason = when (quota.errorCode) {
            "broker_not_running" -> R.string.provider_broker_not_running
            "broker_identity_unverified", "broker_binding_mismatch", "credential_conflict" -> R.string.provider_quota_identity
            "account_busy", "account_lock_failed", "broker_proxy_wait" -> R.string.provider_quota_busy
            "network", "timeout" -> R.string.provider_quota_network
            "unsupported_method" -> R.string.sp_quota_unsupported
            "rpc_error" -> R.string.provider_quota_rpc
            else -> null
        }
        if (quota.status == "stale" && reason != null) Text(stringResource(reason), style = MaterialTheme.typography.bodySmall)
        if (quota.source == "claude-code" && quota.errorCode != "claude_usage_only") {
            Text(stringResource(R.string.sp_runtime_claude), style = MaterialTheme.typography.bodySmall)
        }
        if (quota.errorCode.equals("auth_failed", ignoreCase = true) || (quota.status != "ok" && quota.status != "stale")) {
            val fallback = when {
                quota.errorCode == "claude_usage_only" -> R.string.sp_runtime_claude
                quota.errorCode.equals("auth_failed", ignoreCase = true) -> R.string.provider_auth_failed
                reason != null -> reason
                quota.status == "unsupported" -> R.string.sp_quota_unsupported
                else -> R.string.sp_quota_unavailable
            }
            if (!quota.refreshing) Text(stringResource(fallback), style = MaterialTheme.typography.bodySmall)
        } else if (quota.windows.isEmpty() && quota.balances.isEmpty()) {
            Text(stringResource(R.string.sp_quota_no_data), style = MaterialTheme.typography.bodySmall)
        } else {
            if (quota.status == "stale") {
                Text(stringResource(R.string.sp_runtime_cached), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            quota.windows.forEach { window ->
                val title = window.label ?: when (window.id) {
                    "five_hour" -> stringResource(R.string.sp_quota_five_hours)
                    "weekly" -> stringResource(R.string.sp_quota_weekly)
                    "monthly" -> stringResource(R.string.sp_quota_monthly)
                    else -> window.id.replace('_', ' ').ifBlank { stringResource(R.string.sp_quota_window) }
                }
                val label = listOfNotNull(window.group, title).distinct().joinToString(" · ")
                val percent = window.remainingPercent
                if (percent != null) {
                    val number = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 1 }.format(percent)
                    Text(stringResource(R.string.sp_quota_remaining, label, number), style = MaterialTheme.typography.labelMedium)
                    LinearProgressIndicator(progress = { (percent / 100).toFloat() }, modifier = Modifier.fillMaxWidth())
                }
                window.remainingCount?.let { count ->
                    Text("$label · ${stringResource(R.string.sp_runtime_count)} ${NumberFormat.getNumberInstance().format(count)}")
                }
                val reset = window.resetsAt?.let { raw ->
                    runCatching { DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").format(Instant.parse(raw).atZone(ZoneId.systemDefault())) }.getOrNull()
                }
                if (reset != null) Text(stringResource(R.string.sp_quota_resets, reset), style = MaterialTheme.typography.bodySmall)
            }
            quota.balances.forEach { balance ->
                val amount = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 4 }.format(balance.remaining)
                Text(stringResource(R.string.sp_quota_balance, listOfNotNull(amount, balance.currency).joinToString(" ")), style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

@Composable
private fun ProviderDirectory(
    state: WebParityUiState,
    selected: ProviderInstanceSnapshot?,
    onEvent: (WebParityEvent) -> Unit,
    targetConnectionStates: Map<String, RuntimeConnectionState>,
    onManageHarnesses: (() -> Unit)?,
) {
    val restricted = LocalRestrictedDemoEnvironment.current
    var picking by remember { mutableStateOf(false) }
    var addTarget by remember { mutableStateOf<String?>(null) }
    // An overview action selects the management computer only. The current chat
    // and provider writes must keep their independent target checks.
    LaunchedEffect(state.providerTargetId, selected?.loading, selected?.available, restricted) {
        if (restricted || state.providerTargetId != addTarget || selected?.loading == false && !selected.available) {
            addTarget = null
        }
    }
    if (selected?.available == true || selected?.stale == true) {
        key(selected.instance.id) {
            ProvidersPage(restrictDemoParityState(state, restricted), onEvent, selected.instance.label,
                onManageHarnesses = onManageHarnesses, targetId = selected.instance.id,
                targetConnectionStates = targetConnectionStates,
                selectedSnapshot = selected,
                startAdding = addTarget == selected.instance.id,
                onAddHandled = { addTarget = null })
        }
        return
    }
    val overview = state.providerTargetId == null
    val canPick = !state.actionInProgress && state.providerOAuthJob?.terminal != false &&
        state.providerInstances.any { it.available }
    Column(Modifier.fillMaxSize()) {
        ProviderToolbar(state, onEvent, targetConnectionStates, addEnabled = canPick,
            onAdd = if (overview) ({ picking = true }) else null)
        if (overview) AccountProvidersOverview(state, onEvent)
        else SettingsGroup(Modifier.padding(horizontal = MobileList.gutter, vertical = 12.dp)) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (selected?.loading == true) Text(stringResource(R.string.pi_loading))
                else {
                    val connected = selected?.instance?.id?.let(targetConnectionStates::get) == RuntimeConnectionState.Connected
                    Text(stringResource(if (connected) R.string.pi_config_failed_connected else R.string.pi_config_failed))
                    ProviderInstanceFailureText(selected?.failure)
                }
                OnboardingTextAction(stringResource(R.string.pi_retry), {
                    state.providerTargetId?.let { onEvent(WebParityEvent.RetryProviderInstance(it)) }
                })
            }
        }
    }
    if (picking && overview && !restricted) {
        ProviderAddTargetPicker(state, onDismiss = { picking = false }, onPick = { id ->
            picking = false
            addTarget = id
            onEvent(WebParityEvent.SelectProviderInstance(id))
        })
    }
}

@Composable
@OptIn(ExperimentalLayoutApi::class)
private fun ProvidersPage(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit, targetLabel: String?,
    onManageHarnesses: (() -> Unit)? = null, targetId: String? = null,
    targetConnectionStates: Map<String, RuntimeConnectionState> = emptyMap(),
    selectedSnapshot: ProviderInstanceSnapshot? = null,
    startAdding: Boolean = false, onAddHandled: () -> Unit = {}) {
    var dialog by remember { mutableStateOf(false) }
    var submitted by remember { mutableStateOf(false) }
    var firstTool by remember { mutableStateOf<ProviderHarnessChoice?>(null) }
    LaunchedEffect(state.actionInProgress, state.error, state.providerSavedTarget, state.providerOAuthJob) {
        if (submitted && !state.actionInProgress) {
            if (state.error == null || state.providerSavedTarget != null || state.providerOAuthJob != null) {
                dialog = false
                firstTool = null
            }
            submitted = false
        }
    }
    val restrictedDemo = LocalRestrictedDemoEnvironment.current
    val snapshotReadable = selectedSnapshot == null || selectedSnapshot.available
    val writable = LocalRemoteSettingsWritable.current && !state.actionInProgress && !restrictedDemo && snapshotReadable
    var editingProvider by remember { mutableStateOf<WebProvider?>(null) }
    var deletingProvider by remember { mutableStateOf<WebProvider?>(null) }
    val availableHarnesses = remember(state.harnesses, targetId) {
        if (targetId.isNullOrBlank()) installedProviderHarnessChoices(state.harnesses)
        else advertisedProviderHarnessChoices(state.harnesses)
    }
    LaunchedEffect(startAdding) {
        if (startAdding) {
            if (writable && state.providerOAuthJob?.terminal != false) dialog = true
            onAddHandled()
        }
    }
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    LaunchedEffect(state.providerSavedId, state.providers) {
        val savedId = state.providerSavedId ?: return@LaunchedEffect
        val index = state.providers.indexOfFirst { it.id == savedId }
        if (index >= 0) listState.animateScrollToItem(index)
    }
    val gutter = MobileList.gutter
    Column(Modifier.fillMaxSize().background(LocalRagentColors.current.canvas)) {
      ProviderToolbar(state, onEvent, targetConnectionStates, addEnabled = writable, onAdd = {
          editingProvider = null
          firstTool = null
          dialog = true
      })
      LazyColumn(state = listState, modifier = Modifier.weight(1f).fillMaxWidth().mobileListEdges(),
          contentPadding = PaddingValues(start = gutter, end = gutter, top = 12.dp, bottom = 80.dp)) {
        if (selectedSnapshot?.loading == true || state.refreshing) {
            item(key = "provider-refreshing") {
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    AgentoProgress(modifier = Modifier.size(16.dp))
                    Text(stringResource(R.string.pi_loading), style = MaterialTheme.typography.bodySmall,
                        color = LocalRagentColors.current.secondaryContent)
                }
            }
        } else if (selectedSnapshot?.stale == true && !selectedSnapshot.available) {
            item(key = "provider-stale") {
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(stringResource(R.string.pi_stale_warning), Modifier.weight(1f),
                        style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.waiting)
                    OnboardingTextAction(stringResource(R.string.pi_retry), {
                        targetId?.let { onEvent(WebParityEvent.RetryProviderInstance(it)) }
                    })
                }
            }
        }
        state.providerSavedTarget?.let { saved -> item(key = "provider-saved") {
            Text(stringResource(R.string.pi_saved, saved), style = MaterialTheme.typography.bodySmall)
        } }
        if (state.providerRotationError) {
            item(key = "provider-rotation-error") {
                Text(stringResource(R.string.pi_rotation_error), style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.secondaryContent, modifier = Modifier.padding(bottom = 6.dp))
            }
        }
        if (!restrictedDemo && (state.providers.any { it.agentType == "agy" } || state.providerRotationEnabled || state.providerRotationIds.isNotEmpty())) item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(enabled = writable, checked = state.providerRotationEnabled, onCheckedChange = { onEvent(WebParityEvent.ToggleProviderRotation(it, targetId)) })
                Text(stringResource(R.string.sp_rotate_provider), style = MaterialTheme.typography.bodyMedium)
            }
        }
        if (state.providers.isEmpty()) {
            if (restrictedDemo) {
                item { AgentoEmptyState(stringResource(R.string.sp_none_provider), stringResource(R.string.sp_none_provider_detail)) }
            } else item {
                Column(Modifier.fillMaxWidth().padding(vertical = 32.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text(stringResource(R.string.setup_choose_tool), style = MaterialTheme.typography.titleLarge)
                    if (availableHarnesses.isEmpty()) Text(stringResource(
                        if (state.providerHarnessesLoaded) R.string.sp_provider_installed_harness_hint
                        else R.string.sp_provider_harness_status_unavailable),
                        style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent)
                    ToolChoices(availableHarnesses, state.harnesses, writable && !dialog, { tool ->
                        editingProvider = null
                        firstTool = tool
                        dialog = true
                    }, onPaper = false, tag = "provider-first")
                    if (onManageHarnesses != null) ManagementAction(stringResource(R.string.settings_harnesses),
                        onManageHarnesses, enabled = !state.actionInProgress, emphasized = true)
                }
            }
        }
        items(state.providers, key = { it.id }) { provider ->
            val harnessInstalled = state.providerHarnessesLoaded && state.harnesses.any { it.id == provider.agentType && it.installed }
            Column(Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("provider-card-${provider.id}")
                .clip(com.andysagent.ragent.core.designsystem.AgentoShapes.CardLarge)
                .background(LocalRagentColors.current.quietSurface).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(modifier = Modifier.testTag("provider-info-${provider.id}"), horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), verticalAlignment = Alignment.Top) {
                    AgentoWebIcon(runtimeMark(provider.agentType), null, Modifier.size(24.dp))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
                        Text(provider.name, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        val machineLocal = provider.agentType in setOf("codex", "claude", "agy") && provider.authType in setOf("oauth", "oauth-token")
                        Text(if (machineLocal) stringResource(R.string.settings_provider_scope_local, targetLabel ?: stringResource(R.string.sp_this_computer))
                            else stringResource(R.string.settings_provider_scope_sync),
                            style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent,
                            modifier = Modifier.testTag("provider-scope-${provider.id}"))
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    val status = when {
                        !state.providerHarnessesLoaded -> R.string.sp_provider_harness_unknown
                        !harnessInstalled -> R.string.sp_provider_harness_missing
                        provider.ready -> R.string.sp_ready
                        else -> R.string.sp_credentials_missing
                    }
                    val authLabel = when (provider.authType) {
                        "api-key" -> stringResource(R.string.sp_api_key)
                        "oauth-token" -> stringResource(if (provider.agentType == "claude") R.string.sp_claude_setup_token else R.string.sp_official_oauth)
                        "oauth" -> stringResource(R.string.sp_official_oauth)
                        else -> provider.authType
                    }
                    Text("${providerRuntimeLabel(provider.agentType)} · $authLabel", style = MaterialTheme.typography.bodySmall, maxLines = 2,
                        color = LocalRagentColors.current.secondaryContent, overflow = TextOverflow.Ellipsis)
                    Text(stringResource(status), style = MaterialTheme.typography.labelSmall,
                        color = if (provider.ready && harnessInstalled) LocalRagentColors.current.success else LocalRagentColors.current.secondaryContent)
                }
                if (state.providerHarnessesLoaded && !harnessInstalled && !restrictedDemo && LocalRemoteSettingsWritable.current) {
                    Text(stringResource(R.string.pi_harness_missing), style = MaterialTheme.typography.bodySmall,
                        color = LocalRagentColors.current.secondaryContent)
                }
                if (provider.baseUrl.isNotBlank()) Text(provider.baseUrl, style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.tertiaryContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (provider.quotaSnapshot != null) ProviderQuotaSection(provider.quotaSnapshot)
                else if (provider.quota.isNotBlank()) Text(stringResource(R.string.sp_quota, provider.quota), style = MaterialTheme.typography.labelSmall)
                FlowRow(
                    modifier = Modifier.fillMaxWidth().testTag("provider-actions-${provider.id}"),
                    horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                    verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                ) {
                        if (harnessInstalled && (provider.agentType.equals("agy", ignoreCase = true) || provider.id in state.providerRotationIds)) {
                            Checkbox(enabled = writable,
                                checked = provider.id in state.providerRotationIds,
                                onCheckedChange = { selected -> onEvent(WebParityEvent.ToggleProviderRotationProvider(provider.id, selected, targetId)) },
                            )
                        }
                        if (harnessInstalled && provider.enabled && !(provider.agentType == "claude" && provider.authType != "api-key")) RemoteManagementAction(stringResource(R.string.sp_refresh_quota), { onEvent(WebParityEvent.RefreshProviderQuota(provider.id, targetId)) }, enabled = writable)
                        if (state.harnesses.any { it.id == provider.agentType && it.installed } && !restrictedDemo && provider.authType == "oauth" && provider.agentType in setOf("codex", "agy")) {
                            RemoteManagementAction(stringResource(R.string.provider_oauth_reauthenticate), {
                                onEvent(WebParityEvent.StartProviderOAuth(provider.agentType, provider.name, provider.id, targetId))
                            }, enabled = writable, secondary = true)
                        }
                        if (!restrictedDemo) RemoteManagementAction(stringResource(R.string.sp_edit), {
                            editingProvider = provider
                            firstTool = null
                            dialog = true
                        }, modifier = Modifier.testTag("provider-edit-${provider.id}"), enabled = writable, emphasized = true)
                        if (!restrictedDemo) RemoteManagementAction(stringResource(R.string.sp_delete), { deletingProvider = provider }, modifier = Modifier.testTag("provider-delete-${provider.id}"), enabled = writable)
                }
            }
        }
    }
    }

    deletingProvider?.let { provider ->
        RemoteSettingsDialog(
            title = stringResource(R.string.sp_delete_provider_title),
            confirmLabel = stringResource(R.string.sp_delete),
            dismissLabel = stringResource(R.string.settings_cancel),
            onDismiss = { deletingProvider = null },
            onConfirm = { deletingProvider = null; onEvent(WebParityEvent.DeleteProvider(provider.id, targetId)) },
            destructive = true,
            confirmModifier = Modifier.testTag("provider-delete-confirm"),
        ) { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.sp_delete_provider_body, provider.name))
            Text(stringResource(if (provider.machineLocal) R.string.pi_local_change else R.string.pi_shared_delete,
                targetLabel.orEmpty()), style = MaterialTheme.typography.bodySmall)
        } }
    }
    if (dialog && !restrictedDemo) {
        fun closeSetup() {
            dialog = false
            firstTool = null
            editingProvider = null
            submitted = false
        }
        ProviderSetupSurface(
            state = state, current = editingProvider, choices = availableHarnesses,
            initialTool = firstTool, targetLabel = targetLabel, writable = writable,
            installTargetId = targetId,
            onDismiss = { if (!state.actionInProgress) closeSetup() },
            onManage = onManageHarnesses?.let { open -> { closeSetup(); open() } },
            onSubmit = { event ->
                submitted = event !is WebParityEvent.InstallHarness
                onEvent(event)
            },
        )
    }
    if (!restrictedDemo && !state.providerCrossInstance) ProviderOAuthDialog(state, onEvent)
}

private fun WebParityPage.titleRes(): Int = when (this) {
    WebParityPage.Agents -> R.string.settings_agents_title
    WebParityPage.Connectors -> R.string.settings_connectors_mcp
    WebParityPage.ModelProviders -> R.string.settings_model_providers
    WebParityPage.Harnesses -> R.string.settings_harnesses
    WebParityPage.Devices -> R.string.ml_devices
    WebParityPage.Files -> R.string.settings_workspace_files
    WebParityPage.Triggers -> R.string.settings_scheduled_work
    WebParityPage.Usage -> R.string.usage_stats_title
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HarnessesPage(
    state: WebParityUiState,
    onEvent: (WebParityEvent) -> Unit,
    targetId: String?,
) {
    val restrictedDemo = LocalRestrictedDemoEnvironment.current
    var dialogOperation by remember { mutableStateOf<WebHarnessOperation?>(null) }
    var dialogHarness by remember { mutableStateOf<WebHarness?>(null) }
    var selectedTargetIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    val targets = state.harnessTargets
    val activeTarget = targets.firstOrNull { it.instanceId == targetId && it.available }
        ?: targets.firstOrNull { it.available }
        ?: targets.firstOrNull()
    val installedIds = activeTarget?.installedHarnessIds
        ?: state.harnesses.filter { it.installed }.mapTo(mutableSetOf()) { it.id }
    val multipleTargets = targets.size > 1

    fun supports(target: WebHarnessTarget, harness: WebHarness) =
        target.supportedHarnessIds?.contains(harness.id) ?: harness.supportedOnPlatform

    fun candidates(harness: WebHarness, operation: WebHarnessOperation) = targets.filter { target ->
        when (operation) {
            WebHarnessOperation.Install -> harness.id !in target.installedHarnessIds
            WebHarnessOperation.Upgrade, WebHarnessOperation.Uninstall -> harness.id in target.installedHarnessIds
        }
    }

    fun eligible(target: WebHarnessTarget, harness: WebHarness, operation: WebHarnessOperation) =
        target.available && (operation == WebHarnessOperation.Uninstall || supports(target, harness))

    fun dispatch(harness: WebHarness, operation: WebHarnessOperation, ids: List<String>) {
        when (operation) {
            WebHarnessOperation.Install -> onEvent(WebParityEvent.InstallHarness(harness.id, ids))
            WebHarnessOperation.Upgrade -> onEvent(WebParityEvent.UpgradeHarness(harness.id, ids))
            WebHarnessOperation.Uninstall -> onEvent(WebParityEvent.UninstallHarness(harness.id, ids))
        }
    }

    fun requestAction(harness: WebHarness, operation: WebHarnessOperation) {
        val eligibleIds = candidates(harness, operation).filter { eligible(it, harness, operation) }
            .map { it.instanceId }.filter(String::isNotBlank).toSet()
        if (eligibleIds.isEmpty()) return
        dialogHarness = harness
        dialogOperation = operation
        selectedTargetIds = eligibleIds
    }

    LazyColumn(modifier = Modifier.fillMaxSize().background(LocalRagentColors.current.surfaceLow).testTag("harness-catalog"),
        contentPadding = PaddingValues(start = 24.dp, end = 24.dp, bottom = 80.dp)) {
        state.statusMessage?.takeIf(String::isNotBlank)?.let { message ->
            item { AgentoStatus(message, AgentoStatusTone.Success) }
        }
        if (targets.isEmpty()) {
            item { AgentoEmptyState(stringResource(R.string.settings_no_computers), stringResource(R.string.sp_harness_no_computers)) }
        } else if (state.harnesses.isEmpty()) {
            item {
                AgentoEmptyState(
                    stringResource(R.string.sp_harness_unavailable),
                    activeTarget?.detail?.takeIf(String::isNotBlank) ?: stringResource(R.string.sp_connect_refresh),
                )
            }
        }
        items(state.harnesses, key = { it.id }) { harness ->
            val installedCount = targets.count { it.available && harness.id in it.installedHarnessIds }
            val installedOnCurrent = harness.id in installedIds
            val computerLabel = activeTarget?.label?.takeIf(String::isNotBlank) ?: stringResource(R.string.sp_this_computer)
            val targetSummary = if (multipleTargets) {
                stringResource(R.string.settings_harness_installed_count, installedCount)
            } else if (activeTarget?.available != true) {
                stringResource(R.string.settings_harness_unknown)
            } else if (installedOnCurrent) {
                stringResource(R.string.sp_harness_installed_on, computerLabel)
            } else {
                stringResource(R.string.sp_harness_not_installed_on, computerLabel)
            }
            val versionDetail = if (multipleTargets) null else listOfNotNull(
                when {
                    harness.detectedVersion.isNotBlank() -> "v${harness.detectedVersion}"
                    harness.versionProbePending -> stringResource(R.string.sp_runtime_checking)
                    harness.installed -> stringResource(R.string.sp_runtime_unknown)
                    else -> null
                },
                harness.targetVersion.takeIf { it.isNotBlank() && it != harness.detectedVersion }?.let {
                    stringResource(R.string.sp_runtime_target) + " " + it
                },
                when (harness.compatibilityStatus) {
                    "compatible" -> stringResource(R.string.sp_runtime_compatible)
                    "incompatible" -> stringResource(R.string.sp_runtime_incompatible)
                    else -> null
                },
                harness.versionCheckedAt?.let { raw ->
                    runCatching { DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").format(Instant.parse(raw).atZone(ZoneId.systemDefault())) }.getOrNull()
                },
            ).joinToString(" · ").ifBlank { null }
            val detail = listOfNotNull(
                targetSummary,
                versionDetail,
                harness.installationSource.takeIf { it.isNotBlank() && !multipleTargets }?.let { stringResource(R.string.sp_source_value, it) },
            ).joinToString(" · ")
            RuntimeGroup(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                        AgentoWebIcon(runtimeMark(harness.id), null, Modifier.size(24.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
                            Text(harness.name, style = MaterialTheme.typography.titleSmall)
                            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    targets.forEach { target ->
                        val status = when {
                            !target.available -> R.string.settings_harness_unknown
                            harness.id in target.installedHarnessIds -> R.string.sp_installed
                            !supports(target, harness) -> R.string.sp_unsupported
                            else -> R.string.sp_not_installed
                        }
                        BoxWithConstraints(Modifier.fillMaxWidth().heightIn(min = 40.dp)) {
                            val statusLabel = stringResource(status)
                            val targetVersion = if (status == R.string.sp_installed) target.installedHarnessVersions[harness.id].orEmpty() else ""
                            val statusText: @Composable () -> Unit = {
                                Text(when {
                                    targetVersion.isNotBlank() -> "$statusLabel · v$targetVersion"
                                    harness.id in target.pendingHarnessIds -> stringResource(R.string.sp_runtime_checking)
                                    status == R.string.sp_installed -> "$statusLabel · " + stringResource(R.string.sp_runtime_unknown)
                                    else -> statusLabel
                                }, style = MaterialTheme.typography.bodySmall,
                                    color = if (status == R.string.sp_installed) LocalRagentColors.current.success else LocalRagentColors.current.secondaryContent,
                                    modifier = Modifier.testTag("harness-target-${harness.id}-${target.instanceId}"))
                            }
                            if (LocalDensity.current.fontScale > 1.3f || maxWidth < 280.dp) {
                                Column(Modifier.padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(target.label, style = MaterialTheme.typography.bodyMedium)
                                    statusText()
                                }
                            } else Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Text(target.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                statusText()
                            }
                        }
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Grid), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
                            if (!restrictedDemo && candidates(harness, WebHarnessOperation.Install).isNotEmpty()) {
                                RemoteManagementAction(
                                    stringResource(R.string.sp_install),
                                    { requestAction(harness, WebHarnessOperation.Install) },
                                    enabled = !state.actionInProgress && candidates(harness, WebHarnessOperation.Install).any { eligible(it, harness, WebHarnessOperation.Install) },
                                    emphasized = true,
                                    modifier = Modifier.testTag("harness-install-${harness.id}"),
                                )
                            }
                            if (!restrictedDemo && candidates(harness, WebHarnessOperation.Upgrade).isNotEmpty()) {
                                RemoteManagementAction(
                                    stringResource(R.string.sp_upgrade),
                                    { requestAction(harness, WebHarnessOperation.Upgrade) },
                                    enabled = !state.actionInProgress && candidates(harness, WebHarnessOperation.Upgrade).any { eligible(it, harness, WebHarnessOperation.Upgrade) },
                                    secondary = true,
                                    modifier = Modifier.testTag("harness-upgrade-${harness.id}"),
                                )
                                RemoteManagementAction(
                                    stringResource(R.string.sp_uninstall),
                                    { requestAction(harness, WebHarnessOperation.Uninstall) },
                                    enabled = !state.actionInProgress && candidates(harness, WebHarnessOperation.Uninstall).any { eligible(it, harness, WebHarnessOperation.Uninstall) },
                                    secondary = true,
                                    modifier = Modifier.testTag("harness-uninstall-${harness.id}"),
                                )
                            }
                    }
            }
        }
    }

    val operation = dialogOperation
    val harness = dialogHarness
    if (operation != null && harness != null) {
        val operationLabel = stringResource(when (operation) {
            WebHarnessOperation.Install -> R.string.sp_install
            WebHarnessOperation.Upgrade -> R.string.sp_upgrade
            WebHarnessOperation.Uninstall -> R.string.sp_uninstall
        })
        val candidates = candidates(harness, operation)
        val eligibleSelectedIds = candidates.filter { it.instanceId in selectedTargetIds && eligible(it, harness, operation) }.map { it.instanceId }
        RemoteSettingsDialog(
            title = stringResource(R.string.sp_operation_title, operationLabel, harness.name),
            confirmLabel = operationLabel,
            confirmModifier = Modifier.testTag("harness-operation-confirm"),
            dismissLabel = stringResource(R.string.settings_cancel),
            destructive = operation == WebHarnessOperation.Uninstall,
            onDismiss = {
                if (!state.actionInProgress) {
                    dialogOperation = null
                    dialogHarness = null
                }
            },
            onConfirm = {
                val ids = eligibleSelectedIds
                dialogOperation = null
                dialogHarness = null
                dispatch(harness, operation, ids)
            },
            confirmEnabled = eligibleSelectedIds.isNotEmpty() && !state.actionInProgress,
            dismissEnabled = !state.actionInProgress,
        ) {
                Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
                    if (operation == WebHarnessOperation.Uninstall) Text(stringResource(R.string.sp_harness_info),
                        style = MaterialTheme.typography.bodySmall, color = LocalRagentColors.current.secondaryContent)
                    Text(
                        stringResource(R.string.settings_harness_select_hint),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    candidates.forEach { target ->
                        Row(
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                                .background(if (target.instanceId in eligibleSelectedIds) LocalRagentColors.current.accentPrimary.copy(alpha = 0.08f) else Color.Transparent)
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(target.label, style = MaterialTheme.typography.bodyMedium)
                                if (!target.available) Text(stringResource(R.string.settings_harness_unknown), style = MaterialTheme.typography.labelSmall,
                                    color = LocalRagentColors.current.secondaryContent)
                                else if (!supports(target, harness)) Text(stringResource(R.string.sp_unsupported), style = MaterialTheme.typography.labelSmall,
                                    color = LocalRagentColors.current.secondaryContent)
                            }
                            Checkbox(enabled = eligible(target, harness, operation) && !state.actionInProgress,
                                modifier = Modifier.testTag("harness-select-${target.instanceId}"),
                                checked = target.instanceId in eligibleSelectedIds,
                                onCheckedChange = { checked ->
                                    selectedTargetIds = if (checked) selectedTargetIds + target.instanceId else selectedTargetIds - target.instanceId
                                },
                            )
                        }
                    }
                }
        }
    }
}

@OptIn(ExperimentalMaterialApi::class)
@Composable
private fun DevicesPage(
    state: WebParityUiState,
    onEvent: (WebParityEvent) -> Unit,
    onBack: () -> Unit,
    onConnectionHelp: (() -> Unit)?,
    onThisPhone: (() -> Unit)?,
    onMoreDevices: (() -> Unit)?,
    fallbackDevices: List<WebDevice>,
    connectedTargetId: String?,
    targetConnectionStates: Map<String, RuntimeConnectionState>,
    connectingTargetId: String?,
    onConnectComputer: ((String) -> Unit)?,
    onDisconnectComputer: ((String) -> Unit)?,
    onAddComputer: (() -> Unit)?,
) {
    var editingDevice by remember { mutableStateOf<WebDevice?>(null) }
    var revokingDevice by remember { mutableStateOf<WebDevice?>(null) }
    var deviceName by remember { mutableStateOf("") }
    var actionsForDeviceId by remember { mutableStateOf<String?>(null) }
    val colors = LocalRagentColors.current
    val gutter = MobileList.gutter
    val refresh = rememberPullRefreshState(state.refreshing, { onEvent(WebParityEvent.Refresh) })
    val platforms = remember(fallbackDevices) { fallbackDevices.associate { it.instanceId to it.platform } }
    val devices = if (state.page == WebParityPage.Devices && !state.loading) state.devices else fallbackDevices
    val computers = devices.filter { isComputerDevice(it.platform) }
    val context = LocalContext.current
    fun connected(device: WebDevice): Boolean {
        val connection = targetConnectionStates[device.instanceId]
        return !device.status.equals("revoked", true) && (connection == RuntimeConnectionState.Connected ||
            (connection == null && device.instanceId.isNotBlank() && device.instanceId == connectedTargetId))
    }
    fun connecting(device: WebDevice): Boolean {
        val connection = targetConnectionStates[device.instanceId]
        return !connected(device) && (device.instanceId == connectingTargetId ||
            connection == RuntimeConnectionState.Connecting || connection == RuntimeConnectionState.Reconnecting)
    }
    fun platform(device: WebDevice): String {
        val name = device.platform.takeUnless { it.isBlank() || it.equals("computer", true) }
            ?: platforms[device.instanceId].orEmpty()
        return when (name.lowercase()) {
            "darwin", "mac", "macos" -> "macOS"
            "win32", "windows" -> "Windows"
            "linux" -> "Linux"
            "computer", "" -> ""
            else -> name
        }
    }
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            SettingsWebHeader(onBack = onBack, title = stringResource(R.string.ml_devices),
                onRefresh = onAddComputer ?: { onEvent(WebParityEvent.Refresh) },
                refreshDescription = if (onAddComputer != null) stringResource(R.string.settings_add_computer)
                    else stringResource(R.string.settings_refresh_page, stringResource(R.string.ml_devices)),
                refreshGlyph = if (onAddComputer != null) AgentoWebGlyph.Plus else AgentoWebGlyph.Refresh)
            Box(Modifier.weight(1f).fillMaxWidth().pullRefresh(refresh)) {
                LazyColumn(Modifier.fillMaxSize().mobileListEdges(),
                    contentPadding = PaddingValues(start = gutter, end = gutter, top = 12.dp,
                        bottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars()
                            .asPaddingValues().calculateBottomPadding() + 30.dp)) {
                    item(key = "computers-label") { MobileList.Label(stringResource(R.string.sp_computers)) }
                    if (state.loading && computers.isEmpty()) item {
                        Box(Modifier.fillMaxWidth().padding(vertical = 16.dp), contentAlignment = Alignment.Center) {
                            AgentoProgress(modifier = Modifier.size(20.dp))
                        }
                    }
                    if (!state.loading && computers.isEmpty() && onAddComputer == null) item {
                        Text(stringResource(R.string.settings_no_computers), color = colors.secondaryContent)
                    }
                    itemsIndexed(computers, key = { _, device -> "computer-" + device.id }) { index, device ->
                        val os = platform(device)
                        val online = connected(device)
                        val status = when {
                            device.status.equals("revoked", true) -> R.string.settings_device_revoked
                            connecting(device) -> R.string.settings_connecting
                            online -> R.string.sp_device_connected
                            else -> R.string.ml_offline
                        }
                        val actionable = device.accountOwned || device.revocable ||
                            (device.instanceId.isNotBlank() && !device.status.equals("revoked", true) &&
                                (if (online) onDisconnectComputer != null else onConnectComputer != null))
                        MobileList.Item(if (os == "macOS") AgentoWebGlyph.Laptop else AgentoWebGlyph.Monitor,
                            device.name, modifier = Modifier.testTag("settings-device-" + device.instanceId),
                            subtitle = os.takeIf { it.isNotBlank() }, value = stringResource(status), positive = online,
                            index = index, count = computers.size + if (onAddComputer != null) 1 else 0,
                            chevron = actionable, onClick = if (actionable) ({ actionsForDeviceId = device.id }) else null)
                    }
                    if (onAddComputer != null) item(key = "device-add-computer") {
                        MobileList.Item(AgentoWebGlyph.Plus, stringResource(R.string.settings_add_computer),
                            modifier = Modifier.testTag("settings-add-computer"), index = computers.size,
                            count = computers.size + 1, onClick = onAddComputer)
                    }
                    item(key = "device-this-phone") {
                        MobileList.Label(stringResource(R.string.ml_phone), Modifier.padding(top = 22.dp))
                        MobileList.Item(AgentoWebGlyph.Device, stringResource(R.string.ml_this_phone), value = "Android",
                            onClick = onThisPhone ?: {
                                val intent = android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                    android.net.Uri.fromParts("package", context.packageName, null))
                                if (intent.resolveActivity(context.packageManager) != null) context.startActivity(intent)
                            })
                    }
                    item(key = "device-help") {
                        Column(Modifier.padding(top = 22.dp)) {
                            val links = listOfNotNull(
                                onConnectionHelp?.let { Triple(AgentoWebGlyph.Help, R.string.journey_connection_help, it) },
                                (onMoreDevices ?: onAddComputer)?.let { Triple(AgentoWebGlyph.Sparkles, R.string.ml_help_more, it) },
                            )
                            links.forEachIndexed { i, (icon, label, action) ->
                                MobileList.Item(icon, stringResource(label), index = i, count = links.size, onClick = action)
                            }
                        }
                    }
                }
                PullRefreshIndicator(state.refreshing, refresh, Modifier.align(Alignment.TopCenter),
                    backgroundColor = colors.quietSurface, contentColor = colors.accentPrimary, scale = true)
            }
        }
        computers.firstOrNull { it.id == actionsForDeviceId }?.let { device ->
            AgentoFrostedModalBottomSheet(onDismissRequest = { actionsForDeviceId = null }, backdropLayer = null) {
                val online = connected(device)
                val busy = connecting(device)
                val connection = if (online) onDisconnectComputer else onConnectComputer
                val canConnect = device.instanceId.isNotBlank() && !device.status.equals("revoked", true) && connection != null
                val count = listOf(canConnect, device.accountOwned, device.revocable).count { it }
                LazyColumn(Modifier.fillMaxWidth().testTag("settings-device-menu-" + device.id),
                    contentPadding = PaddingValues(horizontal = gutter, vertical = 14.dp)) {
                    item {
                        Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(device.name, Modifier.weight(1f), color = colors.primaryContent, style = MaterialTheme.typography.titleLarge)
                            MobileList.Action(AgentoWebGlyph.Close, stringResource(R.string.settings_cancel), { actionsForDeviceId = null })
                        }
                    }
                    if (canConnect) item {
                        MobileList.Item(AgentoWebGlyph.Monitor, stringResource(when {
                            busy -> R.string.settings_connecting
                            online -> R.string.settings_disconnect
                            else -> R.string.settings_connect
                        }), modifier = Modifier.testTag("settings-device-action-" + device.instanceId),
                            count = count, enabled = !busy && !state.actionInProgress, chevron = false,
                            onClick = { actionsForDeviceId = null; connection?.invoke(device.instanceId) })
                    }
                    if (device.accountOwned) item {
                        MobileList.Item(AgentoWebGlyph.Edit, stringResource(R.string.settings_rename),
                            modifier = Modifier.testTag("settings-device-rename-" + device.id),
                            index = if (canConnect) 1 else 0, count = count, enabled = !state.actionInProgress,
                            onClick = { actionsForDeviceId = null; editingDevice = device; deviceName = device.name })
                    }
                    if (device.revocable) item {
                        MobileList.Item(AgentoWebGlyph.Trash,
                            stringResource(if (device.accountOwned) R.string.settings_unbind else R.string.settings_revoke),
                            modifier = Modifier.testTag("settings-device-unbind-" + device.id),
                            index = count - 1, count = count, enabled = !state.actionInProgress, chevron = false,
                            onClick = { actionsForDeviceId = null; revokingDevice = device })
                    }
                }
            }
        }
    }
    revokingDevice?.let { device ->
        AgentoDialog(
            title = stringResource(if (device.accountOwned) R.string.settings_unbind else R.string.settings_revoke),
            confirmLabel = stringResource(if (device.accountOwned) R.string.settings_unbind else R.string.settings_revoke),
            dismissLabel = stringResource(R.string.settings_cancel),
            destructive = true,
            onDismiss = { revokingDevice = null },
            onConfirm = { revokingDevice = null; onEvent(WebParityEvent.RevokeDevice(device.id)) },
        ) { Text(stringResource(R.string.sp_confirm_remove_device, device.name)) }
    }
    editingDevice?.let { device ->
        AgentoDialog(
            title = stringResource(R.string.settings_rename_device),
            confirmLabel = stringResource(R.string.settings_save),
            onDismiss = { editingDevice = null },
            onConfirm = {
                editingDevice = null
                onEvent(WebParityEvent.RenameDevice(device.id, deviceName))
            },
            confirmEnabled = deviceName.trim().isNotEmpty() && !state.actionInProgress,
        ) {
                AgentoTextField(
                    deviceName,
                    { deviceName = it },
                    stringResource(R.string.settings_device_name),
                    Modifier.fillMaxWidth(),
                )
        }
    }
}


private fun isComputerDevice(platform: String): Boolean = platform.trim().lowercase() !in setOf(
    "phone",
    "android",
    "mobile",
    "tablet",
)

@Composable
private fun FilesPage(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    var query by remember { mutableStateOf("") }
    val visibleFiles = state.files.filter { query.isBlank() || it.path.contains(query.trim(), ignoreCase = true) }
    LazyColumn(contentPadding = navigationContentPadding(), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
        item { AgentoTextField(query, { query = it }, stringResource(R.string.sp_search_files), Modifier.fillMaxWidth()) }
        if (state.folderReadInProgress) item { AgentoProgress(modifier = Modifier.size(20.dp)) }
        if (state.fileDirectory.isNotBlank()) item {
            AgentoButton(stringResource(R.string.sp_parent_folder), { onEvent(WebParityEvent.ParentDirectory) }, secondary = true, leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Back, null) })
        }
        if (state.fileDirectory.isNotBlank()) item {
            Text(state.fileDirectory, style = MaterialTheme.typography.titleSmall)
        }
        if (visibleFiles.isEmpty()) item { AgentoEmptyState(stringResource(R.string.sp_no_files), stringResource(R.string.sp_no_files_detail)) }
        items(visibleFiles, key = { it.path }) { file ->
            SettingsContentCard(Modifier.fillMaxWidth()) {
                AgentoListItem(title = file.path, supportingText = if (file.directory) stringResource(R.string.sp_folder) else file.size, leading = { AgentoWebIcon(if (file.directory) AgentoWebGlyph.Folder else AgentoWebGlyph.File, null) }, onClick = { if (file.directory) onEvent(WebParityEvent.OpenDirectory(file.path)) else onEvent(WebParityEvent.OpenFile(file.path)) })
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TriggersPage(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    var dialog by remember { mutableStateOf(false) }
    var editingTrigger by remember { mutableStateOf<WebTrigger?>(null) }
    var deletingTrigger by remember { mutableStateOf<WebTrigger?>(null) }
    var title by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var minutes by remember { mutableStateOf("30") }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f), contentPadding = navigationContentPadding(), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
            if (state.openSessionId.isNullOrBlank()) item {
                AgentoEmptyState(stringResource(R.string.sp_open_session_first), stringResource(R.string.sp_schedule_requires_session))
            }
            if (state.triggers.isEmpty() && !state.openSessionId.isNullOrBlank()) item { AgentoEmptyState(stringResource(R.string.sp_no_scheduled), stringResource(R.string.sp_no_scheduled_detail)) }
            items(state.triggers, key = { it.id }) { trigger ->
                val status = when (trigger.status.lowercase()) {
                    "pending" -> stringResource(R.string.sp_schedule_status_pending)
                    "failed" -> stringResource(R.string.sp_schedule_status_failed)
                    "delivered" -> stringResource(R.string.sp_schedule_status_delivered)
                    else -> trigger.status
                }
                val detail = listOfNotNull(
                    trigger.scheduledAt.takeIf(String::isNotBlank),
                    status.takeIf(String::isNotBlank),
                    trigger.tool.takeIf(String::isNotBlank),
                    trigger.model.takeIf(String::isNotBlank),
                    trigger.deliveryAttempts.takeIf { it > 0 }?.let { stringResource(R.string.sp_attempts, it) },
                    trigger.nextAttemptAt.takeIf(String::isNotBlank)?.let { stringResource(R.string.sp_retry_at, it) },
                    trigger.runId.takeIf(String::isNotBlank)?.let { stringResource(R.string.sp_run_id, it) },
                ).joinToString(" · ")
                val scheduledTitle = stringResource(R.string.sp_scheduled_fallback)
                SettingsContentCard(Modifier.fillMaxWidth()) {
                  Column(Modifier.fillMaxWidth().padding(RagentSpacing.Standard), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                AgentoListItem(title = trigger.title.ifBlank { scheduledTitle }, supportingText = detail, leading = { AgentoWebIcon(AgentoWebGlyph.Clock, null) }, trailing = { RemoteSettingsAction(stringResource(if (trigger.enabled) R.string.sp_pause else R.string.sp_resume), { onEvent(WebParityEvent.ToggleTrigger(trigger.id, !trigger.enabled)) }, enabled = trigger.status != "delivered", secondary = true) })
                if (trigger.lastError.isNotBlank()) Text(trigger.lastError, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), modifier = Modifier.fillMaxWidth()) {
                    RemoteSettingsAction(stringResource(R.string.sp_edit), {
                        editingTrigger = trigger
                        title = trigger.title
                        text = trigger.text
                        minutes = ""
                        dialog = true
                    }, enabled = trigger.status != "delivered", secondary = true)
                    if (trigger.status == "failed") {
                        RemoteSettingsAction(stringResource(R.string.sp_retry), { onEvent(WebParityEvent.RetryTrigger(trigger.id)) }, secondary = true)
                    }
                    RemoteSettingsAction(stringResource(R.string.sp_delete), { deletingTrigger = trigger }, secondary = true)
                }
                  }
                }
            }
        }
        RemoteSettingsAction(
            stringResource(R.string.sp_schedule_followup),
            { editingTrigger = null; title = ""; text = ""; minutes = "30"; dialog = true },
            enabled = !state.openSessionId.isNullOrBlank(),
            modifier = Modifier.padding(horizontal = RagentSpacing.Gutter).navigationBarsPadding(),
            actionWidth = AgentoActionWidth.Primary,
            leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Plus, null) },
        )
    }
    deletingTrigger?.let { trigger ->
        RemoteSettingsDialog(
            title = stringResource(R.string.sp_delete_scheduled_title),
            confirmLabel = stringResource(R.string.sp_delete),
            confirmModifier = Modifier.testTag("scheduled-delete-confirm"),
            dismissLabel = stringResource(R.string.settings_cancel),
            destructive = true,
            onDismiss = { deletingTrigger = null },
            onConfirm = { deletingTrigger = null; onEvent(WebParityEvent.DeleteTrigger(trigger.id)) },
        ) { Text(stringResource(R.string.sp_delete_scheduled_body, trigger.title.ifBlank { stringResource(R.string.sp_scheduled_fallback) })) }
    }
    if (dialog) RemoteSettingsDialog(
        title = stringResource(if (editingTrigger == null) R.string.sp_schedule_followup else R.string.sp_edit_scheduled),
        confirmLabel = stringResource(R.string.sp_schedule),
        dismissLabel = stringResource(R.string.settings_cancel),
        onDismiss = { dialog = false; editingTrigger = null },
        onConfirm = {
            dialog = false
            val current = editingTrigger
            if (current == null) {
                onEvent(WebParityEvent.CreateTrigger(title, text, minutes, state.openSessionId, state.triggerTool, state.triggerModel, state.triggerEffort, state.triggerThinking))
            } else {
                onEvent(WebParityEvent.UpdateTrigger(current.id, title, text, minutes.trim().toLongOrNull()))
            }
            editingTrigger = null
        },
        confirmEnabled = (editingTrigger != null || !state.openSessionId.isNullOrBlank()) &&
            title.isNotBlank() && text.isNotBlank() &&
            (editingTrigger != null && minutes.isBlank() || (minutes.trim().toLongOrNull() ?: 0L) in 1L..5256000L),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
            AgentoTextField(title, { title = it }, stringResource(R.string.sp_title), Modifier.fillMaxWidth())
            AgentoTextField(text, { text = it }, stringResource(R.string.sp_message), Modifier.fillMaxWidth())
            editingTrigger?.scheduledAt?.takeIf { it.isNotBlank() }?.let { Text(stringResource(R.string.sp_keep_schedule, it)) }
            if (editingTrigger?.scheduledAt?.isNotBlank() != false) {
                AgentoTextField(minutes, { minutes = it }, stringResource(R.string.sp_minutes), Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun TextPage(text: String) {
    LazyColumn(contentPadding = navigationContentPadding()) { item { Text(text, style = MaterialTheme.typography.bodyMedium) } }
}

// Settings detail pages cover the primary dock, so content only needs to
// clear the system navigation bar plus a breathing gap — not the dock.
@Composable
private fun navigationContentPadding() = PaddingValues(
    start = RagentSpacing.Gutter,
    top = RagentSpacing.Gutter,
    end = RagentSpacing.Gutter,
    bottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues().calculateBottomPadding() + RagentSpacing.Block,
)

private fun WebParityPage.icon(): AgentoWebGlyph = when (this) {
    WebParityPage.Agents -> AgentoWebGlyph.Agent
    WebParityPage.Connectors -> AgentoWebGlyph.Share
    WebParityPage.ModelProviders -> AgentoWebGlyph.Terminal
    WebParityPage.Harnesses -> AgentoWebGlyph.Terminal
    WebParityPage.Devices -> AgentoWebGlyph.Monitor
    WebParityPage.Files -> AgentoWebGlyph.File
    WebParityPage.Triggers -> AgentoWebGlyph.Clock
    WebParityPage.Usage -> AgentoWebGlyph.Info
}
