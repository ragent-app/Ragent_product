package com.andysagent.ragent.feature.workbench

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.viewmodel.compose.viewModel
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.network.RagentTransport

@Composable
internal fun rememberFirstConnectionModel(
    source: WebParityViewModel?, transport: RagentTransport?, targetId: String?,
): WebParityViewModel? {
    if (source == null || transport == null || targetId.isNullOrBlank()) return null
    // Never retain a credential draft or an OAuth poller after a host change.
    val owner = remember(source, transport, targetId) {
        object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() }
    }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    val factory = remember(owner) {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                source.forAssistantHost(targetId, transport) as T
        }
    }
    return viewModel(viewModelStoreOwner = owner, factory = factory)
}

@Composable
internal fun ConnectionSheet(
    title: String, onClose: () -> Unit, icon: AgentoWebGlyph? = null, welcome: Boolean = false,
    onBack: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalRagentColors.current
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    // Floating dialog windows may report zero navigation insets. Capture the
    // activity's insets before changing windows and consume them only once.
    val bars = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    Dialog(onDismissRequest = onClose, properties = DialogProperties(
        usePlatformDefaultWidth = false, decorFitsSystemWindows = false,
    )) {
        CompositionLocalProvider(LocalContext provides context, LocalConfiguration provides configuration) {
            AgentoEdgeToEdgeDialogWindow()
            Box(Modifier.fillMaxSize()) {
                AgentoModalBackgroundDim(0f)
                AgentoFrostedModalBottomSheet(onDismissRequest = onClose, backdropLayer = null,
                    edgeToEdgeBottom = true,
                    modifier = Modifier.windowInsetsPadding(bars.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
                    val close = LocalModalBottomSheetDismiss.current ?: onClose
                    Column(Modifier.widthIn(max = 480.dp).fillMaxWidth().align(Alignment.CenterHorizontally)
                        .windowInsetsPadding(bars.only(WindowInsetsSides.Bottom))
                        .verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp,
                            bottom = if (welcome) 32.dp else 16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (onBack != null) {
                                BackHandler(onBack = onBack)
                                AgentoIconButton(onBack, stringResource(R.string.journey_previous)) {
                                    AgentoWebIcon(AgentoWebGlyph.Back, null, Modifier.size(18.dp))
                                }
                            }
                            if (icon != null) AgentoWebIcon(icon, null, Modifier.size(
                                if (icon == AgentoWebGlyph.MarkCodex) 28.dp else 24.dp))
                            Text(title, Modifier.weight(1f).padding(start = if (welcome) 4.dp else 0.dp), color = colors.primaryContent,
                                style = MaterialTheme.typography.titleLarge.copy(
                                    fontSize = if (welcome) 21.sp else 20.sp,
                                    fontWeight = if (welcome) FontWeight.Bold else FontWeight.SemiBold,
                                    letterSpacing = if (welcome) (-.64).sp else (-.5).sp))
                            AgentoSetupClose(stringResource(R.string.pairing_close), close)
                        }
                        content()
                    }
                }
            }
        }
    }
}

@Composable
internal fun ConnectionRows(
    onPaper: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalRagentColors.current
    Column(Modifier.fillMaxWidth().clip(AgentoShapes.AssistantBubble)
        .background(if (onPaper) colors.setupFill else colors.quietSurface), content = content)
}

internal fun ProviderHarnessChoice.methods(): List<String> = buildList {
    if (id != "agy" && protocols.isNotEmpty()) add("api-key")
    if (id == "claude") add("oauth-token")
    if (offersOfficialLogin) add("oauth")
}

@Composable
internal fun methodName(method: String) = when (method) {
    "oauth" -> stringResource(R.string.first_official_login)
    "oauth-token" -> "Setup Token"
    else -> stringResource(R.string.sp_api_key)
}

@Composable
internal fun ToolChoices(
    choices: List<ProviderHarnessChoice>, harnesses: List<WebHarness>, enabled: Boolean,
    onSelect: (ProviderHarnessChoice) -> Unit, onPaper: Boolean, tag: String,
    sheetDismiss: (() -> Unit)? = null,
    sheetFooter: @Composable ColumnScope.() -> Unit = {},
) {
    val colors = LocalRagentColors.current
    var more by remember { mutableStateOf(false) }
    val catalog = harnesses.associateBy { it.id }
    val main = listOf("codex", "claude").mapNotNull { id -> choices.firstOrNull { it.id == id } }
    val extra = choices.filterNot { it in main }.sortedByDescending { catalog[it.id]?.installed == true }
    val visible = if (main.isEmpty()) extra else main
    val labels = mutableMapOf<String, String>()
    choices.forEach { tool ->
        val methods = tool.methods()
        labels[tool.id] = methods.map { methodName(it) }.joinToString(" · ")
    }
    val primary: @Composable () -> Unit = {
      Column(Modifier.widthIn(max = 354.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        if (visible.isNotEmpty()) ConnectionRows(onPaper) {
            visible.forEachIndexed { i, tool ->
                AgentoSetupRow(tool.runtimeName(), runtimeMark(tool.id), labels[tool.id],
                    onClick = { onSelect(tool) }, enabled = enabled && !labels[tool.id].isNullOrBlank(),
                    divider = i != visible.lastIndex, prominent = true,
                    modifier = Modifier.testTag("$tag-${tool.id}"))
            }
        }
        if (extra.isNotEmpty() && main.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("$tag-more-tools")
                .clickable(enabled = enabled, role = Role.Button) { more = true },
                horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.setup_more_tools), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp))
                AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(16.dp), colors.secondaryContent)
            }
        }
      }
    }
    val additional: @Composable () -> Unit = {
        extra.groupBy { labels[it.id].orEmpty() }.forEach { (label, tools) ->
            Text(label, Modifier.padding(horizontal = 16.dp), style = MaterialTheme.typography.labelMedium,
                color = colors.secondaryContent)
            ConnectionRows {
                tools.forEachIndexed { i, tool ->
                    AgentoSetupRow(tool.runtimeName(), null, null, {
                        more = false
                        onSelect(tool)
                    }, enabled = enabled && label.isNotEmpty(), divider = i < tools.lastIndex,
                        value = if (catalog[tool.id]?.installed == true) stringResource(R.string.sp_installed) else null,
                        modifier = Modifier.testTag("$tag-${tool.id}"))
                }
            }
        }
    }
    if (sheetDismiss == null) {
        primary()
        if (more) ConnectionSheet(stringResource(R.string.setup_more_tools), { more = false }) { additional() }
    } else {
        // Keep secondary choices in the existing sheet. A nested Dialog can
        // be clipped by the parent window and leaves two dismiss layers.
        ConnectionSheet(stringResource(if (more) R.string.setup_more_tools else R.string.setup_choose_tool),
            onClose = sheetDismiss, onBack = if (more) ({ more = false }) else null) {
            val page: @Composable (Boolean) -> Unit = { expanded ->
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (expanded) additional() else {
                        primary()
                        sheetFooter()
                    }
                }
            }
            if (motionPolicy().preference == MotionPreference.None) page(more)
            else AnimatedContent(more, label = "provider-tool-choices") { expanded -> page(expanded) }
        }
    }
}

@Composable
private fun FirstHeading(title: String, ring: @Composable () -> Unit = { AssistantRing(false, 0f) }) {
    val colors = LocalRagentColors.current
    ring()
    Spacer(Modifier.height(20.dp))
    Text(title, color = colors.primaryContent, style = MaterialTheme.typography.headlineSmall.copy(
        fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-.8).sp),
        textAlign = TextAlign.Center)
}

@Composable
internal fun FirstConnectionIntro(
    state: WebParityUiState?, label: String?, targetId: String?, isActive: Boolean,
    onEvent: (WebParityEvent) -> Unit, onOpenSettings: () -> Unit, onChooseComputer: () -> Unit,
) {
    val colors = LocalRagentColors.current
    val choices = remember(state?.harnesses) {
        advertisedProviderHarnessChoices(state?.harnesses.orEmpty(), firstConnection = true)
    }
    var tool by remember(targetId, isActive) { mutableStateOf<ProviderHarnessChoice?>(null) }
    val busy = state == null || state.actionInProgress || (!state.providerHarnessesLoaded && (state.loading || state.refreshing))
    val select = tool
    val header = stringResource(R.string.first_connected)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        FirstHeading(header)
        Text(stringResource(R.string.first_instruction), Modifier.widthIn(max = 272.dp).padding(top = 12.dp),
            color = colors.secondaryContent, textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, lineHeight = 26.sp))
        Spacer(Modifier.height(if (LocalConfiguration.current.screenHeightDp < 640) 20.dp else 44.dp))
        when {
            state == null -> AgentoTextAction(stringResource(R.string.settings_choose_computer), onChooseComputer)
            !state.providerHarnessesLoaded && busy -> AgentoProgress(modifier = Modifier.size(24.dp))
            choices.isEmpty() -> {
                Text(stringResource(R.string.sp_provider_harness_status_unavailable), textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent)
                AgentoTextAction(stringResource(R.string.ragent_home_retry), { onEvent(WebParityEvent.Refresh) })
                AgentoTextAction(stringResource(R.string.settings_harnesses), onOpenSettings)
            }
            else -> ToolChoices(choices, state.harnesses, !busy && isActive, { tool = it }, true, "provider-first")
        }
        if (select == null) state?.error?.let { AgentoErrorText(localizedParityError(it)) }
    }
    if (state == null || !isActive || targetId.isNullOrBlank()) return
    if (state.providerOAuthJob != null) {
        ProviderOAuthLaunchEffect(state, onEvent)
        ProviderOAuthDialog(state, onEvent)
        LaunchedEffect(state.providerOAuthJob.id) { tool = null }
    } else if (select != null) {
        ProviderSetupSurface(
            state = state, current = null, choices = choices, initialTool = select,
            targetLabel = label ?: targetId, writable = !busy,
            onDismiss = { if (!state.actionInProgress) tool = null }, onManage = null,
            installTargetId = targetId, firstConnection = true, onSubmit = onEvent,
        )
    }
}

@Composable
internal fun FirstConnectionReady(
    provider: WebProvider, compact: Boolean, onSettings: () -> Unit, onHelp: (String) -> Unit, onStart: () -> Unit,
    ring: @Composable () -> Unit,
) {
    val colors = LocalRagentColors.current
    val help = stringResource(R.string.first_help)
    val method = when {
        provider.agentType == "claude" && provider.authType == "oauth" -> "oauth-token"
        else -> provider.authType
    }
    val model = provider.defaultModel.ifBlank { methodName(method) }
    val name = if (provider.agentType == "claude") "Claude Code" else providerRuntimeLabel(provider.agentType)
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally) {
        FirstHeading(stringResource(R.string.first_ready), ring)
        if (!compact) {
            Row(Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onSettings),
                verticalAlignment = Alignment.CenterVertically) {
                Text("$name · $model", color = colors.secondaryContent, style = MaterialTheme.typography.bodyMedium)
                AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(14.dp), colors.secondaryContent)
            }
            Spacer(Modifier.height(16.dp))
            Column(Modifier.width(IntrinsicSize.Max), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                listOf(help, stringResource(R.string.first_task)).forEachIndexed { i, item ->
                    val tone = if (i == 0) colors.primaryContent else colors.secondaryContent
                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(AgentoShapes.Pill)
                        .then(if (i == 0) Modifier.background(colors.setupFill) else Modifier)
                        .clickable(role = Role.Button) { if (i == 0) onHelp(help) else onStart() }
                        .padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp,
                            Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                        Text(item, color = tone, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp))
                        if (i == 0) AgentoWebIcon(AgentoWebGlyph.CornerDownLeft, null, Modifier.size(16.dp), tone)
                        else AgentoWebIcon(AgentoWebGlyph.Back, null, Modifier.size(16.dp).rotate(180f), tone)
                    }
                }
            }
        }
    }
}
