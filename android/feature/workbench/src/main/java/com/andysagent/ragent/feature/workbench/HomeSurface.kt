package com.andysagent.ragent.feature.workbench

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.zIndex
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import androidx.compose.ui.unit.sp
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
import com.andysagent.ragent.core.agentui.ComposerAttachmentAction
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.domain.OutboundAttachment
import com.andysagent.ragent.core.model.OtherDeviceProject
import com.andysagent.ragent.core.model.Project
import com.andysagent.ragent.core.model.RemoteTarget
import com.andysagent.ragent.core.model.Session
import com.andysagent.ragent.core.model.SessionStatus
import com.andysagent.ragent.core.navigation.AgentoWindowSizeClass
import com.andysagent.ragent.core.network.RagentTransport
import com.andysagent.ragent.core.protocol.AttachmentItemDto
import com.andysagent.ragent.feature.organization.data.AssistantRuntimeIssue
import com.andysagent.ragent.feature.organization.data.RealButlerRepository
import com.andysagent.ragent.feature.organization.data.VoiceTurnDto
import com.andysagent.ragent.feature.organization.data.assistantRuntime
import com.andysagent.ragent.feature.organization.data.assistantTimeline
import com.andysagent.ragent.feature.organization.presentation.AssistantDraftMessage
import com.andysagent.ragent.feature.organization.presentation.ButlerUiState
import com.andysagent.ragent.feature.organization.presentation.ButlerViewModel
import com.andysagent.ragent.feature.organization.presentation.ButlerVoicePhase
import com.andysagent.ragent.feature.organization.presentation.HomeTurn
import com.andysagent.ragent.feature.organization.ui.ButlerVisualApprovalDialog
import com.andysagent.ragent.feature.organization.voice.AndroidSpeechRecognizerAsrAdapter
import com.andysagent.ragent.feature.organization.voice.AndroidTextToSpeechAdapter
import com.andysagent.ragent.feature.organization.voice.resolveButlerDeviceIdentity
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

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
    val upload = assistantAttachments(target, transport)?.upload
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
                    repository = RealButlerRepository(transport, assistantHome = true, upload = upload),
                    asrAdapter = AndroidSpeechRecognizerAsrAdapter(context, showPartials = true),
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
    val empty = ui.turns.isEmpty() && ui.pendingHomeTurn == null && ui.failedHomeTurn == null
    val docked = !empty
    var denied by remember(model) { mutableStateOf(false) }
    val voice = ui.voiceSheetOpen || (docked && denied)
    val noSpeechService = voice && ui.voicePhase == ButlerVoicePhase.ASR_ERROR && remember(context) {
        runCatching { !android.speech.SpeechRecognizer.isRecognitionAvailable(context) }.getOrDefault(true)
    }
    val busy = ui.pendingHomeTurn != null || ui.voicePhase == ButlerVoicePhase.CREATING_SESSION ||
        ui.voicePhase == ButlerVoicePhase.THINKING
    val anchors = remember(model) { AssistantRingAnchors() }
    val listening = ui.voicePhase == ButlerVoicePhase.LISTENING
    val speaking = ui.voicePhase == ButlerVoicePhase.SPEAKING
    var picking by remember { mutableStateOf(false) }
    var editing by remember(model) { mutableStateOf(false) }
    var adding by remember(model, isActivePage) { mutableStateOf(false) }
    var focused by remember(model) { mutableStateOf(false) }
    var requestingMic by remember(model) { mutableStateOf(false) }
    val motion = motionPolicy()
    val bubbleLayer = rememberGraphicsLayer()
    var inputPosition by remember(model) { mutableStateOf<Offset?>(null) }
    var flight by remember(model) { mutableStateOf<AssistantFlight?>(null) }
    val questionDensity = LocalDensity.current
    val edge = LocalHorizonEdgeAuraController.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!requestingMic) return@rememberLauncherForActivityResult
        requestingMic = false
        denied = !granted
        if (granted && isActivePage) model?.listenOnHome()
    }
    fun closeVoice() {
        denied = false
        model?.closeVoiceButler()
    }
    fun openPermissions() {
        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            android.net.Uri.fromParts("package", context.packageName, null)))
    }
    fun choose() {
        focus.clearFocus()
        closeVoice()
        if (targets.isEmpty()) onEvent(WorkbenchEvent.OpenComputerSetup) else picking = true
    }
    fun edit(value: Boolean) {
        if (value) flight = null
        editing = value
        onEditing(value)
    }
    var guide by remember(model, isActivePage, connected, picking) { mutableStateOf(false) }
    var guideIssue by remember(model, isActivePage, connected, picking) { mutableStateOf<AssistantRuntimeIssue?>(null) }
    LaunchedEffect(model, isActivePage, connected, picking, lifecycle) {
        if (!isActivePage || !connected || picking || model == null) return@LaunchedEffect
        model.runtimeSetupRequests.collect {
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                focus.clearFocus()
                edit(false)
                adding = false
                guideIssue = null
                guide = true
            }
        }
    }
    LaunchedEffect(model, isActivePage, connected, picking, lifecycle) {
        if (!isActivePage || !connected || picking || model == null) return@LaunchedEffect
        model.runtimeRecoveryRequests.collect { issue ->
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                focus.clearFocus()
                edit(false)
                adding = false
                guideIssue = issue
                guide = true
            }
        }
    }
    LaunchedEffect(isActivePage, model) {
        if (isActivePage) model?.refreshHome()
        else {
            picking = false
            requestingMic = false
            flight = null
            closeVoice()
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
        if (editing) edit(false) else closeVoice()
    }
    val restricted = LocalRestrictedDemoEnvironment.current
    val firstUse = connected && !restricted && empty && !voice &&
        ui.assistantMode != "builtin" &&
        (ui.needsProvider || ui.assistantMode == "unconfigured" ||
            (ui.assistantMode == null && ui.assistantAvailable == true && ui.voiceSession?.assistantRuntime() == null))
    val providerModel = rememberFirstConnectionModel(
        settingsSource, transport.takeIf { firstUse }, state.activeRemoteTargetId,
    )
    val catalog = providerModel?.state?.collectAsStateWithLifecycle()?.value
    val ready = catalog?.providers?.firstOrNull { provider ->
        provider.ready && provider.enabled && catalog.harnesses.any {
            it.id == provider.agentType && it.installed
        }
    }
    val showSetup = firstUse && ready == null && ui.draftText.isEmpty() && ui.draftAttachments.isEmpty() && (ui.needsProvider ||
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
    AssistantAttachmentHost(state.activeRemoteTargetId, transport, ui.voiceSession?.id) {
    BoxWithConstraints(modifier.fillMaxSize()) {
    val badge = when {
        maxWidth < 360.dp -> 30.dp
        maxWidth >= 600.dp -> 38.dp
        else -> 34.dp
    }
    val deviceLimit = if (docked) ((maxWidth - badge) / 2 - RagentSpacing.Compact)
        .coerceAtLeast(RagentSpacing.TouchTarget) else maxWidth
    val density = LocalDensity.current
    var viewport by remember { mutableStateOf(0.dp) }
    var header by remember { mutableStateOf(RagentSizes.CompactTopBar) }
    Column(
        Modifier.fillMaxSize().background(colors.paper).statusBarsPadding().imePadding()
            .windowInsetsPadding(remainingAppSystemBars().only(WindowInsetsSides.Bottom))
            .padding(bottom = if (ime || editing)
                RagentSpacing.Micro else RagentSizes.BottomNavigationClearance)
            // The transcript fades behind the composer, above the navigation bar.
            .onSizeChanged { viewport = with(density) { it.height.toDp() } },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (!editing) {
            Row(Modifier.fillMaxWidth().heightIn(min = RagentSizes.CompactTopBar).zIndex(1f)
                .onSizeChanged { header = with(density) { it.height.toDp() } }
                .onGloballyPositioned { anchors.header = it.ringCenter() }
                .padding(horizontal = RagentSpacing.Compact),
                horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f, fill = false).widthIn(max = deviceLimit).heightIn(min = RagentSpacing.TouchTarget)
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
        }
        if (!editing || !empty) {
            // Keep the same transcript, reveal positions and reader takeover while
            // editing. Don't measure the list against a zero-height viewport.
            val pane = if (editing) Modifier.layout { _, _ -> layout(0, 0) {} } else Modifier.weight(1f)
            Box(pane.widthIn(max = RagentSizes.DetailMaxWidth).fillMaxWidth()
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
                    FirstConnectionReady(ready, focused || ime || ui.draftText.isNotBlank() || ui.draftAttachments.isNotEmpty(),
                        onSettings = onSettings,
                        onHelp = { model?.setDraftText(it) },
                        ring = { Spacer(Modifier.size(68.dp).onGloballyPositioned(anchors::placeStage)) },
                        onStart = { onEvent(WorkbenchEvent.OpenNewSession()) })
                } else {
                    val fade = motion.duration(RagentMotion.Feedback)
                    androidx.compose.animation.AnimatedVisibility(visible = empty,
                        enter = fadeIn(tween(fade)), exit = fadeOut(tween(fade))) {
                        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                            .padding(bottom = if (ime) RagentSpacing.Compact else RagentSpacing.Screen),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(RagentSpacing.Section)) {
                            val stageSize by animateDpAsState(if (voice) 152.dp else 68.dp,
                                tween(if (motion.preference == MotionPreference.Full) RagentMotion.Navigation else 0),
                                label = "assistant space")
                            Spacer(Modifier.size(stageSize).onGloballyPositioned {
                                // Freeze the departure point while the keyboard and welcome text leave.
                                if (!docked) anchors.placeStage(it)
                            })
                            val title = when {
                                docked && voice -> ""
                                busy && voice -> stringResource(R.string.ragent_home_running)
                                listening -> model?.homeDictation?.collectAsStateWithLifecycle()?.value?.takeIf { it.isNotBlank() }
                                    ?: stringResource(R.string.ragent_home_listen)
                                noSpeechService -> stringResource(R.string.ragent_home_speech_unavailable)
                                voice && (ui.voicePhase == ButlerVoicePhase.INTERRUPTED ||
                                    ui.voicePhase == ButlerVoicePhase.ASR_ERROR) -> stringResource(R.string.ragent_home_resume)
                                voice -> stringResource(R.string.ragent_home_resume)
                                !connected -> stringResource(R.string.ragent_home_connect)
                                else -> stringResource(R.string.ragent_home_title)
                            }
                            Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold,
                                color = colors.primaryContent, textAlign = TextAlign.Center)
                            if (noSpeechService) Text(stringResource(R.string.ragent_home_speech_hint),
                                style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent,
                                textAlign = TextAlign.Center)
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
                                        Text(label, Modifier.clickable(enabled = empty) { model?.setDraftText(label) }
                                            .padding(vertical = RagentSpacing.Element), color = colors.secondaryContent,
                                            style = MaterialTheme.typography.bodyLarge)
                                    }
                                }
                            }
                        }
                    }
                    if (!empty) key(model) {
                        AssistantTranscript(ui, flight, voice, denied, noSpeechService, ::openPermissions, viewport, header,
                            onRetry = { model?.retryFailedHomeTurn() })
                    }
                }
            }
        }
        val runtimeIssue = ui.assistantRuntimeIssue?.takeIf { !voice && !busy && !showSetup }
        val failedChoice = ui.assistantRuntimeFailure?.takeIf { !voice && !busy && ui.voiceError == null && !ui.steeringFailed && runtimeIssue == null }
        val error = when {
            docked && voice -> null
            denied -> stringResource(R.string.voice_error_microphone_permission)
            voice && !noSpeechService -> ui.asrErrorBanner ?: ui.voiceError
            ui.attachmentLimitExceeded -> stringResource(R.string.ragent_home_attachment_limit)
            ui.attachmentUploadFailed -> stringResource(R.string.ragent_home_upload_failed)
            ui.failedSteer != null -> stringResource(R.string.ragent_home_steer_stashed)
            ui.steeringFailed -> stringResource(R.string.ragent_home_steer_failed)
            runtimeIssue != null -> stringResource(localizedAssistantRuntimeIssue(runtimeIssue))
            failedChoice != null -> stringResource(R.string.ml_assistant_save_failed)
            ui.assistantLookupFailed && ui.turns.isNotEmpty() -> stringResource(R.string.ml_assistant_lookup_failed)
            else -> ui.voiceError
        }
        if (error != null) {
            Text(error, Modifier.padding(RagentSpacing.Compact), color = colors.error,
                textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium, maxLines = 3)
            if (denied) AgentoTextAction(stringResource(R.string.settings_title), ::openPermissions)
            if (ui.assistantAvailable == false || (ui.assistantLookupFailed && ui.turns.isNotEmpty())) {
                AgentoTextAction(stringResource(R.string.ragent_home_retry), { model?.refreshHome() })
            } else if (ui.failedSteer != null && !ui.steeringInFlight) {
                Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Gutter)) {
                    AgentoTextAction(stringResource(R.string.ragent_home_retry), { model?.retryFailedSteer() })
                    AgentoTextAction(stringResource(R.string.ragent_home_steer_remove), { model?.dismissFailedSteer() })
                }
            } else if (runtimeIssue != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Gutter)) {
                    if (runtimeIssue.nextAction != "retry_turn") {
                        AgentoTextAction(stringResource(R.string.ragent_home_fix_runtime), {
                            guideIssue = runtimeIssue
                            guide = true
                        })
                    }
                    if (ui.failedHomeTurn != null && (runtimeIssue.retryable || runtimeIssue.nextAction == "retry_turn")) {
                        AgentoTextAction(stringResource(R.string.ragent_home_retry), { model?.retryFailedHomeTurn() })
                    }
                }
            } else if (failedChoice != null) AgentoTextAction(stringResource(R.string.ragent_home_retry),
                { model?.selectAssistantRuntime(failedChoice) })
        } else if (!showSetup && !voice && ui.assistantAvailable == true && ui.assistantMode == "builtin" && ui.turns.isNotEmpty()) {
            Row(Modifier.padding(horizontal = RagentSpacing.Compact, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.ragent_home_builtin_banner), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodySmall)
                AgentoTextAction(stringResource(R.string.ragent_home_upgrade_model), {
                    guideIssue = null
                    guide = true
                })
            }
        }
        if (!showSetup && !voice && ui.assistantAvailable == true && ui.pendingAgentApprovals.isNotEmpty()) {
            Row(Modifier.padding(horizontal = RagentSpacing.Compact, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    ui.pendingAgentApprovals.firstOrNull()?.title?.takeIf { it.isNotBlank() }
                        ?: stringResource(R.string.ragent_home_pending_approval_action),
                    color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        if (!showSetup && model != null && ui.assistantAvailable == true) {
            val steerTarget = ui.pendingHomeTurn?.takeIf { ui.assistantSteerSupported }
            val hasAttachments = ui.draftAttachments.isNotEmpty()
            if (!voice && hasAttachments) {
                val drafts = remember(ui.draftAttachments) { ui.draftAttachments.composerDrafts() }
                AttachmentTray(
                    attachments = drafts,
                    onRemove = { selected ->
                        val index = drafts.indexOfFirst { it.id == selected.id }
                        if (index >= 0 && model.uiState.value.draftAttachments == ui.draftAttachments) {
                            model.setDraftAttachments(ui.draftAttachments.filterIndexed { i, _ -> i != index })
                        }
                    },
                    onOpen = LocalTimelineAttachmentOpen.current,
                    modifier = Modifier.widthIn(max = 760.dp).padding(horizontal = 14.dp),
                )
            }
            AssistantComposer(
                text = ui.draftText, onChange = model::setDraftText,
                hasAttachments = hasAttachments,
                attachmentAction = if (ui.assistantAttachmentsSupported) {
                    { ComposerAttachmentAction(onAddAttachment = { focus.clearFocus(); adding = true }) }
                } else null,
                onInputPosition = { inputPosition = it },
                onSend = {
                    if (steerTarget != null) {
                        model.steerHomeDraft(steerTarget)
                        if (editing) edit(false)
                    } else {
                        val start = inputPosition
                        val submitted = model.submitHomeDraft()
                        if (submitted != null && submitted.key != ui.failedHomeTurn?.key && start != null &&
                            motion.preference == MotionPreference.Full) {
                            val textInset = with(questionDensity) {
                                Offset(QuestionHorizontal.toPx(), questionTopInset(submitted.text).toPx())
                            }
                            flight = AssistantFlight(submitted, start - textInset, bubbleLayer, fromStage = empty && !editing)
                        }
                        focus.clearFocus()
                        edit(false)
                    }
                },
                onFocus = { focused = it }, voice = voice, listening = listening || speaking,
                busy = busy || ui.assistantRuntimeSaving || ui.steeringInFlight || ui.failedSteer != null,
                canSend = !ui.steeringInFlight && ui.failedSteer == null && !ui.assistantRuntimeSaving &&
                    (!hasAttachments || ui.assistantAttachmentsSupported) && (!busy || steerTarget != null),
                voiceFeedback = { HomeVoiceFeedback(model, ui, docked) },
                onVoice = {
                    focus.clearFocus()
                    edit(false)
                    if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        denied = false
                        model.listenOnHome()
                    } else {
                        requestingMic = true
                        permission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                onPause = model::pauseHomeVoice, onClose = ::closeVoice,
                expanded = editing, onExpand = ::edit,
                labels = AssistantInputLabels(
                    stringResource(if (steerTarget != null) R.string.ragent_home_steer_hint else R.string.ragent_home_ask),
                    stringResource(if (steerTarget != null) R.string.ragent_home_steer_send else R.string.ragent_home_send),
                    stringResource(R.string.ragent_home_voice), stringResource(R.string.ragent_home_pause),
                    stringResource(R.string.ragent_home_resume), stringResource(R.string.ragent_home_keyboard),
                    stringResource(R.string.pairing_close), stringResource(R.string.ragent_home_expand),
                    stringResource(R.string.ragent_home_shrink),
                ),
                modifier = if (editing) Modifier.weight(1f) else Modifier,
            )
        }
    }
    if (!editing && !showSetup) {
        HomeAssistantRing(anchors, badge, docked, voice, model, ui.pendingHomeTurn, flight?.fromStage == true)
    }
    flight?.let { active ->
        AssistantFlightLayer(active) { if (flight === active) flight = null }
    }
    if (picking && isActivePage) {
        AssistantComputerPicker(targets, device.takeIf { connected }, onEvent, onClose = { picking = false })
    }
    if (model != null && ui.assistantAttachmentsSupported) {
        AssistantAttachmentActions(model, state.activeRemoteTargetId, adding && ui.pendingApprovalCard == null) {
            adding = false
        }
    }
    if (guide && model != null && ui.pendingApprovalCard == null) {
        AssistantInferenceSettings(model, transport, onEvent, onGuideClosed = { guide = false; guideIssue = null },
            initialIssue = guideIssue)
    }
    if (isActivePage && model != null) ui.pendingApprovalCard?.let { card ->
        ButlerVisualApprovalDialog(card, ui.approvalConfirmBusy, ui.approvalConfirmError,
            onConfirm = model::confirmPendingApproval, onDismiss = model::dismissVisualApprovalCard)
    }
    }
    }
}

// Keep launchers mounted while the external picker is open. A new account or
// computer replaces the assistant model and invalidates the pending selection.
@Composable
private fun AssistantAttachmentActions(
    model: ButlerViewModel, targetId: String?, open: Boolean, onDismiss: () -> Unit,
) {
    val owner = remember(model, targetId) {
        AttachmentDraftOwner(targetId, java.util.UUID.randomUUID().toString(), null)
    }
    fun append(selection: List<ComposerAttachment>) {
        val current = model.uiState.value
        if (!current.assistantAttachmentsSupported) return
        val additions = selection.mapNotNull { attachment ->
            val uri = attachment.localPath ?: return@mapNotNull null
            OutboundAttachment(uri, attachment.name, attachment.mimeType, attachment.sizeBytes)
        }
        if (additions.isNotEmpty()) model.setDraftAttachments(current.draftAttachments + additions)
    }
    val (photos, documents) = rememberComposerPickers(owner) { original, selected ->
        if (original == owner) append(selected)
    }
    val capture = key(owner) {
        rememberConversationCamera(targetId, owner.sessionId) { append(listOf(it)) }
    }
    if (open) ComposerActionSheet(
        onDismiss = onDismiss, onPickImage = photos, onPickDocument = documents, onCapture = capture,
        planMode = false, onTogglePlanMode = {}, onInsertSlashCommand = {}, attachmentsOnly = true,
    )
}

private fun List<OutboundAttachment>.composerDrafts() = mapIndexed { index, file ->
    ComposerAttachment(
        id = "draft-$index-${file.contentUri.hashCode()}", name = file.originalName,
        mimeType = file.mimeType, sizeBytes = file.sizeBytes, assetId = file.assetId,
        localPath = file.contentUri.takeIf(String::isNotBlank),
    )
}

private fun List<AttachmentItemDto>.composerAssets() = mapIndexed { index, file ->
    ComposerAttachment(
        id = file.assetId ?: file.downloadUrl ?: file.url ?: "attachment-$index",
        assetId = file.assetId, name = file.originalName ?: file.filename ?: "attachment",
        mimeType = file.mimeType ?: "application/octet-stream", sizeBytes = file.sizeBytes ?: 0L,
        previewUrl = file.downloadUrl ?: file.url,
    )
}

// Only real interim words belong with the waveform. Status stays with the ring.
@Composable
private fun HomeVoiceFeedback(model: ButlerViewModel, ui: ButlerUiState, docked: Boolean) {
    val colors = LocalRagentColors.current
    val level by model.homeVoiceLevel.collectAsStateWithLifecycle()
    val words = if (docked && ui.voicePhase == ButlerVoicePhase.LISTENING)
        model.homeDictation?.collectAsStateWithLifecycle()?.value?.takeIf { it.isNotBlank() } else null
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        AssistantWave(level, Modifier.weight(1f, fill = false).padding(start = 32.dp).width(92.dp))
        if (words != null) Text(words, Modifier.horizontalScroll(rememberScrollState(), reverseScrolling = true),
            color = colors.primaryContent, maxLines = 1, softWrap = false, style = MaterialTheme.typography.bodySmall)
    }
}

private class AssistantRingAnchors {
    var stage by mutableStateOf<Offset?>(null)
    var header by mutableStateOf<Offset?>(null)
    var visibility by mutableFloatStateOf(1f)

    fun placeStage(slot: LayoutCoordinates) {
        stage = slot.ringCenter()
        // The voice transcript can scroll. Never float over the controls when the slot leaves its viewport.
        visibility = (slot.boundsInRoot().height / slot.size.height.coerceAtLeast(1) * 2f - 1f).coerceIn(0f, 1f)
    }
}

private fun LayoutCoordinates.ringCenter() = positionInRoot() + Offset(size.width / 2f, size.height / 2f)

// Keep a single native ribbon alive as the greeting gives way to the transcript.
// Both anchors use the same root coordinates, unaffected by header text or insets.
@Composable
private fun HomeAssistantRing(
    anchors: AssistantRingAnchors, badge: Dp, docked: Boolean, voice: Boolean, model: ButlerViewModel?,
    pending: HomeTurn?, fromStage: Boolean,
) {
    val fullMotion = motionPolicy().preference == MotionPreference.Full
    val level = if (voice) model?.homeVoiceLevel?.collectAsStateWithLifecycle()?.value ?: 0f else 0f
    val expansion = animateDpAsState(if (voice && docked) 10.dp else 0.dp,
        tween(if (fullMotion) 240 else 0, easing = FastOutSlowInEasing), label = "voice badge")
    val progress = remember(anchors) { Animatable(if (docked) 1f else 0f) }
    var wasVoice by remember(anchors) { mutableStateOf(voice) }
    var origin by remember { mutableStateOf(Offset.Zero) }
    LaunchedEffect(anchors, docked, fullMotion, voice) {
        val end = if (docked) 1f else 0f
        val move = fullMotion && (fromStage || pending != null || voice || wasVoice)
        wasVoice = voice
        if (move && progress.value != end) {
            progress.animateTo(end, tween(360, easing = CubicBezierEasing(.18f, .88f, .24f, 1f)))
        } else progress.snapTo(end)
    }
    val replying = key(pending) { pending?.activity?.collectAsStateWithLifecycle()?.value == null }
    val activity = when {
        !docked || pending == null -> 0f
        replying -> .52f
        else -> 1f
    }
    Box(Modifier.onGloballyPositioned { origin = it.positionInRoot() }) {
        AssistantRing(voice, level, activity = activity, docked = docked, modifier = Modifier.graphicsLayer {
            val top = anchors.header
            val stage = anchors.stage
            if (top == null || (stage == null && !docked)) {
                alpha = 0f
                return@graphicsLayer
            }
            val t = if (!fullMotion || stage == null) (if (docked) 1f else 0f) else progress.value
            alpha = if (docked) 1f else maxOf(t, anchors.visibility)
            val start = stage ?: top
            val center = start + (top - start) * t - origin
            translationX = center.x - size.width / 2 - 12.dp.toPx() * 4f * t * (1f - t)
            translationY = center.y - size.height / 2
            scaleX = 1f + ((badge + expansion.value).toPx() / size.width - 1f) * t
            scaleY = scaleX
        })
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

private const val AssistantPushMillis = 400

private class AssistantLanding(val request: String, val sequence: Long, val oldEnd: Int?)

// Record the real bubble once and draw it above the list's clip during a send.
// Only draw layers read the animation clock. No extra text or semantics node.
private class AssistantFlight(val turn: HomeTurn, val start: Offset, val layer: GraphicsLayer, val fromStage: Boolean) {
    var target by mutableStateOf<Offset?>(null)
    var top by mutableStateOf<Float?>(null)
    var interrupted by mutableStateOf(false)
    var recorded = false
    val progress = Animatable(0f)

    fun position(bubble: Offset): Offset {
        val destination = top?.let { bubble.copy(y = it) } ?: bubble
        return start + (destination - start) * progress.value
    }
}

@Composable
private fun BoxScope.AssistantFlightLayer(flight: AssistantFlight, onDone: () -> Unit) {
    var origin by remember(flight) { mutableStateOf(Offset.Zero) }
    LaunchedEffect(flight, flight.interrupted) {
        if (flight.interrupted) return@LaunchedEffect onDone()
        val duration = if (flight.fromStage) RagentMotion.Navigation else AssistantPushMillis
        if (flight.fromStage) withTimeoutOrNull(duration.toLong()) { snapshotFlow { flight.target }.first { it != null } }
        flight.progress.animateTo(1f,
            tween(duration, delayMillis = if (flight.fromStage) 64 else 0, easing = FastOutSlowInEasing))
        onDone()
    }
    Spacer(Modifier.matchParentSize().onGloballyPositioned { origin = it.positionInRoot() }.drawBehind {
        val bubble = flight.target ?: return@drawBehind
        val position = flight.position(bubble) - origin
        if (!flight.recorded || flight.interrupted) return@drawBehind
        translate(position.x, position.y) { drawLayer(flight.layer) }
    })
}

@Composable
private fun AssistantTranscript(
    ui: ButlerUiState, flight: AssistantFlight?, voice: Boolean, denied: Boolean, noSpeechService: Boolean,
    openPermissions: () -> Unit, viewport: Dp, header: Dp, onRetry: () -> Unit,
) {
    val pending = ui.pendingHomeTurn
    val failed = ui.failedHomeTurn
    val local = pending ?: failed
    val count = ui.turns.size + if (local == null) 0 else 1
    // The server increments the session sequence once per accepted turn. Keep
    // that row through preview, confirmation, retry and the next submission.
    val nextSeq = maxOf(ui.voiceSession?.turnSeq ?: 0L, ui.turns.lastOrNull()?.turnSeq ?: 0L) + 1L
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (count - 1).coerceAtLeast(0))
    val sequence = if (local != null) nextSeq else ui.turns.lastOrNull()?.turnSeq
    var previous by remember(list) { mutableStateOf<AssistantLanding?>(null) }
    val submission = local ?: flight?.turn
    val landing = if (submission == null) previous else remember(list, submission.key) {
        previous?.takeIf { it.request == submission.key } ?: run {
            // Read the last rendered viewport before appending the new item.
            val old = list.layoutInfo.visibleItemsInfo.lastOrNull()?.takeIf { it.index == count - 2 }
            AssistantLanding(submission.key, sequence ?: nextSeq, old?.let { it.offset + it.size })
        }
    }
    if (submission != null) SideEffect { previous = landing }
    val pinned = landing != null && landing.sequence == sequence
    val dragging by list.interactionSource.collectIsDraggedAsState()
    val fullMotion = motionPolicy().preference == MotionPreference.Full
    var follow by remember(list) { mutableStateOf(true) }
    val gesture = remember(list) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y != 0f) follow = false
                return Offset.Zero
            }
        }
    }
    LaunchedEffect(flight, dragging) {
        if (dragging) {
            follow = false
            flight?.interrupted = true
        }
    }
    // Move the previous exchanges and the new bubble on the same curve.
    // A drag releases the anchor until a genuinely new question is sent.
    LaunchedEffect(list, landing) {
        if (pinned) {
            follow = !dragging
            if (follow && count > 1) {
                val layout = snapshotFlow { list.layoutInfo }.first { it.totalItemsCount == count }
                val last = layout.visibleItemsInfo.lastOrNull()
                // The former last row now has its natural height. Its previous
                // bottom is only a fallback if the keyboard obscured that row.
                val distance = when (last?.index) {
                    count - 1 -> last.offset
                    count - 2 -> last.offset + last.size + layout.mainAxisItemSpacing
                    else -> landing.oldEnd?.plus(layout.mainAxisItemSpacing)
                }
                if (follow) when {
                    !fullMotion -> list.scrollToItem(count - 1)
                    distance == null -> list.animateScrollToItem(count - 1)
                    distance > 0 -> list.animateScrollBy(distance.toFloat(),
                        tween(AssistantPushMillis, easing = FastOutSlowInEasing))
                }
            }
        }
        // The top anchor never moves for a short reply. Follow only real
        // overflow, including the final POST tail, until the reader takes over.
        var initial = landing == null
        snapshotFlow {
            val layout = list.layoutInfo
            val last = layout.totalItemsCount - 1
            if (!follow || list.isScrollInProgress || last < 0) null
            else Triple(last, layout.viewportEndOffset - layout.afterContentPadding,
                layout.visibleItemsInfo.lastOrNull()?.takeIf { it.index == last }?.size)
        }.collect { measurement ->
            if (measurement == null) return@collect
            val animate = fullMotion && !initial
            initial = false
            if (!list.canScrollForward) return@collect
            // A gesture can cancel this individual scroll without cancelling
            // the observer for the next submission.
            coroutineScope {
                launch { list.scrollToTimelineTail(measurement.first, animate) { follow } }
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val gutter = RagentSpacing.Gutter
        val dock = (viewport - header - maxHeight).coerceAtLeast(0.dp)
        val top = header + gutter + 20.dp
        val slot = if (pinned) Modifier.heightIn(min = (maxHeight + header - top - gutter).coerceAtLeast(0.dp)) else Modifier
        // LazyColumn can still display the preceding row inside its top
        // padding. Keep its last line just outside the viewport at landing.
        val clearance = (top - RagentSpacing.Section).coerceAtLeast(0.dp)
        val status = assistantStatus(ui, voice, denied, noSpeechService)
        val visibility = remember { MutableTransitionState(false) }
        // Only the first send moves the ribbon through the pill's position.
        visibility.targetState = status != null && flight?.fromStage != true && !dragging
        val backdrop = rememberGraphicsLayer()
        var origin by remember { mutableStateOf(Offset.Zero) }
        val canvas = LocalRagentColors.current.paper
        val maskBackdrop = backdrop.takeIf { android.os.Build.VERSION.SDK_INT >= 31 }
        val capture = if (maskBackdrop != null || visibility.currentState || visibility.targetState) {
            Modifier.onGloballyPositioned { origin = it.positionInRoot() }.drawWithContent {
                backdrop.record {
                    drawRect(canvas)
                    this@drawWithContent.drawContent()
                }
                drawLayer(backdrop)
            }
        } else Modifier
        val topPx = with(LocalDensity.current) { top.toPx() }
        val anchor = if (flight == null) Modifier else Modifier.onGloballyPositioned {
            flight.top = it.positionInRoot().y + topPx
        }
        // Measure the scrolling layer behind both bars. The status pill stays in the original slot.
        Box(Modifier.fillMaxSize().layout { measurable, constraints ->
            val height = constraints.maxHeight + header.roundToPx() + dock.roundToPx()
            val child = measurable.measure(constraints.copy(minHeight = height, maxHeight = height))
            layout(child.width, constraints.maxHeight) { child.place(0, -header.roundToPx()) }
        }) {
            LazyColumn(Modifier.fillMaxSize().nestedScroll(gesture).then(capture).then(anchor), state = list,
                verticalArrangement = Arrangement.spacedBy(RagentSpacing.Section),
                contentPadding = PaddingValues(top = top, bottom = dock + gutter)) {
                items(count, key = { index ->
                    val turn = ui.turns.getOrNull(index)
                    if (turn == null) nextSeq else turn.turnSeq.takeIf { it > 0 } ?: turn.id
                }) { index ->
                    val turn = ui.turns.getOrNull(index)
                    val text = if (turn == null) local?.text else turn.transcript
                    val last = index == count - 1
                    val row = when {
                        last -> slot
                        pinned && index == count - 2 -> Modifier.padding(bottom = clearance)
                        else -> Modifier
                    }
                    AssistantExchange(text?.trim(), turn, row,
                        local.takeIf { last },
                        flight?.takeIf { pinned && last && !it.interrupted && it.turn.text.trim() == text?.trim().orEmpty() },
                        onRetry.takeIf { last && failed != null && ui.failedSteer == null && !ui.steeringInFlight },
                        if (last) ui.optimisticSteers else emptyList(), ui.failedSteer.takeIf { last })
                }
            }
            ChatTopGradientMask(header + gutter, canvas,
                statusBarHeight = (header + gutter - 48.dp).coerceAtLeast(0.dp),
                backdropLayer = maskBackdrop, backdropOrigin = origin.round())
            ChatBottomGradientMask(dock, canvas, Modifier.align(Alignment.BottomCenter),
                composerHeight = dock, fadeExtensionAboveComposer = gutter,
                backdropLayer = maskBackdrop, backdropOrigin = origin.round())
        }
        AssistantStatusPill(status, visibility, backdrop, { origin },
            openPermissions.takeIf { denied }, Modifier.align(Alignment.TopCenter))
    }
}

@Composable
private fun AssistantExchange(
    text: String?,
    turn: VoiceTurnDto?,
    modifier: Modifier = Modifier,
    local: HomeTurn? = null,
    flight: AssistantFlight? = null,
    onRetry: (() -> Unit)? = null,
    optimistic: List<AssistantDraftMessage> = emptyList(),
    failedSteer: AssistantDraftMessage? = null,
) {
    val timeline = local?.preview?.collectAsStateWithLifecycle()?.value
        ?: remember(turn) { turn?.assistantTimeline().orEmpty() }
    // The model can keep writing above a newly sent follow-up. Use the same
    // keyed slot for its local preview and its eventual position on the host.
    val lines = remember(timeline, optimistic, failedSteer) {
        com.andysagent.ragent.core.timeline.TimelineOrderHelper.mergeAssistantRows(
            nativeItems = timeline,
            pendingItems = optimistic + listOfNotNull(failedSteer),
            nativeIdOf = { it.id },
            isNativeUser = { it.role == "user" },
            pendingIdOf = { it.id },
            mapNative = { item ->
                if (item.text.isBlank() && item.attachments.isEmpty()) null
                else AssistantLine(item.id, item.role, item.text, item.attachments.composerAssets())
            },
            mapPending = { draft ->
                AssistantLine(draft.id, "user", draft.text, draft.attachments.composerDrafts())
            },
        )
    }
    val attachments = remember(local, turn?.attachments) {
        local?.attachments?.composerDrafts() ?: turn?.attachments?.composerAssets().orEmpty()
    }
    val hasQuestion = !text.isNullOrBlank() || attachments.isNotEmpty()
    val joinsFirst = hasQuestion && lines.firstOrNull()?.role == "user"
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(if (joinsFirst) 2.dp else RagentSpacing.Gutter)) {
        if (hasQuestion) {
            val bubble = if (flight == null) Modifier else Modifier
                .onGloballyPositioned { coordinates -> flight.target = coordinates.positionInRoot() }
                .drawWithContent {
                    flight.layer.record { this@drawWithContent.drawContent() }
                    flight.recorded = true
                }
            AssistantQuestion(text.orEmpty(), attachments, bubble, joinsNext = joinsFirst)
        }
        val landed = remember { MutableTransitionState(flight == null) }
        // An early follow-up travels directly below the still-moving first
        // question, without crossing it or replaying the entrance on receipt.
        if (flight == null || optimistic.isNotEmpty() || failedSteer != null) landed.targetState = true
        val trail = if (flight == null) Modifier else Modifier.graphicsLayer {
            val bubble = flight.target
            alpha = if (bubble == null) 0f else 1f
            translationY = if (bubble == null) 0f else flight.position(bubble).y - bubble.y
        }
        AnimatedVisibility(visibleState = landed, modifier = trail,
            enter = fadeIn(tween(motionPolicy().duration(RagentMotion.Feedback))),
            exit = fadeOut(tween(RagentMotion.Immediate))) {
            val streamingId = if (local != null && onRetry == null) timeline.lastOrNull()?.id else null
            AssistantReply(lines, joinsFirst, streamingId, onRetry)
        }
    }
}

private val QuestionHorizontal = 12.dp
private val QuestionRadius = 14.dp

// Android's CJK fallback adds extra ascent above the visible glyphs.
private fun questionTopInset(text: String) =
    if (text.any { Character.isIdeographic(it.code) }) 5.dp else 7.dp

@Composable
private fun ColumnScope.AssistantQuestion(
    text: String, attachments: List<ComposerAttachment>, bubble: Modifier = Modifier,
    joinsPrevious: Boolean = false, joinsNext: Boolean = false,
) {
    Column(Modifier.align(Alignment.End).widthIn(max = RagentSizes.PhoneShell).then(bubble),
        horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (attachments.isNotEmpty()) BoxWithConstraints {
            UserAttachmentPreviews(attachments, (maxWidth * .85f).coerceAtMost(520.dp))
        }
        val topInset = remember(text) { questionTopInset(text) }
        if (text.isNotBlank()) Box(Modifier
            .background(Color(0xFF0078FF), RoundedCornerShape(
                topStart = QuestionRadius, topEnd = if (joinsPrevious || attachments.isNotEmpty()) 4.dp else QuestionRadius,
                bottomStart = QuestionRadius, bottomEnd = if (joinsNext) 4.dp else QuestionRadius,
            ))
            .heightIn(min = 34.dp)
            .padding(start = QuestionHorizontal, end = QuestionHorizontal, top = topInset, bottom = 7.dp),
            contentAlignment = Alignment.Center,
        ) {
            SelectionContainer {
                Text(text, color = Color.White, style = MaterialTheme.typography.bodyLarge.copy(
                    fontFamily = FontFamily.SansSerif, fontSize = 16.sp, fontWeight = FontWeight.Normal,
                    letterSpacing = 0.sp, lineHeight = 20.sp,
                    platformStyle = PlatformTextStyle(includeFontPadding = false),
                    lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
                ))
            }
        }
    }
}

private data class AssistantLine(
    val id: String, val role: String, val text: String, val attachments: List<ComposerAttachment>,
)

@Composable
private fun AssistantReply(
    lines: List<AssistantLine>, joinsFirst: Boolean, streamingId: String?, onRetry: (() -> Unit)?,
) {
    if (lines.isEmpty() && onRetry == null) return
    // Preserve the exchange's single scroll anchor. A preview replaces its
    // snapshot in place, retaining reveal state only for the same node id.
    Column(Modifier.fillMaxWidth()) {
        lines.forEachIndexed { index, item ->
            key(item.role, item.id) {
                val joined = item.role == "user" &&
                    (if (index == 0) joinsFirst else lines[index - 1].role == "user")
                if (index > 0) Spacer(Modifier.height(if (joined) 2.dp else RagentSpacing.Gutter))
                when (item.role) {
                    "user" -> AssistantQuestion(item.text, item.attachments, joinsPrevious = joined,
                        joinsNext = lines.getOrNull(index + 1)?.role == "user")
                    "assistant" -> if (item.text.isNotBlank()) SelectionContainer {
                        AssistantReplyText(item.text,
                            streaming = item.id == streamingId)
                    } else Unit
                    else -> Unit
                }
            }
        }
        if (onRetry != null && lines.isNotEmpty()) Spacer(Modifier.height(RagentSpacing.Gutter))
        if (onRetry != null) AgentoTextAction(stringResource(R.string.ragent_home_retry), onRetry)
    }
}
