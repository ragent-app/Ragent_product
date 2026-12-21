package com.andysagent.ragent.feature.workbench

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.model.OtherDeviceProject
import com.andysagent.ragent.core.model.Project
import com.andysagent.ragent.core.model.RemoteTarget
import com.andysagent.ragent.core.model.Session
import com.andysagent.ragent.core.model.SessionStatus
import com.andysagent.ragent.core.navigation.AgentoWindowSizeClass
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.feature.organization.data.RealButlerRepository
import com.andysagent.ragent.feature.organization.presentation.ButlerUiState
import com.andysagent.ragent.feature.organization.presentation.ButlerViewModel
import com.andysagent.ragent.feature.organization.presentation.ButlerVoicePhase
import com.andysagent.ragent.feature.organization.ui.ButlerVisualApprovalDialog
import com.andysagent.ragent.feature.organization.voice.AndroidSpeechRecognizerAsrAdapter
import com.andysagent.ragent.feature.organization.voice.AndroidTextToSpeechAdapter
import com.andysagent.ragent.feature.organization.voice.resolveButlerDeviceIdentity

data class HomeSummaryUi(
    val focus: List<Session>,
    val running: List<Session>,
    val recent: List<Session>,
)

object HomeReferenceSpec {
    fun fromSessions(sessions: List<Session>): HomeSummaryUi {
        val newestFirst = compareByDescending<Session> { it.updatedAt }.thenByDescending { it.latestSeq }.thenBy { it.id }
        return HomeSummaryUi(
            focus = sessions.filter { it.isAttentionUnread() }.sortedWith(newestFirst),
            running = sessions.filter { it.status == SessionStatus.Working }.sortedWith(newestFirst),
            recent = sessions.filter { it.status == SessionStatus.Completed }.sortedWith(newestFirst).take(6),
        )
    }

    private fun Session.isAttentionUnread(): Boolean {
        // Reading an approval does not resolve it. Keep the pending decision
        // discoverable until the computer reports a different task state.
        if (status == SessionStatus.WaitingApproval) return true
        if (status != SessionStatus.WaitingApproval && status != SessionStatus.Failed) return false
        val reviewedAt = lastReviewedAt ?: return true
        return reviewedAt < updatedAt
    }
}

/** Ordering stays independent from the presentation so Home never relies on paths. */
object HomeProjectSpec {
    const val RecentProjectPreviewLimit = 4

    fun recentProjects(projects: List<Project>, sessions: List<Session>): List<Project> = projects
        .sortedWith(
            compareByDescending<Project> { project ->
                sessions.filter { it.projectId == project.id }.maxOfOrNull { it.updatedAt } ?: Long.MIN_VALUE
            }.thenByDescending { project ->
                sessions.filter { it.projectId == project.id }.maxOfOrNull { it.latestSeq } ?: Long.MIN_VALUE
            }.thenBy { it.name.lowercase() },
        )

    fun recentProjectPreview(projects: List<Project>): List<Project> =
        projects.take(RecentProjectPreviewLimit)

    /** Approval-bearing devices surface first; then recency keeps the rest. */
    fun otherDeviceProjects(projects: List<OtherDeviceProject>): List<OtherDeviceProject> = projects
        .sortedWith(
            compareByDescending<OtherDeviceProject> { it.pendingApprovals > 0 }
                .thenByDescending { it.targetLastSeenAt }
                .thenByDescending { it.updatedAt }
                .thenBy { it.targetLabel.lowercase() }
                .thenBy { it.projectName.lowercase() },
        )
}

private const val READ_REPLIES = "read-voice-replies"
private fun Context.assistantPreferences() = getSharedPreferences("ragent-assistant", Context.MODE_PRIVATE)

@Composable
internal fun AssistantSettingsRows(state: WorkbenchUiState, onEvent: (WorkbenchEvent) -> Unit) {
    val targets = remember(state.remoteTargets, state.accountComputers) {
        (state.remoteTargets + state.accountComputers).distinctBy { it.instanceId }
    }
    val current = targets.firstOrNull { it.instanceId == state.activeRemoteTargetId }
    val connected = state.connection == AgentConnectionStatus.Connected
    var choosing by remember(state.activeRemoteTargetId) { mutableStateOf(false) }
    val icon = if (current?.platform?.lowercase() in setOf("macos", "mac", "darwin"))
        AgentoWebGlyph.Laptop else AgentoWebGlyph.Monitor
    MobileList.Item(icon, stringResource(R.string.ml_assistant_device), assistant = true,
        value = current?.label ?: stringResource(R.string.settings_provider_choose),
        onClick = { if (targets.isEmpty()) onEvent(WorkbenchEvent.OpenComputerSetup) else choosing = true })
    if (choosing) {
        AssistantComputerPicker(targets, current.takeIf { connected }, onEvent, onClose = { choosing = false })
    }
}

@Composable
internal fun AssistantReadReplySetting() {
    val store = LocalContext.current.assistantPreferences()
    var read by remember { mutableStateOf(store.getBoolean(READ_REPLIES, true)) }
    MobileList.Item(AgentoWebGlyph.AudioLines, stringResource(R.string.ragent_home_read_aloud),
        chevron = false, onClick = {
            read = !read
            store.edit().putBoolean(READ_REPLIES, read).apply()
        }, trailing = { AgentoSwitch(read, onCheckedChange = null) })
}

@Composable
internal fun rememberHomeModel(transport: RagentTransport?, target: String?): ButlerViewModel? {
    if (transport == null) return null
    val context = LocalContext.current.applicationContext
    // The Android activity and the split-view chat can outlive a computer connection.
    // Give the assistant its own lifetime so a late result never reaches another host.
    val owner = remember(transport, target) {
        object : ViewModelStoreOwner { override val viewModelStore = ViewModelStore() }
    }
    DisposableEffect(owner) { onDispose { owner.viewModelStore.clear() } }
    val factory = remember(owner) {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                ButlerViewModel(
                    repository = RealButlerRepository(transport, assistantHome = true),
                    asrAdapter = AndroidSpeechRecognizerAsrAdapter(context),
                    ttsAdapter = AndroidTextToSpeechAdapter(context),
                    deviceIdentity = resolveButlerDeviceIdentity(context),
                    assistantHome = true,
                    readReplies = { context.assistantPreferences().getBoolean(READ_REPLIES, true) },
                ) as T
        }
    }
    return viewModel(viewModelStoreOwner = owner, factory = factory)
}

@Composable
fun HomeSurface(
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    windowSizeClass: AgentoWindowSizeClass,
    modifier: Modifier = Modifier,
    isActivePage: Boolean = true,
    transport: RagentTransport? = null,
    onEditing: (Boolean) -> Unit = {},
    onSettings: () -> Unit = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ComputerConfiguration)) },
    settingsSource: WebParityViewModel? = null,
    sharedModel: ButlerViewModel? = null,
) {
    val colors = LocalRagentColors.current
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val ime = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    val connected = state.connection == AgentConnectionStatus.Connected && transport != null
    val model = sharedModel ?: rememberHomeModel(transport.takeIf { connected }, state.activeRemoteTargetId)
    val ui = model?.uiState?.collectAsStateWithLifecycle()?.value ?: ButlerUiState()
    val targets = (state.remoteTargets + state.accountComputers).distinctBy { it.instanceId }
    val device = targets.firstOrNull { it.instanceId == state.activeRemoteTargetId }
    val voice = ui.voiceSheetOpen
    val busy = ui.voicePhase == ButlerVoicePhase.CREATING_SESSION || ui.voicePhase == ButlerVoicePhase.THINKING
    val listening = ui.voicePhase == ButlerVoicePhase.LISTENING
    val speaking = ui.voicePhase == ButlerVoicePhase.SPEAKING
    var picking by remember { mutableStateOf(false) }
    var editing by remember(model) { mutableStateOf(false) }
    var focused by remember(model) { mutableStateOf(false) }
    var denied by remember(model) { mutableStateOf(false) }
    val edge = LocalHorizonEdgeAuraController.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        denied = !granted
        if (granted && isActivePage) model?.listenOnHome()
    }
    fun choose() {
        focus.clearFocus()
        model?.closeVoiceButler()
        if (targets.isEmpty()) onEvent(WorkbenchEvent.OpenComputerSetup) else picking = true
    }
    fun edit(value: Boolean) { editing = value; onEditing(value) }
    LaunchedEffect(isActivePage, model) {
        if (isActivePage) model?.refreshHome()
        else {
            picking = false
            model?.closeVoiceButler()
            edit(false)
        }
    }
    DisposableEffect(lifecycle, model, isActivePage) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) model?.closeVoiceButler()
            if (event == Lifecycle.Event.ON_RESUME && denied &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            ) denied = false
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            model?.closeVoiceButler()
            onEditing(false)
        }
    }
    DisposableEffect(edge, isActivePage) {
        if (isActivePage) edge?.register(HorizonEdgeAuraSpec(ownerKey = "home", phase = AgentoAuraPhase.Idle))
        onDispose { if (isActivePage) edge?.clear("home") }
    }
    BackHandler(isActivePage && (voice || editing)) {
        if (editing) edit(false) else model?.closeVoiceButler()
    }
    val restricted = LocalRestrictedDemoEnvironment.current
    val firstUse = connected && !restricted && ui.turns.isEmpty() && !voice &&
        (ui.needsProvider || (ui.assistantAvailable == true && state.sessions.isEmpty()))
    val providerModel = rememberFirstConnectionModel(
        settingsSource, transport.takeIf { firstUse }, state.activeRemoteTargetId,
    )
    val catalog = providerModel?.state?.collectAsStateWithLifecycle()?.value
    val ready = catalog?.providers?.firstOrNull { provider ->
        provider.ready && provider.enabled && catalog.harnesses.any {
            it.id == provider.agentType && it.installed
        }
    }
    val showSetup = firstUse && ready == null && (ui.needsProvider ||
        catalog?.providerHarnessesLoaded == true && !catalog.loading)
    val firstReady = firstUse && ready != null && ui.assistantAvailable == true
    LaunchedEffect(providerModel, isActivePage) {
        if (isActivePage) providerModel?.onEvent(WebParityEvent.OpenPage(WebParityPage.ModelProviders))
    }
    LaunchedEffect(ready?.id, model) {
        if (ready != null && ui.needsProvider) model?.refreshHome()
    }
    val prompt = when {
        !connected -> R.string.ragent_home_connect
        ui.assistantAvailable == false -> R.string.projects_new_chat
        else -> null
    }
    Box(modifier.fillMaxSize()) {
    Column(
        Modifier.fillMaxSize().background(colors.paper).statusBarsPadding().imePadding()
            .windowInsetsPadding(remainingAppSystemBars().only(WindowInsetsSides.Bottom))
            .padding(bottom = if (ime || editing)
                RagentSpacing.Micro else RagentSizes.BottomNavigationClearance),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (!editing) {
            Row(Modifier.fillMaxWidth().heightIn(min = RagentSizes.CompactTopBar)
                .padding(horizontal = RagentSpacing.Compact),
                horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f, fill = false).heightIn(min = RagentSpacing.TouchTarget)
                    .clickable(onClick = ::choose).padding(horizontal = RagentSpacing.Element),
                    verticalAlignment = Alignment.CenterVertically) {
                    MobileList.DeviceName(device?.label ?: stringResource(R.string.settings_choose_computer),
                        Modifier.weight(1f, fill = false), color = colors.primaryContent,
                        style = MaterialTheme.typography.titleSmall)
                    AgentoWebIcon(AgentoWebGlyph.ChevronDown, null, Modifier.size(RagentSizes.IconSmall), colors.secondaryContent)
                }
                AgentoToolbarIconButton(onClick = onSettings,
                    contentDescription = stringResource(R.string.setup_assistant_settings)) {
                    AgentoWebIcon(AgentoWebGlyph.More, null, Modifier.size(RagentSizes.Icon), colors.primaryContent)
                }
            }
            Box(Modifier.weight(1f).widthIn(max = RagentSizes.DetailMaxWidth).fillMaxWidth()
                .padding(horizontal = RagentSpacing.ConversationGutter), contentAlignment = Alignment.Center) {
                if (showSetup) {
                    FirstConnectionIntro(
                        state = catalog, label = device?.label, targetId = state.activeRemoteTargetId,
                        isActive = isActivePage,
                        onEvent = { providerModel?.onEvent(it) },
                        onOpenSettings = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Harnesses, true)) },
                        onChooseComputer = ::choose,
                    )
                } else if (firstReady && ready != null) {
                    FirstConnectionReady(ready, focused || ime || ui.draftText.isNotBlank(),
                        onSettings = onSettings,
                        onHelp = { model?.setDraftText(it) },
                        onStart = { onEvent(WorkbenchEvent.OpenNewSession()) })
                } else if (ui.turns.isEmpty() || voice) {
                    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                        .padding(bottom = if (ime) RagentSpacing.Compact else RagentSpacing.Screen),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(RagentSpacing.Section)) {
                        AssistantRing(voice, ui.rmsLevel)
                        val title = when {
                            busy -> stringResource(R.string.ragent_home_running)
                            listening -> stringResource(R.string.ragent_home_listen)
                            voice -> ui.turns.lastOrNull()?.responseText ?: stringResource(R.string.ragent_home_resume)
                            !connected -> stringResource(R.string.ragent_home_connect)
                            else -> stringResource(R.string.ragent_home_title)
                        }
                        Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold,
                            color = colors.primaryContent, textAlign = TextAlign.Center)
                        if (!voice && prompt != null) {
                            if (connected) Text(stringResource(ui.assistantUnavailableText()),
                                color = colors.secondaryContent, textAlign = TextAlign.Center,
                                style = MaterialTheme.typography.bodyMedium)
                            AgentoButton(text = stringResource(prompt), onClick = {
                                when (prompt) {
                                    R.string.projects_new_chat -> onEvent(WorkbenchEvent.OpenNewSession())
                                    else -> choose()
                                }
                            })
                        }
                        val duration = motionPolicy().duration(RagentMotion.Disclosure)
                        AnimatedVisibility(!voice && focused && prompt == null,
                            enter = fadeIn(tween(duration)), exit = fadeOut(tween(duration))) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                listOf(R.string.ragent_home_prompt1, R.string.ragent_home_prompt2,
                                    R.string.ragent_home_prompt3).forEach { id ->
                                    val label = stringResource(id)
                                    Text(label, Modifier.clickable { model?.setDraftText(label) }
                                        .padding(vertical = RagentSpacing.Element), color = colors.secondaryContent,
                                        style = MaterialTheme.typography.bodyLarge)
                                }
                            }
                        }
                    }
                } else AssistantTranscript(ui, busy)
            }
        }
        val error = when {
            denied -> stringResource(R.string.voice_error_microphone_permission)
            else -> ui.asrErrorBanner ?: ui.voiceError
        }
        if (error != null) {
            Text(error, Modifier.padding(RagentSpacing.Compact), color = colors.error,
                textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium, maxLines = 3)
            if (denied) AgentoTextAction(stringResource(R.string.settings_title), {
                context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package", context.packageName, null)))
            })
            if (ui.assistantAvailable == false) AgentoTextAction(stringResource(R.string.ragent_home_retry), { model?.refreshHome() })
        }
        if (!showSetup && model != null && ui.assistantAvailable == true) {
            AssistantComposer(
                text = ui.draftText, onChange = model::setDraftText,
                onSend = {
                    focus.clearFocus()
                    edit(false)
                    model.submitTypedOrSimulatedTurn(ui.draftText.trim(), confidence = 1.0)
                },
                onFocus = { focused = it }, voice = voice, listening = listening || speaking,
                busy = busy, level = ui.rmsLevel,
                onVoice = {
                    focus.clearFocus()
                    edit(false)
                    denied = false
                    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                        model.listenOnHome()
                    else permission.launch(Manifest.permission.RECORD_AUDIO)
                },
                onPause = model::pauseHomeVoice, onClose = model::closeVoiceButler,
                expanded = editing, onExpand = ::edit,
                labels = AssistantInputLabels(
                    stringResource(R.string.ragent_home_ask), stringResource(R.string.ragent_home_send),
                    stringResource(R.string.ragent_home_voice), stringResource(R.string.ragent_home_pause),
                    stringResource(R.string.ragent_home_resume), stringResource(R.string.ragent_home_keyboard),
                    stringResource(R.string.pairing_close), stringResource(R.string.ragent_home_expand),
                    stringResource(R.string.ragent_home_shrink),
                ),
                modifier = if (editing) Modifier.weight(1f) else Modifier,
            )
        }
    }
    if (picking && isActivePage) {
        AssistantComputerPicker(targets, device.takeIf { connected }, onEvent, onClose = { picking = false })
    }
    if (isActivePage && model != null) ui.pendingApprovalCard?.let { card ->
        ButlerVisualApprovalDialog(card, ui.approvalConfirmBusy, ui.approvalConfirmError,
            onConfirm = model::confirmPendingApproval, onDismiss = model::dismissVisualApprovalCard)
    }
    }
}

@Composable
private fun AssistantComputerPicker(
    targets: List<RemoteTarget>,
    current: RemoteTarget?,
    onEvent: (WorkbenchEvent) -> Unit,
    onClose: () -> Unit,
) {
    var pending by remember { mutableStateOf<WorkbenchEvent?>(null) }
    fun close() {
        onClose()
        pending?.let(onEvent)
    }
    ConnectionSheet(stringResource(R.string.ml_assistant_device), onClose = ::close) {
        val dismiss = LocalModalBottomSheetDismiss.current ?: ::close
        Column(Modifier.fillMaxWidth()) {
            targets.forEachIndexed { index, target ->
                val active = target.instanceId == current?.instanceId
                MobileList.Item(AgentoWebGlyph.Monitor, target.label.ifBlank { target.instanceId },
                    index = index, count = targets.size + 1, selected = active, chevron = false,
                    onClick = {
                        // A background connection leaves the previous computer's
                        // assistant and provider catalog active. Switch the target.
                        pending = if (active) null else WorkbenchEvent.SelectRemoteTarget(target.instanceId)
                        dismiss()
                    })
            }
            MobileList.Item(AgentoWebGlyph.MonitorPlus, stringResource(R.string.ragent_home_connect),
                index = targets.size, count = targets.size + 1,
                onClick = { pending = WorkbenchEvent.OpenComputerSetup; dismiss() })
        }
        Text(stringResource(R.string.ragent_home_host_note), color = LocalRagentColors.current.secondaryContent,
            style = MaterialTheme.typography.bodySmall)
    }
}

// Older desktop versions included an unmatched Markdown delimiter in
// the generated list of file deliveries. Keep ordinary replies and user text intact.
private val fileDeliveryHeaders = setOf(
    "Recent file deliveries", "最近交付的文件", "最近交付的檔案", "最近の納品ファイル",
    "최근 전달된 파일", "Fichiers récemment livrés", "Archivos entregados recientemente",
)

private fun fileDeliveryDisplayText(response: String): String {
    if ('`' !in response || response.substringBefore('\n').trim() !in fileDeliveryHeaders) return response
    val lines = response.lines()
    return lines.mapIndexed { index, line ->
        if (index in 1 until lines.lastIndex) agentDeliveryDisplayName(line) else line
    }.joinToString("\n")
}

@Composable
private fun AssistantTranscript(ui: ButlerUiState, busy: Boolean) {
    val colors = LocalRagentColors.current
    val list = rememberLazyListState()
    LaunchedEffect(ui.turns.size, busy) {
        val visible = list.layoutInfo.visibleItemsInfo.lastOrNull()?.index
        if (visible == null || visible >= ui.turns.size - 2) list.scrollToItem(ui.turns.lastIndex + if (busy) 1 else 0)
    }
    LazyColumn(Modifier.fillMaxSize(), state = list, verticalArrangement = Arrangement.spacedBy(RagentSpacing.Section),
        contentPadding = PaddingValues(vertical = RagentSpacing.Gutter)) {
        items(ui.turns, key = { it.id }) { turn ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Gutter)) {
                turn.transcript?.takeIf(String::isNotBlank)?.let {
                    Box(Modifier.align(Alignment.End).widthIn(max = RagentSizes.PhoneShell)
                        .background(colors.surfaceHigh, AgentoShapes.SurfaceLargeShape)
                        .padding(horizontal = RagentSpacing.Gutter, vertical = RagentSpacing.Element)) {
                        SelectionContainer { Text(it, color = colors.primaryContent) }
                    }
                }
                turn.responseText?.takeIf(String::isNotBlank)?.let { response ->
                    val display = remember(response) { fileDeliveryDisplayText(response) }
                    SelectionContainer { Text(display, color = colors.primaryContent) }
                }
            }
        }
        if (busy) item { Text(stringResource(R.string.ragent_home_running), color = colors.secondaryContent) }
    }
}
