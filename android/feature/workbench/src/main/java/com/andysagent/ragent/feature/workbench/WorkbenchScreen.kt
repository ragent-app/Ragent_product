package com.andysagent.ragent.feature.workbench

import com.andysagent.ragent.core.designsystem.MobileList
import com.andysagent.ragent.core.designsystem.mobileListEdges

import androidx.compose.material3.ButtonDefaults

import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.activity.compose.PredictiveBackHandler
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterExitState
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.toIntSize
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.statusBars
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.zIndex
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.unit.Velocity
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.first
import com.andysagent.ragent.core.agentui.AgentConnectionStatus
import com.andysagent.ragent.feature.organization.presentation.ButlerViewModel
import com.andysagent.ragent.core.auth.BrokerEnrollmentMaterial
import com.andysagent.ragent.core.auth.BrokerPendingEnrollment
import com.andysagent.ragent.core.auth.BrokerApprovalProtocol
import com.andysagent.ragent.core.agentui.AgentComposer
import com.andysagent.ragent.core.agentui.ComposerSelectedCapability
import com.andysagent.ragent.core.agentui.ComposerSlashSuggestion
import com.andysagent.ragent.core.agentui.clearComposerSlashToken
import com.andysagent.ragent.core.agentui.replaceComposerSlashToken
import com.andysagent.ragent.core.agentui.LocalPreparedMarkdownDocuments
import com.andysagent.ragent.core.agentui.MarkdownBlock
import com.andysagent.ragent.core.agentui.prepareMarkdownDocuments
import com.andysagent.ragent.core.agentui.autoCloseMarkdownSyntax
import com.andysagent.ragent.core.agentui.FloatingTopChrome
import com.andysagent.ragent.core.agentui.AgentOperationKind
import com.andysagent.ragent.core.agentui.AgentOperationStatus
import com.andysagent.ragent.core.agentui.AgentRunStatus
import com.andysagent.ragent.core.agentui.AgentStreamingMessage
import com.andysagent.ragent.core.agentui.AgentStatus
import com.andysagent.ragent.core.agentui.CommandCard
import com.andysagent.ragent.core.agentui.ComposerRuntimeRetryHint
import com.andysagent.ragent.core.agentui.ConnectionStatus
import com.andysagent.ragent.core.network.ActiveCarrier
import com.andysagent.ragent.core.agentui.ErrorCard
import com.andysagent.ragent.core.agentui.FileEditCard
import com.andysagent.ragent.core.agentui.PermissionRequestCard
import com.andysagent.ragent.core.agentui.PermissionRequestUiState
import com.andysagent.ragent.core.agentui.RetryCard
import com.andysagent.ragent.core.agentui.RetryUiState
import com.andysagent.ragent.core.timeline.TimelineOperationKind
import com.andysagent.ragent.core.model.AsyncQuestion
import com.andysagent.ragent.core.protocol.QuestionReplyEnvelopeCodec
import com.andysagent.ragent.core.agentui.FileChangeItem
import com.andysagent.ragent.core.agentui.FileChangeType
import com.andysagent.ragent.core.agentui.FileChangeUiState
import com.andysagent.ragent.core.agentui.FileChangeSummaryCard
import com.andysagent.ragent.core.agentui.ToolActivityGroupCard
import com.andysagent.ragent.core.agentui.TaskStatusKind
import com.andysagent.ragent.core.agentui.TaskStatusUiState
import com.andysagent.ragent.core.agentui.TaskStatusCard
import com.andysagent.ragent.core.agentui.ToolCallCard
import com.andysagent.ragent.core.agentui.ToolCallUiState
import com.andysagent.ragent.core.agentui.UserMessage
import com.andysagent.ragent.core.agentui.UserMessageAttachment
import com.andysagent.ragent.core.agentui.R as AgentUiR
import com.andysagent.ragent.core.designsystem.AgentoAuraPhase
import com.andysagent.ragent.core.designsystem.AgentoActionWidth
import com.andysagent.ragent.core.designsystem.AgentoButton
import com.andysagent.ragent.core.designsystem.StaticHorizonAura
import com.andysagent.ragent.core.designsystem.AgentoMotion
import com.andysagent.ragent.core.designsystem.HorizonEdgeAuraSpec
import com.andysagent.ragent.core.designsystem.LocalHorizonEdgeAuraController
import com.andysagent.ragent.core.designsystem.LocalSystemBottomInsetPx
import com.andysagent.ragent.core.designsystem.RagentCard
import com.andysagent.ragent.core.designsystem.AgentoEmptyState
import com.andysagent.ragent.core.designsystem.AgentoIconButton
import com.andysagent.ragent.core.designsystem.AgentoFloatingIconButton
import com.andysagent.ragent.core.designsystem.RagentountBadge
import com.andysagent.ragent.core.designsystem.AgentoDialog
import com.andysagent.ragent.core.designsystem.AgentoDialogActionLayout
import com.andysagent.ragent.core.designsystem.AgentoDropdownMenu
import com.andysagent.ragent.core.agentui.DraftConversationContext
import com.andysagent.ragent.core.agentui.DraftConversationIntro
import com.andysagent.ragent.core.agentui.DraftConversationTitle
import com.andysagent.ragent.core.agentui.ConversationSetupChip
import com.andysagent.ragent.core.designsystem.AgentoErrorText
import com.andysagent.ragent.core.designsystem.AgentoFrostedGlassBox
import com.andysagent.ragent.core.designsystem.AgentoGlassSurface
import com.andysagent.ragent.core.designsystem.AgentoGlassMaterial
import com.andysagent.ragent.core.designsystem.recordToLayer
import com.andysagent.ragent.core.designsystem.AgentoListItem
import com.andysagent.ragent.core.designsystem.AgentoProgress
import com.andysagent.ragent.core.designsystem.AgentoRowSurface
import com.andysagent.ragent.core.designsystem.AgentoVerticalDivider
import com.andysagent.ragent.core.designsystem.AgentoSearchField
import com.andysagent.ragent.core.designsystem.AgentoSectionHeader
import com.andysagent.ragent.core.designsystem.AgentoSpacing
import com.andysagent.ragent.core.designsystem.AgentoStatus
import com.andysagent.ragent.core.designsystem.AgentoStatusTone
import com.andysagent.ragent.core.designsystem.AgentoSurface
import com.andysagent.ragent.core.designsystem.AgentoTextField
import com.andysagent.ragent.core.designsystem.AgentoTopBar
import com.andysagent.ragent.core.designsystem.AgentoToolbarIconButton
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.RagentTheme
import com.andysagent.ragent.core.designsystem.agentoLargeCardShadow
import com.andysagent.ragent.core.designsystem.RagentTextStyles
import com.andysagent.ragent.core.designsystem.RagentSpacing
import com.andysagent.ragent.core.designsystem.RagentSizes
import com.andysagent.ragent.core.designsystem.LocalRagentExtendedColors
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.LocalAgentoBackdropRevision
import com.andysagent.ragent.core.designsystem.LocalAgentoBackdropMotionResponse
import com.andysagent.ragent.core.designsystem.rememberAgentoBackdropMotionResponse
import com.andysagent.ragent.core.designsystem.agentoReadingEdges
import com.andysagent.ragent.core.designsystem.agentoPressScale
import com.andysagent.ragent.core.designsystem.MotionPreference
import com.andysagent.ragent.core.designsystem.motionPolicy
import com.andysagent.ragent.core.designsystem.AgentoShapes
import com.andysagent.ragent.core.designsystem.AgentoSettingRow
import com.andysagent.ragent.core.designsystem.AgentoSwitch
import com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens
import com.andysagent.ragent.core.navigation.AgentoAdaptiveScaffold
import com.andysagent.ragent.core.navigation.AgentoDestination
import com.andysagent.ragent.core.navigation.AgentoWindowSizeClass
import com.andysagent.ragent.core.domain.AccountsRepository
import com.andysagent.ragent.core.domain.GoogleAccountStatusResult
import com.andysagent.ragent.core.domain.GoogleTokenSubmitResult
import com.andysagent.ragent.core.domain.ProjectFolder
import com.andysagent.ragent.core.model.AppLanguage
import com.andysagent.ragent.core.model.AppTheme
import com.andysagent.ragent.core.model.AttentionUiState
import com.andysagent.ragent.core.model.Project
import com.andysagent.ragent.core.model.RemoteTarget
import com.andysagent.ragent.core.model.RemoteTargetAccessState
import com.andysagent.ragent.core.model.Session
import com.andysagent.ragent.core.model.SessionStatus
import com.andysagent.ragent.core.timeline.TimelineItem
import com.andysagent.ragent.core.timeline.TimelineOperationStatus
import com.andysagent.ragent.feature.workbench.accounts.AccountsEvent
import com.andysagent.ragent.feature.workbench.accounts.AccountsViewModel
import com.andysagent.ragent.feature.workbench.accounts.AccountsViewModelFactory
import com.andysagent.ragent.feature.workbench.accounts.GoogleAccountAvatar
import com.andysagent.ragent.feature.workbench.accounts.GoogleAccountStatus
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.roundToInt

private enum class WorkbenchBackLayer {
    PairingSignIn,
    GoogleSignInSuccess,
    SubscriptionInfo,
    DiffViewer,
    RunSheet,
    AgentPanel,
    ConnectorPanel,
    GoalDialog,
    ComposerActionSheet,
    Chat,
    Agent,
    ProjectSessions,
    File,
    SettingsPage,
}

private enum class ProjectLocationStep {
    Details,
    Picker,
    Drives,
    Folders,
}

internal val UnavailableProjectFolderBrowser = ProjectFolderBrowser(
    loadRoots = { error("Project location browser is unavailable") },
    loadDirectory = { error("Project location browser is unavailable") },
)

enum class GoogleSignInRequest {
    Account,
    PairComputer,
    PairComputerFromWelcome,
    ManageDevices,
}

enum class GoogleSignInSuccessAction {
    ConnectComputer,
    OpenSignedInWelcome,
    EnterApp,
}

@Immutable
data class ResponsibilityNavigationRequest(
    val requestKey: String,
    val targetInstanceId: String,
    val sessionId: String,
    val responsibilityId: String,
    val planId: String? = null,
)

@Composable
fun WorkbenchScreen(
    state: WorkbenchUiState,
    organizationTransport: com.andysagent.ragent.core.network.RagentTransport? = null,
    assistantTransport: com.andysagent.ragent.core.network.RagentTransport? = organizationTransport,
    verifiedOrganizationTargetId: String? = null,
    verifiedOrganizationAccountId: String? = null,
    pendingResponsibilityNavigation: ResponsibilityNavigationRequest? = null,
    onConsumeResponsibilityNavigation: (String) -> Unit = {},
    accountsViewModel: AccountsViewModel? = null,
    webParityViewModel: WebParityViewModel? = null,
    chatWebParityViewModel: WebParityViewModel? = null,
    pairingOnboardingState: PairingOnboardingUiState? = null,
    onPairingOnboardingEvent: (PairingOnboardingEvent) -> Unit = {},
    onScanPairing: () -> Unit = {},
    onScanPairingFromWelcome: () -> Unit = onScanPairing,
    onSetUpComputer: () -> Unit = onScanPairingFromWelcome,
    onLocalRuntime: () -> Unit = {},
    showLocalRuntime: Boolean = false,
    onOpenSubscription: () -> Unit = {},
    subscriptionInfoOpen: Boolean = false,
    onCloseSubscriptionInfo: () -> Unit = {},
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit = {},
    onRequestBrowserSignIn: (GoogleSignInRequest) -> Unit = {},
    onRequestDemoSignIn: () -> Unit = {},
    onRequestPasskeySignIn: (() -> Unit)? = null,
    onRequestRagentRegistration: (() -> Unit)? = null,
    onRequestComputerDiscovery: () -> Unit = {},
    googleSignInSuccess: GoogleSignInRequest? = null,
    onGoogleSignInSuccessAction: (GoogleSignInSuccessAction) -> Unit = {},
    onGoogleSignInSuccessBack: () -> Unit = {},
    startupOnboardingLoading: Boolean = false,
    showWelcomeAtLaunch: Boolean = false,
    showingWelcomeGuide: Boolean = false,
    welcomeSignedIn: Boolean = false,
    welcomeComputerLookup: AccountComputerLookup? = null,
    connectingTargetId: String? = null,
    onSkipWelcome: () -> Unit = {},
    onEvent: (WorkbenchEvent) -> Unit = {},
    attentionState: AttentionUiState? = null,
    onAttentionEvent: (AttentionEvent) -> Unit = {},
    onAttentionOpenSession: (String) -> Unit = {},
    brokerEnrollmentController: BrokerEnrollmentController? = null,
    appUpdateState: AppUpdateUiState = AppUpdateUiState(),
    onCheckAppUpdate: () -> Unit = {},
    onStartAppUpdate: () -> Unit = {},
    onCompleteAppUpdate: () -> Unit = {},
    windowSizeClass: AgentoWindowSizeClass = AgentoWindowSizeClass.Compact,
    modifier: Modifier = Modifier,
) {
    if (startupOnboardingLoading) {
        WelcomeLaunchScreen(modifier = modifier)
        return
    }

    if (googleSignInSuccess == GoogleSignInRequest.Account ||
        googleSignInSuccess == GoogleSignInRequest.PairComputerFromWelcome) {
        LaunchedEffect(googleSignInSuccess) {
            onGoogleSignInSuccessAction(GoogleSignInSuccessAction.EnterApp)
        }
        AccountComputerLookupScreen(AccountComputerLookup.Loading, onRequestComputerDiscovery, modifier)
        return
    }
    if (googleSignInSuccess != null) {
        val successAccount = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
        BackHandler(onBack = onGoogleSignInSuccessBack)
        GoogleSignInSuccessScreen(
            action = when (googleSignInSuccess) {
                GoogleSignInRequest.PairComputer -> GoogleSignInSuccessAction.ConnectComputer
                GoogleSignInRequest.PairComputerFromWelcome -> GoogleSignInSuccessAction.OpenSignedInWelcome
                else -> GoogleSignInSuccessAction.EnterApp
            },
            onAction = onGoogleSignInSuccessAction,
            accountLabel = successAccount?.takeIf { it.hasVerifiedAccountSession }?.accountProfile?.let {
                it.email?.takeIf(String::isNotBlank) ?: it.displayName
            },
            modifier = modifier,
        )
        return
    }

    if (subscriptionInfoOpen) {
        BackHandler { onCloseSubscriptionInfo() }
        SubscriptionInfoScreen(onBack = onCloseSubscriptionInfo)
        return
    }

    val fullScreenOnboarding = pairingOnboardingState?.takeIf {
        it.step == PairingOnboardingStep.Welcome ||
            it.step == PairingOnboardingStep.ConnectionMethods ||
            it.step == PairingOnboardingStep.GoogleRequired
    }
    // The scanner runs outside our window. When it cannot open, keep its
    // recovery sheet anchored to the same Welcome context instead of exposing
    // the empty workbench behind it.
    val scannerErrorReturningToWelcome = pairingOnboardingState?.let {
        it.step == PairingOnboardingStep.Error && it.scannerFailureReturnsToWelcome
    } == true
    val temporaryPairingAtWelcome = pairingOnboardingState?.temporaryPairing == true && showWelcomeAtLaunch
    if (fullScreenOnboarding != null || showWelcomeAtLaunch || scannerErrorReturningToWelcome || temporaryPairingAtWelcome) {
        if (fullScreenOnboarding?.step == PairingOnboardingStep.Welcome &&
            (showingWelcomeGuide || welcomeSignedIn && welcomeComputerLookup == null || fullScreenOnboarding.mode != PairingOnboardingMode.SignIn)
        ) {
            BackHandler { onPairingOnboardingEvent(PairingOnboardingEvent.Dismiss) }
        }
        if (fullScreenOnboarding?.step == PairingOnboardingStep.GoogleRequired ||
            fullScreenOnboarding?.step == PairingOnboardingStep.ConnectionMethods
        ) {
            BackHandler { onPairingOnboardingEvent(PairingOnboardingEvent.BackToWelcome) }
        }
        when (fullScreenOnboarding?.step ?: PairingOnboardingStep.Welcome) {
            // Only the container may record the sign-in backdrop. Recording it again in
            // the child would start a second recording on the same RenderNode.
            PairingOnboardingStep.Welcome -> Box(modifier = modifier.fillMaxSize()) {
                if (welcomeSignedIn && welcomeComputerLookup != null && welcomeComputerLookup != AccountComputerLookup.Empty) {
                    AccountComputerLookupScreen(welcomeComputerLookup, onRequestComputerDiscovery, Modifier)
                } else {
                    WelcomeScreen(onConnectComputer = onSetUpComputer,
                        onScanPairing = onScanPairingFromWelcome,
                        onLogin = { onPairingOnboardingEvent(PairingOnboardingEvent.ContinueFromWelcome) },
                        signedIn = welcomeSignedIn)
                }
                if (showingWelcomeGuide) {
                    MobileList.Action(AgentoWebGlyph.Close, stringResource(R.string.settings_cancel),
                        { onPairingOnboardingEvent(PairingOnboardingEvent.Dismiss) },
                        Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(top = 8.dp, end = 12.dp))
                }
                if (scannerErrorReturningToWelcome || temporaryPairingAtWelcome) {
                    PairingOnboardingDialog(
                        state = pairingOnboardingState!!,
                        onEvent = onPairingOnboardingEvent,
                        onScanPairing = onScanPairing,
                        onScanPairingFromWelcome = onScanPairingFromWelcome,
                        onOpenSubscription = onOpenSubscription,
                    )
                }
            }
            PairingOnboardingStep.ConnectionMethods -> ConnectionMethodsScreen(
                onBack = { onPairingOnboardingEvent(PairingOnboardingEvent.BackToWelcome) },
                onTryDirectConnection = { onPairingOnboardingEvent(PairingOnboardingEvent.StartComputerConnection) },
                onScanTemporary = onScanPairingFromWelcome,
                modifier = modifier,
            )
            PairingOnboardingStep.GoogleRequired -> GoogleSignInGuideScreen(
                onLocalRuntime = onLocalRuntime,
                showLocalRuntime = showLocalRuntime,
                onContinueWithDemo = onRequestDemoSignIn,
                onContinueWithPasskey = onRequestPasskeySignIn,
                onRegisterRagent = onRequestRagentRegistration,
                onContinue = {
                    val request = when (fullScreenOnboarding!!.mode) {
                        PairingOnboardingMode.SignIn -> GoogleSignInRequest.Account
                        PairingOnboardingMode.ConnectComputerFromWelcome -> GoogleSignInRequest.PairComputerFromWelcome
                        PairingOnboardingMode.ConnectComputer -> GoogleSignInRequest.PairComputer
                    }
                    onRequestGoogleSignIn(request)
                },
                onContinueWithBrowser = {
                    val request = when (fullScreenOnboarding!!.mode) {
                        PairingOnboardingMode.SignIn -> GoogleSignInRequest.Account
                        PairingOnboardingMode.ConnectComputerFromWelcome -> GoogleSignInRequest.PairComputerFromWelcome
                        PairingOnboardingMode.ConnectComputer -> GoogleSignInRequest.PairComputer
                    }
                    onRequestBrowserSignIn(request)
                },
                onBack = { onPairingOnboardingEvent(PairingOnboardingEvent.BackToWelcome) },
                modifier = modifier,
            )
            else -> Unit
        }
        return
    }

    val organizationAccount = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
    val organizationOfflineScope = organizationAccount?.takeIf {
        it.hasVerifiedAccountSession && !verifiedOrganizationTargetId.isNullOrBlank() &&
            !verifiedOrganizationAccountId.isNullOrBlank() && it.accountId == verifiedOrganizationAccountId &&
            !it.accountId.isNullOrBlank() && !it.credentialId.isNullOrBlank() && !it.deviceId.isNullOrBlank() &&
            state.sessionId != null
    }?.let { org.json.JSONArray(listOf(it.accountId, it.credentialId, it.deviceId, verifiedOrganizationTargetId, state.sessionId)).toString() }
    val organizationStateHolder = rememberSaveableStateHolder()
    val unverifiedOrganizationOwner = remember(organizationTransport, organizationAccount?.accountId,
        organizationAccount?.credentialId, organizationAccount?.deviceId) { java.util.UUID.randomUUID().toString() }
    val organizationStateIdentity = org.json.JSONArray(listOf(
        organizationOfflineScope ?: unverifiedOrganizationOwner,
        state.chatTargetId ?: state.activeRemoteTargetId, state.sessionId,
    )).toString()
    val organizationStateKey = remember(organizationStateIdentity) {
        java.security.MessageDigest.getInstance("SHA-256").digest(organizationStateIdentity.toByteArray())
            .joinToString("") { "%02x".format(it.toInt() and 255) }
    }
    var organizationOpen by remember(state.sessionId, state.chatTargetId) { mutableStateOf(false) }
    var responsibilitySelection by remember(state.sessionId, state.chatTargetId) { mutableStateOf<String?>(null) }
    var activeResponsibilityNavigation by remember(state.sessionId, state.chatTargetId) { mutableStateOf<ResponsibilityNavigationRequest?>(null) }
    LaunchedEffect(pendingResponsibilityNavigation, state.chatOpen, state.sessionId, state.chatTargetId, state.activeRemoteTargetId) {
        val nav = pendingResponsibilityNavigation ?: return@LaunchedEffect
        val effectiveTarget = state.chatTargetId ?: state.activeRemoteTargetId
        if (state.chatOpen && state.sessionId == nav.sessionId && (effectiveTarget == null || effectiveTarget == nav.targetInstanceId)) {
            responsibilitySelection = nav.responsibilityId
            activeResponsibilityNavigation = nav
            organizationOpen = true
            onConsumeResponsibilityNavigation(nav.requestKey)
        }
    }
    BackHandler(enabled = organizationOpen) { organizationOpen = false }
    val predictiveBackProgress = remember { Animatable(0f) }
    val backProgress = predictiveBackProgress.value
    val parityState = webParityViewModel?.state?.collectAsStateWithLifecycle()?.value ?: WebParityUiState()
    val parityEvent: (WebParityEvent) -> Unit = remember(webParityViewModel) {
        { event -> webParityViewModel?.onEvent(event) }
    }
    val detailParityViewModel = chatWebParityViewModel ?: webParityViewModel
    val detailParityState = detailParityViewModel?.state?.collectAsStateWithLifecycle()?.value ?: WebParityUiState()
    val detailParityEvent: (WebParityEvent) -> Unit = remember(detailParityViewModel) {
        { event -> detailParityViewModel?.onEvent(event) }
    }
    val projectFolderBrowser = remember(webParityViewModel) {
        ProjectFolderBrowser(
            loadRoots = {
                webParityViewModel?.loadProjectFolderRoots()
                    ?: error("Project location browser is unavailable")
            },
            loadDirectory = { path ->
                webParityViewModel?.loadProjectFolderDirectory(path)
                    ?: error("Project location browser is unavailable")
            },
        )
    }
    val onEventState = rememberUpdatedState(onEvent)
    val choiceBackHandoff = remember { ComposerChoiceBackHandoff() }
    SideEffect { choiceBackHandoff.observe(state.chatOpen && state.runtimePickerOpen,
        state.chatOpen && state.effortPickerOpen) }
    val stableOnEvent: (WorkbenchEvent) -> Unit = remember {
        { event ->
            // Claim Back in the input callback, before the next composition or
            // native window focus can acknowledge this opening request.
            choiceBackHandoff.dispatch(event)
            onEventState.value(event)
        }
    }

    // Screen-side interactive states for composer, attachments, queue, steer, decision, run sheet, agent & connector panels
    var composerActionSheetOpen by remember(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    var agentPanelOpen by remember(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    var connectorPanelOpen by remember(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    // The system picker can outlive a ChatSurface during a session transition.
    // Keep its registry and drafts in the retained workbench, keyed by owner.
    val attachmentDrafts = rememberSaveable(saver = AttachmentDraftStore.Saver) { AttachmentDraftStore() }
    // A project change on the same draft should keep the original attachment
    // owner, including a document picker returning after rotation.
    val initialDraftProject by rememberSaveable(state.chatTargetId, state.sessionId, state.chatOpen) {
        mutableStateOf(state.draftProjectId.takeIf { state.sessionId == null })
    }
    val attachmentOwner = AttachmentDraftOwner(state.chatTargetId, state.sessionId, initialDraftProject)
    val attachments = attachmentDrafts[attachmentOwner]
    val (pickPhoto, pickDocument) = rememberComposerPickers(attachmentOwner, attachmentDrafts::append)
    var editingTurnId by remember(state.chatTargetId, state.sessionId) { mutableStateOf<String?>(null) }
    var editingTurnText by remember(state.chatTargetId, state.sessionId) { mutableStateOf<String?>(null) }
    val queuedMessages = state.queuedMessages
    var activeDecision by remember(state.chatTargetId, state.sessionId) { mutableStateOf<DecisionQuestionUiState?>(null) }
    var runSheetOpen by remember(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    var selectedDiffFile by remember(state.chatTargetId, state.sessionId) { mutableStateOf<FileDiffDetail?>(null) }

    LaunchedEffect(state.chatTargetId, state.sessionId, state.activeDecision) {
        activeDecision = state.activeDecision
    }

    // Streaming changes belong to ChatSurface. Keep the retained navigation
    // layer equal while tokens arrive so L1/L2 and settings can be skipped.
    val navigationState by rememberUpdatedState(state.navigationProjection())

    // Keep the computer's assistant and unsent settings across pane changes.
    // Only ownership or the primary connection should replace this model.
    val assistantAccount = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
    val homeModel = androidx.compose.runtime.key(assistantAccount?.accountId, assistantAccount?.credentialId, assistantAccount?.deviceId) {
        rememberHomeModel(assistantTransport.takeIf { state.connection == AgentConnectionStatus.Connected },
            state.activeRemoteTargetId)
    }

    LaunchedEffect(parityState.pendingOpenSessionId) {
        parityState.pendingOpenSessionId?.let { sessionId ->
            onEvent(WorkbenchEvent.SelectSession(sessionId))
            webParityViewModel?.consumePendingOpenSession()
        }
    }

    LaunchedEffect(detailParityViewModel, state.chatTargetId, state.sessionId) {
        detailParityViewModel?.setOpenSessionId(state.sessionId)
    }

    LaunchedEffect(detailParityViewModel, state.chatTargetId, state.sessionId, state.runtimeTool, state.runtimeModel, state.selectedEffort) {
        detailParityViewModel?.setTriggerRuntime(
            tool = state.runtimeTool,
            model = state.runtimeModel,
            effort = state.selectedEffort.orEmpty(),
        )
    }

    val screenWidthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.dp
    // Keep in-progress edits alive when the layout crosses the dual-pane threshold.
    val chatEdits = remember(state.chatOpen, state.chatTargetId, state.sessionId) { ChatEdits() }
    val minDetailWidth = 320.dp
    val isDualPane = windowSizeClass == AgentoWindowSizeClass.Expanded && (screenWidthDp - RagentSizes.PhoneShell >= minDetailWidth)

    val backLayer = when {
        subscriptionInfoOpen -> WorkbenchBackLayer.SubscriptionInfo
        selectedDiffFile != null -> WorkbenchBackLayer.DiffViewer
        runSheetOpen -> WorkbenchBackLayer.RunSheet
        agentPanelOpen -> WorkbenchBackLayer.AgentPanel
        connectorPanelOpen -> WorkbenchBackLayer.ConnectorPanel
        state.goalDialogOpen -> WorkbenchBackLayer.GoalDialog
        composerActionSheetOpen -> WorkbenchBackLayer.ComposerActionSheet
        isDualPane && parityState.selectedFile != null -> WorkbenchBackLayer.File
        isDualPane && state.agentOpen -> WorkbenchBackLayer.Agent
        isDualPane && state.destination == AgentoDestination.Sessions && state.projectSessionsOpen -> WorkbenchBackLayer.ProjectSessions
        isDualPane && state.destination == AgentoDestination.Settings && state.settingsPage != SettingsPage.Overview -> WorkbenchBackLayer.SettingsPage
        state.chatOpen -> WorkbenchBackLayer.Chat
        parityState.selectedFile != null -> WorkbenchBackLayer.File
        state.agentOpen -> WorkbenchBackLayer.Agent
        state.destination == AgentoDestination.Sessions && state.projectSessionsOpen -> WorkbenchBackLayer.ProjectSessions
        state.destination == AgentoDestination.Settings && state.settingsPage != SettingsPage.Overview -> WorkbenchBackLayer.SettingsPage
        else -> null
    }

    val currentColors = LocalRagentColors.current
    val isDarkCanvas = currentColors.canvas.red < 0.5f
    val attentionBackdrop = rememberGraphicsLayer()
    var attentionRetained by remember { mutableStateOf(false) }
    val showAttention = attentionState?.takeIf { attention ->
        val active = attention.activeItem ?: return@takeIf false
        !(state.chatOpen && state.sessionId == active.sessionId &&
            (state.chatTargetId == null || state.chatTargetId == state.activeRemoteTargetId))
    }
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(
                brush = if (isDarkCanvas) {
                    com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens.AtmosphericCanvasDark
                } else {
                    com.andysagent.ragent.core.designsystem.theme.AgentoFrostedTokens.AtmosphericCanvasLight
                },
            ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .drawWithContent {
                    if (showAttention != null || attentionRetained) {
                        recordToLayer(attentionBackdrop)
                    } else {
                        this@drawWithContent.drawContent()
                    }
                },
        ) {
            if (isDualPane) {
            val phoneState = if (!navigationState.chatOpen) {
                navigationState.copy(
                    agentOpen = false,
                    sessionSearchQuery = if (navigationState.projectSessionsOpen) navigationState.projectParentQuery else navigationState.sessionSearchQuery,
                    projectSessionsOpen = false,
                    browsingProjectId = null,
                )
            } else {
                navigationState.copy(
                    agentOpen = false,
                    // Session IDs can coincide across computers; never mark a
                    // foreground row selected for a detail owned by another PC.
                    sessionId = navigationState.sessionId.takeIf {
                        state.chatTargetId == null || state.chatTargetId == state.activeRemoteTargetId
                    },
                )
            }
            Row(Modifier.fillMaxSize()) {
                PrimaryNavigationSurface(
                    state = phoneState,
                    assistantTransport = assistantTransport,
                    homeModel = homeModel,
                    assistantSettingsSource = webParityViewModel,
                    accountsViewModel = accountsViewModel,
                    brokerEnrollmentController = brokerEnrollmentController,
                    appUpdateState = appUpdateState,
                    onCheckAppUpdate = onCheckAppUpdate,
                    onStartAppUpdate = onStartAppUpdate,
                    onCompleteAppUpdate = onCompleteAppUpdate,
                    onRequestGoogleSignIn = onRequestGoogleSignIn,
                    onRequestComputerDiscovery = onRequestComputerDiscovery,
                    connectingTargetId = connectingTargetId,
                    parityState = parityState,
                    onParityEvent = parityEvent,
                    onEvent = { event ->
                        stableOnEvent(if (!navigationState.chatOpen && event is WorkbenchEvent.SessionSearchChanged)
                            event.copy(catalog = true) else event)
                    },
                    folderBrowser = projectFolderBrowser,
                    windowSizeClass = AgentoWindowSizeClass.Compact,
                    backProgress = 0f,
                    modifier = Modifier.width(RagentSizes.PhoneShell).fillMaxHeight(),
                )
                AgentoVerticalDivider(Modifier.padding(vertical = RagentSpacing.Gutter))
                TabletDetailSurface(
                    chatEdits = chatEdits,
                    navigationState = navigationState,
                    chatState = state.copy(
                        connection = state.chatConnection ?: state.connection,
                        draftTargetMatches = state.chatTargetId == null || state.chatTargetId == state.activeRemoteTargetId,
                        activeRemoteTargetId = state.chatTargetId ?: state.activeRemoteTargetId,
                        activeCarrier = state.activeCarrier.takeIf {
                            state.chatTargetId == null || state.chatTargetId == state.activeRemoteTargetId
                        } ?: com.andysagent.ragent.core.network.ActiveCarrier.None,
                        selectedProjectId = state.selectedProjectId.takeIf { state.chatTargetId == state.activeRemoteTargetId },
                        projects = state.projects.takeIf { state.chatTargetId == state.activeRemoteTargetId }.orEmpty(),
                        sessions = state.sessions.takeIf { state.chatTargetId == state.activeRemoteTargetId }.orEmpty(),
                        projectName = state.projectName.takeIf { state.chatTargetId == state.activeRemoteTargetId }.orEmpty(),
                    ),
                    parityState = parityState,
                    onParityEvent = parityEvent,
                    chatParityState = detailParityState,
                    onChatParityEvent = detailParityEvent,
                    onEvent = stableOnEvent,
                    onOpenOrganization = if (state.chatOpen && state.sessionId != null && organizationTransport != null) ({ organizationOpen = true }) else null,
                    organizationTransport = organizationTransport,
                    organizationOfflineScope = organizationOfflineScope,
                    organizationStateHolder = organizationStateHolder,
                    organizationStateKey = organizationStateKey,
                    modifier = Modifier.weight(1f).fillMaxHeight(),
                    backProgress = backProgress,
                    composerActionSheetOpen = composerActionSheetOpen,
                    onSetComposerActionSheetOpen = { composerActionSheetOpen = it },
                    agentPanelOpen = agentPanelOpen,
                    onSetAgentPanelOpen = { agentPanelOpen = it },
                    connectorPanelOpen = connectorPanelOpen,
                    onSetConnectorPanelOpen = { connectorPanelOpen = it },
                    attachments = attachments,
                    onSetAttachments = { attachmentDrafts[attachmentOwner] = it },
                    onPickPhoto = pickPhoto,
                    onPickDocument = pickDocument,
                    editingTurnId = editingTurnId,
                    editingTurnText = editingTurnText,
                    onSetEditingTurn = { id, text -> editingTurnId = id; editingTurnText = text },
                    queuedMessages = queuedMessages,
                    activeDecision = activeDecision,
                    onSetActiveDecision = { activeDecision = it },
                    runSheetOpen = runSheetOpen,
                    onSetRunSheetOpen = { runSheetOpen = it },
                    selectedDiffFile = selectedDiffFile,
                    onSetSelectedDiffFile = { file ->
                        selectedDiffFile = file
                        if (file == null) detailParityEvent(WebParityEvent.CloseFile)
                        else detailParityEvent(WebParityEvent.OpenFile(file.path, state.sessionId))
                    },
                    planMode = state.planMode,
                    onSetPlanMode = { onEvent(WorkbenchEvent.TogglePlanMode(it)) },
                )
            }
            } else {
            WorkbenchBackStackTransition(
                isOpen = state.chatOpen,
                backProgress = backProgress,
                modifier = Modifier.fillMaxSize(),
                parentContent = {
                    PrimaryNavigationSurface(
                        assistantTransport = assistantTransport,
                        homeModel = homeModel,
                        assistantSettingsSource = webParityViewModel,
                        state = navigationState.copy(chatOpen = false, projectDialogOpen = !state.chatOpen && state.projectDialogOpen),
                        accountsViewModel = accountsViewModel,
                        brokerEnrollmentController = brokerEnrollmentController,
                        appUpdateState = appUpdateState,
                        onCheckAppUpdate = onCheckAppUpdate,
                        onStartAppUpdate = onStartAppUpdate,
                        onCompleteAppUpdate = onCompleteAppUpdate,
                        onRequestGoogleSignIn = onRequestGoogleSignIn,
                        onRequestComputerDiscovery = onRequestComputerDiscovery,
                        connectingTargetId = connectingTargetId,
                        parityState = parityState,
                        onParityEvent = parityEvent,
                        onEvent = stableOnEvent,
                        folderBrowser = projectFolderBrowser,
                        windowSizeClass = windowSizeClass,
                        backProgress = if (state.chatOpen) 0f else backProgress,
                        modifier = Modifier.fillMaxSize(),
                    )
                },
                childContent = {
                    organizationStateHolder.SaveableStateProvider(organizationStateKey) {
                    ChatSurface(
                        chatEdits = chatEdits,
                        state = state,
                        parityState = detailParityState,
                        onParityEvent = detailParityEvent,
                        onEvent = stableOnEvent,
                        onOpenOrganization = if (state.chatOpen && state.sessionId != null && organizationTransport != null) ({ organizationOpen = true }) else null,
                        organizationTransport = organizationTransport,
                        organizationOfflineScope = organizationOfflineScope,
                        modifier = Modifier.fillMaxSize(),
                        composerActionSheetOpen = composerActionSheetOpen,
                        onSetComposerActionSheetOpen = { composerActionSheetOpen = it },
                        agentPanelOpen = agentPanelOpen,
                        onSetAgentPanelOpen = { agentPanelOpen = it },
                        connectorPanelOpen = connectorPanelOpen,
                        onSetConnectorPanelOpen = { connectorPanelOpen = it },
                        attachments = attachments,
                        onSetAttachments = { attachmentDrafts[attachmentOwner] = it },
                        onPickPhoto = pickPhoto,
                        onPickDocument = pickDocument,
                        editingTurnId = editingTurnId,
                        editingTurnText = editingTurnText,
                        onSetEditingTurn = { id, text -> editingTurnId = id; editingTurnText = text },
                        queuedMessages = queuedMessages,
                        activeDecision = activeDecision,
                        onSetActiveDecision = { activeDecision = it },
                        runSheetOpen = runSheetOpen,
                        onSetRunSheetOpen = { runSheetOpen = it },
                        selectedDiffFile = selectedDiffFile,
                        onSetSelectedDiffFile = { file ->
                        selectedDiffFile = file
                        if (file == null) detailParityEvent(WebParityEvent.CloseFile)
                        else detailParityEvent(WebParityEvent.OpenFile(file.path, state.sessionId))
                    },
                        planMode = state.planMode,
                        onSetPlanMode = { onEvent(WorkbenchEvent.TogglePlanMode(it)) },
                    )
                    }
                },
            )
            }
        }
        if (state.chatOpen && state.projectDialogOpen && !isDualPane) {
            ProjectDialog(state, stableOnEvent, projectFolderBrowser)
        }
        if (state.chatOpen && state.sessionId != null && organizationTransport != null) {
            if (organizationOpen) {
                val offlineAccount = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
                val offlineTarget = verifiedOrganizationTargetId
                val offlineScope = offlineAccount?.takeIf {
                    it.hasVerifiedAccountSession &&
                        !offlineTarget.isNullOrBlank() && !verifiedOrganizationAccountId.isNullOrBlank() && it.accountId == verifiedOrganizationAccountId &&
                        !it.accountId.isNullOrBlank() && !it.credentialId.isNullOrBlank() && !it.deviceId.isNullOrBlank()
                }?.let { org.json.JSONArray(listOf(it.accountId, it.credentialId, it.deviceId, offlineTarget, state.sessionId)).toString() }
                com.andysagent.ragent.feature.organization.ui.ConnectedOrganizationScreen(
                    offlineScope = offlineScope,
                    transport = organizationTransport,
                    sessionId = state.sessionId,
                    targetId = verifiedOrganizationTargetId ?: (state.chatTargetId ?: state.activeRemoteTargetId),
                    responsibilityDraft = state.composerText,
                    selectedResponsibilityId = responsibilitySelection,
                    onResponsibilitySelected = { responsibilitySelection = it },
                    responsibilityNavigationKey = activeResponsibilityNavigation?.requestKey,
                    selectedPlanId = activeResponsibilityNavigation?.planId,
                    onOpenSourceSession = { sourceSession ->
                        organizationOpen = false
                        onEvent(WorkbenchEvent.SelectSession(sourceSession))
                    },
                    onBack = { organizationOpen = false },
                )
            }
        }
        val effectiveChatConnection = if (state.chatOpen) (state.chatConnection ?: state.connection) else state.connection
        val effectiveChatTargetId = if (state.chatOpen) (state.chatTargetId ?: state.activeRemoteTargetId) else state.activeRemoteTargetId
        val listActionError = state.listActionError?.takeIf { it.isNotBlank() }
        val displayedError = resolveDisplayedWorkbenchError(
            error = state.error,
            listActionError = listActionError,
            chatOpen = state.chatOpen,
            chatConnection = effectiveChatConnection,
            activeRemoteTargetId = effectiveChatTargetId,
        )
        displayedError?.let { error ->
            val missingRemoteTarget = isMissingRemoteTarget(error)
            val isListActionTransportError = listActionError != null && isTransportConnectionFailure(error)
            val isChatTransportError = listActionError == null &&
                effectiveChatConnection != AgentConnectionStatus.Connected &&
                isTransportConnectionFailure(error)
            val failedSend = state.chatOpen && listActionError == null &&
                state.pendingTurn?.state == PendingTurnState.Failed &&
                error.startsWith("Message could not be sent:")
            RetryCard(
                state = if (failedSend && effectiveChatConnection == AgentConnectionStatus.Connected) {
                    RetryUiState(
                        title = stringResource(R.string.timeline_send_failed),
                        detail = state.pendingTurn?.error?.takeIf { it.isNotBlank() }
                            ?: stringResource(R.string.ct_retry_send),
                        retryLabel = stringResource(R.string.timeline_retry),
                    )
                } else if (isListActionTransportError) {
                    RetryUiState(
                        title = stringResource(R.string.workbench_connection_unavailable_title),
                        detail = error,
                        retryLabel = stringResource(R.string.workbench_reconnect),
                    )
                } else {
                    retryPresentation(error, isTransportFailure = isChatTransportError)
                },
                onRetry = {
                    if (missingRemoteTarget) {
                        // This path is navigation, not a failed task retry.
                        // Clear the chat-owned error before switching layers so
                        // the global overlay cannot cover the device screen.
                        onEvent(WorkbenchEvent.DismissError)
                        onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ComputerManagement))
                    } else if (failedSend && effectiveChatConnection == AgentConnectionStatus.Connected) {
                        // Retry the retained request id. Refreshing the catalog alone never delivers it.
                        onEvent(WorkbenchEvent.RetryPendingTurn)
                    } else {
                        onEvent(WorkbenchEvent.Retry)
                    }
                },
                onDismiss = { onEvent(WorkbenchEvent.DismissError) },
                compact = missingRemoteTarget,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = if (state.chatOpen) 60.dp else 0.dp)
                    .widthIn(max = 520.dp)
                    .padding(RagentSpacing.Gutter)
                    .zIndex(10f),
            )
        }
        // Keep the same host mounted after business dismissal so its exit can
        // paint. The callback also keeps its raw backdrop live during travel.
            AttentionSurface(
                state = showAttention ?: AttentionUiState(),
                onEvent = onAttentionEvent,
                onOpenSession = onAttentionOpenSession,
                backdropLayer = attentionBackdrop,
                onRetainedPresenceChanged = { attentionRetained = it },
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = if (state.chatOpen) 56.dp else 0.dp)
                    .zIndex(30f),
            )
    }

    // Predictive back handler
    PredictiveBackHandler(enabled = backLayer != null && !organizationOpen && showAttention == null) { progress ->
        var committed = false
        try {
            val choiceDismissal = choiceBackHandoff.dismissal
            if (choiceDismissal != null) {
                // No page displacement while a pending choice owns the gesture.
                progress.collect { }
                committed = true
                stableOnEvent(choiceDismissal)
                return@PredictiveBackHandler
            }
            var observedProgress = 0f
            progress.collect { event ->
                observedProgress = maxOf(observedProgress, event.progress)
                predictiveBackProgress.snapTo(event.progress)
            }
            committed = true
            if (observedProgress > 0.001f) {
                predictiveBackProgress.animateTo(1f, animationSpec = AgentoMotion.AppleSpring)
            } else {
                predictiveBackProgress.snapTo(0f)
            }
            when (backLayer) {
                WorkbenchBackLayer.SubscriptionInfo -> onCloseSubscriptionInfo()
                WorkbenchBackLayer.GoogleSignInSuccess -> onGoogleSignInSuccessBack()
                WorkbenchBackLayer.PairingSignIn -> onPairingOnboardingEvent(PairingOnboardingEvent.BackToWelcome)
                WorkbenchBackLayer.DiffViewer -> { selectedDiffFile = null; detailParityEvent(WebParityEvent.CloseFile) }
                WorkbenchBackLayer.RunSheet -> runSheetOpen = false
                WorkbenchBackLayer.AgentPanel -> agentPanelOpen = false
                WorkbenchBackLayer.ConnectorPanel -> connectorPanelOpen = false
                WorkbenchBackLayer.GoalDialog -> onEvent(WorkbenchEvent.CloseGoalDialog)
                WorkbenchBackLayer.ComposerActionSheet -> composerActionSheetOpen = false
                WorkbenchBackLayer.Chat -> onEvent(WorkbenchEvent.CloseChat)
                WorkbenchBackLayer.Agent -> onEvent(WorkbenchEvent.CloseAgents)
                WorkbenchBackLayer.ProjectSessions -> onEvent(WorkbenchEvent.CloseProjectSessions)
                WorkbenchBackLayer.File -> parityEvent(WebParityEvent.CloseFile)
                WorkbenchBackLayer.SettingsPage -> if (state.settingsPage == SettingsPage.Files && parityState.fileDirectory.isNotBlank()) {
                    parityEvent(WebParityEvent.ParentDirectory)
                } else onEvent(WorkbenchEvent.CloseSettingsPage)
                null -> Unit
            }
        } finally {
            if (!committed) {
                predictiveBackProgress.animateTo(0f, animationSpec = AgentoMotion.AppleSpring)
            } else {
                predictiveBackProgress.snapTo(0f)
            }
        }
    }

    // A goal editor opened from an attention notification must consume Back
    // before the previously active tab receives a navigation event.
    BackHandler(enabled = state.chatOpen && backLayer == WorkbenchBackLayer.GoalDialog &&
        showAttention == null && !organizationOpen && !composerActionSheetOpen) {
        stableOnEvent(WorkbenchEvent.CloseGoalDialog)
    }

    // The native choice window does not own Back until it is attached and
    // focused. During that handoff, Back still belongs to the choice, not chat
    // navigation. Keep this later than the page's predictive handler.
    BackHandler(enabled = showAttention == null && state.chatOpen &&
        (state.runtimePickerOpen || state.effortPickerOpen)) {
        stableOnEvent(if (state.runtimePickerOpen) WorkbenchEvent.CloseRuntimePicker
            else WorkbenchEvent.CloseEffortPicker)
    }

    if (subscriptionInfoOpen) {
        SubscriptionInfoScreen(onBack = onCloseSubscriptionInfo)
    } else {
        pairingOnboardingState?.let { onboardingState ->
            when (onboardingState.step) {
                PairingOnboardingStep.Welcome,
                PairingOnboardingStep.ConnectionMethods,
                PairingOnboardingStep.GoogleRequired -> Unit
                else -> PairingOnboardingDialog(
                    state = onboardingState,
                    onEvent = onPairingOnboardingEvent,
                    onScanPairing = onScanPairing,
                    onScanPairingFromWelcome = onScanPairingFromWelcome,
                    onOpenSubscription = onOpenSubscription,
                )
            }
        }
    }
}

/**
 * Transport implementation names are useful in diagnostics, but they do not
 * help a person decide what to do in a conversation. Keep the recovery
 * affordance in chat and reserve protocol details for device diagnostics.
 */
internal fun isTransportConnectionFailure(error: String): Boolean {
    val normalized = error.lowercase()
    return listOf(
        "verified turn/p2p carrier",
        "carrier is available",
        "carrier_unavailable",
        "webrtc carrier",
        "webrtc connection",
    ).any(normalized::contains)
}

internal fun shouldShowChatConnectionBanner(
    connection: AgentConnectionStatus,
    activeRemoteTargetId: String?,
): Boolean = connection != AgentConnectionStatus.Connected && activeRemoteTargetId != null

internal fun shouldShowChatStaleHistoryBar(
    hasTurns: Boolean,
    visibleHistoryStale: Boolean,
    showConnectionBanner: Boolean,
    connection: AgentConnectionStatus,
): Boolean = hasTurns && visibleHistoryStale && !showConnectionBanner && connection == AgentConnectionStatus.Connected

internal fun shouldShowChatConnectionPill(
    connection: AgentConnectionStatus,
    activeRemoteTargetId: String?,
): Boolean {
    if (shouldShowChatConnectionBanner(connection, activeRemoteTargetId)) return false
    return when (connection) {
        AgentConnectionStatus.Connected -> false
        AgentConnectionStatus.Connecting,
        AgentConnectionStatus.Reconnecting,
        AgentConnectionStatus.AuthenticationRequired,
        AgentConnectionStatus.Error,
        -> true
        AgentConnectionStatus.Disconnected -> activeRemoteTargetId != null
    }
}

internal fun resolveDisplayedWorkbenchError(
    error: String?,
    listActionError: String?,
    chatOpen: Boolean,
    chatConnection: AgentConnectionStatus,
    activeRemoteTargetId: String?,
): String? {
    val normalizedListError = listActionError?.takeIf { it.isNotBlank() }
    if (normalizedListError != null) return normalizedListError
    val normalizedError = error?.takeIf { it.isNotBlank() } ?: return null
    val bannerVisible = chatOpen && shouldShowChatConnectionBanner(chatConnection, activeRemoteTargetId)
    return if (chatConnection != AgentConnectionStatus.Connected && bannerVisible) null else normalizedError
}

internal fun hasVisibleChatErrorSurface(
    error: String?,
    listActionError: String?,
    chatOpen: Boolean,
    chatConnection: AgentConnectionStatus,
    activeRemoteTargetId: String?,
): Boolean {
    val displayed = resolveDisplayedWorkbenchError(
        error = error,
        listActionError = listActionError,
        chatOpen = chatOpen,
        chatConnection = chatConnection,
        activeRemoteTargetId = activeRemoteTargetId,
    )
    val normalizedError = error?.takeIf { it.isNotBlank() }
    val bannerVisible = chatOpen && shouldShowChatConnectionBanner(chatConnection, activeRemoteTargetId)
    return displayed != null || (normalizedError != null && bannerVisible)
}

internal fun shouldShowRuntimeRetryHint(
    connection: AgentConnectionStatus,
    runtimeResolving: Boolean,
    runtimeModelsError: String?,
    runtimeModel: String?,
    hasPendingApproval: Boolean,
    approvalResolving: Boolean,
    hasBlockingDecision: Boolean,
    runtimePickerOpen: Boolean,
    effortPickerOpen: Boolean,
    composerFullscreenActive: Boolean,
): Boolean = connection == AgentConnectionStatus.Connected &&
    !runtimeResolving &&
    (runtimeModelsError != null || runtimeModel == null) &&
    !hasPendingApproval &&
    !approvalResolving &&
    !hasBlockingDecision &&
    !runtimePickerOpen &&
    !effortPickerOpen &&
    !composerFullscreenActive

/** A target-selection failure is recoverable setup work, not a retryable run failure. */
private fun isMissingRemoteTarget(error: String): Boolean =
    error.contains("no remote computer target", ignoreCase = true)

@Composable
private fun retryPresentation(error: String, isTransportFailure: Boolean): RetryUiState =
    when {
        isMissingRemoteTarget(error) -> RetryUiState(
            title = stringResource(R.string.workbench_connect_device_title),
            detail = stringResource(R.string.workbench_connect_device_detail),
            retryLabel = stringResource(R.string.workbench_connect_device_action),
        )
        isTransportFailure || error == "Connect a computer before sending a message." -> RetryUiState(
            title = stringResource(R.string.workbench_connection_unavailable_title),
            detail = stringResource(R.string.workbench_connection_unavailable_detail),
            retryLabel = stringResource(R.string.workbench_reconnect),
        )
        error.startsWith("Session could not be refreshed") -> RetryUiState(
            title = stringResource(R.string.chat_history_unavailable),
            detail = stringResource(R.string.onboarding_generic_error_hint),
            retryLabel = stringResource(R.string.project_retry),
        )
        else -> RetryUiState(stringResource(R.string.home_needs_attention), error, stringResource(R.string.project_retry))
    }

@Composable
private fun TabletDetailSurface(
    chatEdits: ChatEdits,
    navigationState: WorkbenchUiState,
    chatState: WorkbenchUiState,
    parityState: WebParityUiState,
    onParityEvent: (WebParityEvent) -> Unit,
    chatParityState: WebParityUiState,
    onChatParityEvent: (WebParityEvent) -> Unit,
    onEvent: (WorkbenchEvent) -> Unit,
    onOpenOrganization: (() -> Unit)?,
    organizationTransport: com.andysagent.ragent.core.network.RagentTransport?,
    organizationOfflineScope: String?,
    organizationStateHolder: SaveableStateHolder,
    organizationStateKey: String,
    modifier: Modifier,
    backProgress: Float,
    composerActionSheetOpen: Boolean,
    onSetComposerActionSheetOpen: (Boolean) -> Unit,
    agentPanelOpen: Boolean = false,
    onSetAgentPanelOpen: (Boolean) -> Unit = {},
    connectorPanelOpen: Boolean = false,
    onSetConnectorPanelOpen: (Boolean) -> Unit = {},
    attachments: List<ComposerAttachment>,
    onSetAttachments: (List<ComposerAttachment>) -> Unit,
    onPickPhoto: () -> Unit,
    onPickDocument: () -> Unit,
    editingTurnId: String?,
    editingTurnText: String?,
    onSetEditingTurn: (String?, String?) -> Unit,
    queuedMessages: List<QueuedMessageUiState>,
    activeDecision: DecisionQuestionUiState?,
    onSetActiveDecision: (DecisionQuestionUiState?) -> Unit,
    runSheetOpen: Boolean,
    onSetRunSheetOpen: (Boolean) -> Unit,
    selectedDiffFile: FileDiffDetail?,
    onSetSelectedDiffFile: (FileDiffDetail?) -> Unit,
    planMode: Boolean,
    onSetPlanMode: (Boolean) -> Unit,
) {
    WorkbenchBackStackTransition(
        isOpen = navigationState.chatOpen && !navigationState.agentOpen,
        backProgress = backProgress,
        modifier = modifier,
        parentContent = {
            val nestedBackProgress = if (navigationState.chatOpen) 0f else backProgress
            when {
                navigationState.agentOpen -> AgentSurface(
                    state = parityState,
                    onParityEvent = onParityEvent,
                    onEvent = onEvent,
                    currentProjectId = navigationState.browsingProjectId,
                    backProgress = if (!navigationState.chatOpen && parityState.selectedFile != null) backProgress else 0f,
                    modifier = Modifier.fillMaxSize(),
                )
                navigationState.destination == AgentoDestination.Sessions && navigationState.projectSessionsOpen -> {
                    SessionsSurface(
                        state = navigationState.copy(projectDialogOpen = false, chatOpen = false),
                        onEvent = onEvent,
                        windowSizeClass = AgentoWindowSizeClass.Compact,
                        showProjectCreateAction = true,
                        backProgress = nestedBackProgress,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                else -> TabletEmptyDetail(Modifier.fillMaxSize())
            }
        },
        childContent = {
            organizationStateHolder.SaveableStateProvider(organizationStateKey) {
            ChatSurface(
                chatEdits = chatEdits,
                state = chatState,
                parityState = chatParityState,
                onParityEvent = onChatParityEvent,
                onEvent = { event -> onEvent(if (event == WorkbenchEvent.Retry) WorkbenchEvent.RetryChat else event) },
                onOpenOrganization = onOpenOrganization,
                organizationTransport = organizationTransport,
                organizationOfflineScope = organizationOfflineScope,
                modifier = Modifier.fillMaxSize(),
                composerActionSheetOpen = composerActionSheetOpen,
                onSetComposerActionSheetOpen = onSetComposerActionSheetOpen,
                agentPanelOpen = agentPanelOpen,
                onSetAgentPanelOpen = onSetAgentPanelOpen,
                connectorPanelOpen = connectorPanelOpen,
                onSetConnectorPanelOpen = onSetConnectorPanelOpen,
                attachments = attachments,
                onSetAttachments = onSetAttachments,
                onPickPhoto = onPickPhoto,
                onPickDocument = onPickDocument,
                editingTurnId = editingTurnId,
                editingTurnText = editingTurnText,
                onSetEditingTurn = onSetEditingTurn,
                queuedMessages = queuedMessages,
                activeDecision = activeDecision,
                onSetActiveDecision = onSetActiveDecision,
                runSheetOpen = runSheetOpen,
                onSetRunSheetOpen = onSetRunSheetOpen,
                selectedDiffFile = selectedDiffFile,
                onSetSelectedDiffFile = onSetSelectedDiffFile,
                planMode = planMode,
                onSetPlanMode = onSetPlanMode,
            )
            }
        },
    )
}

@Composable
private fun TabletEmptyDetail(modifier: Modifier) {
    AgentoSurface(modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.fillMaxSize().statusBarsPadding(), contentAlignment = Alignment.Center) {
            AgentoEmptyState(
                title = stringResource(R.string.ml_tablet_empty_title),
                body = stringResource(R.string.ml_tablet_empty_detail),
                modifier = Modifier.padding(16.dp),
            )
        }
    }
}

@Composable
private fun PrimaryNavigationSurface(
    state: WorkbenchUiState,
    assistantTransport: com.andysagent.ragent.core.network.RagentTransport?,
    homeModel: ButlerViewModel?,
    assistantSettingsSource: WebParityViewModel?,
    accountsViewModel: AccountsViewModel?,
    brokerEnrollmentController: BrokerEnrollmentController?,
    appUpdateState: AppUpdateUiState,
    onCheckAppUpdate: () -> Unit,
    onStartAppUpdate: () -> Unit,
    onCompleteAppUpdate: () -> Unit,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
    onRequestComputerDiscovery: () -> Unit,
    connectingTargetId: String?,
    parityState: WebParityUiState,
    onParityEvent: (WebParityEvent) -> Unit,
    onEvent: (WorkbenchEvent) -> Unit,
    folderBrowser: ProjectFolderBrowser,
    windowSizeClass: AgentoWindowSizeClass,
    backProgress: Float,
    modifier: Modifier,
) {
    val destinationState = rememberWorkbenchDestinationState()
    val behindConversation = com.andysagent.ragent.core.designsystem.LocalAgentoBackgrounded.current
    val projectPresentation = rememberProjectSessionsPresentation(state)
    val projectMotion = rememberWorkbenchBackStackMotion(
        isOpen = state.projectSessionsOpen && projectPresentation.detail != null,
        backProgress = if (state.agentOpen) 0f else backProgress,
    )
    var assistantEditing by remember { mutableStateOf(false) }
    var sessionsDetail by remember { mutableStateOf(false) }
    var assistantSettings by rememberSaveable { mutableStateOf(false) }
    var returnToAssistant by rememberSaveable { mutableStateOf(false) }

    WorkbenchBackStackTransition(
        isOpen = state.agentOpen,
        backProgress = backProgress,
        modifier = modifier.fillMaxSize(),
        parentContent = {
            val nestedBackProgress = if (state.agentOpen) 0f else backProgress
            AgentoAdaptiveScaffold(
                selected = state.destination,
                onDestinationSelected = { onEvent(WorkbenchEvent.SelectDestination(it)) },
                onCreateProject = null,
                onCreateSession = null,
                projectActionProgress = projectMotion.presence,
                windowSizeClass = windowSizeClass,
                dockVisible = state.settingsPage == SettingsPage.Overview &&
                    !(state.destination == AgentoDestination.Sessions && (sessionsDetail || state.projectSessionsOpen)) &&
                    !(state.destination == AgentoDestination.Home && assistantEditing) &&
                    !(state.destination == AgentoDestination.Settings && assistantSettings),
                modifier = Modifier.fillMaxSize(),
            ) { contentModifier, destination, visitId, active ->
                destinationState.Provider(destination.name, visitId, active) {
                when (destination) {
                    AgentoDestination.Sessions -> SessionsSurface(
                        state = state,
                        onUtilityChanged = { sessionsDetail = it },
                        acceptsBack = active && !behindConversation,
                        onEvent = onEvent,
                        windowSizeClass = windowSizeClass,
                        folderBrowser = folderBrowser,
                        backProgress = nestedBackProgress,
                        modifier = contentModifier,
                        presentation = projectPresentation,
                        motion = projectMotion,
                    )
                    AgentoDestination.Home -> androidx.compose.runtime.key(homeModel) {
                        HomeSurface(
                            state = state,
                            transport = assistantTransport,
                            sharedModel = homeModel,
                            settingsSource = assistantSettingsSource,
                            onEditing = { assistantEditing = it },
                            onSettings = {
                                assistantSettings = true
                                returnToAssistant = true
                                onEvent(WorkbenchEvent.SelectDestination(AgentoDestination.Settings))
                            },
                            onEvent = onEvent,
                            windowSizeClass = windowSizeClass,
                            modifier = contentModifier,
                            // A tablet's right-hand chat leaves the assistant visible and interactive.
                            isActivePage = active && !behindConversation && !state.agentOpen &&
                                state.settingsPage == SettingsPage.Overview,
                        )
                    }
                    AgentoDestination.Settings -> SettingsSurface(
                        assistantSettings = assistantSettings,
                        assistantModel = homeModel,
                        assistantTransport = assistantTransport,
                        onAssistantSettings = { open ->
                            assistantSettings = open
                            if (!open && returnToAssistant) {
                                returnToAssistant = false
                                onEvent(WorkbenchEvent.SelectDestination(AgentoDestination.Home))
                            }
                        },
                        accountsViewModel = accountsViewModel,
                        brokerEnrollmentController = brokerEnrollmentController,
                        appUpdateState = appUpdateState,
                        onCheckAppUpdate = onCheckAppUpdate,
                        onStartAppUpdate = onStartAppUpdate,
                        onCompleteAppUpdate = onCompleteAppUpdate,
                        onRequestGoogleSignIn = onRequestGoogleSignIn,
                        onRequestComputerDiscovery = onRequestComputerDiscovery,
                        connectingTargetId = connectingTargetId,
                        state = state.copy(agentOpen = false, chatOpen = false),
                        parityState = parityState,
                        onParityEvent = onParityEvent,
                        onEvent = onEvent,
                        backProgress = nestedBackProgress,
                        modifier = contentModifier,
                    )
                }
                }
            }
        },
        childContent = {
            AgentSurface(
                onEvent = onEvent,
                state = parityState,
                onParityEvent = onParityEvent,
                currentProjectId = state.browsingProjectId,
                backProgress = if (parityState.selectedFile != null) backProgress else 0f,
                modifier = Modifier.fillMaxSize(),
            )
        },
    )
}

@Immutable
private sealed interface ChatTimelineEntry {
    val id: String
    data class Single(val item: TimelineItem) : ChatTimelineEntry {
        override val id: String get() = item.id
    }
    /**
     * A tool invocation and its transient narration describe the same moment
     * in a run. They intentionally share one visual object, so a live turn
     * reads as a conversation instead of a stream of implementation logs.
     */
    data class LiveActivity(
        override val id: String,
        val operation: TimelineItem.Operation,
        val summary: String,
    ) : ChatTimelineEntry
    data class Pipeline(
        override val id: String,
        val operations: List<ToolCallUiState>,
    ) : ChatTimelineEntry
    data class FileChangeGroup(
        override val id: String,
        val state: FileChangeUiState,
    ) : ChatTimelineEntry
    data class StatusBanner(
        override val id: String,
        val state: TaskStatusUiState,
    ) : ChatTimelineEntry
    data class PendingTurn(
        override val id: String,
        val state: PendingTurnUiState,
    ) : ChatTimelineEntry
}

/**
 * Server migrations may temporarily expose two durable messages under the
 * same ID. Lazy lists need a unique render key, but a streaming message must
 * keep its ordinary ID stable while its sequence advances. Only duplicate IDs
 * therefore receive a sequence suffix.
 */
private fun uniqueTimelineRenderKeys(entries: List<ChatTimelineEntry>): List<String> {
    val counts = entries.groupingBy(ChatTimelineEntry::id).eachCount()
    return entries.mapIndexed { index, entry ->
        if (counts.getValue(entry.id) == 1) {
            entry.id
        } else {
            val suffix = (entry as? ChatTimelineEntry.Single)?.item?.seq ?: index.toLong()
            "${entry.id}-$suffix"
        }
    }
}

/**
 * Streaming updates ordinarily replace one trailing assistant item. Retain
 * the entry objects for the stable prefix so LazyColumn can skip their
 * composition rather than rebuilding operation/file grouping per token.
 */
private class ChatTimelineEntryProjector {
    private var previousItems: List<TimelineItem> = emptyList()
    private var previousEntries: List<ChatTimelineEntry> = emptyList()

    fun project(items: List<TimelineItem>, pendingTurn: PendingTurnUiState?): List<ChatTimelineEntry> {
        val stableEntries = if (canReplaceOnlyTrailingAgentMessage(items)) {
            previousEntries.dropLast(1) + ChatTimelineEntry.Single(items.last())
        } else {
            buildChatTimelineEntries(items)
        }
        previousItems = items
        previousEntries = stableEntries
        return if (pendingTurn == null) stableEntries else {
            stableEntries + ChatTimelineEntry.PendingTurn(
                id = "pending-${pendingTurn.requestId}",
                state = pendingTurn,
            )
        }
    }

    private fun canReplaceOnlyTrailingAgentMessage(items: List<TimelineItem>): Boolean {
        if (items.size != previousItems.size || items.isEmpty() || previousEntries.isEmpty()) return false
        if (items.last() !is TimelineItem.Message || previousItems.last() !is TimelineItem.Message) return false
        val currentTail = items.last() as TimelineItem.Message
        val previousTail = previousItems.last() as TimelineItem.Message
        if (currentTail.role != com.andysagent.ragent.core.timeline.TimelineRole.Agent ||
            previousTail.role != com.andysagent.ragent.core.timeline.TimelineRole.Agent ||
            previousEntries.lastOrNull() !is ChatTimelineEntry.Single
        ) return false
        for (index in 0 until items.lastIndex) {
            if (items[index] !== previousItems[index]) return false
        }
        return true
    }
}

private fun buildChatTimelineEntries(
    items: List<TimelineItem>,
    pendingTurn: PendingTurnUiState? = null,
): List<ChatTimelineEntry> {
    val result = mutableListOf<ChatTimelineEntry>()
    val currentCompletedGroup = mutableListOf<TimelineItem.Operation>()

    fun isFileChangeOperation(operation: TimelineItem.Operation): Boolean =
        (operation.kind == TimelineOperationKind.FileEdit || operation.kind == TimelineOperationKind.Diff) &&
            (operation.detail.isNotBlank() || operation.fileChanges.any { it.path.isNotBlank() })

    /**
     * A completed turn frequently moves between tools, file edits and commands.
     * Keep that sequence as one low-weight activity summary instead of making
     * each implementation step compete with the assistant's answer. Pure file
     * sequences still earn the richer file-change summary.
     */
    fun flushCompletedGroup() {
        if (currentCompletedGroup.size < 3) {
            currentCompletedGroup.forEach { result.add(ChatTimelineEntry.Single(it)) }
        } else if (currentCompletedGroup.all(::isFileChangeOperation)) {
            val files = currentCompletedGroup.map { op ->
                val lines = op.detail.lines()
                val additions = lines.count { it.startsWith("+") && !it.startsWith("+++") }
                val deletions = lines.count { it.startsWith("-") && !it.startsWith("---") }
                val explicitChange = op.fileChanges.firstOrNull { it.path.isNotBlank() }
                val path = explicitChange?.path ?: op.title
                FileChangeItem(
                    path = path,
                    name = path.substringAfterLast('/'),
                    type = when (explicitChange?.type?.lowercase()) {
                        "create", "created", "add", "added" -> FileChangeType.Created
                        "delete", "deleted", "remove", "removed" -> FileChangeType.Deleted
                        else -> FileChangeType.Modified
                    },
                    additions = explicitChange?.additions ?: additions,
                    deletions = explicitChange?.deletions ?: deletions,
                    diffSummary = op.detail.ifBlank { explicitChange?.diffSummary.orEmpty() },
                )
            }
            result.add(
                ChatTimelineEntry.FileChangeGroup(
                    id = "filegroup-${currentCompletedGroup.first().id}-${currentCompletedGroup.last().id}",
                    state = FileChangeUiState(
                        id = "filegroup-${currentCompletedGroup.first().id}",
                        files = files,
                    ),
                )
            )
        } else {
            val operations = currentCompletedGroup.map { op ->
                ToolCallUiState(
                    id = op.id,
                    kind = op.kind.toAgentKind(),
                    title = op.title,
                    detail = op.detail,
                    status = op.status.toAgentStatus(),
                    requiresApproval = op.requiresApproval,
                )
            }
            result.add(
                ChatTimelineEntry.Pipeline(
                    id = "pipeline-${currentCompletedGroup.first().id}-${currentCompletedGroup.last().id}",
                    operations = operations,
                )
            )
        }
        currentCompletedGroup.clear()
    }

    var itemIndex = 0
    while (itemIndex < items.size) {
        val item = items[itemIndex]
        if (item is TimelineItem.Operation && item.status == TimelineOperationStatus.Completed && !item.requiresApproval) {
            currentCompletedGroup.add(item)
        } else {
            flushCompletedGroup()
            val followingStream = items.getOrNull(itemIndex + 1) as? TimelineItem.Message
            if (
                item is TimelineItem.Operation &&
                item.status == TimelineOperationStatus.InProgress &&
                !item.requiresApproval &&
                followingStream?.role == com.andysagent.ragent.core.timeline.TimelineRole.Agent &&
                !followingStream.completed
            ) {
                result.add(
                    ChatTimelineEntry.LiveActivity(
                        id = "live-${item.id}-${followingStream.id}",
                        operation = item,
                        summary = followingStream.text,
                    ),
                )
                itemIndex += 1
            } else {
                result.add(ChatTimelineEntry.Single(item))
            }
        }
        itemIndex += 1
    }
    flushCompletedGroup()
    pendingTurn?.let { pending -> result.add(ChatTimelineEntry.PendingTurn(id = "pending-${pending.requestId}", state = pending)) }
    return result
}

private enum class ChatScrollMode { Following, Detached, Returning }

/** 发送飞顶：新 turn 停靠视口顶的边距（对齐 web 侧 TOP_DOCK_MARGIN_PX = 24）。 */
private val TurnDockTopMargin = 24.dp

/** web launchUserMessageToTop 同款飞行曲线 cubic-bezier(0.16, 1, 0.3, 1)。 */
private val TurnFlightEasing = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)

/** 与 web launchUserMessageToTop 一致：位移不足时不播飞行。 */
private const val TurnFlightMinDeltaPx = 8

private const val TurnDockSpacerKey = "turn_dock_spacer"

/**
 * 发送飞顶的停靠目标：发送瞬间捕获 composer 顶部（root 坐标），把 pending turn
 * 停靠到视口顶；turn 高过一屏后交还 Following（filledScreen 出画是设计行为）。
 */
private data class TurnDockState(
    val sessionId: String,
    val requestId: String,
)

/**
 * 飞行动画的共享状态。Web 侧靠「echo 元素身份永不更换」（原地升级）保证飞行
 * 不因 sending→committed 换血中断；Compose 的时间行是独立组合单元，这里把进度、
 * 起点和气泡实时位置放在行外共享，pending 行与提交后的用户消息行接力读写同一份。
 */
private class TurnFlightState {
    var activeRequestId by mutableStateOf<String?>(null)
    var launchComposerTopPx by mutableIntStateOf(0)
    var bubbleTopPx by mutableIntStateOf(Int.MAX_VALUE)
    val progress = Animatable(0f)
}

/** 停靠执行器每一帧关心的原始布局量，全部取自 LazyListLayoutInfo。 */
private data class TurnDockSignal(
    val anchorIndex: Int,
    val anchorTop: Int,
    val anchorSize: Int,
    val lastContentEnd: Int,
    val viewportHeightPx: Int,
    val atAbsoluteTop: Boolean,
    val detached: Boolean,
)



private data class TimelineViewportSignal(
    val firstVisibleItemIndex: Int,
    val lastVisibleItemIndex: Int,
    val lastVisibleItemEnd: Int,
    val totalItemsCount: Int,
    val viewportEndOffset: Int,
    val hasScrollRange: Boolean,
)

private data class OlderTimelineAnchor(
    val itemKey: String,
    val index: Int,
    val offset: Int,
    // An in-flight fling can move after capture without another drag event.
    val stationaryGeneration: Long?,
)

private data class LatestViewportRequest(
    val sessionId: String,
    val userScrollGeneration: Long,
    val animate: Boolean = false,
)

/**
 * Returns true for either the normal near-top paging trigger or a layout that
 * has no scroll range because its last item ends at or before the viewport.
 * Keeping this decision independent from Compose makes the short-history
 * boundary explicit and regression-testable.
 */
internal fun shouldRequestOlderTimelineForViewport(
    firstVisibleItemIndex: Int,
    lastVisibleItemIndex: Int,
    lastVisibleItemEnd: Int,
    totalItemsCount: Int,
    viewportEndOffset: Int,
    hasScrollRange: Boolean = false,
): Boolean {
    if (totalItemsCount <= 0 || firstVisibleItemIndex < 0 || lastVisibleItemIndex < 0) return false
    if (firstVisibleItemIndex <= 1) return true
    return !hasScrollRange && lastVisibleItemIndex >= totalItemsCount - 1
        && lastVisibleItemEnd <= viewportEndOffset
}

/** Keep picker ownership bound to the destination that initiated the request. */
@Composable
internal fun rememberComposerPickers(
    attachmentOwner: AttachmentDraftOwner,
    onPicked: (AttachmentDraftOwner, List<ComposerAttachment>) -> Unit,
): Pair<() -> Unit, () -> Unit> {
    val attachmentContext = LocalContext.current
    var pendingPhoto by rememberSaveable { mutableStateOf(false) }
    var photoTarget by rememberSaveable { mutableStateOf<String?>(null) }
    var photoSession by rememberSaveable { mutableStateOf<String?>(null) }
    var photoProject by rememberSaveable { mutableStateOf<String?>(null) }
    var pendingDocument by rememberSaveable { mutableStateOf(false) }
    var documentTarget by rememberSaveable { mutableStateOf<String?>(null) }
    var documentSession by rememberSaveable { mutableStateOf<String?>(null) }
    var documentProject by rememberSaveable { mutableStateOf<String?>(null) }
    val photoPickerLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        contract = androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia(5),
    ) { uris ->
        val owner = if (pendingPhoto) AttachmentDraftOwner(photoTarget, photoSession, photoProject) else null
        pendingPhoto = false
        photoTarget = null; photoSession = null; photoProject = null
        if (owner != null && uris.isNotEmpty()) {
            val selected = uris.mapIndexed { index, uri ->
                persistAttachmentReadPermission(attachmentContext, uri)
                val metadata = queryAttachmentMetadata(attachmentContext, uri, "image_$index.png", "image/png")
                ComposerAttachment(name = metadata.name, mimeType = metadata.mimeType,
                    sizeBytes = metadata.sizeBytes, localPath = uri.toString())
            }
            onPicked(owner, selected)
        }
    }
    val documentPickerLauncher = androidx.activity.compose.rememberLauncherForActivityResult(
        contract = androidx.activity.result.contract.ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        val owner = if (pendingDocument) AttachmentDraftOwner(documentTarget, documentSession, documentProject) else null
        pendingDocument = false
        documentTarget = null; documentSession = null; documentProject = null
        if (owner != null && uris.isNotEmpty()) {
            val selected = uris.mapIndexed { index, uri ->
                persistAttachmentReadPermission(attachmentContext, uri)
                val metadata = queryAttachmentMetadata(attachmentContext, uri, "document_$index.txt", "application/octet-stream")
                ComposerAttachment(name = metadata.name, mimeType = metadata.mimeType,
                    sizeBytes = metadata.sizeBytes, localPath = uri.toString())
            }
            onPicked(owner, selected)
        }
    }
    val pickPhoto = {
        photoTarget = attachmentOwner.targetId; photoSession = attachmentOwner.sessionId
        photoProject = attachmentOwner.newSessionProjectId; pendingPhoto = true
        runCatching { photoPickerLauncher.launch(androidx.activity.result.PickVisualMediaRequest(
            androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly)) }
            .onFailure { pendingPhoto = false }
        Unit
    }
    val pickDocument = {
        documentTarget = attachmentOwner.targetId; documentSession = attachmentOwner.sessionId
        documentProject = attachmentOwner.newSessionProjectId; pendingDocument = true
        runCatching { documentPickerLauncher.launch(arrayOf("*/*")) }
            .onFailure { pendingDocument = false }
        Unit
    }
    return pickPhoto to pickDocument
}

private data class PickedAttachmentMetadata(
    val name: String,
    val mimeType: String,
    val sizeBytes: Long,
)

private fun persistAttachmentReadPermission(context: android.content.Context, uri: android.net.Uri) {
    runCatching {
        context.contentResolver.takePersistableUriPermission(
            uri,
            android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
    }
}

private fun queryAttachmentMetadata(
    context: android.content.Context,
    uri: android.net.Uri,
    fallbackName: String,
    fallbackMimeType: String,
): PickedAttachmentMetadata {
    var name = fallbackName
    var sizeBytes = 0L
    runCatching {
        context.contentResolver.query(
            uri,
            arrayOf(
                android.provider.OpenableColumns.DISPLAY_NAME,
                android.provider.OpenableColumns.SIZE,
            ),
            null,
            null,
            null,
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)
                    .takeIf { it >= 0 }
                    ?.let { cursor.getString(it)?.takeIf(String::isNotBlank)?.let { value -> name = value } }
                cursor.getColumnIndex(android.provider.OpenableColumns.SIZE)
                    .takeIf { it >= 0 && !cursor.isNull(it) }
                    ?.let { cursor.getLong(it).takeIf { value -> value > 0 }?.let { value -> sizeBytes = value } }
            }
        }
    }
    return PickedAttachmentMetadata(
        name = name,
        mimeType = context.contentResolver.getType(uri)?.takeIf(String::isNotBlank) ?: fallbackMimeType,
        sizeBytes = sizeBytes,
    )
}

private const val MAX_PASTED_IMAGE_BYTES = 50L * 1024L * 1024L

private fun imageFileExtension(mimeType: String): String = when (mimeType.lowercase()) {
    "image/jpeg", "image/jpg" -> "jpg"
    "image/gif" -> "gif"
    "image/webp" -> "webp"
    "image/heic" -> "heic"
    "image/heif" -> "heif"
    else -> "png"
}

private suspend fun copyClipboardImage(
    context: Context,
    uri: Uri,
): ComposerAttachment? = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    val mimeType = resolver.getType(uri)?.takeIf { it.startsWith("image/", ignoreCase = true) }
        ?: "image/png"
    val directory = File(context.cacheDir, "shared/pasted-images").apply { mkdirs() }
    val extension = imageFileExtension(mimeType)
    val destination = runCatching {
        File.createTempFile("pasted-image-", ".$extension", directory)
    }.getOrNull() ?: return@withContext null

    val copiedBytes = runCatching {
        resolver.openInputStream(uri)?.use { input ->
            destination.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    total += read
                    require(total <= MAX_PASTED_IMAGE_BYTES) {
                        "Pasted image is larger than ${MAX_PASTED_IMAGE_BYTES / (1024 * 1024)} MB"
                    }
                    output.write(buffer, 0, read)
                }
                total
            }
        }
    }.getOrNull()
    if (copiedBytes == null || copiedBytes == 0L) {
        destination.delete()
        return@withContext null
    }

    val localUri = runCatching {
        FileProvider.getUriForFile(context, "${context.packageName}.files", destination)
    }.getOrElse {
        destination.delete()
        return@withContext null
    }
    ComposerAttachment(
        id = "clipboard-${destination.name}",
        name = "pasted-image.${extension}",
        mimeType = mimeType,
        sizeBytes = copiedBytes,
        localPath = localUri.toString(),
    )
}

private class ChatEdits {
    val renameOpen = mutableStateOf(false)
    val renameText = mutableStateOf("")
    val expanded = mutableStateOf(false)
    val fullscreen = mutableStateOf(false)
    val answers = PendingAnswers()
    val goalDraft = mutableStateOf<String?>(null)
}

@Composable
private fun ChatSurface(
    chatEdits: ChatEdits,
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    onOpenOrganization: (() -> Unit)? = null,
    organizationTransport: com.andysagent.ragent.core.network.RagentTransport? = null,
    organizationOfflineScope: String? = null,
    modifier: Modifier,
    parityState: WebParityUiState = WebParityUiState(),
    onParityEvent: (WebParityEvent) -> Unit = {},
    composerActionSheetOpen: Boolean = false,
    onSetComposerActionSheetOpen: (Boolean) -> Unit = {},
    agentPanelOpen: Boolean = false,
    onSetAgentPanelOpen: (Boolean) -> Unit = {},
    connectorPanelOpen: Boolean = false,
    onSetConnectorPanelOpen: (Boolean) -> Unit = {},
    attachments: List<ComposerAttachment> = emptyList(),
    onSetAttachments: (List<ComposerAttachment>) -> Unit = {},
    onPickPhoto: () -> Unit = {},
    onPickDocument: () -> Unit = {},
    editingTurnId: String? = null,
    editingTurnText: String? = null,
    onSetEditingTurn: (String?, String?) -> Unit = { _, _ -> },
    queuedMessages: List<QueuedMessageUiState> = emptyList(),
    activeDecision: DecisionQuestionUiState? = null,
    onSetActiveDecision: (DecisionQuestionUiState?) -> Unit = {},
    runSheetOpen: Boolean = false,
    onSetRunSheetOpen: (Boolean) -> Unit = {},
    selectedDiffFile: FileDiffDetail? = null,
    onSetSelectedDiffFile: (FileDiffDetail?) -> Unit = {},
    planMode: Boolean = false,
    onSetPlanMode: (Boolean) -> Unit = {},
) {
    var organizationHasCollaborators by rememberSaveable(organizationOfflineScope, state.chatTargetId, state.activeRemoteTargetId, state.sessionId) { mutableStateOf(false) }
    var organizationExpanded by rememberSaveable(organizationOfflineScope, state.chatTargetId, state.activeRemoteTargetId, state.sessionId) { mutableStateOf(false) }
    var organizationKnown by rememberSaveable(organizationOfflineScope, state.chatTargetId, state.activeRemoteTargetId, state.sessionId) { mutableStateOf(false) }
    val organizationUiScope = remember(organizationTransport, organizationOfflineScope, state.chatTargetId, state.activeRemoteTargetId, state.sessionId) {
        listOf(organizationTransport, organizationOfflineScope, state.chatTargetId, state.activeRemoteTargetId, state.sessionId)
    }
    var organizationSnapshotReady by remember(organizationUiScope) {
        mutableStateOf(organizationKnown || organizationTransport == null || state.sessionId == null)
    }
    var organizationInitialSnapshotSeen by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationHydrating by remember(organizationUiScope) { mutableStateOf(false) }
    LaunchedEffect(organizationUiScope) {
        if (!organizationSnapshotReady) {
            delay(500)
            organizationSnapshotReady = true
        }
    }
    LaunchedEffect(organizationInitialSnapshotSeen) {
        if (organizationInitialSnapshotSeen) {
            withFrameNanos { }
            organizationHydrating = false
        }
    }
    var organizationRootAnchor by remember(organizationUiScope) { mutableStateOf<Rect?>(null) }
    var organizationRootVisible by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationRevealRoot by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationRootVisual by remember(organizationUiScope) { mutableStateOf<com.andysagent.ragent.feature.organization.ui.OrganizationRootVisual?>(null) }
    var organizationFirstCollapse by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationOpeningRoot by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationFormalNode by remember(organizationUiScope) { mutableStateOf<String?>(null) }
    var organizationTimelineTop by remember { mutableFloatStateOf(0f) }
    var organizationVisibleHeight by remember { mutableFloatStateOf(0f) }
    var organizationFromRoot by remember(organizationUiScope) { mutableStateOf(false) }
    var organizationHostBounds by remember { mutableStateOf<Rect?>(null) }
    var organizationHeaderBottom by remember { mutableFloatStateOf(0f) }
    val organizationCollapsed = organizationHasCollaborators && !organizationExpanded
    val organizationFocusManager = androidx.compose.ui.platform.LocalFocusManager.current
    val (formalActions, nativeRecords, nativeNodes, nativeResolved, nativeDefinitive, nativeReceiptElapsed) = rememberCollaborationActions(organizationTransport, state.sessionId,
        state.chatTargetId ?: state.activeRemoteTargetId, organizationOfflineScope, state.chatOpen)
    var formalResolved by remember(organizationUiScope) { mutableStateOf(false) }
    var formalDefinitive by remember(organizationUiScope) { mutableStateOf(false) }
    var formalHasCollaborators by remember(organizationUiScope) { mutableStateOf(false) }
    LaunchedEffect(formalResolved, formalDefinitive, formalHasCollaborators) {
        if (formalResolved) organizationSnapshotReady = true
        val hasCollaborators = formalHasCollaborators
        val definitive = hasCollaborators || formalDefinitive
        if (definitive) {
            if (!organizationInitialSnapshotSeen) {
                organizationHydrating = true
                organizationHasCollaborators = hasCollaborators
                if (!hasCollaborators) organizationExpanded = false
                organizationFirstCollapse = false
                organizationKnown = true
                organizationInitialSnapshotSeen = true
                organizationSnapshotReady = true
            } else {
                if (hasCollaborators && !organizationHasCollaborators) organizationFirstCollapse = true
                organizationHasCollaborators = hasCollaborators
                if (!hasCollaborators) { organizationExpanded = false; organizationFirstCollapse = false }
                organizationKnown = true
            }
        }
    }
    val collaborationActions = remember(formalActions, nativeRecords) {
        formalActions + nativeRecords.map { record ->
            val event = record.event
            CollaborationActionPresentation("collaboration:native:${record.runId}:${event.id}", event.timestamp,
                "native.${event.kind}", details = event.details, status = event.state,
                nodeId = "${record.runId}\u0000${event.delegationId}", native = true)
        }
    }
    var organizationOpenNode by remember(state.sessionId, state.chatTargetId, organizationOfflineScope) { mutableStateOf<Pair<String, String>?>(null) }
    val collaborationLabels = mapOf(
        "node.created" to stringResource(R.string.collaboration_node_created),
        "task.dispatch_requested" to stringResource(R.string.collaboration_dispatch_requested),
        "task.delegated" to stringResource(R.string.collaboration_task_delegated),
        "result.available" to stringResource(R.string.collaboration_result_available),
        "organization.cancel_requested" to stringResource(R.string.collaboration_cancel_requested),
        "native.spawned" to stringResource(R.string.collaboration_native_spawned),
        "native.running" to stringResource(R.string.collaboration_native_running),
        "native.waiting" to stringResource(R.string.collaboration_native_waiting),
        "native.completed" to stringResource(R.string.collaboration_native_completed),
        "native.failed" to stringResource(R.string.collaboration_native_failed),
        "native.cancelled" to stringResource(R.string.collaboration_native_cancelled),
        "native.interrupted" to stringResource(R.string.collaboration_native_interrupted),
        "native.lost" to stringResource(R.string.collaboration_native_lost),
        "native.recovered" to stringResource(R.string.collaboration_native_recovered),
        "native.snapshot" to stringResource(R.string.collaboration_native_snapshot),
    )
    val effectiveTimelineItems = remember(state.timelineItems, state.optimisticallyAnsweredAsyncQuestions) {
        if (state.optimisticallyAnsweredAsyncQuestions.isEmpty()) state.timelineItems
        else state.timelineItems.map { item ->
            if (item is TimelineItem.Message && item.asyncQuestions.any { !it.isAnswered && it.id in state.optimisticallyAnsweredAsyncQuestions }) {
                item.copy(
                    asyncQuestions = item.asyncQuestions.map { q ->
                        val ans = state.optimisticallyAnsweredAsyncQuestions[q.id]
                        if (ans != null && !q.isAnswered) q.copy(status = "answered", answeredText = ans) else q
                    },
                )
            } else item
        }
    }
    val pendingAsyncQuestions: List<AsyncQuestion> = remember(effectiveTimelineItems) {
        effectiveTimelineItems.asSequence()
            .filterIsInstance<TimelineItem.Message>()
            .flatMap { it.asyncQuestions.asSequence() }
            .filter { !it.isAnswered }
            .toList()
    }
    val turnGroupProjector = remember(state.sessionId) { TurnGroupProjector() }
    val turnGroups = remember(
        effectiveTimelineItems,
        collaborationActions,
        collaborationLabels,
        state.pendingTurn,
        state.acceptedTurns,
        state.queuedMessages,
        queuedMessages,
        state.serverRunActivity,
        state.runStatus,
        state.runMetrics,
        state.runDurations,
        state.authoritativeIdleAtSeq,
    ) {
        val terminal = latestTurnHasTerminalRun(
            items = effectiveTimelineItems,
            pending = state.pendingTurn,
            sessionStatus = state.runStatus,
            metrics = state.runMetrics,
            acceptedTurns = state.acceptedTurns,
            queuedMessages = if (state.queuedMessages.isNotEmpty()) state.queuedMessages else queuedMessages,
            serverRunActivity = state.serverRunActivity,
            runDurations = state.runDurations,
            authoritativeIdleAtSeq = state.authoritativeIdleAtSeq,
        )
        val items = com.andysagent.ragent.core.timeline.settleLatestTurnMessages(effectiveTimelineItems, terminal)
        val activeQueuedIds = (if (state.queuedMessages.isNotEmpty()) state.queuedMessages else queuedMessages)
            .mapTo(mutableSetOf()) { it.id }
        turnGroupProjector.project(
            mergeCollaborationActions(items, collaborationActions, collaborationLabels),
            state.pendingTurn,
            state.acceptedTurns,
            queuedRequestIds = activeQueuedIds,
        )
    }
    val lastAgentEntryIndex = remember(turnGroups) {
        turnGroups.indexOfLast { it.finalAnswer?.completed == true || it.plans.any { plan -> plan.isVisiblePlan() } }
    }
    // Restoring an idle transcript should open the last complete exchange
    // even when a lone prompt trails it. Live work still opens on its own turn.
    val lastTurn = turnGroups.lastOrNull()
    val entryAnchorIndex = if (
        state.runStatus == AgentRunStatus.Idle && !state.submittingDerivedTurn &&
        state.pendingTurn == null && state.acceptedTurns.isEmpty() && state.approval == null &&
        state.queuedMessages.isEmpty() && queuedMessages.isEmpty() &&
        activeDecision == null && pendingAsyncQuestions.isEmpty() && state.error == null &&
        lastTurn?.userPrompt?.isPending == false && lastTurn.entries.isEmpty() &&
        lastAgentEntryIndex >= 0 && lastAgentEntryIndex == turnGroups.lastIndex - 1
    ) lastAgentEntryIndex else turnGroups.lastIndex
    // An already available history must be measured at its entry anchor, not
    // painted at item zero and corrected after the page has started sliding in.
    val listState = key(state.sessionId) {
        rememberLazyListState(initialFirstVisibleItemIndex =
            if (!state.historyLoading && (state.timelineSessionId == null || state.timelineSessionId == state.sessionId))
                entryAnchorIndex.coerceAtLeast(0)
            else 0)
    }
    var entryDocuments by remember(state.sessionId) {
        mutableStateOf<Map<String, List<MarkdownBlock>>>(emptyMap())
    }
    var appliedEntryDocuments by remember(state.sessionId) {
        mutableStateOf<Map<String, List<MarkdownBlock>>>(emptyMap())
    }

    // 发送飞顶整链（对齐 web 57fd9d64+9c65bf5a+1ac7687c）：
    // 发送瞬间捕获 composer 顶（root 坐标），pending turn 停靠视口顶 + 气泡起飞。
    var armedSendComposerTopPx by remember { mutableStateOf<Int?>(null) }
    var turnDock by remember { mutableStateOf<TurnDockState?>(null) }
    var turnDockSpacerPx by remember { mutableIntStateOf(0) }
    // 用户滚走后的暂时脱离：停靠本体（锚点+spacer）保留，回到尾部即重新吸附。
    // 对齐 web 侧 scroll-detach 生命周期（realtime-render.js 3a50af89）：脱离是
    // 用户意图，只在回合边界清除（新发送/审批回收/换会话/FAB），节奏类复位
    // 一律不碰它。
    var turnDockDetached by remember { mutableStateOf(false) }
    var programmaticDockScroll by remember { mutableStateOf(false) }
    val dockFlight = remember { TurnFlightState() }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var initiallyPositionedSessionId by remember(state.sessionId) { mutableStateOf<String?>(null) }
    var sessionEntryBottomPinActive by remember { mutableStateOf(false) }
    var renameDialogOpen by chatEdits.renameOpen
    var deleteDialogOpen by remember(state.sessionId, state.chatTargetId ?: state.activeRemoteTargetId) {
        mutableStateOf(false)
    }
    var approvalCollapsed by rememberSaveable(state.sessionId) { mutableStateOf(false) }
    var renameText by chatEdits.renameText
    var scrollMode by remember(listState) { mutableStateOf(ChatScrollMode.Following) }
    var olderTimelineAnchor by remember(state.sessionId) { mutableStateOf<OlderTimelineAnchor?>(null) }
    var requestedHistoryHead by remember(listState) { mutableStateOf<String?>(null) }
    var userScrollGeneration by remember(state.sessionId) { mutableLongStateOf(0L) }
    val readerDragging by listState.interactionSource.collectIsDraggedAsState()
    var readerFlingGeneration by remember(listState) { mutableStateOf<Long?>(null) }
    var readerReachedTail by remember(listState) { mutableStateOf(false) }
    var automaticViewportJob by remember(listState) { mutableStateOf<Job?>(null) }
    val currentAttachments = rememberUpdatedState(attachments)
    val onCapture = rememberConversationCamera(state.chatTargetId, state.sessionId) { image ->
        onSetAttachments(currentAttachments.value + image)
    }

    fun appendClipboardImages(uris: List<Uri>) {
        if (uris.isEmpty()) return
        scope.launch {
            val pasted = uris.distinct().mapNotNull { uri ->
                copyClipboardImage(context, uri)
            }
            if (pasted.isNotEmpty()) {
                onSetAttachments(currentAttachments.value + pasted)
            }
        }
    }

    val latestViewportRequests = remember {
        MutableSharedFlow<LatestViewportRequest>(
            extraBufferCapacity = 1,
            onBufferOverflow = BufferOverflow.DROP_OLDEST,
        )
    }
    val latestTurnGroups = rememberUpdatedState(turnGroups)
    val turnRenderKeys = remember(turnGroups) { uniqueTurnRenderKeys(turnGroups) }
    val statusActive = state.submittingDerivedTurn ||
        state.pendingTurn?.state == PendingTurnState.Sending ||
        state.acceptedTurns.isNotEmpty() ||
        state.runStatus == AgentRunStatus.Working || state.runStatus == AgentRunStatus.WaitingApproval
    val activityRunId = (state.serverRunActivity?.get("runId") as? kotlinx.serialization.json.JsonPrimitive)?.content
    val activityRequestId = (state.serverRunActivity?.get("requestId") as? kotlinx.serialization.json.JsonPrimitive)?.content
    val activeTurnIndex = if (statusActive || state.connection != AgentConnectionStatus.Connected) {
        activeRunTurnIndex(turnGroups, activityRunId, activityRequestId)
    } else turnGroups.lastIndex
    val activeTurn = turnGroups.getOrNull(activeTurnIndex)
    val activeRequestId = activeTurn?.requestId
    val activePromptId = activeTurn?.userPrompt?.id
    val currentRunId = activeTurn?.runId ?: activityRunId?.takeIf { activityRequestId != null && activityRequestId == activeRequestId }
    val durationIdentityTracker = remember(state.sessionId) {
        object {
            var key: String? = null
            var runId: String? = null
            var requestId: String? = null
            var promptId: String? = null
        }
    }
    val candidateDurationKey = activeRequestId ?: currentRunId ?: activePromptId
    val distinctRunStarted = currentRunId != null &&
        durationIdentityTracker.runId != null &&
        currentRunId != durationIdentityTracker.runId
    val distinctRequestStarted = activeRequestId != null &&
        durationIdentityTracker.requestId != null &&
        activeRequestId != durationIdentityTracker.requestId
    val matchesTrackedTurn = durationIdentityTracker.key != null &&
        !distinctRunStarted &&
        !distinctRequestStarted && (
        (currentRunId != null && currentRunId == durationIdentityTracker.runId) ||
            (activeRequestId != null && activeRequestId == durationIdentityTracker.requestId) ||
            (activePromptId != null && activePromptId == durationIdentityTracker.promptId)
        )
    val durationTurnKey = if (matchesTrackedTurn) {
        if (currentRunId != null) durationIdentityTracker.runId = currentRunId
        if (activeRequestId != null) durationIdentityTracker.requestId = activeRequestId
        if (activePromptId != null) durationIdentityTracker.promptId = activePromptId
        durationIdentityTracker.key
    } else {
        durationIdentityTracker.key = candidateDurationKey
        durationIdentityTracker.runId = currentRunId
        durationIdentityTracker.requestId = activeRequestId
        durationIdentityTracker.promptId = activePromptId
        candidateDurationKey
    }
    var observedActive by remember(state.sessionId, durationTurnKey) { mutableStateOf(false) }
    val confirmedTerminal = latestTurnHasTerminalRun(
        items = effectiveTimelineItems,
        pending = state.pendingTurn,
        sessionStatus = AgentRunStatus.Idle,
        metrics = state.runMetrics,
        acceptedTurns = state.acceptedTurns,
        queuedMessages = if (state.queuedMessages.isNotEmpty()) state.queuedMessages else queuedMessages,
        serverRunActivity = state.serverRunActivity,
        runDurations = state.runDurations,
        authoritativeIdleAtSeq = state.authoritativeIdleAtSeq,
    )
    val terminalStatus = state.runStatus in setOf(AgentRunStatus.Completed, AgentRunStatus.Failed, AgentRunStatus.Cancelled)
    LaunchedEffect(state.sessionId, durationTurnKey, statusActive, terminalStatus, state.connection) {
        if (statusActive) observedActive = true
        else if (terminalStatus && state.connection == AgentConnectionStatus.Connected) observedActive = false
    }
    val showActiveRunAction = statusActive ||
        (observedActive && state.connection != AgentConnectionStatus.Connected)
    // Elapsed time can survive a reconnect. A live action requires a current, running turn.
    val showLiveAction = statusActive && !confirmedTerminal && !terminalStatus &&
        state.connection == AgentConnectionStatus.Connected && state.stopRequest == StopRequestState.None
    var runStartedElapsed by remember(state.sessionId, durationTurnKey, state.derivedTurnNonce) { mutableLongStateOf(Long.MAX_VALUE) }
    var runElapsedSeconds by remember(state.sessionId, durationTurnKey, state.derivedTurnNonce) { mutableLongStateOf(-1L) }
    val activityMatchesTurn = (currentRunId != null && activityRunId == currentRunId) ||
        (activeRequestId != null && activityRequestId == activeRequestId) ||
        (durationTurnKey != null && activityRequestId == durationTurnKey)
    val serverElapsed = (state.serverRunActivity?.get("runElapsedMs") as? kotlinx.serialization.json.JsonPrimitive)
        ?.content?.toLongOrNull()?.takeIf { it >= 0 && activityMatchesTurn && !state.submittingDerivedTurn }
    LaunchedEffect(state.sessionId, durationTurnKey, state.derivedTurnNonce, showActiveRunAction, serverElapsed, confirmedTerminal) {
        if (!showActiveRunAction) {
            if (confirmedTerminal) {
                runStartedElapsed = Long.MAX_VALUE
                runElapsedSeconds = -1L
            }
            return@LaunchedEffect
        }
        val now = android.os.SystemClock.elapsedRealtime()
        runStartedElapsed = updateRunElapsedAnchor(runStartedElapsed, serverElapsed, now)
        if (runStartedElapsed == Long.MAX_VALUE) return@LaunchedEffect
        while (true) {
            runElapsedSeconds = runElapsedSeconds(runStartedElapsed, android.os.SystemClock.elapsedRealtime(), runElapsedSeconds)
            kotlinx.coroutines.delay(1_000)
        }
    }
    // Match the actual LazyColumn content, including a pending question but
    // excluding the artificial runway used to dock a newly submitted turn.
    val timelineContentItemCount = turnGroups.size + (if (activeDecision != null) 1 else 0) +
        (if (turnGroups.isEmpty() && state.timelineItems.isEmpty() && state.error == null) 1 else 0)
    val latestContentItemCount = rememberUpdatedState(timelineContentItemCount)
    val isAtBottom by remember(listState) {
        derivedStateOf {
            val layoutInfo = listState.layoutInfo
            val lastContentIndex = latestContentItemCount.value - 1
            val tail = layoutInfo.visibleItemsInfo.firstOrNull { it.index == lastContentIndex }
            isTimelineTailVisible(
                lastContentIndex = lastContentIndex,
                visibleContentIndex = tail?.index,
                visibleContentBottom = tail?.let { it.offset.toLong() + it.size },
                viewportEnd = layoutInfo.viewportEndOffset,
                bottomContentPadding = layoutInfo.afterContentPadding,
            )
        }
    }
    LaunchedEffect(organizationCollapsed, state.sessionId, listState) {
        if (organizationCollapsed) {
            snapshotFlow {
                val layout = listState.layoutInfo
                val tail = layout.visibleItemsInfo.lastOrNull { it.index == latestContentItemCount.value - 1 }
                listOf(latestContentItemCount.value, layout.viewportEndOffset, layout.afterContentPadding,
                    tail?.offset ?: Int.MIN_VALUE, tail?.size ?: 0)
            }.collectLatest {
                val index = latestContentItemCount.value - 1
                if (index >= 0) listState.scrollToTimelineTail(index, animate = false)
            }
        }
    }
    val latestSessionId = rememberUpdatedState(state.sessionId)
    val latestTimelineSessionId = rememberUpdatedState(state.timelineSessionId)
    val latestChatOpen = rememberUpdatedState(state.chatOpen)
    val latestHistoryLoading = rememberUpdatedState(state.historyLoading)
    val latestEntryReady = rememberUpdatedState(turnGroups.isEmpty() || initiallyPositionedSessionId == state.sessionId)

    fun requestLatestViewport(sessionId: String, animate: Boolean = false) {
        if (scrollMode == ChatScrollMode.Following) {
            latestViewportRequests.tryEmit(LatestViewportRequest(sessionId, userScrollGeneration, animate))
        }
    }

    // There are several legitimate reasons to follow the tail (entry, IME,
    // approval, composer clearance, and streaming). Route them through one
    // latest-value consumer so competing effects cannot perform consecutive
    // scroll transactions in the same layout window.
    LaunchedEffect(latestViewportRequests, listState) {
        latestViewportRequests.collectLatest { request ->
            fun canFollow(): Boolean =
                latestChatOpen.value && !latestHistoryLoading.value && latestEntryReady.value &&
                    latestSessionId.value == request.sessionId && turnDock == null &&
                    (latestTimelineSessionId.value == null || latestTimelineSessionId.value == request.sessionId) &&
                    olderTimelineAnchor == null &&
                    scrollMode == ChatScrollMode.Following && request.userScrollGeneration == userScrollGeneration &&
                    !readerDragging

            automaticViewportJob = currentCoroutineContext()[Job]
            try {
                withFrameNanos { }
                if (!canFollow() || listState.isScrollInProgress) return@collectLatest
                val lastContentIndex = latestContentItemCount.value - 1
                if (lastContentIndex < 0) return@collectLatest
                programmaticDockScroll = true
                try {
                    listState.scrollToTimelineTail(lastContentIndex, animate = request.animate, canScroll = ::canFollow)
                } finally {
                    programmaticDockScroll = false
                }
            } finally {
                automaticViewportJob = null
            }
        }
    }

    // A null owner is the legacy/static preview state; once the ViewModel has
    // started observing history it always supplies the owning session id.
    val timelineBelongsToCurrentSession = state.timelineSessionId == null
        || state.timelineSessionId == state.sessionId
    val historyTransitioning = state.historyLoading || (
        state.timelineItems.isNotEmpty() && !timelineBelongsToCurrentSession
    )
    val initialLocalTimeline = (state.sessionId != null && state.initialTurnEntry) || isInitialLocalTimeline(
        state.sessionId, state.timelineSessionId, state.timelineItems.size,
        state.pendingTurn != null || state.acceptedTurns.isNotEmpty(),
    )

    // Run Sheet data comes from the ViewModel's server-backed projection.
    // Do not infer files or elapsed time from visible message/step counts.
    val stepTraces = state.stepTraces
    val changedFiles = state.changedFiles
    val displayedMetrics = if (statusActive && activityRunId != null && activityRunId != state.runMetrics.runId) {
        RunMetricsUiState(status = state.runStatus)
    } else state.runMetrics
    val runMetrics = displayedMetrics.copy(
        status = state.runStatus,
        toolCallsCount = stepTraces.size,
        filesChangedCount = changedFiles.size,
    )

    // This presentation survives a partially reversed Back. Do not reset its
    // viewport on Close: the outgoing page must retain exactly what was read.
    // After a completed exit the child unmounts, so a fresh entry starts anew.
    LaunchedEffect(state.chatOpen, state.sessionId, state.historyLoading, state.timelineSessionId, turnGroups.size, entryAnchorIndex, initialLocalTimeline) {
        val sessionId = state.sessionId
        if (state.chatOpen && sessionId != null && !state.historyLoading &&
            timelineBelongsToCurrentSession && initiallyPositionedSessionId != sessionId &&
            (turnGroups.isEmpty() || initialLocalTimeline)) {
            // An empty chat is ready for a new turn, not restored reading.
            // Mark it before the first streamed message can trigger restoration.
            initiallyPositionedSessionId = sessionId
            if (userScrollGeneration == 0L) scrollMode = ChatScrollMode.Following
            return@LaunchedEffect
        }
        if (
            state.chatOpen &&
            sessionId != null &&
            !state.historyLoading &&
            timelineBelongsToCurrentSession &&
            initiallyPositionedSessionId != sessionId &&
            turnGroups.isNotEmpty()
        ) {
            // Start a restored conversation at the beginning of its newest
            // reply. Pinning a tall terminal reply to the bottom exposed a
            // clipped fragment of the preceding turn beneath the fixed
            // toolbar, which made the first screen feel broken. New output
            // still follows the tail after the user sends or resumes work.
            // Set the reader mode before the first layout frame so the
            // follow-tail effect cannot race this restored position.
            scrollMode = ChatScrollMode.Detached
            sessionEntryBottomPinActive = false
            val restorationTarget = entryAnchorIndex
            // Prepare the loaded snapshot, including offscreen older replies:
            // scrolling must not shrink them to provisional loading rows and
            // then grow them back while the reader's gesture is in progress.
            // The viewport is published after real blocks have been laid out,
            // not after an arbitrary three frames.
            fun documentsAt(indices: List<Int>) = indices.flatMap { index ->
                val turn = turnGroups.getOrNull(index) ?: return@flatMap emptyList()
                val replies = turn.agentMessages.ifEmpty { listOfNotNull(turn.finalAnswer ?: turn.streamingAnswer) }
                    .map { if (it.completed) it.text else autoCloseMarkdownSyntax(it.text) }
                replies + turn.plans.mapNotNull { it.bodyMarkdown.trim().takeIf(String::isNotEmpty) }
            }.distinct()
            val anchorIndices = ((restorationTarget - 2).coerceAtLeast(0)..(restorationTarget + 2).coerceAtMost(turnGroups.lastIndex)).toList()
            val anchorDocs = documentsAt(anchorIndices)
            entryDocuments = entryDocuments + prepareMarkdownDocuments(anchorDocs)
            // A clock delay alone cannot prove that the prepared documents
            // reached the LazyColumn's composition. Wait for that actual apply
            // before forcing its anchor measurement.
            snapshotFlow { appliedEntryDocuments === entryDocuments }.first { it }
            if (userScrollGeneration == 0L && !listState.isScrollInProgress) {
                listState.scrollToItem(restorationTarget, 0)
            }
            // Allow the measured anchor to draw while still unpublished. Short
            // exchanges naturally clamp/backfill; tall replies retain the top.
            withFrameNanos { }
            initiallyPositionedSessionId = sessionId
            val remainingIndices = turnGroups.indices
                .filter { it !in anchorIndices }
                .sortedBy { kotlin.math.abs(it - restorationTarget) }
            if (remainingIndices.isNotEmpty()) {
                val remainingDocs = documentsAt(remainingIndices)
                if (remainingDocs.isNotEmpty()) {
                    launch {
                        val preparedRemaining = prepareMarkdownDocuments(remainingDocs)
                        if (state.sessionId == sessionId && preparedRemaining.isNotEmpty()) {
                            entryDocuments = entryDocuments + preparedRemaining
                        }
                    }
                }
            }
        }
    }
    val entryPreparing = turnGroups.isNotEmpty() && !initialLocalTimeline &&
        initiallyPositionedSessionId != state.sessionId
    val readingPreparing = historyTransitioning || entryPreparing
    val readingReveal by animateFloatAsState(
        targetValue = if (readingPreparing) 0f else 1f,
        animationSpec = tween(motionPolicy().duration(220), easing = FastOutSlowInEasing),
        label = "chat_preparing_to_reading",
    )

    val latestHasOlder = rememberUpdatedState(state.hasOlder)
    val latestLoadingOlder = rememberUpdatedState(state.loadingOlder)
    val latestPositionedSession = rememberUpdatedState(initiallyPositionedSessionId)
    val historyHead = state.timelineItems.firstOrNull()?.id
    LaunchedEffect(
        state.chatOpen,
        state.sessionId,
        initiallyPositionedSessionId,
        state.loadingOlder,
        state.hasOlder,
        historyHead,
        olderTimelineAnchor?.itemKey,
        organizationCollapsed,
    ) {
        if (organizationCollapsed || historyHead == null) return@LaunchedEffect
        snapshotFlow {
            // Paging can finish before its rows arrive. Wait for the new head
            // or another reader gesture before requesting that page again.
            if (requestedHistoryHead == historyHead) return@snapshotFlow null
            val layoutInfo = listState.layoutInfo
            val last = layoutInfo.visibleItemsInfo.lastOrNull()
            TimelineViewportSignal(
                firstVisibleItemIndex = listState.firstVisibleItemIndex,
                lastVisibleItemIndex = last?.index ?: -1,
                lastVisibleItemEnd = last?.let { it.offset + it.size } ?: 0,
                totalItemsCount = layoutInfo.totalItemsCount,
                viewportEndOffset = layoutInfo.viewportEndOffset - layoutInfo.afterContentPadding,
                hasScrollRange = listState.canScrollBackward || listState.canScrollForward,
            )
        }.collect { viewport ->
            if (viewport == null) return@collect
            val sessionId = state.sessionId
            if (
                !state.chatOpen ||
                sessionId == null ||
                latestPositionedSession.value != sessionId ||
                !latestHasOlder.value ||
                latestLoadingOlder.value ||
                olderTimelineAnchor != null ||
                !shouldRequestOlderTimelineForViewport(
                    firstVisibleItemIndex = viewport.firstVisibleItemIndex,
                    lastVisibleItemIndex = viewport.lastVisibleItemIndex,
                    lastVisibleItemEnd = viewport.lastVisibleItemEnd,
                    totalItemsCount = viewport.totalItemsCount,
                    viewportEndOffset = viewport.viewportEndOffset,
                    hasScrollRange = viewport.hasScrollRange,
                )
            ) return@collect
            if (viewport.firstVisibleItemIndex !in latestTurnGroups.value.indices) return@collect
            val visible = listState.layoutInfo.visibleItemsInfo.firstOrNull {
                it.index == viewport.firstVisibleItemIndex
            } ?: return@collect
            // Use the same item and coordinate system as LazyColumn. The first
            // item drawn behind the header can precede the actual reading anchor.
            olderTimelineAnchor = OlderTimelineAnchor(
                itemKey = visible.key as? String ?: return@collect,
                index = visible.index,
                offset = listState.firstVisibleItemScrollOffset,
                stationaryGeneration = userScrollGeneration.takeUnless { listState.isScrollInProgress || readerDragging },
            )
            requestedHistoryHead = historyHead
            onEvent(WorkbenchEvent.LoadOlderTimeline)
        }
    }

    LaunchedEffect(turnGroups, state.loadingOlder, organizationCollapsed) {
        if (organizationCollapsed) {
            olderTimelineAnchor = null
            return@LaunchedEffect
        }
        val anchor = olderTimelineAnchor ?: return@LaunchedEffect
        if (state.loadingOlder) return@LaunchedEffect
        try {
            // Stable keys normally preserve the reader's position. Only repair a
            // large prepend that moved the key outside LazyColumn's lookup range.
            // A loading-state change alone must never start a scroll.
            val restoredIndex = turnRenderKeys.indexOf(anchor.itemKey)
            if (restoredIndex <= anchor.index || scrollMode != ChatScrollMode.Detached) return@LaunchedEffect
            withFrameNanos { }
            if (anchor.stationaryGeneration == userScrollGeneration && !readerDragging &&
                !listState.isScrollInProgress && scrollMode == ChatScrollMode.Detached &&
                listState.firstVisibleItemIndex != restoredIndex) {
                listState.scrollToItem(restoredIndex, anchor.offset)
            }
        } finally {
            if (olderTimelineAnchor == anchor) olderTimelineAnchor = null
        }
    }

    LaunchedEffect(state.approval?.id) {
        if (state.approval == null) approvalCollapsed = false
        if (!state.historyLoading && timelineBelongsToCurrentSession && state.approval != null && turnGroups.isNotEmpty() && scrollMode == ChatScrollMode.Following) {
            // 审批卡要用户看到：放掉飞顶停靠，让位给动画滚到底部的请求。
            turnDock = null
            turnDockSpacerPx = 0
            turnDockDetached = false
            state.sessionId?.let { requestLatestViewport(it, animate = true) }
        }
    }

    var imeSettling by remember { mutableStateOf(false) }

    // Markdown, the input dock and a cached conversation can finish measuring
    // in different frames. Observe the settled end of a short restored turn,
    // but never attach from a layout change once the reader has scrolled.
    LaunchedEffect(listState, initiallyPositionedSessionId, userScrollGeneration == 0L) {
        val sessionId = initiallyPositionedSessionId ?: return@LaunchedEffect
        if (sessionId != state.sessionId || userScrollGeneration != 0L) return@LaunchedEffect
        snapshotFlow {
            latestChatOpen.value && !latestHistoryLoading.value &&
                userScrollGeneration == 0L && !readerDragging && !listState.isScrollInProgress &&
                latestContentItemCount.value > 0 && listState.layoutInfo.totalItemsCount >= latestContentItemCount.value &&
                olderTimelineAnchor == null && isAtBottom && !listState.canScrollForward
        }.first { it }
        if (userScrollGeneration == 0L && scrollMode == ChatScrollMode.Detached) {
            scrollMode = ChatScrollMode.Following
        }
    }

    // After a gesture, only reader motion can resume following.
    LaunchedEffect(readerReachedTail, readerDragging, listState.isScrollInProgress, isAtBottom) {
        if (readerReachedTail && !readerDragging && !listState.isScrollInProgress) {
            readerReachedTail = false
            if (isAtBottom && !listState.canScrollForward && scrollMode == ChatScrollMode.Detached) {
                scrollMode = ChatScrollMode.Following
                turnDockDetached = false
            }
        }
    }

    LaunchedEffect(state.chatOpen, state.sessionId, state.historyLoading, state.timelineSessionId, turnGroups.size, state.loadingOlder, turnDock) {
        if (state.chatOpen && !state.historyLoading && timelineBelongsToCurrentSession && initiallyPositionedSessionId == state.sessionId && !state.loadingOlder && olderTimelineAnchor == null && scrollMode == ChatScrollMode.Following && turnGroups.isNotEmpty() && turnDock == null) {
            state.sessionId?.let { requestLatestViewport(it) }
        }
    }

    // A streamed reply grows within one existing lazy item. Item count alone
    // cannot trigger tail following. Observe measured size, not scroll offset,
    // so our own scroll does not feed back into another request.
    LaunchedEffect(
        state.sessionId, state.chatOpen, state.historyLoading, timelineBelongsToCurrentSession,
        scrollMode, turnDock, turnDockDetached, readerDragging, olderTimelineAnchor,
    ) {
        val sessionId = state.sessionId ?: return@LaunchedEffect
        if (scrollMode != ChatScrollMode.Following || turnDock != null || turnDockDetached ||
            readerDragging || olderTimelineAnchor != null) return@LaunchedEffect
        snapshotFlow {
            val layout = listState.layoutInfo
            val tailIndex = latestContentItemCount.value - 1
            val tail = layout.visibleItemsInfo.firstOrNull { it.index == tailIndex }
            // Only dispatch for measured content. A new item outside the
            // visible range has a null size both before and after layout.
            Triple(if (layout.totalItemsCount > tailIndex) tailIndex else -1,
                tail?.size, layout.viewportEndOffset - layout.afterContentPadding)
        }.collect { geometry ->
            if (geometry.first >= 0 && state.chatOpen && !state.historyLoading && timelineBelongsToCurrentSession) {
                requestLatestViewport(sessionId)
            }
        }
    }

    val hostName = remember(state.activeRemoteTargetId, state.remoteTargets, state.computers) {
        activeComputerDisplayName(
            activeTargetId = state.activeRemoteTargetId,
            remoteTargets = state.remoteTargets,
            computers = state.computers,
            fallback = "This computer",
        )
    }

    val dockGeometry = remember { ChatDockGeometry() }
    // The dismissal layer lives outside the moving conversation shell. Its
    // hit region must end at the placed dock, even during a capsule resize.
    var dockTopInRoot by remember { mutableFloatStateOf(0f) }
    val topControlGeometry = remember(state.sessionId) { ChatTopControlGeometry() }
    var composerExpanded by chatEdits.expanded
    // Queue rows are server-owned. Keep only the edit intent locally so the
    // original row remains durable until the user explicitly sends its edit.
    var editingQueuedMessageId by remember(state.sessionId) { mutableStateOf<String?>(null) }
    var editingQueuedOriginalText by remember(state.sessionId) { mutableStateOf<String?>(null) }
    var editingQueuedAttachmentCount by remember(state.sessionId) { mutableIntStateOf(0) }
    var composerFullscreen by chatEdits.fullscreen
    val composerFullscreenProgress by animateFloatAsState(
        targetValue = if (composerFullscreen) 1f else 0f,
        animationSpec = tween(motionPolicy().duration(300), easing = FastOutSlowInEasing),
        label = "composer_fullscreen_geometry",
    )
    val composerFullscreenActive = composerFullscreen || composerFullscreenProgress > 0f
    // The breathing room below the visible shell belongs to the dock, not to
    // a second strip of transcript. Share it with the reading edge; glass keeps
    // sampling the complete pre-mask document underneath.
    val composerBottomSpacing = 12.dp - 4.dp * composerFullscreenProgress
    LaunchedEffect(state.approval?.id) {
        // A newly raised approval must remain reachable instead of hiding
        // behind an editor whose send action has just become disabled.
        if (state.approval != null) composerFullscreen = false
    }
    // The pending action stays visible next to the queue until explicitly opened.
    var approvalDockExpanded by remember(state.approval?.id) { mutableStateOf(false) }
    val dockQueuedMessages = remember(queuedMessages, editingQueuedMessageId) {
        queuedMessages.filterNot { it.id == editingQueuedMessageId }
    }
    // An explicitly opened editor owns the dock until closed. Pending actions
    // stay in the model and return unchanged, including unsent question replies.
    val goalCardExpanded = state.goalDialogOpen
    val dismissDockCard: (() -> Unit)? = when {
        composerFullscreenActive -> null
        goalCardExpanded -> ({ onEvent(WorkbenchEvent.CloseGoalDialog) })
        state.approval != null && approvalDockExpanded -> ({ approvalDockExpanded = false })
        else -> null
    }
    // Existing queue entries load quietly. Only a newly accepted message in
    // this Session opens the island automatically; a newer message restarts
    // its short expanded dwell, while a manual expand cancels that timer.
    var queueDockExpanded by remember(state.sessionId) { mutableStateOf(false) }
    var asyncQuestionDockExpanded by remember(state.sessionId) { mutableStateOf(false) }
    LaunchedEffect(pendingAsyncQuestions.size) {
        if (pendingAsyncQuestions.isEmpty()) asyncQuestionDockExpanded = false
    }
    var seenQueueIds by remember(state.sessionId) {
        mutableStateOf(state.queuedMessages.map { it.id }.toSet())
    }
    var queueAutoCollapseGeneration by remember(state.sessionId) { mutableIntStateOf(0) }
    LaunchedEffect(state.sessionId, state.queuedMessages) {
        val currentIds = state.queuedMessages.map { it.id }.toSet()
        if (currentIds.any { it !in seenQueueIds } && state.approval == null) {
            queueDockExpanded = true
            asyncQuestionDockExpanded = false
            queueAutoCollapseGeneration += 1
        }
        if (currentIds.isEmpty()) queueDockExpanded = false
        seenQueueIds = currentIds
    }
    LaunchedEffect(queueAutoCollapseGeneration, state.approval?.id) {
        if (queueAutoCollapseGeneration > 0 && state.approval == null) {
            kotlinx.coroutines.delay(3_600)
            queueDockExpanded = false
            queueAutoCollapseGeneration = 0
        }
    }
    LaunchedEffect(state.approval?.id) {
        if (state.approval != null) {
            queueDockExpanded = false
            asyncQuestionDockExpanded = false
            queueAutoCollapseGeneration = 0
        }
    }
    // Top run-details Dynamic Island: the header title capsule expands in
    // place into the run panorama card (replaces the phone bottom sheet).
    val runIslandExpanded = runSheetOpen
    fun openRunIsland() = onSetRunSheetOpen(true)
    fun dismissRunIsland() = onSetRunSheetOpen(false)
    var composerBounds by remember { mutableStateOf(Rect.Zero) }
    var chatCoordinates by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    val statusBarTop = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues().calculateTopPadding()
    val topControlsHeight = statusBarTop + 56.dp
    val scrollThresholdPx = with(density) { 24.dp.roundToPx() }
    val decisionKey = activeDecision?.let { "active_decision_${it.id}" }
    val showDecisionJump by remember(listState, decisionKey, scrollThresholdPx) {
        derivedStateOf {
            if (decisionKey == null) return@derivedStateOf false
            val info = listState.layoutInfo
            val question = info.visibleItemsInfo.firstOrNull { it.key == decisionKey }
            // Reserve the shortcut only when the question is off screen.
            // A second action over the answer form can cover its last row.
            question == null || question.offset + scrollThresholdPx >=
                info.viewportEndOffset - info.afterContentPadding
        }
    }
    val isScrolledPastHeader by remember {
        derivedStateOf {
            listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > scrollThresholdPx
        }
    }
    var targetOpen by rememberSaveable(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    var findOpen by rememberSaveable(state.chatTargetId, state.sessionId) { mutableStateOf(false) }
    var revisingPlan by remember(state.chatTargetId, state.activeRemoteTargetId, state.sessionId) {
        mutableStateOf<TimelineItem.Plan?>(null)
    }
    val unsubmittedDraft = state.sessionId == null && state.pendingTurn == null
    val conversationTargetId = state.chatTargetId ?: state.activeRemoteTargetId
    val hasDraftContent = unsubmittedDraft && (state.composerText.isNotBlank() || attachments.isNotEmpty())
    val draftPreparing = state.runtimeResolving || state.connection != AgentConnectionStatus.Connected
    // A reconnect also revalidates the runtime. Keep an explicit, non-sending reminder
    // until this draft changes, even when the connection banner clears between taps.
    var draftWaited by remember(conversationTargetId, hasDraftContent, state.composerText, attachments) {
        mutableStateOf(hasDraftContent && draftPreparing)
    }
    LaunchedEffect(hasDraftContent, draftPreparing) {
        if (hasDraftContent && draftPreparing) draftWaited = true
    }
    val canChooseProject = unsubmittedDraft && state.draftTargetMatches && conversationTargetId == state.activeRemoteTargetId
    LaunchedEffect(canChooseProject) { if (!canChooseProject) targetOpen = false }
    val currentProjectName = remember(state.projects, state.sessions, state.sessionId, state.chatTargetId,
        state.activeRemoteTargetId, state.draftProjectId) {
        if (state.sessionId != null) {
            // The browsed project can differ from the open conversation. The
            // project catalog belongs to the active computer, so do not use it
            // to label a split-view conversation on a different computer.
            if (conversationTargetId != state.activeRemoteTargetId) null
            else state.sessions.firstOrNull { it.id == state.sessionId }?.projectId
                ?.let { id -> state.projects.firstOrNull { it.id == id }?.name }
        } else if (conversationTargetId == state.activeRemoteTargetId) {
            state.projects.find { it.id == state.draftProjectId }?.name
        } else null
    }
    val currentDeviceName = remember(state.computers, state.remoteTargets, conversationTargetId) {
        state.remoteTargets.firstOrNull { it.instanceId == conversationTargetId }?.label
            ?: state.computers.firstOrNull { it.id == conversationTargetId }?.name
            ?: conversationTargetId
            ?: state.computers.firstOrNull { it.connected }?.name
            ?: state.remoteTargets.firstOrNull()?.label
            ?: state.computers.firstOrNull()?.name
    }
    var collaborationSettingsOpen by remember(organizationUiScope) { mutableStateOf(false) }
    val showChatConnectionPill = shouldShowChatConnectionPill(
        connection = state.connection,
        activeRemoteTargetId = state.activeRemoteTargetId,
    )
    val showChatConnectionBanner = shouldShowChatConnectionBanner(
        connection = state.connection,
        activeRemoteTargetId = state.activeRemoteTargetId,
    )
    val hasChatAttentionOrError = hasVisibleChatErrorSurface(
        error = state.error,
        listActionError = state.listActionError,
        chatOpen = true,
        chatConnection = state.connection,
        activeRemoteTargetId = state.activeRemoteTargetId,
    )
    val chatHeaderExtraTop = when {
        showChatConnectionBanner -> 68.dp
        showChatConnectionPill -> 26.dp
        else -> 0.dp
    }
    val turnDockSpacerDp = with(density) { turnDockSpacerPx.toDp() }
    val conversationPadding = remember(dockGeometry, density, topControlsHeight, organizationHasCollaborators, organizationCollapsed, chatHeaderExtraTop, unsubmittedDraft) {
        if (organizationCollapsed) dockGeometry.padding(density, extraBottom = 32.dp)
        // Keep the same 7 / 9 dp reading insets as the web draft. The suggestion
        // rows scale with the space inside both insets, including a raised keyboard.
        else if (unsubmittedDraft) dockGeometry.padding(density, top = statusBarTop + 76.dp + chatHeaderExtraTop, extraBottom = 9.dp)
        else dockGeometry.padding(
            density,
            top = (if (organizationHasCollaborators) 56.dp else topControlsHeight + 8.dp) + chatHeaderExtraTop,
            extraBottom = 16.dp,
        )
    }
    val jumpPadding = remember(dockGeometry, density) {
        dockGeometry.padding(density, extraBottom = 12.dp)
    }

    val jumpMotion = motionPolicy()
    val latestReplySignal = remember(turnGroups) {
        turnGroups.asReversed().firstNotNullOfOrNull { turn ->
            val reply = turn.agentMessages.lastOrNull { it.text.isNotBlank() }
                ?: turn.finalAnswer?.takeIf { it.text.isNotBlank() }
                ?: turn.streamingAnswer?.takeIf { it.text.isNotBlank() }
            val plan = turn.plans.lastOrNull { it.isVisiblePlan() }
            if (plan != null && (reply == null || plan.seq > reply.seq)) {
                TimelineReplySignal(turn.userPrompt?.requestId ?: turn.userPrompt?.id ?: turn.requestId ?: plan.runId ?: turn.id, plan.seq)
            } else reply?.let {
                TimelineReplySignal(turn.userPrompt?.requestId ?: turn.userPrompt?.id ?: turn.requestId ?: it.runId ?: turn.id, it.seq)
            }
        }
    }
    val readingObscured = !state.chatOpen || readingPreparing || state.loadingOlder || olderTimelineAnchor != null ||
            imeSettling || programmaticDockScroll ||
            composerFullscreenActive || revisingPlan != null || state.runtimePickerOpen || state.effortPickerOpen ||
            composerActionSheetOpen || runIslandExpanded || state.sessionMenuOpen || dismissDockCard != null
    val lifecycle = LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsStateWithLifecycle()
    val readTarget = state.chatTargetId ?: state.activeRemoteTargetId
    val unread = remember(state.sessions, state.sessionId) {
        state.sessions.firstOrNull { it.id == state.sessionId &&
            (it.lastAssistantMessageAt ?: 0L) > (it.lastReviewedAt ?: 0L) }
    }
    // A restored long answer starts at its first line. Opening the page or
    // preloading a background device must never acknowledge the unseen tail.
    val tailInView = unread != null && readTarget != null && readTarget == state.activeRemoteTargetId &&
        !readingObscured && !organizationCollapsed && !state.visibleHistoryStale && state.visibleHistoryLoaded &&
        state.timelineSessionId == unread.id && initiallyPositionedSessionId == unread.id &&
        state.runStatus != AgentRunStatus.Working && state.runStatus != AgentRunStatus.WaitingApproval &&
        latestReplySignal != null && isAtBottom && !listState.isScrollInProgress &&
        lifecycle.value == Lifecycle.State.RESUMED && LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(tailInView, readTarget, unread?.id, unread?.lastAssistantMessageAt, latestReplySignal) {
        if (tailInView && unread != null && readTarget != null) {
            val stamp = unread.lastAssistantMessageAt ?: return@LaunchedEffect
            delay(400)
            onEvent(WorkbenchEvent.MarkSessionRead(unread.id, readTarget, stamp))
        }
    }
    val jumpHint = rememberTimelineJumpHint(
        sessionKey = state.activeRemoteTargetId to state.sessionId,
        listState = listState,
        contentItemCount = timelineContentItemCount,
        suppressed = readingObscured,
        reply = latestReplySignal,
        baselineReplies = historyTransitioning || entryPreparing || state.loadingOlder,
        enterMillis = jumpMotion.duration(120),
    )
    var returnToBottomJob by remember(listState) { mutableStateOf<Job?>(null) }
    DisposableEffect(listState) { onDispose { returnToBottomJob?.cancel() } }
    val jumpGestureConnection = remember(listState, jumpHint) {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput && available.y != 0f) {
                    userScrollGeneration++
                    if (available.y > 0f && olderTimelineAnchor == null && !latestLoadingOlder.value) {
                        requestedHistoryHead = null
                    }
                    readerReachedTail = false
                    readerFlingGeneration = null
                    returnToBottomJob?.cancel()
                    automaticViewportJob?.cancel()
                    jumpHint.userScrolled()
                    if (available.y > 0f || scrollMode != ChatScrollMode.Following || listState.canScrollForward) {
                        scrollMode = ChatScrollMode.Detached
                        if (turnDock != null) turnDockDetached = true
                    }
                }
                return Offset.Zero
            }

            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
                val readerFling = source == NestedScrollSource.SideEffect && !programmaticDockScroll &&
                    readerFlingGeneration == userScrollGeneration
                if (scrollMode == ChatScrollMode.Detached && consumed.y != 0f &&
                    (source == NestedScrollSource.UserInput || readerFling)) {
                    // A short reply can be fully visible while the docking spacer
                    // still leaves most of a screen to scroll. Do not snap across it.
                    readerReachedTail = consumed.y < 0f && !listState.canScrollForward && isAtBottom
                }
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                readerFlingGeneration = userScrollGeneration.takeIf {
                    scrollMode == ChatScrollMode.Detached && available.y != 0f
                }
                return Velocity.Zero
            }

            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                readerFlingGeneration = null
                return Velocity.Zero
            }
        }
    }

    val imeInsets = WindowInsets.ime
    val organizationImeVisible = imeInsets.getBottom(density) > 0
    BackHandler(enabled = organizationHasCollaborators && organizationExpanded && !organizationImeVisible) {
        if (organizationFromRoot && !organizationRootVisible) organizationRevealRoot = true
        else organizationExpanded = false
    }
    // The dock is excluded from the list viewport below. Retain only a small
    // in-list breathing space so its own inset is not counted twice.
    val targetBottomPadding = 24.dp
    val animatedBottomPadding by animateDpAsState(
        targetValue = targetBottomPadding,
        animationSpec = spring(
            dampingRatio = 0.85f,
            stiffness = 380f,
        ),
        label = "chatBottomClearance",
    )
    // 发送飞顶武装：本端发送产生的 pending turn 出现时，建立视口顶停靠并起飞。
    // Retry（Failed→Sending 同 requestId）不重武装：停靠若还活着就继续用。
    val dockMotion = motionPolicy()
    LaunchedEffect(state.sessionId, state.pendingTurn?.requestId, organizationCollapsed) {
        if (organizationCollapsed) {
            armedSendComposerTopPx = null
            return@LaunchedEffect
        }
        val pending = state.pendingTurn ?: return@LaunchedEffect
        val sessionId = state.sessionId ?: return@LaunchedEffect
        if (pending.state != PendingTurnState.Sending) return@LaunchedEffect
        if (turnDock?.requestId == pending.requestId) return@LaunchedEffect
        val launchTop = armedSendComposerTopPx ?: return@LaunchedEffect
        armedSendComposerTopPx = null
        // Sending is an explicit request to resume following this new turn,
        // even when the previous conversation was opened in reading mode.
        initiallyPositionedSessionId = sessionId
        scrollMode = ChatScrollMode.Following
        turnDock = TurnDockState(sessionId, pending.requestId)
        turnDockDetached = false
        if (dockMotion.preference == MotionPreference.None) return@LaunchedEffect
        dockFlight.launchComposerTopPx = launchTop
        dockFlight.bubbleTopPx = Int.MAX_VALUE
        dockFlight.progress.snapTo(0f)
        dockFlight.activeRequestId = pending.requestId
    }

    // 飞行进度跑通行外的共享 Animatable：380ms cubic-bezier(0.16,1,0.3,1)，
    // 与 web WAAPI 实现同曲线同时长；pending 行在 ACK 早到时被换血，提交后的
    // 用户消息行接力绘制同一段进度，视觉上等于 web 的元素身份不换。
    LaunchedEffect(dockFlight.activeRequestId) {
        if (dockFlight.activeRequestId == null) return@LaunchedEffect
        dockFlight.progress.animateTo(
            1f,
            tween(durationMillis = dockMotion.duration(380), easing = TurnFlightEasing),
        )
        dockFlight.activeRequestId = null
    }

    // 停靠执行器：把 turn 顶边压到视口顶 24dp；尾随 spacer 提供精确滚动余量
    // （web 的 turn runway 零余量不变量）。内容在下方生长时锚点不动、只收缩
    // spacer；turn 高过一屏（spacer 归零仍放不下）时交还 Following 滚到底。
    LaunchedEffect(turnDock, organizationCollapsed) {
        if (organizationCollapsed) return@LaunchedEffect
        val dock = turnDock ?: return@LaunchedEffect
        val requestId = dock.requestId
        val topGapPx = with(density) { TurnDockTopMargin.roundToPx() }
        val spacingPx = with(density) { AgentoSpacing.Block.roundToPx() }
        var dockedOnce = false
        snapshotFlow {
            val entries = latestTurnGroups.value
            val layout = listState.layoutInfo
            val anchorIndex = resolveTurnDockAnchorIndex(entries, requestId)
            val anchorInfo = layout.visibleItemsInfo.firstOrNull { it.index == anchorIndex }
            val lastContent = layout.visibleItemsInfo.lastOrNull { it.key != TurnDockSpacerKey }
            val first = layout.visibleItemsInfo.firstOrNull()
            TurnDockSignal(
                anchorIndex = anchorIndex,
                anchorTop = anchorInfo?.offset ?: Int.MIN_VALUE,
                anchorSize = anchorInfo?.size ?: 0,
                lastContentEnd = if (lastContent != null && anchorIndex >= 0 && lastContent.index >= anchorIndex) {
                    lastContent.offset + lastContent.size
                } else {
                    Int.MIN_VALUE
                },
                viewportHeightPx = layout.viewportEndOffset - layout.viewportStartOffset,
                atAbsoluteTop = first == null || (first.index == 0 && first.offset >= 0),
                // 在 flow 里读：脱离/吸附翻转本身也要触发执行器重评，
                // 否则停住的手停在吸附线上时没人归位。
                detached = turnDockDetached,
            )
        }.collect { signal ->
            if (!state.chatOpen || state.historyLoading || !timelineBelongsToCurrentSession) return@collect
            if (signal.anchorIndex < 0) return@collect
            val topInsetPx = with(density) { (topControlsHeight + AgentoSpacing.Block).roundToPx() }
            val bottomInsetPx = dockGeometry.heightPx + with(density) { (animatedBottomPadding + 8.dp).roundToPx() }
            val contentHeightPx = signal.viewportHeightPx - topInsetPx - bottomInsetPx
            if (contentHeightPx <= 0) return@collect

            if (signal.detached || turnDockDetached || scrollMode != ChatScrollMode.Following) {
                // 用户滚走后的暂时脱离：只维护 spacer 余量、不碰滚动位置；
                // 满屏也不交还 Following——交还即立刻滚到底，等于抢滚动。
                // 回到尾部恢复吸附后，走下面的正常稳态（重停靠或满屏交接）。
                if (signal.anchorTop == Int.MIN_VALUE) return@collect
                val turnHeight = if (signal.lastContentEnd > signal.anchorTop) {
                    signal.lastContentEnd - signal.anchorTop
                } else {
                    signal.anchorSize
                }
                if (turnHeight + topGapPx > contentHeightPx) {
                    if (turnDockSpacerPx != 0) turnDockSpacerPx = 0
                } else {
                    val candidate = (contentHeightPx - topGapPx - turnHeight - spacingPx).coerceAtLeast(0)
                    if (candidate != turnDockSpacerPx) turnDockSpacerPx = candidate
                }
                return@collect
            }

            if (signal.anchorTop == Int.MIN_VALUE) {
                // 锚点还没被组合（刚追加到视口外）：直接滚到位，顺带让它完成测量。
                programmaticDockScroll = true
                try {
                    listState.scrollToItem(signal.anchorIndex, -topGapPx)
                } finally {
                    programmaticDockScroll = false
                }
                return@collect
            }

            val turnHeight = if (signal.lastContentEnd > signal.anchorTop) {
                signal.lastContentEnd - signal.anchorTop
            } else {
                signal.anchorSize
            }
            // 满屏判定先行：交还 Following 后由它滚到底（filledScreen 出画是设计行为）。
            if (turnHeight + topGapPx > contentHeightPx) {
                turnDockSpacerPx = 0
                turnDock = null
                state.sessionId?.let { requestLatestViewport(it) }
                return@collect
            }

            val candidate = (contentHeightPx - topGapPx - turnHeight - spacingPx).coerceAtLeast(0)
            if (candidate != turnDockSpacerPx) turnDockSpacerPx = candidate

            // 锚点漂移才滚动：下方生长不移动锚点，与 web 的零重滚一致。
            val drift = signal.anchorTop - topGapPx
            if (drift > 0 && !signal.atAbsoluteTop) {
                programmaticDockScroll = true
                try {
                    listState.scrollToItem(signal.anchorIndex, -topGapPx)
                    // 钳住 = spacer 还差一点（padding 语义的公式误差）。滚完当场
                    // 量残差补进 spacer：下一帧锚点即归位，避免可见的「停靠半路」。
                    val settled = listState.layoutInfo.visibleItemsInfo
                        .firstOrNull { it.index == signal.anchorIndex }
                    val residual = (settled?.offset ?: topGapPx) - topGapPx
                    if (residual > 0) turnDockSpacerPx += residual
                } finally {
                    programmaticDockScroll = false
                }
            } else if (drift == 0) {
                dockedOnce = true
                // 已停靠且 spacer 归零后 spacer 仍不在视口内 = 停靠态下内容还在长，
                // 已到满屏边界，交还 Following（与满屏判定同一稳态）。
                if (dockedOnce && turnDockSpacerPx == 0 && !signal.atAbsoluteTop) {
                    val layout = listState.layoutInfo
                    val spacerInfo = layout.visibleItemsInfo.firstOrNull { it.key == TurnDockSpacerKey }
                    val spacerVisible = spacerInfo != null &&
                        spacerInfo.offset < layout.viewportEndOffset &&
                        spacerInfo.offset + spacerInfo.size > layout.viewportStartOffset
                    if (!spacerVisible) {
                        turnDock = null
                        state.sessionId?.let { requestLatestViewport(it) }
                    }
                }
            }
        }
    }

    // 换会话即作废飞顶状态：锚点、spacer、脱离标记、飞行进度全部回收。
    LaunchedEffect(state.sessionId) {
        turnDock = null
        turnDockSpacerPx = 0
        turnDockDetached = false
        armedSendComposerTopPx = null
        dockFlight.activeRequestId = null
    }

    // Anchor once per dock target change. Watching animatedBottomPadding made
    // this effect snap the list on every spring frame, which was visible as a
    // transcript jump while the composer or IME settled.
    LaunchedEffect(state.chatOpen, state.sessionId, state.historyLoading, sessionEntryBottomPinActive, targetBottomPadding, turnGroups.isNotEmpty(), turnDock) {
        if (
            state.chatOpen &&
            sessionEntryBottomPinActive &&
            !state.historyLoading &&
            timelineBelongsToCurrentSession &&
            initiallyPositionedSessionId == state.sessionId &&
            scrollMode == ChatScrollMode.Following &&
            turnGroups.isNotEmpty() &&
            turnDock == null
        ) {
            state.sessionId?.let { requestLatestViewport(it) }
        }
    }

    val showComposerSuggestions = turnGroups.isEmpty() &&
        (state.sessionId == null || state.visibleHistoryLoaded) &&
        !showActiveRunAction && state.stopRequest == StopRequestState.None &&
        !historyTransitioning && state.error == null && !state.voice.recording &&
        !state.voice.processing && (state.activeRemoteTargetId != null || state.connection == AgentConnectionStatus.Connected)
    val setupRequired = unsubmittedDraft && conversationTargetId == state.activeRemoteTargetId &&
        state.connection == AgentConnectionStatus.Connected && !state.runtimeResolving &&
        state.runtimeModelsError == null && (state.runtimeCatalog.tools.isEmpty() || state.runtimeUnavailable)
    val runtimeIdentity = com.andysagent.ragent.core.agentui.composerRuntimeIdentity(
        state.runtimeCatalog, state.runtimeTool, state.runtimeProvider, state.runtimeModel, state.runtimeSelectionDisplay,
    )
    val runtimeSummary = if (setupRequired) stringResource(R.string.ragent_home_setup)
    else if (runtimeIdentity.modelLabel.isNullOrBlank()) {
        val providerLabel = state.runtimeCatalog.tools.firstOrNull { it.id == runtimeIdentity.toolId }
            ?.providers?.firstOrNull { it.id == runtimeIdentity.providerId }?.label
        listOfNotNull(runtimeIdentity.toolLabel, providerLabel).joinToString(" · ")
    } else listOfNotNull(runtimeIdentity.toolLabel, runtimeIdentity.compactModelLabel).joinToString(" · ")
    var chipBounds by remember(state.chatTargetId) { mutableStateOf(Rect.Zero) }
    var plusBounds by remember { mutableStateOf(Rect.Zero) }
    var settingsFromChip by remember { mutableStateOf(false) }
    fun configureRuntime(fromChip: Boolean) {
        if (setupRequired) {
            onEvent(WorkbenchEvent.DismissRuntimeUnavailable)
            onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ModelProviders, returnToOrigin = true))
        } else {
            settingsFromChip = fromChip
            onEvent(WorkbenchEvent.OpenEffortPicker)
        }
    }
    val chipFlight = remember { Animatable(1f) }
    var flightStart by remember { mutableStateOf(Rect.Zero) }
    var flightLabel by remember { mutableStateOf("") }

    val latestTurnUserMessageId = remember(turnGroups, state.runStatus) {
        if (state.runStatus == AgentRunStatus.Working) {
            null
        } else {
            turnGroups.mapNotNull { it.userPrompt }
                .filterNot { it.isPending }
                .lastOrNull()?.id
        }
    }

    val imeCanFollow = rememberUpdatedState(state.chatOpen && !state.historyLoading && timelineBelongsToCurrentSession &&
        turnGroups.isNotEmpty() && scrollMode == ChatScrollMode.Following && turnDock == null)
    LaunchedEffect(imeInsets, listState, density) {
        // Insets change every platform animation frame. Observe them here,
        // without making the entire chat a composition-time inset consumer.
        snapshotFlow { imeInsets.getBottom(density) }.collectLatest {
            imeSettling = true
            if (imeCanFollow.value) {
                // Dock/reading geometry already shares a layout transaction.
                // Only defer the optional follow-tail scroll until IME settles.
                delay(120)
                if (imeCanFollow.value) latestSessionId.value?.let { requestLatestViewport(it) }
            }
            delay(220)
            imeSettling = false
        }
    }

    val colors = LocalRagentColors.current
    val historyLoadingLabel = stringResource(R.string.chat_history_loading)
    // This captures only the conversation canvas. Temporary controls sample
    // it locally, so their own surfaces defocus the transcript while the
    // activity behind them is merely dimmed by the modal scrim.
    val chatBackdrop = rememberGraphicsLayer()
    val readingEdgesBackdrop = rememberGraphicsLayer()
    var chatBackdropOrigin by remember { mutableStateOf(IntOffset.Zero) }
    // A GraphicsLayer receives its first display list during draw, while the
    // header and composer are composed in that same frame. Do not hand an
    // unrecorded layer to a material surface: wait for two frames (record,
    // then recompose) so the initial resting UI has the same defocus as an
    // interacted-with one.
    var chatBackdropReady by remember(state.sessionId) { mutableStateOf(false) }
    LaunchedEffect(state.sessionId) {
        withFrameNanos { }
        withFrameNanos { }
        chatBackdropReady = true
    }
    val chatBackdropForControls = chatBackdrop.takeIf { chatBackdropReady }
    // Modal windows live outside this Compose host. Capture the complete
    // in-window chat frame as well, so a sheet can locally defocus the dock
    // and header rather than letting them show through its transparent host.
    val chatModalBackdrop = rememberGraphicsLayer()
    // Recording a GraphicsLayer refreshes its display list, but Android does
    // not always invalidate an already-composited sibling RenderNode that uses
    // it as a blur source. Advance a version after the history canvas has had
    // one frame to record; the sampling draw phase reads the version and
    // invalidates only that leaf, not the whole chat composition.
    val chatBackdropRevision = remember(state.sessionId) { mutableIntStateOf(0) }
    val backdropIsMoving = remember(listState) { { listState.isScrollInProgress } }
    val backdropMotionResponse = rememberAgentoBackdropMotionResponse(backdropIsMoving)
    val readingNavigationInsets = WindowInsets.navigationBars
    val readingSystemInsets = com.andysagent.ragent.core.designsystem.remainingAppSystemBars()
    LaunchedEffect(state.sessionId) {
        withFrameNanos { }
        withFrameNanos { }
        chatBackdropRevision.intValue += 1
    }
    LaunchedEffect(listState, state.sessionId) {
        snapshotFlow {
            listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset
        }.collect {
            withFrameNanos { }
            chatBackdropRevision.intValue += 1
        }
    }
    LaunchedEffect(turnRenderKeys, state.sessionId, entryPreparing) {
        withFrameNanos { }
        chatBackdropRevision.intValue += 1
    }

    val dockContent: @Composable androidx.compose.foundation.layout.BoxScope.(Modifier) -> Unit = { dockMeasurement ->
        // Bottom dock: composer, queued turns, attachments, and approvals.
        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .onGloballyPositioned { dockTopInRoot = it.boundsInRoot().top }
                .then(dockMeasurement)
                // Paint the overlay before consuming system/IME insets so the
                // gesture area cannot reveal the transcript below fullscreen.
                .background(colors.canvas.copy(alpha = composerFullscreenProgress))
                // This dock is positioned in the edge-to-edge chat root, not
                // below an inset-consuming content container. Keep its top
                // clearance explicit, like the chat header's topControlsHeight.
                .padding(top = if (composerFullscreenActive) statusBarTop else 0.dp)
                // Expanding header children can temporarily be taller than
                // their animated parent. Never paint or hit-test that overflow
                // in the OS status area; keep the canvas outside this clip.
                .then(if (composerFullscreenActive) Modifier.clipToBounds() else Modifier)
                .navigationBarsPadding()
                .then(if (organizationCollapsed) Modifier else Modifier.imePadding())
                .padding(
                    start = AgentoSpacing.ComposerMargin * (1f - composerFullscreenProgress),
                    end = AgentoSpacing.ComposerMargin * (1f - composerFullscreenProgress),
                    bottom = composerBottomSpacing,
                )
                .zIndex(2.5f),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(if (unsubmittedDraft) 4.dp else 8.dp),
        ) {
            if (!composerFullscreenActive) {
            if (shouldShowChatStaleHistoryBar(
                    hasTurns = turnGroups.isNotEmpty(),
                    visibleHistoryStale = state.visibleHistoryStale,
                    showConnectionBanner = showChatConnectionBanner,
                    connection = state.connection,
                )
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        stringResource(R.string.chat_history_stale),
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.bodySmall,
                        color = LocalRagentColors.current.secondaryContent,
                    )
                    AgentoButton(
                        text = stringResource(R.string.project_retry),
                        onClick = { onEvent(WorkbenchEvent.RetryHistory) },
                        secondary = true,
                    )
                }
            }
            if (turnGroups.isEmpty() && state.sessionId != null && !state.visibleHistoryLoaded &&
                !historyTransitioning && state.error == null &&
                !showChatConnectionBanner && state.connection == AgentConnectionStatus.Connected) {
                Text(
                    stringResource(R.string.chat_history_unavailable),
                    style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.secondaryContent,
                )
                AgentoButton(
                    text = stringResource(R.string.project_retry),
                    onClick = { onEvent(WorkbenchEvent.RetryHistory) },
                    secondary = true,
                )
            }

            // Layer C: approval or the server-owned queued-message island.
            JourneyRunFeedback(state, onReconnect = { onEvent(WorkbenchEvent.Retry) },
                modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth))
            val isTransportFailure = state.error?.let(::isTransportConnectionFailure) == true
            val isOffline = state.connection == AgentConnectionStatus.Disconnected ||
                (state.connection != AgentConnectionStatus.Connected && isTransportFailure)
            val activeSummary = when {
                state.pendingTurn?.state == PendingTurnState.Sending -> stringResource(R.string.workbench_status_sending)
                state.currentAction != null -> state.currentAction?.let { presentRunAction(it) }
                state.runStatus == AgentRunStatus.Working -> stringResource(R.string.workbench_status_processing)
                else -> null
            }

            activeDecision?.takeIf { !it.isSubmitted && showDecisionJump && dismissDockCard == null }?.let { decision ->
                AgentoButton(
                    text = stringResource(R.string.approval_answer_question),
                    onClick = { scope.launch { listState.scrollToItem(turnGroups.size) } },
                    enabled = !decision.isSubmitting,
                    secondary = true,
                    secondaryContainerColor = colors.quietSurface.copy(alpha = 1f),
                    actionWidth = AgentoActionWidth.Primary,
                    modifier = Modifier.testTag("decision-bottom-entry"),
                )
            }

            if (state.approvalOutcomeUnknown) {
                Text(stringResource(R.string.approval_outcome_unknown),
                    style = MaterialTheme.typography.bodySmall,
                    color = LocalRagentColors.current.secondaryContent,
                    modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth())
                AgentoButton(
                    text = stringResource(R.string.approval_recheck),
                    onClick = { onEvent(WorkbenchEvent.Retry) },
                    enabled = state.connection == AgentConnectionStatus.Connected && !state.approvalRechecking,
                    secondary = true,
                    actionWidth = AgentoActionWidth.Short,
                )
            }

            RunDock(
                runStatus = state.runStatus,
                approval = state.approval?.copy(
                    resolving = state.approvalResolving,
                    targetHost = hostName,
                ),
                queuedMessages = dockQueuedMessages,
                queueExpanded = queueDockExpanded,
                onExpandQueue = {
                    queueAutoCollapseGeneration = 0
                    approvalDockExpanded = false
                    asyncQuestionDockExpanded = false
                    queueDockExpanded = true
                },
                onCollapseQueue = {
                    queueAutoCollapseGeneration = 0
                    queueDockExpanded = false
                },
                onEditQueuedMessage = { qm ->
                    val editableText = QuestionReplyEnvelopeCodec.formatEditableComposerText(qm.text)
                    editingQueuedMessageId = qm.id
                    editingQueuedOriginalText = editableText
                    editingQueuedAttachmentCount = qm.attachments.size
                    queueAutoCollapseGeneration = 0
                    queueDockExpanded = false
                    asyncQuestionDockExpanded = false
                    onSetEditingTurn(null, null)
                    onSetAttachments(qm.attachments)
                    onEvent(WorkbenchEvent.ComposerChanged(editableText))
                    composerExpanded = true
                },
                onSteerQueue = { qm -> onEvent(WorkbenchEvent.SteerMessage(qm.id)) },
                onRemoveQueuedMessage = { qm -> onEvent(WorkbenchEvent.RemoveQueuedMessage(qm.id)) },
                isOfflineOrTransportError = isOffline,
                onStop = { onEvent(WorkbenchEvent.CancelRun) },
                onOpenRunDetails = ::openRunIsland,
                onApprove = { reqId -> onEvent(WorkbenchEvent.Approve(reqId)) },
                onDeny = { reqId -> onEvent(WorkbenchEvent.Deny(reqId)) },
                onSelectApprovalAction = { approvalId, actionId, checked ->
                    onEvent(WorkbenchEvent.SelectApprovalAction(approvalId, actionId, checked))
                },
                onApproveForSession = { reqId -> onEvent(WorkbenchEvent.ApproveForSession(reqId)) },
                onApproveAlways = { reqId -> onEvent(WorkbenchEvent.ApproveAlways(reqId)) },
                onSubmitElicitation = { approvalId, action, contentJson ->
                    onEvent(WorkbenchEvent.SubmitElicitation(approvalId, action, contentJson))
                },
                pendingAsyncQuestions = pendingAsyncQuestions,
                pendingAnswers = chatEdits.answers,
                submittingAsyncQuestionIds = state.submittingAsyncQuestionIds,
                asyncQuestionExpanded = asyncQuestionDockExpanded,
                onExpandAsyncQuestions = {
                    queueAutoCollapseGeneration = 0
                    queueDockExpanded = false
                    asyncQuestionDockExpanded = true
                },
                onCollapseAsyncQuestions = { asyncQuestionDockExpanded = false },
                onSubmitAsyncQuestionReplies = { replies, note ->
                    // The pending list closes the card after acceptance. Keep the draft on failure.
                    onEvent(WorkbenchEvent.SubmitAsyncQuestionReplies(replies, note))
                },
                onReviewChanges = {
                    val firstChanged = changedFiles.firstOrNull()
                    if (firstChanged != null) onSetSelectedDiffFile(firstChanged) else openRunIsland()
                },
                onRetryConnection = { onEvent(WorkbenchEvent.Retry) },
                activeActivityText = activeSummary,
                filesChangedCount = changedFiles.size,
                backdropLayer = chatBackdropForControls,
                backdropOrigin = chatBackdropOrigin,
                approvalResolving = state.approvalResolving,
                approvalExpanded = approvalDockExpanded,
                onExpandApproval = { queueDockExpanded = false; approvalDockExpanded = true },
                onCollapseApproval = { approvalDockExpanded = false },
                goalMode = state.goalMode || goalCardExpanded,
                goalDraft = chatEdits.goalDraft,
                goalText = state.goalText,
                autoContinue = state.autoContinue,
                goalExpanded = goalCardExpanded,
                onExpandGoal = { onEvent(WorkbenchEvent.OpenGoalDialog) },
                onCollapseGoal = { onEvent(WorkbenchEvent.CloseGoalDialog) },
                onSaveGoal = {
                    chatEdits.goalDraft.value = null
                    onEvent(WorkbenchEvent.SaveGoal(it))
                },
                onClearGoal = {
                    chatEdits.goalDraft.value = null
                    onEvent(if (state.goalText.isBlank() && !state.goalMode) {
                        WorkbenchEvent.CloseGoalDialog
                    } else {
                        WorkbenchEvent.ClearGoal
                    })
                },
                onToggleAutoContinue = {
                    if (state.autoContinue) {
                        onEvent(WorkbenchEvent.PauseAutoContinue)
                    } else {
                        onEvent(WorkbenchEvent.StartAutoContinue(state.goalText))
                    }
                },
                modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth),
            )

            // Adaptive Attachment Tray & Edit Cancel Pill:
            // When space allows, the cancel button sits beside attachments with flush bottom edges.
            val isEditingTurn = editingTurnId != null || editingQueuedMessageId != null
            AttachmentTray(
                attachments = attachments,
                onRemove = { att -> onSetAttachments(attachments.filterNot { it.id == att.id }) },
                isEditing = isEditingTurn,
                onCancelEdit = {
                    editingQueuedMessageId = null
                    editingQueuedOriginalText = null
                    editingQueuedAttachmentCount = 0
                    onSetEditingTurn(null, null)
                    onSetAttachments(emptyList())
                    onEvent(WorkbenchEvent.ComposerChanged(""))
                },
                backdropLayer = chatBackdropForControls,
                backdropOrigin = chatBackdropOrigin,
                modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth),
            )
            val hasBlockingDecision = activeDecision?.takeUnless { it.isSubmitted }?.isBlocking == true
            val showRuntimeRetryHint = shouldShowRuntimeRetryHint(
                connection = state.connection,
                runtimeResolving = state.runtimeResolving,
                runtimeModelsError = state.runtimeModelsError,
                runtimeModel = state.runtimeModel,
                hasPendingApproval = state.approval != null,
                approvalResolving = state.approvalResolving,
                hasBlockingDecision = hasBlockingDecision,
                runtimePickerOpen = state.runtimePickerOpen,
                effortPickerOpen = state.effortPickerOpen,
                composerFullscreenActive = composerFullscreenActive,
            )
            if (showRuntimeRetryHint) {
                ComposerRuntimeRetryHint(
                    label = stringResource(
                        when {
                            state.runtimeModelsError.equals("auth_failed", ignoreCase = true) -> R.string.provider_auth_failed
                            state.runtimeModelsError.equals("broker_not_running", ignoreCase = true) -> R.string.provider_broker_not_running
                            state.runtimeModelsError != null -> R.string.runtime_retry_load_error
                            else -> R.string.runtime_retry_missing_model
                        },
                    ),
                    isError = state.runtimeModelsError != null,
                    loading = state.runtimeModelsLoading,
                    onRetry = { onEvent(WorkbenchEvent.Retry) },
                    backdropLayer = chatBackdropForControls,
                    backdropOrigin = chatBackdropOrigin,
                    modifier = Modifier
                        .widthIn(max = RagentSizes.ContentMaxWidth)
                        .padding(bottom = 8.dp),
                )
            }
            }

            if (unsubmittedDraft && !composerFullscreenActive) {
                if (hasDraftContent && state.connection == AgentConnectionStatus.Connected &&
                    (state.runtimeResolving || draftWaited && state.runtimeModel != null && state.runtimeModelsError == null)) {
                    Text(
                        text = stringResource(if (state.runtimeResolving) R.string.ct_preparing_send else R.string.ct_ready_send),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.secondaryContent,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    )
                }
                DraftConversationContext(
                    device = currentDeviceName ?: stringResource(R.string.ct_device),
                    project = currentProjectName,
                    targetLabel = stringResource(R.string.chat_run_target),
                    onTarget = if (canChooseProject) ({ targetOpen = true }) else null,
                    compactSummary = runtimeSummary.takeIf { organizationImeVisible || !showComposerSuggestions },
                    settingsLabel = stringResource(R.string.chat_runtime_options),
                    onConfigure = { configureRuntime(fromChip = true) },
                    onChipBounds = { chipBounds = it },
                )
            }
            // Insets are applied during layout. Derive the editor target from
            // those same constraints, not a composition-time IME snapshot
            // that can lag a frame and place the header in the status bar.
            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxWidth()
                    .then(
                        if (goalCardExpanded) {
                            Modifier.clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                onClick = { onEvent(WorkbenchEvent.CloseGoalDialog) },
                            )
                        } else Modifier
                    ),
                contentAlignment = Alignment.BottomCenter,
            ) {
            AgentComposer(
                value = state.composerText,
                placeholderOverride = if (unsubmittedDraft) stringResource(R.string.ct_prompt) else null,
                onAttachmentBounds = { plusBounds = it },
                runtimeMenuSpec = com.andysagent.ragent.core.agentui.ChatRuntimeMenuSpec(
                    bounds = if (settingsFromChip && chipBounds.height > 0f) chipBounds else plusBounds,
                    fromChip = settingsFromChip && chipBounds.height > 0f,
                    onBackToAdd = { onSetComposerActionSheetOpen(true) },
                    title = stringResource(R.string.chat_runtime_options),
                    tool = stringResource(R.string.ct_tool),
                    inference = stringResource(R.string.ct_inference),
                    permission = stringResource(R.string.ct_risk),
                    provider = stringResource(R.string.ct_provider),
                    close = stringResource(R.string.ct_close),
                ),
                onValueChange = { onEvent(WorkbenchEvent.ComposerChanged(it)) },
                onSend = {
                    val rawText = state.composerText.trim()
                    val queuedMessageId = editingQueuedMessageId
                    if (queuedMessageId != null) {
                        if (rawText.isBlank() && attachments.isEmpty()) {
                            composerExpanded = true
                            return@AgentComposer
                        }
                        composerExpanded = false
                        onEvent(WorkbenchEvent.ResendQueuedMessage(queuedMessageId, rawText, attachments))
                        editingQueuedMessageId = null
                        editingQueuedOriginalText = null
                        editingQueuedAttachmentCount = 0
                        onSetAttachments(emptyList())
                        onSetEditingTurn(null, null)
                    } else if (state.runStatus == AgentRunStatus.Working) {
                        composerExpanded = false
                        attachments.forEach { onEvent(WorkbenchEvent.AddAttachment(it)) }
                        onEvent(WorkbenchEvent.SendMessage)
                        onSetAttachments(emptyList())
                        onSetEditingTurn(null, null)
                    } else if (editingTurnId != null) {
                        composerExpanded = false
                        onEvent(WorkbenchEvent.SubmitEditTurn(editingTurnId, rawText, attachments))
                        onSetAttachments(emptyList())
                        onSetEditingTurn(null, null)
                    } else {
                        composerExpanded = false
                        armedSendComposerTopPx = composerBounds.top.roundToInt()
                        if (unsubmittedDraft && chipBounds.width > 0f && plusBounds.width > 0f) {
                            flightStart = chipBounds
                            flightLabel = runtimeSummary
                            scope.launch {
                                chipFlight.snapTo(0f)
                                chipFlight.animateTo(1f, tween(dockMotion.duration(360), easing = FastOutSlowInEasing))
                            }
                        }
                        attachments.forEach { onEvent(WorkbenchEvent.AddAttachment(it)) }
                        onEvent(WorkbenchEvent.SendMessage)
                        onSetAttachments(emptyList())
                        onSetEditingTurn(null, null)
                    }
                },
                onStop = { onEvent(WorkbenchEvent.CancelRun) },
                working = state.runStatus == AgentRunStatus.Working || state.runStatus == AgentRunStatus.WaitingApproval ||
                    state.approval != null || (activeDecision?.takeUnless { it.isSubmitted }?.isBlocking == true),
                forceStopAction = state.approval != null ||
                    (activeDecision?.takeUnless { it.isSubmitted }?.isBlocking == true) ||
                    (state.runStatus == AgentRunStatus.WaitingApproval && activeDecision == null),
                onAddAttachment = { onSetComposerActionSheetOpen(true) },
                enabled = (!state.isLoading || state.runStatus == AgentRunStatus.Working || state.runStatus == AgentRunStatus.WaitingApproval) &&
                    !state.historyLoading && !state.submittingDerivedTurn,
                disabledPlaceholder = stringResource(
                    if (state.approval != null || state.approvalResolving) AgentUiR.string.agentui_resolve_approval
                    else if (state.historyLoading) AgentUiR.string.agentui_loading_conversation
                    else AgentUiR.string.agentui_composer_prompt,
                ),
                actionEnabled = state.connection == AgentConnectionStatus.Connected && state.stopRequest == StopRequestState.None &&
                    (state.approval != null || (activeDecision?.takeUnless { it.isSubmitted }?.isBlocking == true) ||
                        (state.pendingTurn?.state != PendingTurnState.Failed && !state.approvalResolving &&
                            !state.runtimeResolving && state.runtimeModel != null && state.runtimeModelsError == null)),
                attachmentsEnabled = true,
                runtimeTool = state.runtimeTool,
                slashSuggestions = state.harnessCapabilities.map { item ->
                    ComposerSlashSuggestion(
                        id = item.id,
                        kind = item.kind,
                        source = item.source,
                        title = item.title,
                        description = item.description,
                        invocationText = item.invocationText,
                        enabled = item.enabled,
                        disabledReason = item.disabledReason,
                        selectionMode = if (item.kind == "mcp" || item.kind == "plugin" || item.kind == "app" || item.source == "ragent") "attach" else "insert",
                    )
                },
                slashSuggestionsLoading = state.harnessCapabilitiesLoading,
                slashSuggestionsError = state.harnessCapabilitiesError,
                onSelectSlashSuggestion = { suggestion ->
                    if (suggestion.selectionMode == "attach") {
                        state.harnessCapabilities.firstOrNull { it.id == suggestion.id && it.enabled }?.let { capability ->
                            onEvent(WorkbenchEvent.AddHarnessCapability(capability))
                            clearComposerSlashToken(state.composerText)?.let { selectedText ->
                                onEvent(WorkbenchEvent.ComposerChanged(selectedText))
                            }
                        }
                    } else {
                        replaceComposerSlashToken(state.composerText, suggestion.invocationText)?.let { selectedText ->
                            onEvent(WorkbenchEvent.ComposerChanged(selectedText))
                        }
                    }
                },
                selectedCapabilities = state.selectedHarnessCapabilities.map { capability ->
                    ComposerSelectedCapability(
                        id = capability.id,
                        kind = capability.kind,
                        source = capability.source,
                        title = capability.title,
                    )
                },
                onRemoveSelectedCapability = { capabilityId ->
                    onEvent(WorkbenchEvent.RemoveHarnessCapability(capabilityId))
                },
                runtimeProvider = state.runtimeProvider,
                runtimeModel = state.runtimeModel,
                runtimeCatalog = state.runtimeCatalog,
                runtimeSelectionDisplay = state.runtimeSelectionDisplay,
                runtimeModelsLoading = state.runtimeModelsLoading,
                runtimeModelsError = state.runtimeModelsError,
                runtimeModelsNotice = state.runtimeModelsNotice,
                serviceTier = state.serviceTier,
                riskMode = state.sessionRiskMode,
                riskModeLocked = state.workbenchExecutionPolicyLocked,
                onSelectRiskMode = if (state.connection == AgentConnectionStatus.Connected) {
                    { mode -> onEvent(WorkbenchEvent.SetSessionRiskMode(mode)) }
                } else null,
                runtimePickerOpen = state.runtimePickerOpen,
                onOpenRuntimePicker = { onEvent(WorkbenchEvent.OpenRuntimePicker) },
                onCloseRuntimePicker = { onEvent(WorkbenchEvent.CloseRuntimePicker) },
                onSelectRuntime = { onEvent(WorkbenchEvent.SelectRuntime(it)) },
                onSelectProvider = { onEvent(WorkbenchEvent.SelectProvider(it)) },
                onSelectModel = { onEvent(WorkbenchEvent.SelectModel(it)) },
                onSelectServiceTier = { onEvent(WorkbenchEvent.SelectServiceTier(it)) },
                effort = state.thinkingEffort,
                effortPickerOpen = state.effortPickerOpen,
                onOpenEffortPicker = { onEvent(WorkbenchEvent.OpenEffortPicker) },
                onCloseEffortPicker = { onEvent(WorkbenchEvent.CloseEffortPicker) },
                onEffortChange = { onEvent(WorkbenchEvent.EffortChanged(it)) },
                goalMode = state.goalMode,
                goalText = state.goalText,
                onGoalClick = { onEvent(WorkbenchEvent.OpenGoalDialog) },
                onCloseGoalMode = {
                    onEvent(WorkbenchEvent.ClearGoal)
                },
                onSetGoal = { targetText ->
                    onEvent(WorkbenchEvent.SaveGoal(targetText))
                    onEvent(WorkbenchEvent.StartAutoContinue(targetText))
                    onEvent(WorkbenchEvent.ComposerChanged(""))
                },
                planMode = planMode,
                onClosePlanMode = { onSetPlanMode(false) },
                expanded = composerExpanded,
                onExpandedChange = { composerExpanded = it },
                fullscreen = composerFullscreen,
                fullscreenProgress = composerFullscreenProgress,
                fullscreenHeight = maxHeight,
                onFullscreenChange = { composerFullscreen = it },
                hasAttachments = attachments.isNotEmpty(),
                pendingSend = state.pendingTurn?.state == PendingTurnState.Sending,
                onPasteImage = ::appendClipboardImages,
                backdropLayer = chatBackdropForControls,
                backdropOrigin = chatBackdropOrigin,
                onVoiceClick = { onEvent(WorkbenchEvent.ToggleVoiceInput) },
                voiceActive = state.voice.recording || state.voice.processing || state.voice.cloudAccessChecking,
                voiceRecording = state.voice.recording,
                voiceProcessing = state.voice.processing || state.voice.cloudAccessChecking,
                voiceLevel = state.voice.waveformLevel,
                onVoiceCancelClick = { onEvent(WorkbenchEvent.CancelVoiceInput) },
                modifier = Modifier
                    .then(if (composerFullscreenActive) Modifier else Modifier.widthIn(max = RagentSizes.ContentMaxWidth))
                    .onGloballyPositioned { composerBounds = it.boundsInRoot() },
            )
            }
        }

    }

    CompositionLocalProvider(
        LocalAgentoBackdropRevision provides chatBackdropRevision,
        LocalAgentoBackdropMotionResponse provides backdropMotionResponse,
        LocalPreparedMarkdownDocuments provides entryDocuments,
    ) {
        SideEffect { appliedEntryDocuments = entryDocuments }
        Box(
            modifier = modifier
                .fillMaxSize()
                .background(colors.paper)
                .onGloballyPositioned {
                    chatCoordinates = it
                    organizationHostBounds = it.boundsInRoot()
                }
                .pointerInput(
                    composerExpanded,
                    composerFullscreenActive,
                    composerActionSheetOpen,
                    dismissDockCard != null,
                    state.runtimePickerOpen,
                    state.effortPickerOpen,
                    state.sessionMenuOpen,
                    runIslandExpanded,
                ) {
                    if (!composerExpanded || composerFullscreenActive ||
                        composerActionSheetOpen || dismissDockCard != null ||
                        state.runtimePickerOpen || state.effortPickerOpen ||
                        state.sessionMenuOpen || runIslandExpanded
                    ) return@pointerInput

                    awaitEachGesture {
                        val down = awaitFirstDown(
                            requireUnconsumed = false,
                            pass = PointerEventPass.Initial,
                        )
                        var moved = false
                        var upPosition: Offset? = null
                        while (upPosition == null) {
                            val event = awaitPointerEvent(PointerEventPass.Initial)
                            val change = event.changes.firstOrNull() ?: continue
                            if ((change.position - down.position).getDistance() > viewConfiguration.touchSlop) {
                                moved = true
                            }
                            if (!change.pressed && change.previousPressed) {
                                upPosition = change.position
                            }
                        }
                        val downInRoot = chatCoordinates?.localToRoot(down.position)
                        val positionInRoot = chatCoordinates?.localToRoot(upPosition)
                        val downInsideComposer = downInRoot?.let(composerBounds::contains) == true
                        val upInsideComposer = positionInRoot?.let(composerBounds::contains) == true
                        val tappedInsideComposer = downInsideComposer || upInsideComposer
                        if (!moved && !tappedInsideComposer) {
                            val preserveExpanded = editingTurnId != null ||
                                editingQueuedMessageId != null ||
                                state.composerText.isNotBlank() ||
                                attachments.isNotEmpty()
                            if (!preserveExpanded) composerExpanded = false
                            onEvent(WorkbenchEvent.CloseRuntimePicker)
                            onEvent(WorkbenchEvent.CloseEffortPicker)
                        }
                    }
                },
    ) {
        val measuredHeaderInset = organizationHostBounds?.let {
            with(density) { (organizationHeaderBottom - it.top).coerceAtLeast(0f).toDp() }
        } ?: 0.dp
        val organizationGraphTop = maxOf(topControlsHeight, measuredHeaderInset) + 8.dp
        val hostBounds = organizationHostBounds
        val imeBottom = imeInsets.getBottom(density).toFloat()
        val availableCardHeight = ((hostBounds?.height ?: 0f) - imeBottom).coerceAtLeast(0f)
        val cardHeight = if (organizationHasCollaborators) {
            val preview = with(density) { if (availableCardHeight.toDp() < 590.dp) 62.dp.toPx() else 76.dp.toPx() }
            (preview + dockGeometry.heightPx).coerceAtMost(availableCardHeight)
        } else 0f
        val graphCardHeight = with(density) { (imeBottom + cardHeight).toDp() }
        val edgeAuraController = LocalHorizonEdgeAuraController.current
        val bottomSafeInsetPx = LocalSystemBottomInsetPx.current
        val chatAuraPhase = resolveChatAuraPhase(
            runStatus = state.runStatus,
            voiceRecording = state.voice.recording,
            voiceProcessing = state.voice.processing || state.voice.cloudAccessChecking,
            hasError = state.error != null,
            hasBlockingApproval = state.approval != null ||
                (activeDecision?.takeUnless { it.isSubmitted }?.isBlocking == true),
            hasTurns = turnGroups.isNotEmpty(),
            hasDraftText = state.composerText.isNotBlank() || attachments.isNotEmpty(),
        )
        val navBottomPx = readingNavigationInsets.getBottom(density)
        val imeVisible = imeBottom > navBottomPx + 4
        val showChatAura = !composerFullscreenActive && !entryPreparing
        val chatAura = HorizonEdgeAuraSpec(
            ownerKey = "chat",
            phase = chatAuraPhase,
            heightFraction = if (imeVisible) 0.15f else 0.17f,
            renderInEdgeStrip = !imeVisible,
        )
        SideEffect {
            val controller = edgeAuraController ?: return@SideEffect
            if (state.chatOpen && showChatAura) {
                controller.register(chatAura)
            } else {
                controller.clear("chat")
            }
        }
        DisposableEffect(edgeAuraController) {
            onDispose {
                edgeAuraController?.clear("chat")
            }
        }
        // Keep the shared edge treatment behind the team graph and its conversation card.
        if (organizationHasCollaborators && showChatAura) {
            StaticHorizonAura(
                spec = chatAura,
                bottomBleedPx = if (imeVisible) 0f else bottomSafeInsetPx,
                modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth(),
            )
        }
        if (organizationTransport != null && state.sessionId != null) {
            com.andysagent.ragent.feature.organization.ui.ConnectedOrganizationGraph(
                transport = organizationTransport,
                sessionId = state.sessionId,
                rootAction = organizationRootAction(state, currentRunId),
                targetId = state.chatTargetId ?: state.activeRemoteTargetId,
                offlineScope = organizationOfflineScope,
                modifier = Modifier.fillMaxSize().padding(top = organizationGraphTop, bottom = graphCardHeight),
                onRootClick = { anchor ->
                    organizationRootAnchor = anchor
                    organizationFromRoot = true
                    organizationOpeningRoot = true
                    scope.launch { withFrameNanos { }; organizationExpanded = true; organizationOpeningRoot = false }
                },
                onRootAnchorChanged = {
                    organizationRootVisible = it != null
                    if (it != null) {
                        organizationRootAnchor = it
                        if (organizationRevealRoot) {
                            organizationRevealRoot = false
                            organizationExpanded = false
                        }
                    }
                },
                revealRoot = organizationRevealRoot,
                rootHidden = organizationFromRoot,
                openNodeId = organizationFormalNode,
                onOpenNodeConsumed = { organizationFormalNode = null },
                onRootVisualChanged = { organizationRootVisual = it },
                records = nativeNodes,
                nativeEvents = nativeRecords.map { com.andysagent.ragent.feature.organization.data.NativeBirthEvent(it.runId, it.event) },
                nativeContinuous = nativeDefinitive,
                nativeReceiptElapsed = nativeReceiptElapsed,
                programmaticOpen = organizationOpenNode,
                onProgrammaticOpenConsumed = { organizationOpenNode = null },
                onCollaboratorSnapshot = { resolved, definitive, hasCollaborators ->
                    formalResolved = resolved
                    formalDefinitive = definitive
                    formalHasCollaborators = hasCollaborators
                },
                onHasCollaboratorsChanged = {},
            )
        }
        val cardTopInset = with(density) { organizationGraphTop.toPx() }
        val bottomCard = hostBounds?.let {
            val bottom = (it.bottom - imeBottom).coerceAtLeast(it.top)
            Rect(it.left, (bottom - cardHeight).coerceAtLeast(it.top), it.right, bottom)
        }
        val expandedCard = hostBounds?.let { Rect(it.left, (it.top + cardTopInset).coerceAtMost(it.bottom), it.right, it.bottom) }
        val normalCard = hostBounds ?: Rect.Zero
        val sourceCard = if (organizationFromRoot) organizationRootAnchor ?: bottomCard else bottomCard
        com.andysagent.ragent.feature.organization.ui.OrganizationRootShell(
            expanded = if (!organizationSnapshotReady) organizationExpanded else !organizationHasCollaborators || organizationExpanded,
            origin = if (organizationHasCollaborators) sourceCard ?: normalCard else normalCard,
            target = if (organizationHasCollaborators && !organizationFirstCollapse) expandedCard ?: normalCard else normalCard,
            sourceIsCircle = organizationHasCollaborators && organizationFromRoot && organizationRootAnchor != null,
            sourceVisual = organizationRootVisual,
            surfaceColor = colors.paper,
            collapsedSurfaceColor = colors.paper,
            cardMaterialEnabled = organizationHasCollaborators,
            snapToTarget = organizationHydrating,
            onVisibleSizeChanged = { _, height -> organizationVisibleHeight = height },
            onSettled = { expanded ->
                if (!expanded && organizationFirstCollapse) organizationFirstCollapse = false
                if (!expanded && organizationFromRoot && !organizationOpeningRoot) organizationFromRoot = false
            },
            modifier = Modifier.fillMaxSize().graphicsLayer { alpha = if (organizationSnapshotReady) 1f else 0f },
        ) { shellProgress ->
        Box(Modifier.fillMaxSize()) {
        // Record the complete live chat frame before temporary controls are
        // composed. Sheets remain siblings of this box, which prevents their
        // own pixels or dim scrim from feeding back into the sampled layer.
        ChatReadingDockLayout(
            geometry = dockGeometry,
            retainReadingGeometry = composerFullscreenActive,
            dock = { measurement ->
                val alpha = if (organizationHasCollaborators && organizationFromRoot)
                    ((shellProgress - .88f) / .12f).coerceIn(0f, 1f) else 1f
                dockContent(measurement.graphicsLayer { this.alpha = alpha })
                // Only siblings share z-order. Keep the transcript barrier
                // below the dock so the island and its controls win hit tests.
                if (dismissDockCard != null) {
                    DockCardDismissBarrier(Modifier.matchParentSize(), dismissDockCard)
                }
            },
            modifier = Modifier
                .fillMaxSize()
                .drawWithContent {
                    recordToLayer(chatModalBackdrop)
                }
                .background(colors.paper),
        ) {
        // Layer 1: Conversation Canvas with Edge-to-Edge Frosted Backdrop
        val captureFullBackdrop = !organizationHasCollaborators
        Box(
            modifier = Modifier
                .fillMaxSize()
                .then(
                    if (captureFullBackdrop) {
                        Modifier
                            .onGloballyPositioned { coordinates ->
                                val position = coordinates.positionInRoot()
                                chatBackdropOrigin = IntOffset(
                                    x = position.x.roundToInt(),
                                    y = position.y.roundToInt(),
                                )
                            }
                            .drawWithContent {
                                recordToLayer(chatBackdrop)
                            }
                    } else Modifier,
                ),
            contentAlignment = Alignment.TopCenter,
        ) {
            if (!organizationHasCollaborators) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(colors.paper),
                )
                if (showChatAura) {
                    StaticHorizonAura(
                        spec = chatAura,
                        bottomBleedPx = if (imeVisible) 0f else bottomSafeInsetPx,
                        modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth(),
                    )
                }
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .then(if (composerFullscreenActive || entryPreparing) Modifier.clearAndSetSemantics { } else Modifier)
                    .testTag("chat-reading-plane")
                    .then(
                        if (!captureFullBackdrop) {
                            Modifier.onGloballyPositioned { coordinates ->
                                val position = coordinates.positionInRoot()
                                chatBackdropOrigin = IntOffset(
                                    x = position.x.roundToInt(),
                                    y = position.y.roundToInt(),
                                )
                            }
                        } else Modifier,
                    )
                    .agentoReadingEdges(
                        backdrop = if (captureFullBackdrop) readingEdgesBackdrop else chatBackdrop,
                        topInsetPx = { readingSystemInsets.getTop(density).toFloat() },
                        bottomInsetPx = {
                            // The app safe viewport may have consumed navigation
                            // insets already. Do not reserve that strip twice.
                            val remaining = readingSystemInsets.getBottom(density)
                            val consumed = (readingNavigationInsets.getBottom(density) - remaining).coerceAtLeast(0)
                            // The collapsed shell already sits above the IME. Applying
                            // the window IME inset here would hide its message tail twice.
                            val bottomInset = if (organizationCollapsed) remaining
                                else maxOf(remaining, imeInsets.getBottom(density) - consumed)
                            bottomInset.toFloat() + with(density) { composerBottomSpacing.toPx() }
                        },
                        presentationAlpha = if (readingPreparing) 0f else
                            chatReadingAlpha(readingReveal) * chatWritingContextAlpha(composerFullscreenProgress),
                    ),
            ) {
                Column(Modifier.fillMaxSize()) {
                    LazyColumn(
                        state = listState,
                        userScrollEnabled = !organizationCollapsed,
                        modifier = Modifier
                            .testTag("chat-timeline")
                            .onGloballyPositioned { organizationTimelineTop = it.positionInRoot().y }
                            .graphicsLayer { alpha = if (organizationFromRoot) ((shellProgress - .75f) / .25f).coerceIn(0f, 1f) else 1f }
                            .then(if (organizationHasCollaborators) Modifier
                                .graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen }
                                .drawWithContent {
                                    drawContent()
                                    drawRect(
                                        brush = Brush.verticalGradient(
                                            (((bottomCard?.bottom ?: 0f) - organizationVisibleHeight - organizationTimelineTop).coerceAtLeast(0f) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f) to Color.Black.copy(alpha = shellProgress),
                                            (((bottomCard?.bottom ?: 0f) - organizationVisibleHeight - organizationTimelineTop + with(density) { 24.dp.toPx() }).coerceAtLeast(0f) / size.height.coerceAtLeast(1f)).coerceIn(0f, 1f) to Color.Black,
                                        ),
                                        blendMode = androidx.compose.ui.graphics.BlendMode.DstIn,
                                    )
                                } else Modifier)
                            .nestedScroll(jumpGestureConnection)
                            .weight(1f)
                            .widthIn(max = RagentSizes.ContentMaxWidth)
                            .align(Alignment.CenterHorizontally)
                            .padding(horizontal = AgentoSpacing.ConversationGutter),
                        verticalArrangement = when {
                            organizationCollapsed -> Arrangement.spacedBy(AgentoSpacing.Block, Alignment.Bottom)
                            showComposerSuggestions -> Arrangement.Center
                            else -> Arrangement.spacedBy(AgentoSpacing.Block)
                        },
                        contentPadding = conversationPadding,
                    ) {
                itemsIndexed(
                    items = turnGroups,
                    key = { index, _ -> turnRenderKeys[index] },
                    contentType = { _, turn -> if (turn.userPrompt?.isPending == true) "PendingTurn" else "TurnGroup" },
                ) { index, turn ->
                    val isLastTurn = index == turnGroups.lastIndex
                    val isRunTurn = index == activeTurnIndex
                    // Some historical turns only retained the terminal run projection.
                    // A duration by itself must not imply the run returned an answer.
                    val terminalLabel = if (isRunTurn && !showActiveRunAction) {
                        val result = state.runMetrics.status.takeIf {
                            turn.runId != null && state.runMetrics.runId == turn.runId &&
                                (it == AgentRunStatus.Cancelled || it == AgentRunStatus.Failed)
                        } ?: state.runStatus
                        when {
                            result == AgentRunStatus.Cancelled && turn.notices.none { it.text.isRunCancellation() } ->
                                AgentUiR.string.agentui_status_cancelled
                            result == AgentRunStatus.Failed && turn.notices.none { it.text.isBrokerFailure() } ->
                                AgentUiR.string.agentui_status_failed
                            else -> null
                        }
                    } else null
                    val canMessageAction = canShowMessageActions(state.runStatus, historyTransitioning, state.pendingTurn, state.acceptedTurns.isNotEmpty())
                    val rowMotion = motionPolicy()

                    val isPendingRow = turn.id.startsWith("turn-pending-") ||
                        turn.id.startsWith("pending-") ||
                        turn.userPrompt?.isPending == true
                    val flightRowRequestId = when {
                        turn.userPrompt?.requestId != null -> turn.userPrompt.requestId
                        turn.id.startsWith("turn-pending-") -> turn.id.removePrefix("turn-pending-")
                        turn.id.startsWith("pending-") -> turn.id.removePrefix("pending-")
                        else -> null
                    }?.takeIf { it == dockFlight.activeRequestId }

                    val rowContent: @Composable () -> Unit = {
                        TurnTimelineView(
                            turn = turn,
                            collaborationActions = collaborationActions.associateBy { it.id },
                            onOpenCollaborator = { action ->
                                if (action.native) {
                                    val parts = action.nodeId?.split('\u0000', limit = 2)
                                    if (parts?.size == 2) {
                                        organizationExpanded = false
                                        organizationOpenNode = parts[0] to parts[1]
                                    }
                                } else if (action.nodeId != null) {
                                    organizationExpanded = false
                                    organizationFormalNode = action.nodeId
                                }
                            },
                            isLastTurn = isLastTurn,
                            onBranch = if (canMessageAction) {
                                { anchorSeq, mode ->
                                    onEvent(
                                        WorkbenchEvent.ForkFromMessage(
                                            anchorSeq = anchorSeq,
                                            mode = mode,
                                        ),
                                    )
                                }
                            } else null,
                            onRestart = if (!historyTransitioning && turn.requestId != null) {
                                { reqId -> onEvent(WorkbenchEvent.RegenerateMessage(reqId)) }
                            } else null,
                            onEditResend = { text ->
                                val msgId = turn.requestId ?: "turn-edit"
                                onSetEditingTurn(msgId, text)
                                onEvent(WorkbenchEvent.ComposerChanged(text))
                                composerExpanded = true
                            },
                            onEditAdditional = { requestId, text ->
                                onSetEditingTurn(requestId, text)
                                onEvent(WorkbenchEvent.ComposerChanged(text))
                                composerExpanded = true
                            },
                            onPlanAction = { planId, action -> onEvent(WorkbenchEvent.PlanAction(planId, action)) },
                            onRevisePlan = { revisingPlan = it },
                            actionablePlanId = state.actionablePlanId.takeUnless { organizationCollapsed },
                            onOpenRunSettings = if (!historyTransitioning && !organizationCollapsed) {
                                { configureRuntime(fromChip = false) }
                            } else null,
                            onRetryPendingTurn = { onEvent(WorkbenchEvent.RetryPendingTurn) },
                            onOpenFileDiff = { diff -> onSetSelectedDiffFile(diff) },
                            onReport = { text -> onEvent(WorkbenchEvent.ReportAgentContent(text)) },
                            showMessageActions = canMessageAction && !organizationCollapsed,
                            showReadOnlyActions = !isLastTurn && !historyTransitioning && !organizationCollapsed,
                            canEditResend = (!state.isLoading || state.runStatus == AgentRunStatus.Working || state.runStatus == AgentRunStatus.WaitingApproval) &&
                                !state.historyLoading && !state.submittingDerivedTurn,
                            runActive = isRunTurn && showActiveRunAction,
                            runWaitingApproval = isRunTurn && state.runStatus == AgentRunStatus.WaitingApproval,
                            activeAction = null,
                            activeActionState = if (isRunTurn && showLiveAction && !organizationCollapsed) state.currentAction else null,
                            runSending = isRunTurn && state.pendingTurn?.state == PendingTurnState.Sending,
                            settledTerminalStatus = when {
                                isRunTurn && !showActiveRunAction && (state.runStatus == AgentRunStatus.Failed ||
                                    (turn.runId != null && state.runMetrics.runId == turn.runId &&
                                        state.runMetrics.status == AgentRunStatus.Failed)) -> AgentRunStatus.Failed
                                isRunTurn && !showActiveRunAction && (state.runStatus == AgentRunStatus.Cancelled ||
                                    (turn.runId != null && state.runMetrics.runId == turn.runId &&
                                        state.runMetrics.status == AgentRunStatus.Cancelled)) -> AgentRunStatus.Cancelled
                                turn.notices.any { it.text.isBrokerFailure() } -> AgentRunStatus.Failed
                                turn.notices.any { it.text.isRunCancellation() } -> AgentRunStatus.Cancelled
                                turn.runId != null && (turn.runId in state.runDurations || !isRunTurn || confirmedTerminal) -> AgentRunStatus.Completed
                                else -> null
                            },
                            elapsedSecondsProvider = if (isRunTurn && showActiveRunAction) {
                                { runElapsedSeconds.takeIf { it >= 0L } ?: (serverElapsed?.div(1_000L) ?: -1L) }
                            } else null,
                            settledDurationMillis = turn.runId?.let(state.runDurations::get),
                            settledDurationFormatted = if (
                                isRunTurn && !state.submittingDerivedTurn &&
                                currentRunId != null && currentRunId == state.runMetrics.runId &&
                                state.runMetrics.durationFormatted != "N/A"
                            ) state.runMetrics.durationFormatted else null,
                            hasSettledDurationHeader = (!isRunTurn || !showActiveRunAction) && (
                                terminalLabel != null ||
                                turn.runId?.let(state.runDurations::containsKey) == true ||
                                (isRunTurn && (confirmedTerminal || terminalStatus)) ||
                                (currentRunId != null && currentRunId == state.runMetrics.runId &&
                                    state.runMetrics.durationFormatted != "N/A")
                            ),
                            onFocusPendingRequest = {
                                when {
                                    state.approval != null -> {
                                        queueDockExpanded = false
                                        approvalDockExpanded = true
                                    }
                                    activeDecision?.takeUnless { it.isSubmitted } != null -> {
                                        scope.launch { listState.scrollToItem(turnGroups.size) }
                                    }
                                    else -> {
                                        scope.launch { listState.scrollToItem(index) }
                                    }
                                }
                            },
                            onOpenRunDetails = { openRunIsland() },
                            submittingAsyncQuestionIds = state.submittingAsyncQuestionIds,
                            pendingAnswers = chatEdits.answers,
                            onSubmitAsyncQuestionReplies = { replies, note ->
                                onEvent(WorkbenchEvent.SubmitAsyncQuestionReplies(replies, note))
                            },
                            answeredAsyncIds = state.optimisticallyAnsweredAsyncQuestions.keys,
                            onQuickReplyAsyncFollowup = { followupId, answer ->
                                onEvent(WorkbenchEvent.SubmitAsyncQuestionReplies(emptyList(), answer, followupId))
                            },
                        )
                    }

                    Box(
                        modifier = Modifier.animateItem(
                            // Existing transcript rows must stay painted when
                            // a programmatic scroll remeasures/reuses them.
                            // Entry has its own history transition and newly
                            // submitted turns use TurnDockFlightShell below.
                            fadeInSpec = null,
                            // IME/dock insets already animate the reading viewport.
                            // Animating each row's resulting placement again makes
                            // the transcript lag, then drift after the IME settles.
                            // Keep document geometry synchronous with measurement;
                            // intentional send motion remains in TurnDockFlightShell.
                            placementSpec = null,
                            // Reconciling a pending/steered turn must replace without
                            // cross-fading old and new rows on top of each other.
                            fadeOutSpec = null,
                        ),
                    ) {
                        if (flightRowRequestId != null) {
                            TurnDockFlightShell(
                                flight = dockFlight,
                                rowRequestId = flightRowRequestId,
                                content = rowContent,
                            )
                        } else {
                            rowContent()
                        }
                    }
                }

                // Interactive Decision Question Card (Spec-03)
                activeDecision?.let { decision ->
                    item(key = decisionKey) {
                        DecisionQuestionCard(
                            state = decision,
                            onOptionSelected = { optIdx ->
                                onEvent(WorkbenchEvent.SelectDecisionOption(decision.id, optIdx))
                            },
                            onWriteInChanged = { onEvent(WorkbenchEvent.DecisionWriteInChanged(decision.id, it)) },
                            onSubmit = { onEvent(WorkbenchEvent.SubmitDecision(decision.id)) },
                            modifier = Modifier.padding(vertical = 4.dp).testTag("active-decision-card"),
                            onMultiOptionSelected = { questionIndex, optionIndex ->
                                onEvent(WorkbenchEvent.SelectDecisionOption(decision.id, optionIndex, questionIndex))
                            },
                            onMultiWriteInChanged = { questionIndex, text ->
                                onEvent(WorkbenchEvent.DecisionWriteInChanged(decision.id, text, questionIndex))
                            },
                            onDeny = { onEvent(WorkbenchEvent.Deny(decision.id)) },
                            onSkip = { onEvent(WorkbenchEvent.SkipDecision(decision.id)) },
                        )
                    }
                }

                if (turnGroups.isEmpty() && state.timelineItems.isEmpty() && state.error == null) {
                    item(key = "empty") {
                        if (showComposerSuggestions) {
                            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                val prompts = if (currentProjectName != null) listOf(R.string.ct_tree, R.string.ct_changes, R.string.ct_guide)
                                    else listOf(R.string.ct_files, R.string.ct_changes, R.string.ct_schedule)
                                DraftConversationIntro(
                                    heading = stringResource(R.string.chat_first_heading),
                                    prompts = prompts.map { stringResource(it) },
                                    settingsLabel = stringResource(R.string.chat_runtime_options),
                                    readingHeight = with(density) { (hostBounds?.height ?: 0f).toDp() } -
                                        conversationPadding.calculateTopPadding() - conversationPadding.calculateBottomPadding(),
                                    onSuggestion = { suggestion ->
                                        onEvent(WorkbenchEvent.ComposerChanged(suggestion))
                                        composerExpanded = true
                                    },
                                    summary = runtimeSummary.takeIf { unsubmittedDraft && !organizationImeVisible },
                                    onConfigure = { configureRuntime(fromChip = true) },
                                    onChipBounds = { chipBounds = it },
                                )
                            }
                        }
                        if (showLiveAction && !organizationCollapsed) {
                            ActiveRunActionBar(status = state.runStatus, actionState = state.currentAction,
                                sending = state.pendingTurn?.state == PendingTurnState.Sending)
                        }
                        // A selected computer remains paired while its carrier
                        // reconnects; do not ask the user to set it up again.
                        if (state.connection != AgentConnectionStatus.Connected && state.activeRemoteTargetId == null) {
                            DeviceConnectionPrompt(
                                onConnectDevice = {
                                    onEvent(WorkbenchEvent.OpenPairing)
                                },
                            )
                        }
                    }
                }

                // 发送飞顶的尾随滚动余量（web turnViewportSpacer 对应物）：把短
                // turn 顶到视口顶所需的精确滚动范围。只在停靠态挂载——零高 item
                // 也会因 spacedBy 改变内容尾距，不能留在非停靠路径上。高度与滚动
                // 由停靠执行器同帧配对，不做动画（web 移除 height transition 的
                // 同一结论）。
                if (turnDock != null && !organizationCollapsed) {
                    item(key = TurnDockSpacerKey) {
                        Spacer(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(turnDockSpacerDp),
                        )
                    }
                }
                }
            }
                if (state.loadingOlder) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = topControlsHeight)
                            .align(Alignment.TopCenter)
                            .zIndex(1f)
                            .background(colors.canvas.copy(alpha = 0.90f))
                            .padding(vertical = 8.dp)
                            .semantics { contentDescription = "Loading earlier messages" },
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 1.5.dp,
                            color = colors.secondaryContent,
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Loading earlier messages…",
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.secondaryContent,
                        )
                    }
                }
            }
        }

        if (organizationCollapsed) {
            val currentNativeAction = nativeNodes.asSequence()
                .filter { it.runId == currentRunId && it.completedAt == null &&
                    it.state in setOf("spawned", "running", "waiting") && !it.currentAction.isNullOrBlank() }
                .maxByOrNull { it.updatedAt ?: it.startedAt ?: 0L }?.currentAction
                ?.takeIf { state.runStatus == AgentRunStatus.Working }
            val preview = turnGroups.lastOrNull()?.let { turn ->
                turn.streamingAnswer?.text ?: turn.finalAnswer?.text ?: turn.agentMessages.lastOrNull()?.text
                    ?: turn.plans.lastOrNull { it.isVisiblePlan() }?.let { it.bodyMarkdown.ifBlank { it.title } }
                    ?: turn.userPrompt?.text?.readablePrompt()
            }
            Column(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .padding(bottom = with(density) { dockGeometry.heightPx.toDp() })
                    .height(with(density) { (cardHeight - dockGeometry.heightPx).coerceAtLeast(0f).toDp() })
                    .background(colors.paper)
                    .clickable {
                        organizationFromRoot = false
                        organizationExpanded = true
                    }
                    .padding(horizontal = AgentoSpacing.ConversationGutter),
                verticalArrangement = Arrangement.Center,
            ) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.ct_main), Modifier.weight(1f), fontWeight = FontWeight.SemiBold,
                        color = colors.primaryContent, fontSize = 16.sp)
                    AgentoWebIcon(AgentoWebGlyph.ChevronUp, null, Modifier.size(19.dp), colors.secondaryContent)
                }
                if (showLiveAction) {
                    ActiveRunActionBar(
                        status = state.runStatus,
                        sending = state.pendingTurn?.state == PendingTurnState.Sending,
                        actionSummary = currentNativeAction,
                        actionState = state.currentAction.takeIf { currentNativeAction == null },
                        maxLines = 1,
                    )
                } else if (!preview.isNullOrBlank()) {
                    Text(preview, Modifier.padding(top = 4.dp), color = colors.secondaryContent,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
                }
            }
        }
        if (organizationHasCollaborators && organizationExpanded) {
            Row(
                Modifier.align(Alignment.TopCenter).fillMaxWidth().height(48.dp).zIndex(4f)
                    .graphicsLayer { alpha = ((shellProgress - .88f) / .12f).coerceIn(0f, 1f) }
                    .background(colors.paper)
                    .clickable {
                        organizationFocusManager.clearFocus()
                        if (organizationFromRoot && !organizationRootVisible) organizationRevealRoot = true
                        else organizationExpanded = false
                    },
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AgentoWebIcon(AgentoWebGlyph.Fork, null, Modifier.size(17.dp), colors.secondaryContent)
                Text(stringResource(R.string.ct_team), color = colors.secondaryContent, fontSize = 14.sp)
                AgentoWebIcon(AgentoWebGlyph.ChevronDown,
                    stringResource(com.andysagent.ragent.feature.organization.R.string.organization_conversation_close),
                    Modifier.size(16.dp), colors.secondaryContent)
            }
        }
        }
        }
        }

        if (!organizationSnapshotReady) {
            CircularProgressIndicator(
                modifier = Modifier.align(Alignment.Center).size(22.dp),
                strokeWidth = 2.dp,
                color = colors.secondaryContent,
            )
        }

        // Layer 1.5: Pure Gradient Blur Masks (ChatGPT app style)
        val maskPresentationAlpha = if (readingPreparing) 0f else
            chatReadingAlpha(readingReveal) * chatWritingContextAlpha(composerFullscreenProgress)

        if (!organizationHasCollaborators) {
        ChatTopGradientMask(
            topControlsHeight = topControlsHeight,
                canvasColor = colors.paper,
            backdropLayer = chatBackdropForControls,
            backdropOrigin = chatBackdropOrigin,
            presentationAlpha = maskPresentationAlpha,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .zIndex(1.5f),
        )

        }
        if (!organizationCollapsed && (readingPreparing || chatPreparingAlpha(readingReveal) > 0f)) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .zIndex(1f)
                    .graphicsLayer(alpha = chatPreparingAlpha(readingReveal))
                    .semantics { contentDescription = historyLoadingLabel },
                contentAlignment = Alignment.TopCenter,
            ) {
                Surface(
                    modifier = Modifier.padding(top = topControlsHeight + 10.dp),
                    shape = CircleShape,
                    color = colors.surfaceHigh,
                    shadowElevation = 0.dp,
                    tonalElevation = 0.dp,
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 1.5.dp,
                            color = colors.secondaryContent,
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = historyLoadingLabel,
                            style = MaterialTheme.typography.labelMedium,
                            color = colors.secondaryContent,
                        )
                    }
                }
            }
        }

        // Only the OS status-bar inset needs an opaque reading background.
        // The floating header below it still samples the scrolling transcript;
        // do not turn the entire navigation region into an opaque app bar.
        // System bands are protected by the shared, clipped app viewport.

        // Layer A: Context Layer (ChatContextBar)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .zIndex(2f)
                .graphicsLayer { alpha = chatWritingContextAlpha(composerFullscreenProgress) }
                .then(if (composerFullscreenActive) Modifier.clearAndSetSemantics { } else Modifier),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding(),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(modifier = Modifier.fillMaxWidth().onGloballyPositioned {
                    organizationHeaderBottom = it.boundsInRoot().bottom
                }) {
                    if (state.sessionId == null) DraftConversationTitle(
                        title = stringResource(R.string.ct_new),
                        back = stringResource(R.string.ct_back),
                        onBack = { onEvent(WorkbenchEvent.CloseChat) },
                    ) else FloatingTopChrome(
                        sessionTitle = state.sessionTitle,
                        projectTitle = currentProjectName,
                        hostTitle = currentDeviceName,
                        status = state.runStatus,
                        hasAttentionOrError = hasChatAttentionOrError,
                        onBack = { onEvent(WorkbenchEvent.CloseChat) },
                        onMenu = { onEvent(WorkbenchEvent.OpenSessionMenu) },
                        menuEnabled = state.sessionId != null && !state.sessionActionInProgress,
                        backdropLayer = chatBackdropForControls,
                        backdropOrigin = chatBackdropOrigin,
                        onTitleClick = ::openRunIsland,
                        showTitle = false,
                        sideControlsSpace = topControlGeometry::sideControlsSpace,
                        sideControlsEnabled = !runIslandExpanded,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (showChatConnectionPill) {
                    ConnectionStatusPill(
                        connection = state.connection,
                        activeCarrier = state.activeCarrier,
                        onClick = { onEvent(WorkbenchEvent.Retry) },
                        backdropLayer = chatBackdropForControls,
                        backdropOrigin = chatBackdropOrigin,
                        modifier = Modifier.padding(top = 2.dp),
                    )
                }
                if (showChatConnectionBanner) {
                    ConnectionStatusBanner(
                        connection = state.connection,
                        unsentDraft = hasDraftContent,
                        onReconnect = { onEvent(WorkbenchEvent.Retry) },
                        backdropLayer = chatBackdropForControls,
                        backdropOrigin = chatBackdropOrigin,
                        modifier = Modifier
                            .padding(horizontal = AgentoSpacing.ComposerMargin, vertical = 4.dp)
                            .widthIn(max = RagentSizes.ContentMaxWidth),
                    )
                }
            }
        }


        // Top run-details Dynamic Island: grows out of the header title
        // capsule in place of the old bottom sheet.
        val pendingIslandRequest = state.approval?.let {
            RunIslandRequest(RunIslandRequestKind.Approval, it.title, state.approvalResolving || it.resolving)
        } ?: activeDecision?.takeUnless { it.isSubmitted }?.let {
            RunIslandRequest(RunIslandRequestKind.Question, it.question, it.isSubmitting)
        }
        if (state.sessionId != null) key(state.sessionId) {
        RunDetailsIsland(
            onSideControlsSpaceMeasured = topControlGeometry::measureSideControls,
            modifier = Modifier.graphicsLayer { alpha = chatWritingContextAlpha(composerFullscreenProgress) }
                .then(if (composerFullscreenActive) Modifier.clearAndSetSemantics { } else Modifier),
            expanded = runIslandExpanded,
            activitySummary = state.currentAction?.let { presentRunAction(it) },
            pendingRequest = pendingIslandRequest,
            onOpenRequest = {
                // Navigate to the existing request; never approve or answer
                // from the summary. Resolution remains owned by the ViewModel.
                dismissRunIsland()
                when (pendingIslandRequest?.kind) {
                    RunIslandRequestKind.Approval -> { queueDockExpanded = false; approvalDockExpanded = true }
                    RunIslandRequestKind.Question -> scope.launch {
                        // The question follows the turn groups in the same
                        // LazyColumn. Its content padding clears the header.
                        listState.scrollToItem(turnGroups.size)
                    }
                    null -> Unit
                }
            },
            onDismiss = ::dismissRunIsland,
            runMetrics = runMetrics,
            changedFiles = changedFiles,
            deliverables = state.sessionDeliverables,
            onShowFiles = { onEvent(WorkbenchEvent.RefreshSessionDeliverables) },
            stepTraces = state.stepTraces,
            onOpenFileDiff = { onSetSelectedDiffFile(it) },
            backdropLayer = chatBackdropForControls,
            backdropOrigin = chatBackdropOrigin,
            onExpand = ::openRunIsland,
            connectionStatus = state.connection.takeIf {
                state.activeRemoteTargetId != null ||
                    state.activeCarrier != ActiveCarrier.None ||
                    it != AgentConnectionStatus.Disconnected
            },
            activeCarrier = state.activeCarrier,
            onRetryConnection = { onEvent(WorkbenchEvent.Retry) },
            collapsedContent = { showStatusIndicator ->
                com.andysagent.ragent.core.agentui.ConversationCapsuleLabel(
                    state.sessionTitle,
                    currentProjectName, currentDeviceName, state.runStatus,
                    hasAttentionOrError = hasChatAttentionOrError,
                    showStatusIndicator = showStatusIndicator,
                )
            },
        )
        }

        // The header and collaboration graph live outside OrganizationRootShell.
        // Only cover the area above the dock. The shell's children cannot
        // out-rank an overlay in this parent, even with a larger zIndex.
        if (dismissDockCard != null) {
            val outsideHeight = (dockTopInRoot - (hostBounds?.top ?: dockTopInRoot)).coerceAtLeast(0f)
            DockCardDismissBarrier(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .height(with(density) { outsideHeight.toDp() }),
                onDismiss = dismissDockCard,
            )
        }

        // This transient control deliberately sits outside the measured dock:
        // it may float while reading, but never changes the transcript's safe
        // viewport or competes with the composer for vertical space.
        if (!organizationCollapsed) Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(horizontal = AgentoSpacing.ComposerMargin)
                .padding(jumpPadding)
                .widthIn(max = RagentSizes.ContentMaxWidth)
                .zIndex(2.4f),
            contentAlignment = Alignment.Center,
        ) {
            com.andysagent.ragent.core.agentui.ScrollToBottomFab(
                visible = jumpHint.visible,
                fastExit = jumpHint.fastExit,
                onClick = {
                    jumpHint.startReturn()
                    returnToBottomJob?.cancel()
                    automaticViewportJob?.cancel()
                    returnToBottomJob = scope.launch {
                        scrollMode = ChatScrollMode.Returning
                        try {
                            // Re-read the tail after animation: streaming may append another item.
                            repeat(3) {
                                val target = latestContentItemCount.value - 1
                                listState.scrollToTimelineTail(target, animate = true)
                                if (target == latestContentItemCount.value - 1 && isAtBottom) {
                                    turnDockDetached = false
                                    scrollMode = ChatScrollMode.Following
                                    return@launch
                                }
                            }
                        } finally {
                            jumpHint.endReturn()
                            // User cancellation must never re-enable automatic tail following.
                            if (scrollMode == ChatScrollMode.Returning) scrollMode = ChatScrollMode.Detached
                        }
                    }
                },
                unseenCount = state.unseenCount,
            )
        }

        if (chipFlight.value < 1f && hostBounds != null) {
            ConversationSetupChip(
                summary = flightLabel,
                description = stringResource(R.string.chat_runtime_options),
                onClick = null,
                modifier = Modifier.align(Alignment.TopStart).zIndex(8f)
                    .graphicsLayer {
                        val progress = chipFlight.value
                        val center = androidx.compose.ui.geometry.lerp(flightStart.center, plusBounds.center, progress)
                        translationX = center.x - hostBounds.left - size.width / 2f
                        translationY = center.y - hostBounds.top - size.height / 2f
                        scaleX = 1f + (plusBounds.width / size.width.coerceAtLeast(1f) - 1f) * progress
                        scaleY = 1f - progress * .5f
                        alpha = (1f - progress * progress).coerceIn(0f, 1f)
                    }.clearAndSetSemantics {},
            )
        }

        val sessionId = state.sessionId
        if (state.sessionMenuOpen && !sessionId.isNullOrBlank()) {
            val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
            val sameTarget = state.chatTargetId == null || state.chatTargetId == state.activeRemoteTargetId
            ConversationMenu(
                onDismiss = { onEvent(WorkbenchEvent.CloseSessionMenu) },
                onNew = if (sameTarget) ({
                    onEvent(WorkbenchEvent.OpenNewSession(state.sessions.firstOrNull { it.id == sessionId }?.projectId))
                }) else null,
                onRename = {
                    renameText = state.sessionTitle
                    renameDialogOpen = true
                },
                onFind = { findOpen = true },
                onCopyId = if (state.sessionActionInProgress) null else ({
                    clipboard.setText(androidx.compose.ui.text.AnnotatedString(sessionId))
                }),
                onDetails = ::openRunIsland,
                onTeam = { collaborationSettingsOpen = true },
                onArchive = if (state.archive.enabled && sameTarget) ({
                    onEvent(WorkbenchEvent.ArchiveListedSession(state.activeRemoteTargetId, sessionId, true))
                }) else null,
                onReport = { onEvent(WorkbenchEvent.ReportAgentContent()) },
                onDelete = if (state.sessionActionInProgress) null else ({ deleteDialogOpen = true }),
            )
        }

        revisingPlan?.let { plan ->
            val stillCurrent = state.timelineItems.any {
                it is TimelineItem.Plan && it.planId == plan.planId && it.stateSeq == plan.stateSeq &&
                    it.revision == plan.revision && it.awaitsPlanDecision()
            }
            if (!stillCurrent && !state.historyLoading) {
                LaunchedEffect(plan) { revisingPlan = null }
            } else {
                PlanRevisionSheet(
                    plan = plan,
                    actionsEnabled = stillCurrent && state.actionablePlanId == plan.planId,
                    onDismiss = { revisingPlan = null },
                    onSubmit = { feedback ->
                        onEvent(WorkbenchEvent.PlanAction(plan.planId, "revise", text = feedback))
                    },
                )
            }
        }
        if (findOpen && sessionId != null) {
            ConversationFindSheet(
                turns = turnGroups,
                onDismiss = { findOpen = false },
                onResult = { index ->
                    if (organizationHasCollaborators) organizationExpanded = true
                    userScrollGeneration++
                    scrollMode = ChatScrollMode.Detached
                    scope.launch {
                        withFrameNanos { }
                        listState.animateScrollToItem(index)
                    }
                },
                hasOlder = state.hasOlder,
                loading = state.loadingOlder,
                onOlder = { onEvent(WorkbenchEvent.LoadOlderTimeline) },
            )
        }
    }

    if (state.voice.cloudConsentPrompt) {
        com.andysagent.ragent.core.designsystem.AgentoAlertDialog(
            onDismissRequest = { onEvent(WorkbenchEvent.DeclineCloudVoiceConsent) },
            modifier = Modifier.testTag("voice-cloud-consent-dialog"),
            title = { Text(stringResource(R.string.voice_cloud_consent_title)) },
            text = { Text(stringResource(R.string.voice_cloud_upload_disclosure)) },
            dismissButton = {
                androidx.compose.material3.TextButton(
                    onClick = { onEvent(WorkbenchEvent.DeclineCloudVoiceConsent) },
                    enabled = !state.voice.cloudConsentBusy,
                ) {
                    Text(stringResource(R.string.voice_cloud_consent_decline))
                }
            },
            confirmButton = {
                androidx.compose.material3.TextButton(
                    onClick = { onEvent(WorkbenchEvent.AcceptCloudVoiceConsent) },
                    enabled = !state.voice.cloudConsentBusy,
                    colors = androidx.compose.material3.ButtonDefaults.textButtonColors(
                        contentColor = colors.accentPrimary,
                    ),
                ) {
                    if (state.voice.cloudConsentBusy) {
                        androidx.compose.material3.CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                        )
                    } else {
                        Text(stringResource(R.string.voice_cloud_consent_accept))
                    }
                }
            },
        )
    }

        // Modals & Bottom Sheets

        if (targetOpen && canChooseProject) {
            DraftProjectSheet(
                state = state,
                device = currentDeviceName,
                onDismiss = { targetOpen = false },
                onPick = { id -> onEvent(WorkbenchEvent.ChooseDraftProject(id)) },
                onCreate = { onEvent(WorkbenchEvent.OpenProjectDialog) },
            )
        }

        if (composerActionSheetOpen) {
            ComposerActionSheet(
                onDismiss = { onSetComposerActionSheetOpen(false) },
                onPickImage = onPickPhoto,
                onPickDocument = onPickDocument,
                onCapture = onCapture,
                runtimeSummary = runtimeSummary,
                onRunSettings = { configureRuntime(fromChip = false) },
                sessionActions = { dismiss ->
                    if (state.sessionId != null && !state.sessionActionInProgress) {
                        com.andysagent.ragent.core.agentui.ConversationSheetGroup {
                            if (onOpenOrganization != null) com.andysagent.ragent.core.agentui.ConversationSheetAction(
                                stringResource(com.andysagent.ragent.feature.organization.R.string.organization_open_workspace),
                                AgentoWebGlyph.Fork, first = true,
                            ) {
                                dismiss()
                                onOpenOrganization()
                            }
                            com.andysagent.ragent.core.agentui.ConversationSheetAction(
                                stringResource(R.string.workbench_session_compact), AgentoWebGlyph.Refresh,
                                first = onOpenOrganization == null,
                            ) {
                                dismiss()
                                onEvent(WorkbenchEvent.CompactSession)
                            }
                            com.andysagent.ragent.core.agentui.ConversationSheetAction(
                                stringResource(R.string.workbench_session_clear_tool_results), AgentoWebGlyph.Terminal,
                            ) {
                                dismiss()
                                onEvent(WorkbenchEvent.DropTools)
                            }
                        }
                    }
                },
                planMode = planMode,
                onTogglePlanMode = { onSetPlanMode(it) },
                goalMode = state.goalMode,
                goalText = state.goalText,
                onToggleGoalMode = { onEvent(WorkbenchEvent.ToggleGoalMode(it)) },
                onOpenGoalPanel = { onEvent(WorkbenchEvent.OpenGoalDialog) },
                onOpenAgents = {
                    onSetAgentPanelOpen(true)
                    onParityEvent(WebParityEvent.OpenPage(WebParityPage.Agents))
                },
                onOpenConnectors = {
                    onSetConnectorPanelOpen(true)
                    onParityEvent(WebParityEvent.OpenPage(WebParityPage.Connectors))
                },
                onInsertSlashCommand = { cmd ->
                    val newText = if (state.composerText.isBlank()) "$cmd " else "${state.composerText.trim()} $cmd "
                    onEvent(WorkbenchEvent.ComposerChanged(newText))
                },
                backdropLayer = chatModalBackdrop,
            )
        }

        if (agentPanelOpen) {
            AgentPanelModalBottomSheet(
                onDismiss = { onSetAgentPanelOpen(false) },
                agents = parityState.agents,
                selectedAgentId = state.selectedAgentId,
                onSelectAgent = { agent ->
                    onEvent(WorkbenchEvent.SelectAgent(agent?.id))
                },
                onOpenManageAgents = {
                    onSetAgentPanelOpen(false)
                    onEvent(WorkbenchEvent.OpenAgents)
                },
                isLoading = parityState.loading,
                backdropLayer = chatModalBackdrop,
            )
        }

        if (connectorPanelOpen) {
            val context = androidx.compose.ui.platform.LocalContext.current
            ConnectorPanelModalBottomSheet(
                onDismiss = { onSetConnectorPanelOpen(false) },
                connectors = parityState.connectors,
                mcpServers = parityState.mcpServers,
                onOpenManageConnectors = {
                    onSetConnectorPanelOpen(false)
                    onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Connectors))
                },
                onCopyCalendarFeed = {
                    val clipboard = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as? android.content.ClipboardManager
                    val clip = android.content.ClipData.newPlainText("Calendar Subscription", "/subscribe/calendar")
                    clipboard?.setPrimaryClip(clip)
                },
                isLoading = parityState.loading,
                backdropLayer = chatModalBackdrop,
            )
        }


        selectedDiffFile?.let { diffFile ->
            ChangedFilePreview(
                path = diffFile.path,
                state = parityState,
                onDismiss = { onSetSelectedDiffFile(null) },
            )
        }

        if (collaborationSettingsOpen) {
            CollaborationSettingsSheet(
                transport = organizationTransport,
                sessionId = state.sessionId,
                onDismiss = { collaborationSettingsOpen = false },
                backdropLayer = chatModalBackdrop,
            )
        }


    }

    if (state.chatOpen && state.runtimeUnavailable && !setupRequired && conversationTargetId == state.activeRemoteTargetId) {
        val needsHarness = state.runtimeCatalog.tools.isEmpty()
        AgentoDialog(
            title = stringResource(if (needsHarness) R.string.runtime_none_title else R.string.runtime_provider_none_title),
            confirmLabel = stringResource(if (needsHarness) R.string.runtime_none_settings else R.string.runtime_provider_none_settings),
            dismissLabel = stringResource(R.string.settings_cancel),
            onConfirm = {
                onEvent(WorkbenchEvent.DismissRuntimeUnavailable)
                onEvent(WorkbenchEvent.OpenSettingsPage(if (needsHarness) SettingsPage.Harnesses else SettingsPage.ModelProviders, returnToOrigin = true))
            },
            onDismiss = { onEvent(WorkbenchEvent.DismissRuntimeUnavailable) },
            content = { Text(stringResource(if (needsHarness) R.string.runtime_none_detail else R.string.runtime_provider_none_detail)) },
        )
    }
    if (renameDialogOpen) {
        val canRename = renameText.isNotBlank() && !state.sessionActionInProgress
        val saveRename = {
            if (canRename) {
                renameDialogOpen = false
                onEvent(WorkbenchEvent.RenameSession(renameText))
            }
        }
        val dismissRename = { renameDialogOpen = false }
        val renameField: @Composable () -> Unit = {
            val renameFocus = remember { androidx.compose.ui.focus.FocusRequester() }
            var renamePlaced by remember { mutableStateOf(false) }
            LaunchedEffect(renameFocus, renamePlaced) { if (renamePlaced) renameFocus.requestFocus() }
            AgentoTextField(
                value = renameText,
                inputModifier = Modifier.onGloballyPositioned { renamePlaced = it.size.height > 0 }.focusRequester(renameFocus),
                onValueChange = { renameText = it },
                label = stringResource(R.string.session_list_name),
                modifier = Modifier.fillMaxWidth(),
                enabled = !state.sessionActionInProgress,
            )
        }
        val configuration = LocalConfiguration.current
        if (configuration.screenHeightDp < 480 && configuration.screenWidthDp >= 480) {
            // Landscape IMEs can leave less than 100 dp for the whole dialog.
            // Put the field and both actions on one line inside the resized window.
            androidx.compose.ui.window.Dialog(
                onDismissRequest = dismissRename,
                properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false),
            ) {
                Row(Modifier.padding(horizontal = 12.dp).widthIn(max = 580.dp).fillMaxWidth()
                    .background(colors.canvas, RoundedCornerShape(22.dp)).padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.TextButton(onClick = dismissRename) {
                        Text(stringResource(R.string.settings_cancel))
                    }
                    Box(Modifier.weight(1f)) { renameField() }
                    androidx.compose.material3.TextButton(onClick = saveRename, enabled = canRename) {
                        Text(stringResource(R.string.settings_save))
                    }
                }
            }
        } else AgentoDialog(
            title = stringResource(R.string.workbench_session_rename),
            confirmLabel = stringResource(R.string.settings_save),
            dismissLabel = stringResource(R.string.settings_cancel),
            onConfirm = saveRename,
            onDismiss = dismissRename,
            confirmEnabled = canRename,
            backdropLayer = chatModalBackdrop,
            icon = { AgentoWebIcon(AgentoWebGlyph.Edit, contentDescription = null) },
            content = renameField,
        )
    }
    if (deleteDialogOpen && !state.sessionId.isNullOrBlank()) {
        AgentoDialog(
            title = stringResource(R.string.session_list_delete_title),
            confirmLabel = stringResource(R.string.session_list_delete_confirm),
            dismissLabel = stringResource(R.string.settings_cancel),
            destructive = true,
            onConfirm = {
                deleteDialogOpen = false
                onEvent(WorkbenchEvent.DeleteSession)
            },
            onDismiss = { deleteDialogOpen = false },
            confirmEnabled = !state.sessionActionInProgress,
            backdropLayer = chatModalBackdrop,
            icon = { AgentoWebIcon(AgentoWebGlyph.Info, contentDescription = null, tint = MaterialTheme.colorScheme.error) },
            content = {
                Text(
                    text = stringResource(R.string.session_list_delete_detail),
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.secondaryContent,
                )
            },
        )
    }
}

internal fun resolveChatAuraPhase(
    runStatus: AgentRunStatus,
    voiceRecording: Boolean,
    voiceProcessing: Boolean,
    hasError: Boolean,
    hasBlockingApproval: Boolean,
    hasTurns: Boolean,
    hasDraftText: Boolean,
): AgentoAuraPhase = when {
    voiceRecording -> AgentoAuraPhase.Listening
    voiceProcessing -> AgentoAuraPhase.Thinking
    hasBlockingApproval -> AgentoAuraPhase.WaitingApproval
    runStatus == AgentRunStatus.Working -> AgentoAuraPhase.Running
    hasDraftText -> AgentoAuraPhase.Start
    runStatus == AgentRunStatus.Failed -> AgentoAuraPhase.Error
    runStatus == AgentRunStatus.Completed && hasTurns -> AgentoAuraPhase.Completed
    else -> AgentoAuraPhase.Idle
}

@Composable
private fun DockCardDismissBarrier(modifier: Modifier, onDismiss: () -> Unit) {
    Box(
        modifier = modifier
            .zIndex(2.3f)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onDismiss,
            ),
    )
}


@Composable
private fun DeviceConnectionPrompt(
    onConnectDevice: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
    ) {
        AgentoEmptyState(
            stringResource(R.string.workbench_connect_device_title),
            stringResource(R.string.workbench_connect_device_detail),
        )
        AgentoButton(
            text = stringResource(R.string.workbench_connect_device_action),
            onClick = onConnectDevice,
            decision = true,
        )
    }
}

/** Keep the complete label in layout and accessibility while revealing only its pixels. */
@Composable
internal fun ActiveRunActionBar(
    status: AgentRunStatus,
    actionSummary: String? = null,
    sending: Boolean = false,
    modifier: Modifier = Modifier,
    actionState: com.andysagent.ragent.core.timeline.RunActionUiState? = null,
    maxLines: Int = Int.MAX_VALUE,
) {
    val colors = LocalRagentColors.current
    val sentence = when {
        sending -> stringResource(R.string.workbench_status_sending)
        actionState != null -> presentRunAction(actionState)
        !actionSummary.isNullOrBlank() -> actionSummary
        status == AgentRunStatus.WaitingApproval -> stringResource(R.string.workbench_status_awaiting_approval)
        else -> stringResource(R.string.workbench_status_processing)
    }
    val animate = motionPolicy().preference == MotionPreference.Full
    val reveal = remember(sentence, actionState?.operationId, animate) { Animatable(if (animate) 0f else 1f) }
    LaunchedEffect(reveal) {
        if (animate) reveal.animateTo(1f, tween(320, easing = LinearEasing))
    }
    var layout by remember(sentence) { mutableStateOf<TextLayoutResult?>(null) }
    Box(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 32.dp)
            .padding(vertical = 4.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(
            text = sentence,
            style = MaterialTheme.typography.labelMedium.copy(fontSize = 12.5.sp),
            color = colors.secondaryContent,
            maxLines = maxLines,
            overflow = TextOverflow.Ellipsis,
            onTextLayout = { layout = it },
            modifier = Modifier
                .testTag("active-run-action")
                .semantics { liveRegion = LiveRegionMode.Polite }
                .drawWithContent {
                    val progress = reveal.value
                    val text = layout
                    if (progress >= 1f) {
                        drawContent()
                    } else if (text != null && text.lineCount > 0 && progress > 0f) {
                        val position = progress * text.lineCount
                        val line = position.toInt().coerceAtMost(text.lineCount - 1)
                        val top = text.getLineTop(line)
                        val left = text.getLineLeft(line)
                        val edge = left + (text.getLineRight(line) - left) * (position - line)
                        if (line > 0) clipRect(bottom = top) { this@drawWithContent.drawContent() }
                        clipRect(top = top, right = edge, bottom = text.getLineBottom(line)) {
                            this@drawWithContent.drawContent()
                        }
                    }
                },
        )
    }
}

@Composable
private fun SendingActivityLine(modifier: Modifier = Modifier) {
    val colors = LocalRagentColors.current
    Row(
        modifier = modifier.fillMaxWidth().heightIn(min = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        com.andysagent.ragent.core.designsystem.AgentoBreathingDot(
            color = colors.stateRunning,
            size = 5.dp,
        )
        Text(
            stringResource(R.string.workbench_status_sending),
            style = MaterialTheme.typography.labelMedium.copy(fontSize = 13.sp),
            color = colors.secondaryContent,
        )
    }
}

@Composable
private fun TimelineDisplayItemView(
    entry: ChatTimelineEntry,
    isLastAgentMessage: Boolean = false,
    canEditResendUserMessage: Boolean = false,
    onBranch: (() -> Unit)? = null,
    onRestart: (() -> Unit)? = null,
    onEditResend: (String) -> Unit = {},
    onPlanAction: (String, String) -> Unit = { _, _ -> },
    onRetryPendingTurn: () -> Unit = {},
    onRevisePlan: ((TimelineItem.Plan) -> Unit)? = null,
) {
    when (entry) {
        is ChatTimelineEntry.LiveActivity -> ToolCallCard(
            state = ToolCallUiState(
                id = entry.operation.id,
                kind = entry.operation.kind.toAgentKind(),
                title = entry.operation.title,
                detail = entry.operation.detail,
                status = entry.operation.status.toAgentStatus(),
                requiresApproval = entry.operation.requiresApproval,
            ),
            activitySummary = displayAgentMessageText(entry.summary),
        )
        is ChatTimelineEntry.Single -> TimelineItemView(
            item = entry.item,
            isLastAgentMessage = isLastAgentMessage,
            canEditResendUserMessage = canEditResendUserMessage,
            onBranch = onBranch,
            onRestart = onRestart,
            onEditResend = onEditResend,
            onPlanAction = onPlanAction,
            onRevisePlan = onRevisePlan,
        )
        is ChatTimelineEntry.Pipeline -> com.andysagent.ragent.core.agentui.ToolActivityGroupCard(entry.operations)
        is ChatTimelineEntry.FileChangeGroup -> com.andysagent.ragent.core.agentui.FileChangeSummaryCard(entry.state)
        is ChatTimelineEntry.StatusBanner -> com.andysagent.ragent.core.agentui.TaskStatusCard(entry.state)
        is ChatTimelineEntry.PendingTurn -> PendingTurnItemView(entry.state, onRetryPendingTurn)
    }
}

/**
 * 飞顶行外壳：测量自身 root 顶部，并按共享飞行进度绘制位移/缩放/透明度。
 * 进度放在 [TurnFlightState] 行外共享，pending→提交换血后由接替行继续绘制
 * 同一段进度，等价于 web 的「echo 元素身份不换」原地升级契约。
 */
@Composable
private fun TurnDockFlightShell(
    flight: TurnFlightState,
    rowRequestId: String,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Box(
        modifier = modifier
            .graphicsLayer {
                val bubbleTop = flight.bubbleTopPx
                if (flight.activeRequestId != rowRequestId || bubbleTop == Int.MAX_VALUE) {
                    translationY = 0f
                    scaleX = 1f
                    scaleY = 1f
                    alpha = 1f
                    return@graphicsLayer
                }
                val progress = flight.progress.value
                val delta = (flight.launchComposerTopPx - bubbleTop).toFloat()
                if (delta <= TurnFlightMinDeltaPx) {
                    translationY = 0f
                    scaleX = 1f
                    scaleY = 1f
                    alpha = 1f
                    return@graphicsLayer
                }
                // web 关键帧：transform 380ms 全程；opacity 半程即到 1。
                translationY = delta * (1f - progress)
                val scale = 0.96f + 0.04f * progress
                scaleX = scale
                scaleY = scale
                alpha = (0.88f + 0.24f * progress).coerceAtMost(1f)
            }
            .onGloballyPositioned { coordinates ->
                if (flight.activeRequestId == rowRequestId) {
                    flight.bubbleTopPx = coordinates.boundsInRoot().top.roundToInt()
                }
            },
    ) {
        content()
    }
}

@Composable
private fun PendingTurnItemView(
    state: PendingTurnUiState,
    onRetry: () -> Unit,
) {
    val entryAlpha by animateFloatAsState(
        targetValue = if (state.state == PendingTurnState.Sending) 1f else 0.92f,
        animationSpec = tween(180),
        label = "pendingTurnAlpha",
    )
    Column(
        modifier = Modifier.fillMaxWidth().graphicsLayer(alpha = entryAlpha),
        horizontalAlignment = Alignment.End,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // 入场不在这里包 AnimatedVisibility——visible=true 的首次组合不播动画。
        // 普通时间行走行级 animateItem；发送飞顶的 pending 行由 TurnDockFlightShell
        // 的起飞位移/透明度承担入场（行级 fadeIn 对它已关闭）。
        UserMessage(
            text = state.text,
            attachments = state.attachments.mapIndexed { index, attachment ->
                UserMessageAttachment(
                    id = attachment.id.ifBlank { "pending-attachment-$index" },
                    name = attachment.name,
                    mimeType = attachment.mimeType,
                    sizeBytes = attachment.sizeBytes,
                    url = attachment.previewUrl,
                )
            },
        )
        if (state.state == PendingTurnState.Sending && state.attachments.isNotEmpty()) {
            val progress = state.attachmentUploadProgress
            val hasTransferProgress = progress != null && progress.phase in setOf(
                com.andysagent.ragent.core.domain.FileUploadPhase.TRANSFERRING,
                com.andysagent.ragent.core.domain.FileUploadPhase.RETRYING,
                com.andysagent.ragent.core.domain.FileUploadPhase.VERIFYING,
                com.andysagent.ragent.core.domain.FileUploadPhase.CONFIRMED,
            )
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = if (progress?.phase == com.andysagent.ragent.core.domain.FileUploadPhase.RETRYING) {
                        stringResource(R.string.workbench_upload_retrying)
                    } else if (progress?.phase == com.andysagent.ragent.core.domain.FileUploadPhase.VERIFYING) {
                        stringResource(R.string.workbench_upload_verifying)
                    } else if (hasTransferProgress) {
                        stringResource(
                            R.string.workbench_upload_progress,
                            ((progress!!.fraction * 100f).toInt()).coerceIn(0, 100),
                        )
                    } else stringResource(R.string.workbench_upload_preparing),
                    style = MaterialTheme.typography.labelSmall,
                    color = LocalRagentColors.current.secondaryContent,
                )
                if (hasTransferProgress) {
                    LinearProgressIndicator(
                        progress = { progress!!.fraction },
                        modifier = Modifier.width(144.dp).height(3.dp),
                        color = MaterialTheme.colorScheme.primary,
                    )
                } else {
                    LinearProgressIndicator(
                        modifier = Modifier.width(144.dp).height(3.dp),
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }
        if (state.state == PendingTurnState.Failed) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = state.error ?: stringResource(R.string.timeline_send_failed),
                    style = MaterialTheme.typography.labelMedium,
                    color = LocalRagentColors.current.error,
                    modifier = Modifier.weight(1f, fill = false),
                    overflow = TextOverflow.Ellipsis,
                    maxLines = 2,
                    textAlign = TextAlign.End,
                )
                AgentoButton(
                    text = stringResource(R.string.timeline_retry),
                    onClick = onRetry,
                    secondary = true,
                )
            }
        }
    }
}

@Composable
private fun TimelineItemView(
    item: TimelineItem,
    isLastAgentMessage: Boolean = false,
    canEditResendUserMessage: Boolean = false,
    onBranch: (() -> Unit)? = null,
    onRestart: (() -> Unit)? = null,
    onEditResend: (String) -> Unit = {},
    onPlanAction: (String, String) -> Unit = { _, _ -> },
    onRevisePlan: ((TimelineItem.Plan) -> Unit)? = null,
) {
    when (item) {
        is TimelineItem.Message -> when (item.role) {
            com.andysagent.ragent.core.timeline.TimelineRole.User -> UserMessage(
                text = item.text,
                attachments = item.attachments.mapIndexed { index, attachment ->
                    UserMessageAttachment(
                        id = attachment.assetId ?: "message-attachment-$index",
                        name = attachment.originalName ?: attachment.filename ?: attachment.assetId ?: "附件",
                        mimeType = attachment.mimeType ?: "application/octet-stream",
                        sizeBytes = attachment.sizeBytes ?: 0L,
                        url = attachment.downloadUrl ?: attachment.url,
                    )
                },
                canEditResend = canEditResendUserMessage,
                onBranch = onBranch,
                onEditResend = { onEditResend(item.text) },
            )
            com.andysagent.ragent.core.timeline.TimelineRole.Agent -> if (item.completed) {
                com.andysagent.ragent.core.agentui.AgentMessage(
                    text = displayAgentMessageText(item.text),
                    isLastMessage = isLastAgentMessage,
                    onBranch = onBranch,
                    onRestart = onRestart,
                )
            } else {
                AgentStreamingMessage(
                    text = displayAgentMessageText(item.text),
                )
            }
            com.andysagent.ragent.core.timeline.TimelineRole.System -> {
                val statusKind = when {
                    item.text.contains("完成") || item.text.contains("completed") -> TaskStatusKind.Completed
                    item.text.contains("等待") || item.text.contains("waiting") -> TaskStatusKind.WaitingInput
                    item.text.contains("失败") || item.text.contains("error") || item.text.contains("fail") -> TaskStatusKind.Failed
                    else -> TaskStatusKind.Running
                }
                TaskStatusCard(
                    state = TaskStatusUiState(
                        id = item.id,
                        status = statusKind,
                        title = item.text,
                    ),
                )
            }
        }
        is TimelineItem.Operation -> ToolCallCard(ToolCallUiState(item.id, item.kind.toAgentKind(), item.title, item.detail, item.status.toAgentStatus(), item.requiresApproval))
        is TimelineItem.Notice -> TaskStatusCard(
            state = TaskStatusUiState(
                id = item.id,
                status = TaskStatusKind.Failed,
                title = "Session notice",
                description = item.text,
                retryLabel = "Dismiss",
            ),
        )
        is TimelineItem.Plan -> PlanBlock(item, onPlanAction, onRevisePlan = onRevisePlan,
            actionsEnabled = onRevisePlan != null)
    }
}

@Composable
private fun ComputersSurface(state: WorkbenchUiState, onEvent: (WorkbenchEvent) -> Unit, modifier: Modifier) {
    Column(modifier.fillMaxSize().statusBarsPadding()) {
        AgentoTopBar("Computers", subtitle = "Trusted machines available to this phone", actions = { ConnectionStatus(state.connection) })
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            if (state.computers.isEmpty()) {
                Column(
                    Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth).padding(RagentSpacing.Gutter),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard),
                ) {
                    AgentoEmptyState("No trusted computer", "Pair a computer to run work and review progress from Android.")
                    AgentoButton("Connect computer", { onEvent(WorkbenchEvent.OpenPairing) }, decision = true)
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth),
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(
                        start = RagentSpacing.Gutter,
                        end = RagentSpacing.Gutter,
                        top = RagentSpacing.Gutter,
                        bottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues().calculateBottomPadding() + 120.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact),
                ) {
                    items(state.computers, key = { it.id }) { computer ->
                        AgentoListItem(
                            title = computer.name,
                            supportingText = computer.platform ?: "Trusted device",
                            leading = { AgentoWebIcon(AgentoWebGlyph.Monitor, contentDescription = null, modifier = Modifier.size(RagentSizes.IconLarge)) },
                            trailing = {
                                AgentoStatus(if (computer.connected) "Trusted" else "Revoked", if (computer.connected) AgentoStatusTone.Success else AgentoStatusTone.Error)
                            },
                        )
                    }
                }
            }
        }
        if (state.connection == AgentConnectionStatus.AuthenticationRequired) {
            Column(Modifier.fillMaxWidth().padding(horizontal = RagentSpacing.Gutter, vertical = RagentSpacing.Compact), verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                AgentoSectionHeader("Authentication required", supportingText = "Pair this phone again to restore access.")
                AgentoButton("Pair again", { onEvent(WorkbenchEvent.OpenPairing) }, decision = true)
            }
        }
    }
}

@Composable
internal fun ProjectDialog(
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    folderBrowser: ProjectFolderBrowser = UnavailableProjectFolderBrowser,
) {
    var locationStep by rememberSaveable { mutableStateOf(ProjectLocationStep.Details) }
    var directoryPath by rememberSaveable { mutableStateOf<String?>(null) }
    var drives by remember { mutableStateOf<List<ProjectFolderLocation>>(emptyList()) }
    var folderListing by remember { mutableStateOf<ProjectFolderListing?>(null) }
    var browserLoading by remember { mutableStateOf(false) }
    var browserError by remember { mutableStateOf<String?>(null) }
    var browserRetryKey by remember { mutableIntStateOf(0) }
    val recentLocations = remember(state.projects) {
        state.projects
            .mapNotNull { it.folder?.trim()?.takeIf(String::isNotBlank) }
            .distinct()
            .take(3)
    }
    val creating = state.projectInProgress || state.projectFolderCreating
    var folderCreationPending by remember { mutableStateOf(false) }
    LaunchedEffect(state.projectFolderCreating) {
        if (state.projectFolderCreating) {
            folderCreationPending = true
        } else if (folderCreationPending) {
            folderCreationPending = false
            if (state.projectFolderError == null) {
                directoryPath = state.projectRootPath
                folderListing = null
                browserRetryKey += 1
            }
        }
    }
    val title = when (locationStep) {
        ProjectLocationStep.Details -> stringResource(R.string.project_create_title)
        ProjectLocationStep.Picker -> stringResource(R.string.project_location_title)
        ProjectLocationStep.Drives,
        ProjectLocationStep.Folders,
        -> stringResource(R.string.project_location_title)
    }
    val confirmLabel = when (locationStep) {
        ProjectLocationStep.Details -> if (creating) {
            stringResource(R.string.project_creating)
        } else {
            stringResource(R.string.project_create)
        }
        ProjectLocationStep.Picker,
        ProjectLocationStep.Drives,
        -> stringResource(R.string.project_done)
        ProjectLocationStep.Folders -> stringResource(R.string.project_use_location)
    }

    LaunchedEffect(locationStep, browserRetryKey) {
        if (locationStep != ProjectLocationStep.Drives) return@LaunchedEffect
        browserLoading = true
        browserError = null
        try {
            drives = folderBrowser.loadRoots()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            drives = emptyList()
            browserError = error.message
        } finally {
            browserLoading = false
        }
    }

    LaunchedEffect(locationStep, directoryPath, browserRetryKey) {
        val requestedPath = directoryPath
        if (locationStep != ProjectLocationStep.Folders || requestedPath.isNullOrBlank()) return@LaunchedEffect
        browserLoading = true
        browserError = null
        try {
            folderListing = folderBrowser.loadDirectory(requestedPath)
            directoryPath = folderListing?.path ?: requestedPath
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            folderListing = null
            browserError = error.message
        } finally {
            browserLoading = false
        }
    }

    AgentoDialog(
        title = title,
        confirmLabel = confirmLabel,
        onConfirm = {
            when (locationStep) {
                ProjectLocationStep.Details -> onEvent(WorkbenchEvent.CreateProject)
                ProjectLocationStep.Picker -> locationStep = ProjectLocationStep.Details
                ProjectLocationStep.Drives -> locationStep = ProjectLocationStep.Picker
                ProjectLocationStep.Folders -> folderListing?.path?.let { path ->
                    onEvent(WorkbenchEvent.ProjectRootPathChanged(path))
                    locationStep = ProjectLocationStep.Details
                }
            }
        },
        onDismiss = {
            if (!creating) {
                locationStep = when (locationStep) {
                    ProjectLocationStep.Details -> {
                        onEvent(WorkbenchEvent.DismissProjectDialog)
                        ProjectLocationStep.Details
                    }
                    ProjectLocationStep.Picker -> ProjectLocationStep.Details
                    ProjectLocationStep.Drives -> ProjectLocationStep.Picker
                    ProjectLocationStep.Folders -> ProjectLocationStep.Drives
                }
            }
        },
        confirmEnabled = !creating && (locationStep != ProjectLocationStep.Folders || folderListing != null),
        dismissEnabled = !creating,
        dismissLabel = if (locationStep == ProjectLocationStep.Details) {
            stringResource(R.string.project_cancel)
        } else {
            stringResource(R.string.project_back)
        },
        icon = { AgentoWebIcon(AgentoWebGlyph.Folder, contentDescription = null) },
        content = {
            AnimatedContent(
                targetState = locationStep,
                transitionSpec = {
                    (fadeIn(tween(180)) + slideInHorizontally(tween(180)) { it / 12 }) togetherWith
                        (fadeOut(tween(120)) + slideOutHorizontally(tween(120)) { -it / 12 })
                },
                label = "project location step",
            ) { step ->
                when (step) {
                    ProjectLocationStep.Details -> ProjectDetailsForm(
                        state = state,
                        onNameChanged = { onEvent(WorkbenchEvent.ProjectNameChanged(it)) },
                        onLocationClick = { locationStep = ProjectLocationStep.Picker },
                    )
                    ProjectLocationStep.Picker -> ProjectLocationPicker(
                        recentLocations = recentLocations,
                        selectedLocation = state.projectRootPath,
                        onLocationSelected = { location ->
                            onEvent(WorkbenchEvent.ProjectRootPathChanged(location))
                            locationStep = ProjectLocationStep.Details
                        },
                        onChooseAnother = {
                            directoryPath = null
                            folderListing = null
                            browserError = null
                            locationStep = ProjectLocationStep.Drives
                        },
                    )
                    ProjectLocationStep.Drives -> ProjectDrivePicker(
                        drives = drives,
                        loading = browserLoading,
                        error = browserError,
                        onDriveSelected = { drive ->
                            directoryPath = drive.path
                            folderListing = null
                            browserError = null
                            locationStep = ProjectLocationStep.Folders
                        },
                        onRetry = { browserRetryKey += 1 },
                    )
                    ProjectLocationStep.Folders -> ProjectFolderPicker(
                        state = state,
                        onEvent = onEvent,
                        listing = folderListing,
                        loading = browserLoading,
                        error = browserError,
                        onFolderSelected = { folder ->
                            directoryPath = folder.path
                            folderListing = null
                        },
                        onNavigateUp = {
                            folderListing?.parent?.let { parent ->
                                directoryPath = parent
                                folderListing = null
                            }
                        },
                        onRetry = { browserRetryKey += 1 },
                    )
                }
            }
        }
    )
}

@Preview(name = "Project folder picker", showBackground = true, widthDp = 390, heightDp = 844)
@Composable
private fun ProjectDialogPreview() {
    RagentTheme {
        ProjectDialog(
            state = WorkbenchUiState(
                projectDialogOpen = true,
                projectName = "Android app",
                projectRootPath = "C:\\Workspace",
                projectFolderParentPath = "C:\\",
                projectFolderChildren = listOf(
                    ProjectFolder("C:\\Workspace\\Android", "Android"),
                    ProjectFolder("C:\\Workspace\\Documents", "Documents"),
                ),
            ),
            onEvent = {},
        )
    }
}

@Composable
private fun ProjectDrivePicker(
    drives: List<ProjectFolderLocation>,
    loading: Boolean,
    error: String?,
    onDriveSelected: (ProjectFolderLocation) -> Unit,
    onRetry: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard)) {
        Text(
            text = stringResource(R.string.project_drives),
            style = MaterialTheme.typography.labelLarge,
            color = LocalRagentColors.current.primaryContent,
        )
        when {
            loading -> ProjectLocationLoading()
            error != null -> ProjectLocationLoadError(onRetry)
            drives.isEmpty() -> ProjectLocationEmpty()
            else -> {
                val isDark = LocalRagentColors.current.canvas.red < 0.5f
                AgentoFrostedGlassBox(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    surface = AgentoGlassSurface.BrushOverlay(if (isDark) AgentoFrostedTokens.DarkCardGlassBrush else AgentoFrostedTokens.LightCardGlassBrush),
                    blurRadius = AgentoFrostedTokens.BlurNavigation,
                    material = AgentoGlassMaterial.LiquidClear,
                    showTopHairline = true,
                    hasShadow = true,
                    shadowElevation = 6.dp,
                ) {
                    Column {
                        drives.forEachIndexed { index, drive ->
                            ProjectLocationRow(
                                label = drive.name,
                                onClick = { onDriveSelected(drive) },
                                leadingGlyph = AgentoWebGlyph.Monitor,
                            )
                            if (index < drives.lastIndex) ProjectLocationDivider()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProjectFolderPicker(
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    listing: ProjectFolderListing?,
    loading: Boolean,
    error: String?,
    onFolderSelected: (ProjectFolderLocation) -> Unit,
    onNavigateUp: () -> Unit,
    onRetry: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard)) {
        listing?.let { directory ->
            ProjectFolderBreadcrumb(
                path = directory.path,
                canNavigateUp = directory.parent != null,
                onNavigateUp = onNavigateUp,
            )
            AgentoButton(
                text = stringResource(if (state.projectFolderCreateOpen) R.string.project_cancel else R.string.project_new_folder),
                onClick = {
                    onEvent(WorkbenchEvent.BrowseProjectFolder(directory.path))
                    onEvent(WorkbenchEvent.ToggleProjectFolderCreate)
                },
                secondary = true,
                enabled = !loading && !state.projectFolderCreating,
            )
            if (state.projectFolderCreateOpen) {
                Row(horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Compact), verticalAlignment = Alignment.CenterVertically) {
                    AgentoTextField(
                        value = state.projectFolderName,
                        onValueChange = { onEvent(WorkbenchEvent.ProjectFolderNameChanged(it)) },
                        label = stringResource(R.string.project_folder_name),
                        modifier = Modifier.weight(1f),
                        enabled = !state.projectFolderCreating,
                    )
                    AgentoButton(
                        text = stringResource(R.string.project_create),
                        onClick = { onEvent(WorkbenchEvent.CreateProjectFolder) },
                        secondary = true,
                        enabled = !state.projectFolderCreating && !state.projectFoldersLoading && state.projectFolderName.isNotBlank(),
                    )
                }
                state.projectFolderError?.let { AgentoErrorText(it) }
            }
        }
        when {
            loading -> ProjectLocationLoading()
            error != null -> ProjectLocationLoadError(onRetry)
            listing == null -> ProjectLocationLoading()
            listing.children.isEmpty() -> ProjectLocationEmpty()
            else -> {
                val isDark = LocalRagentColors.current.canvas.red < 0.5f
                AgentoFrostedGlassBox(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    surface = AgentoGlassSurface.BrushOverlay(if (isDark) AgentoFrostedTokens.DarkCardGlassBrush else AgentoFrostedTokens.LightCardGlassBrush),
                    blurRadius = AgentoFrostedTokens.BlurNavigation,
                    material = AgentoGlassMaterial.LiquidClear,
                    showTopHairline = true,
                    hasShadow = true,
                    shadowElevation = 6.dp,
                ) {
                    Column {
                        listing.children.forEachIndexed { index, folder ->
                            ProjectLocationRow(
                                label = folder.name,
                                onClick = { onFolderSelected(folder) },
                                leadingGlyph = AgentoWebGlyph.Folder,
                            )
                            if (index < listing.children.lastIndex) ProjectLocationDivider()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProjectFolderBreadcrumb(
    path: String,
    canNavigateUp: Boolean,
    onNavigateUp: () -> Unit,
) {
    val colors = LocalRagentColors.current
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = RagentSpacing.TouchTarget),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(RagentSpacing.Grid),
    ) {
        if (canNavigateUp) {
            AgentoIconButton(
                onClick = onNavigateUp,
                contentDescription = stringResource(R.string.project_back),
            ) {
                AgentoWebIcon(
                    glyph = AgentoWebGlyph.Back,
                    contentDescription = null,
                    modifier = Modifier.size(RagentSizes.Icon),
                    tint = colors.secondaryContent,
                )
            }
        }
        Text(
            text = path.projectLocationBreadcrumb(),
            modifier = Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium,
            color = colors.primaryContent,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ProjectLocationLoading() {
    Box(
        modifier = Modifier.fillMaxWidth().heightIn(min = 96.dp),
        contentAlignment = Alignment.Center,
    ) {
        CircularProgressIndicator(
            modifier = Modifier.size(24.dp),
            strokeWidth = 2.dp,
            color = LocalRagentColors.current.accentPrimary,
        )
    }
}

@Composable
private fun ProjectLocationLoadError(onRetry: () -> Unit) {
    val colors = LocalRagentColors.current
    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
        Text(
            text = stringResource(R.string.project_folder_load_failed),
            style = MaterialTheme.typography.bodySmall,
            color = colors.secondaryContent,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        ProjectLocationRow(
            label = stringResource(R.string.project_retry),
            onClick = onRetry,
            showChevron = false,
            leadingGlyph = AgentoWebGlyph.Refresh,
        )
    }
}

@Composable
private fun ProjectLocationEmpty() {
    Text(
        text = stringResource(R.string.project_folder_empty),
        modifier = Modifier.fillMaxWidth().padding(vertical = RagentSpacing.xl),
        style = MaterialTheme.typography.bodyMedium,
        color = LocalRagentColors.current.secondaryContent,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun ProjectLocationDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 52.dp),
        thickness = 0.5.dp,
        color = LocalRagentColors.current.subtleOutline,
    )
}

@Composable
private fun ProjectDetailsForm(
    state: WorkbenchUiState,
    onNameChanged: (String) -> Unit,
    onLocationClick: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard)) {
        AgentoTextField(
            value = state.projectName,
            onValueChange = onNameChanged,
            label = stringResource(R.string.project_name),
            modifier = Modifier.fillMaxWidth(),
            enabled = !state.projectInProgress,
        )
        ProjectLocationRow(
            label = state.projectRootPath.projectLocationLabel()
                ?: stringResource(R.string.project_choose_location),
            onClick = onLocationClick,
        )
    }
}

@Composable
private fun ProjectLocationPicker(
    recentLocations: List<String>,
    selectedLocation: String,
    onLocationSelected: (String) -> Unit,
    onChooseAnother: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Standard)) {
        if (recentLocations.isNotEmpty()) {
            Text(
                text = stringResource(R.string.project_recent_locations),
                style = MaterialTheme.typography.labelLarge,
                color = LocalRagentColors.current.primaryContent,
            )
            val isDark = LocalRagentColors.current.canvas.red < 0.5f
            AgentoFrostedGlassBox(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                surface = AgentoGlassSurface.BrushOverlay(if (isDark) AgentoFrostedTokens.DarkCardGlassBrush else AgentoFrostedTokens.LightCardGlassBrush),
                blurRadius = AgentoFrostedTokens.BlurNavigation,
                material = AgentoGlassMaterial.LiquidClear,
                showTopHairline = false,
                hasShadow = false,
            ) {
                Column {
                    recentLocations.forEachIndexed { index, location ->
                        ProjectLocationRow(
                            label = location.projectLocationLabel() ?: location,
                            selected = location == selectedLocation,
                            onClick = { onLocationSelected(location) },
                            showChevron = false,
                        )
                        if (index < recentLocations.lastIndex) {
                            HorizontalDivider(
                                modifier = Modifier.padding(start = 52.dp),
                                thickness = 0.5.dp,
                                color = LocalRagentColors.current.subtleOutline,
                            )
                        }
                    }
                }
            }
        }
        ProjectLocationRow(
            label = stringResource(R.string.project_choose_another_location),
            onClick = onChooseAnother,
        )
    }
}

@Composable
private fun ProjectLocationRow(
    label: String,
    onClick: () -> Unit,
    selected: Boolean = false,
    showChevron: Boolean = true,
    leadingGlyph: AgentoWebGlyph = AgentoWebGlyph.Folder,
) {
    val colors = LocalRagentColors.current
    val isDark = colors.canvas.red < 0.5f
    val rowShape = RoundedCornerShape(12.dp)
    val rowBg = when {
        selected -> colors.actionPrimary.copy(alpha = if (isDark) 0.18f else 0.10f)
        else -> Color.Transparent
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = RagentSpacing.TouchTarget)
            .clip(rowShape)
            .background(rowBg)
            .agentoPressScale(
                pressedScale = 0.98f,
                onClick = onClick,
            )
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(32.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(
                        when {
                            selected -> colors.actionPrimary.copy(alpha = 0.20f)
                            leadingGlyph == AgentoWebGlyph.Monitor -> Color(0xFF5E5CE6).copy(alpha = if (isDark) 0.18f else 0.12f)
                            else -> LocalRagentColors.current.accentPrimary.copy(alpha = if (isDark) 0.18f else 0.12f)
                        }
                    ),
                contentAlignment = Alignment.Center,
            ) {
                AgentoWebIcon(
                    glyph = leadingGlyph,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                    tint = when {
                        selected -> colors.accentPrimary
                        leadingGlyph == AgentoWebGlyph.Monitor -> Color(0xFF5E5CE6)
                        else -> LocalRagentColors.current.accentPrimary
                    },
                )
            }
            Text(
                text = label,
                modifier = Modifier.weight(1f),
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                ),
                color = if (selected) colors.accentPrimary else colors.primaryContent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (selected) {
                AgentoWebIcon(
                    glyph = AgentoWebGlyph.Check,
                    contentDescription = null,
                    modifier = Modifier.size(RagentSizes.Icon),
                    tint = colors.accentPrimary,
                )
            } else if (showChevron) {
                AgentoWebIcon(
                    glyph = AgentoWebGlyph.ChevronRight,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp),
                    tint = colors.secondaryContent.copy(alpha = 0.6f),
                )
            }
        }
    }
}

private fun String?.projectLocationLabel(): String? {
    val path = this?.trim()?.takeIf(String::isNotBlank) ?: return null
    val trimmed = path.trimEnd('/', '\\')
    return trimmed.substringAfterLast('\\').substringAfterLast('/').ifBlank { path }
}

/** Keep location context recognizable without pinning a full absolute path in the sheet. */
private fun String.projectLocationBreadcrumb(): String {
    val trimmed = trim().trimEnd('/', '\\')
    val parts = trimmed.split('\\', '/').filter(String::isNotBlank)
    if (parts.isEmpty()) return if (trimmed.startsWith('/')) "/" else trimmed
    return when (parts.size) {
        1 -> parts.single()
        2 -> parts.joinToString(" > ")
        3 -> parts.joinToString(" > ")
        else -> listOf(parts.first(), "...", parts[parts.lastIndex - 1], parts.last()).joinToString(" > ")
    }
}

@Composable
internal fun PairingOnboardingDialog(
    state: PairingOnboardingUiState,
    onEvent: (PairingOnboardingEvent) -> Unit,
    onScanPairing: () -> Unit,
    onScanPairingFromWelcome: () -> Unit,
    onOpenSubscription: () -> Unit,
) {
    val colors = LocalRagentColors.current
    val computerName = state.selectedComputer?.alias?.takeIf { it.isNotBlank() }
        ?: state.computerAlias.takeIf { it.isNotBlank() }
    var detailsOpen by remember(state.errorMessage) { mutableStateOf(false) }
    val verifying = state.step == PairingOnboardingStep.Verifying
    val quotaBlocked = state.step == PairingOnboardingStep.Error && state.subscriptionRequired
    val scannerUnavailable = state.step == PairingOnboardingStep.Error && state.scannerUnavailable
    val scannerFailureFromWelcome = state.step == PairingOnboardingStep.Error &&
        state.scannerFailureReturnsToWelcome
    val confirmLabel = when (state.step) {
        PairingOnboardingStep.Welcome -> error("Welcome is rendered as a full-screen surface")
        PairingOnboardingStep.ConnectionMethods -> error("Connection methods are rendered as a full-screen surface")
        PairingOnboardingStep.GoogleRequired -> error("Google sign-in is rendered as a full-screen surface")
        PairingOnboardingStep.AccountClaimRequired -> stringResource(R.string.pairing_link_computer)
        PairingOnboardingStep.ComputerAliasRequired -> stringResource(R.string.pairing_link_computer)
        PairingOnboardingStep.ComputerSelect -> stringResource(R.string.pairing_connect_selected)
        PairingOnboardingStep.Verifying -> stringResource(R.string.pairing_connecting)
        PairingOnboardingStep.Bound -> stringResource(if (state.temporaryPairing)
            R.string.temporary_pairing_done else R.string.onboarding_begin)
        PairingOnboardingStep.Error -> when {
            quotaBlocked -> stringResource(R.string.pairing_view_pro_plans)
            scannerUnavailable || scannerFailureFromWelcome -> stringResource(R.string.welcome_scan)
            state.canReplaceTemporaryClaim -> stringResource(R.string.temporary_pairing_replace)
            state.requiresNewCode -> stringResource(R.string.pairing_setup_guide_scan)
            else -> stringResource(R.string.pairing_try_again)
        }
    }
    OnboardingSheet(
        modifier = Modifier.testTag("pairing-state-sheet"),
        title = when {
            scannerUnavailable -> stringResource(R.string.pairing_scanner_title)
            verifying -> computerName?.let { stringResource(R.string.onboarding_connecting_named, it) }
                ?: stringResource(R.string.pairing_connecting)
            state.step == PairingOnboardingStep.Bound -> computerName?.let { stringResource(R.string.onboarding_connected_named, it) }
                ?: stringResource(R.string.pairing_connected_status)
            state.requiresNewCode -> stringResource(R.string.onboarding_code_unusable)
            state.temporaryPairingFailure == TemporaryPairingFailure.HostUnavailable -> stringResource(R.string.onboarding_host_unavailable)
            state.step == PairingOnboardingStep.Error -> stringResource(R.string.pairing_connection_failed)
            else -> stringResource(R.string.pairing_dialog_title)
        },
        confirmLabel = confirmLabel,
        onConfirm = {
            when (state.step) {
                PairingOnboardingStep.Welcome -> Unit
                PairingOnboardingStep.ConnectionMethods -> Unit
                PairingOnboardingStep.GoogleRequired -> Unit
                PairingOnboardingStep.AccountClaimRequired -> onScanPairing()
                PairingOnboardingStep.ComputerAliasRequired -> onEvent(PairingOnboardingEvent.ConfirmComputerAlias)
                PairingOnboardingStep.ComputerSelect -> onEvent(PairingOnboardingEvent.TakeOverSelected)
                PairingOnboardingStep.Verifying -> Unit
                PairingOnboardingStep.Bound -> onEvent(PairingOnboardingEvent.Dismiss)
                PairingOnboardingStep.Error -> if (quotaBlocked) {
                    onEvent(PairingOnboardingEvent.Dismiss)
                    onOpenSubscription()
                } else if (scannerFailureFromWelcome) {
                    onScanPairingFromWelcome()
                } else if (scannerUnavailable) {
                    onScanPairing()
                } else if (state.requiresNewCode) {
                    onEvent(PairingOnboardingEvent.Retry)
                    if (state.temporaryPairing || state.accountHandoff) onScanPairingFromWelcome() else onScanPairing()
                } else if (state.canReplaceTemporaryClaim) {
                    onEvent(PairingOnboardingEvent.ReplaceTemporaryClaimAndRetry)
                } else {
                    onEvent(PairingOnboardingEvent.Retry)
                }
            }
        },
        onDismiss = {
            onEvent(when {
                verifying -> PairingOnboardingEvent.StopWaiting
                scannerFailureFromWelcome -> PairingOnboardingEvent.BackToWelcome
                else -> PairingOnboardingEvent.Dismiss
            })
        },
        dismissLabel = when {
            verifying -> stringResource(R.string.pairing_stop_waiting)
            state.step == PairingOnboardingStep.Bound -> stringResource(R.string.pairing_close)
            quotaBlocked -> stringResource(R.string.pairing_close)
            scannerFailureFromWelcome -> stringResource(R.string.pairing_back)
            else -> stringResource(R.string.pairing_cancel)
        },
        showConfirm = !verifying,
        showDismiss = state.step != PairingOnboardingStep.Bound,
        confirmEnabled = !verifying && (state.step != PairingOnboardingStep.ComputerSelect || state.selectedComputerIds.isNotEmpty()),
        icon = {
            if (verifying) AgentoProgress(modifier = Modifier.size(24.dp))
            else AgentoWebIcon(
                when (state.step) {
                    PairingOnboardingStep.Bound -> AgentoWebGlyph.Check
                    PairingOnboardingStep.Error -> AgentoWebGlyph.Info
                    else -> AgentoWebGlyph.Monitor
                }, null, Modifier.size(28.dp),
                when (state.step) {
                    PairingOnboardingStep.Bound -> colors.success
                    PairingOnboardingStep.Error -> colors.stateError
                    else -> colors.accentPrimary
                },
            )
        },
        content = {
            Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Compact)) {
                when (state.step) {
                    PairingOnboardingStep.Welcome -> Unit
                    PairingOnboardingStep.ConnectionMethods -> Unit
                    PairingOnboardingStep.GoogleRequired -> Unit
                    PairingOnboardingStep.AccountClaimRequired -> {
                        Text(stringResource(R.string.pairing_account_claim_guidance), style = MaterialTheme.typography.bodyMedium)
                    }
                    PairingOnboardingStep.ComputerAliasRequired -> {
                        Text(stringResource(R.string.pairing_computer_alias_hint), style = MaterialTheme.typography.bodyMedium)
                        AgentoTextField(
                            value = state.computerAlias,
                            onValueChange = { onEvent(PairingOnboardingEvent.ComputerAliasChanged(it)) },
                            label = stringResource(R.string.pairing_computer_alias_label),
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    PairingOnboardingStep.ComputerSelect -> {
                        Text(stringResource(R.string.pairing_existing_computers), style = MaterialTheme.typography.bodyMedium)
                        Text(
                            if (state.unlimitedConnections) stringResource(R.string.pairing_connection_unlimited)
                            else stringResource(R.string.pairing_connection_limit, state.connectionPlan,
                                state.activeConnections, state.connectionLimit, state.availableSelections),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(RagentSpacing.Grid)) {
                            state.discoveredComputers.forEach { computer ->
                                val selected = computer.instanceId in state.selectedComputerIds
                                val selectable = selected || state.selectedComputerIds.size < state.availableSelections
                                AgentoListItem(
                                    title = computer.alias,
                                    supportingText = computer.connectionEndpoint ?: stringResource(R.string.pairing_secure_connection),
                                    selected = selected,
                                    onClick = if (selectable) {
                                        { onEvent(PairingOnboardingEvent.ComputerSelected(computer)) }
                                    } else null,
                                    trailing = {
                                        if (selected) {
                                            AgentoStatus(stringResource(R.string.pairing_selected), AgentoStatusTone.Success)
                                        } else if (!selectable) {
                                            AgentoStatus(stringResource(R.string.pairing_plan_limit), AgentoStatusTone.Neutral)
                                        }
                                    },
                                )
                            }
                        }
                        AgentoButton(stringResource(R.string.pairing_setup_guide_add_another), onScanPairing,
                            actionWidth = AgentoActionWidth.Primary, secondary = true)
                    }
                    PairingOnboardingStep.Verifying -> {
                        Text(if (state.temporaryPairing) stringResource(R.string.temporary_pairing_waiting)
                            else if (state.accountHandoff) stringResource(R.string.account_pairing_waiting)
                            else stringResource(R.string.pairing_verifying),
                            style = MaterialTheme.typography.bodyMedium)
                        Text(stringResource(R.string.pairing_stop_waiting_note),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    PairingOnboardingStep.Bound -> {
                        Text(if (state.temporaryFullControl) stringResource(R.string.temporary_control_connected)
                            else if (state.temporaryPairing) stringResource(R.string.temporary_pairing_connected)
                            else stringResource(R.string.pairing_connected_detail),
                            style = MaterialTheme.typography.bodyMedium)
                    }
                    PairingOnboardingStep.Error -> {
                        if (!scannerUnavailable) {
                            val errorText = when {
                                state.canReplaceTemporaryClaim -> stringResource(R.string.temporary_pairing_claim_conflict)
                                state.replacementBlockedOperationCount != null -> stringResource(
                                    R.string.temporary_pairing_operations_blocked,
                                    state.replacementBlockedOperationCount,
                                )
                                state.temporaryPairingFailure != null -> when (state.temporaryPairingFailure) {
                                    TemporaryPairingFailure.PhoneQuotaExceeded -> stringResource(R.string.temporary_pairing_phone_quota)
                                    TemporaryPairingFailure.RateLimited -> stringResource(R.string.temporary_pairing_rate_limited)
                                    TemporaryPairingFailure.HostSlow -> stringResource(R.string.temporary_pairing_host_slow)
                                    TemporaryPairingFailure.HostUnavailable -> stringResource(R.string.temporary_pairing_host_unavailable)
                                }
                                state.errorMessageRes != null -> stringResource(state.errorMessageRes)
                                else -> stringResource(R.string.onboarding_generic_error_hint)
                            }
                            if (!quotaBlocked || state.errorMessageRes != null) Text(errorText,
                                style = MaterialTheme.typography.bodyMedium, color = colors.primaryContent)
                            if (state.canReplaceTemporaryClaim) {
                                Text(stringResource(R.string.temporary_pairing_replacement_note),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            val recoveryHint =
                                if (state.temporaryPairingFailure != null) {
                                    stringResource(R.string.temporary_pairing_retry_hint)
                                } else if (quotaBlocked) {
                                    stringResource(R.string.pairing_error_quota_hint)
                                } else if (state.requiresNewCode && state.errorMessageRes == null) {
                                    stringResource(R.string.pairing_new_code_hint)
                                } else null
                            recoveryHint?.let { Text(it,
                                style = MaterialTheme.typography.bodyMedium,
                            ) }
                        } else {
                            Text(stringResource(R.string.onboarding_camera_hint),
                                style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent)
                        }
                        if (state.errorMessageRes == null && !state.errorMessage.isNullOrBlank()) {
                            OnboardingTextAction(stringResource(if (detailsOpen) R.string.onboarding_hide_details
                                else R.string.onboarding_details), { detailsOpen = !detailsOpen }, quiet = true)
                            if (detailsOpen) Text(state.errorMessage.orEmpty(),
                                style = MaterialTheme.typography.bodySmall, color = colors.secondaryContent)
                        }
                    }
                }
            }
        },
    )
}

@Composable
private fun SettingsSurface(
    assistantSettings: Boolean,
    assistantModel: ButlerViewModel?,
    assistantTransport: com.andysagent.ragent.core.network.RagentTransport?,
    onAssistantSettings: (Boolean) -> Unit,
    accountsViewModel: AccountsViewModel?,
    brokerEnrollmentController: BrokerEnrollmentController?,
    appUpdateState: AppUpdateUiState,
    onCheckAppUpdate: () -> Unit,
    onStartAppUpdate: () -> Unit,
    onCompleteAppUpdate: () -> Unit,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
    onRequestComputerDiscovery: () -> Unit,
    connectingTargetId: String?,
    state: WorkbenchUiState,
    parityState: WebParityUiState,
    onParityEvent: (WebParityEvent) -> Unit,
    onEvent: (WorkbenchEvent) -> Unit,
    backProgress: Float,
    modifier: Modifier,
) {
    val pageBackProgress = if (parityState.selectedFile != null) 0f else backProgress
    BackHandler(enabled = assistantSettings && state.settingsPage == SettingsPage.Overview) {
        onAssistantSettings(false)
    }
    val accountState = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
    val accountSessionResolved = accountsViewModel == null || accountState?.accountSessionResolved == true
    var outgoingPage by remember { mutableStateOf<SettingsPage?>(null) }
    SideEffect { if (state.settingsPage != SettingsPage.Overview) outgoingPage = state.settingsPage }
    LaunchedEffect(state.settingsPage, accountSessionResolved) {
        if (state.settingsPage == SettingsPage.ComputerManagement && accountSessionResolved) {
            onRequestComputerDiscovery()
        }
    }
    WorkbenchBackStackTransition(
        isOpen = state.settingsPage != SettingsPage.Overview,
        backProgress = pageBackProgress,
        modifier = modifier.fillMaxSize(),
        parentContent = {
            if (state.settingsParentPage == SettingsPage.ComputerConfiguration) {
                ComputerConfigurationSurface(state, brokerEnrollmentController, onEvent, Modifier.fillMaxSize())
            } else WorkbenchBackStackTransition(
                isOpen = assistantSettings,
                backProgress = 0f,
                modifier = Modifier.fillMaxSize(),
                parentContent = {
                    SettingsOverviewContent(
                        accountsViewModel = accountsViewModel,
                        brokerEnrollmentController = brokerEnrollmentController,
                        appUpdateState = appUpdateState,
                        onCheckAppUpdate = onCheckAppUpdate,
                        onStartAppUpdate = onStartAppUpdate,
                        onCompleteAppUpdate = onCompleteAppUpdate,
                        onRequestGoogleSignIn = onRequestGoogleSignIn,
                        state = state.copy(settingsPage = SettingsPage.Overview),
                        onEvent = onEvent,
                        onAssistantSettings = { onAssistantSettings(true) },
                        modifier = Modifier.fillMaxSize(),
                    )
                },
                childContent = {
                    Column(Modifier.fillMaxSize().background(LocalRagentColors.current.canvas),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        SettingsWebHeader(onBack = { onAssistantSettings(false) }, backDescription = stringResource(R.string.ct_back),
                            title = stringResource(R.string.setup_assistant_settings))
                        Column(Modifier.weight(1f).widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()
                            .mobileListEdges().verticalScroll(rememberScrollState())
                            .padding(horizontal = MobileList.gutter).padding(top = 22.dp)
                            .padding(bottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars()
                                .asPaddingValues().calculateBottomPadding() + 24.dp),
                            verticalArrangement = Arrangement.spacedBy(22.dp)) {
                            AssistantSettingsRows(state, onEvent)
                            androidx.compose.runtime.key(assistantModel, assistantTransport) {
                                AssistantInferenceSettings(assistantModel, assistantTransport, onEvent)
                            }
                            MobileList.Item(AgentoWebGlyph.AudioLines, stringResource(R.string.ml_assistant_voice), assistant = true,
                                onClick = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Voice)) })
                        }
                    }
                },
            )
        },
        childContent = {
            val page = state.settingsPage.takeUnless { it == SettingsPage.Overview } ?: outgoingPage ?: SettingsPage.Overview
            if (page == SettingsPage.ComputerConfiguration) {
                ComputerConfigurationSurface(state, brokerEnrollmentController, onEvent, Modifier.fillMaxSize())
            } else settingsPageToWebParity(page)?.let { parityPage ->
                WebParitySurface(
                    page = parityPage,
                    state = parityState,
                    onEvent = onParityEvent,
                    onBack = { onEvent(WorkbenchEvent.CloseSettingsPage) },
                    fallbackDevices = if (page == SettingsPage.ComputerManagement) {
                        state.accountComputers.ifEmpty { state.remoteTargets }.map { target ->
                            WebDevice(
                                id = target.instanceId,
                                instanceId = target.instanceId,
                                name = target.label,
                                platform = target.platform ?: "computer",
                                status = target.accessState.name,
                                revocable = false,
                            )
                        }
                    } else {
                        emptyList()
                    },
                    connectedTargetId = state.activeRemoteTargetId.takeIf {
                        state.connection == AgentConnectionStatus.Connected
                    },
                    targetConnectionStates = state.remoteTargetConnectionStates,
                    connectingTargetId = connectingTargetId ?: state.activeRemoteTargetId.takeIf {
                        state.connection == AgentConnectionStatus.Connecting ||
                            state.connection == AgentConnectionStatus.Reconnecting
                    },
                    onConnectComputer = if (page == SettingsPage.ComputerManagement) {
                        { instanceId -> onEvent(WorkbenchEvent.ConnectRemoteTarget(instanceId)) }
                    } else {
                        null
                    },
                    onDisconnectComputer = if (page == SettingsPage.ComputerManagement) {
                        { instanceId -> onEvent(WorkbenchEvent.DisconnectRemoteTarget(instanceId)) }
                    } else {
                        null
                    },
                    onAddComputer = if (page == SettingsPage.ComputerManagement) {
                        { onEvent(WorkbenchEvent.OpenPairing) }
                    } else {
                        null
                    },
                    targetId = state.activeRemoteTargetId,
                    projectId = state.filesProjectId.takeIf { page == SettingsPage.Files },
                    targetLabel = state.remoteTargets.firstOrNull { it.instanceId == state.activeRemoteTargetId }?.label,
                    backProgress = backProgress,
                    connectionAvailable = page == SettingsPage.ComputerManagement || state.connection == AgentConnectionStatus.Connected,
                    onManageHarnesses = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Harnesses, returnToOrigin = true)) },
                    onConnectionHelp = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ConnectionHelp)) },
                    onThisPhone = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Account)) },
                    onMoreDevices = { onEvent(WorkbenchEvent.OpenSubscriptionInfo) },
                    modifier = Modifier.fillMaxSize(),
                )
            } ?: SettingsDetailSurface(
                page = page,
                state = state,
                accountsViewModel = accountsViewModel,
                appUpdateState = appUpdateState,
                onCheckAppUpdate = onCheckAppUpdate,
                onStartAppUpdate = onStartAppUpdate,
                onCompleteAppUpdate = onCompleteAppUpdate,
                onRequestGoogleSignIn = onRequestGoogleSignIn,
                onEvent = onEvent,
                modifier = Modifier.fillMaxSize(),
            )
        },
    )
}

@Composable
private fun SettingsOverviewContent(
    accountsViewModel: AccountsViewModel?,
    brokerEnrollmentController: BrokerEnrollmentController?,
    appUpdateState: AppUpdateUiState,
    onCheckAppUpdate: () -> Unit,
    onStartAppUpdate: () -> Unit,
    onCompleteAppUpdate: () -> Unit,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
    state: WorkbenchUiState,
    onEvent: (WorkbenchEvent) -> Unit,
    onAssistantSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val account = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
    val colors = LocalRagentColors.current
    val target = state.remoteTargets.firstOrNull { it.instanceId == state.activeRemoteTargetId }
    val bars = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues()
    val gutter = MobileList.gutter
    var searching by rememberDestinationFlag("settings-search-open", false)
    var query by rememberSaveable { mutableStateOf("") }
    val open: (SettingsPage) -> Unit = { onEvent(WorkbenchEvent.OpenSettingsPage(it)) }
    val sections = listOf(
        R.string.ml_accounts to listOf(
            if (account?.hasVerifiedAccountSession == true)
                SettingsRowEntry(AgentoWebGlyph.ShieldSolid, stringResource(R.string.settings_permission_mode),
                    "settings-permission-mode", stringResource(if (account.accountPermissionPolicySaving)
                        R.string.journey_settings_saving else permissionModeLabel(account.accountPermissionPolicy?.permissionPolicy))) {
                    open(SettingsPage.PermissionMode)
                }
            else SettingsRowEntry(AgentoWebGlyph.ShieldSolid, stringResource(R.string.account_data_title),
                "settings-account-data") { open(SettingsPage.Account) },
            SettingsRowEntry(AgentoWebGlyph.Device, stringResource(R.string.ml_devices),
                "settings-manage-devices") { open(SettingsPage.ComputerManagement) },
        ),
        R.string.ml_workspace to listOf(
            SettingsRowEntry(AgentoWebGlyph.Sliders, stringResource(R.string.setup_assistant_settings),
                "settings-assistant", target?.label, onAssistantSettings),
            SettingsRowEntry(AgentoWebGlyph.Monitor, stringResource(R.string.settings_workspace_tools),
                "settings-computer-configuration", target?.label) {
                if (target != null) open(SettingsPage.ComputerConfiguration)
                else if (state.accountComputers.isNotEmpty() || state.remoteTargets.isNotEmpty()) open(SettingsPage.ComputerManagement)
                else onEvent(WorkbenchEvent.OpenComputerSetup)
            },
            SettingsRowEntry(AgentoWebGlyph.ShareNodes, stringResource(R.string.settings_sharing_agents),
                "settings-sharing-agents") { onEvent(WorkbenchEvent.OpenAppApiSettings) },
            SettingsRowEntry(AgentoWebGlyph.Help, stringResource(R.string.journey_connection_help),
                "settings-connection-help") { open(SettingsPage.ConnectionHelp) },
        ),
        R.string.ml_models to listOf(
            SettingsRowEntry(AgentoWebGlyph.Layer, stringResource(R.string.settings_model_providers),
                "settings-model-providers") { open(SettingsPage.ModelProviders) },
            SettingsRowEntry(AgentoWebGlyph.Cpu, stringResource(R.string.settings_harnesses),
                "settings-harnesses") { open(SettingsPage.Harnesses) },
            SettingsRowEntry(AgentoWebGlyph.Bot, stringResource(R.string.ml_agents),
                "settings-agents") { onEvent(WorkbenchEvent.OpenAgents) },
            SettingsRowEntry(AgentoWebGlyph.Microphone, stringResource(R.string.ml_voice),
                "settings-voice") { open(SettingsPage.Voice) },
        ),
        R.string.ml_preferences to listOf(
            SettingsRowEntry(AgentoWebGlyph.Moon, stringResource(R.string.settings_theme),
                "settings-theme", stringResource(appThemeLabelRes(state.appTheme))) { open(SettingsPage.Theme) },
            SettingsRowEntry(AgentoWebGlyph.Language, stringResource(R.string.settings_language),
                "settings-language", stringResource(appLanguageLabelRes(state.appLanguage))) { open(SettingsPage.Language) },
            SettingsRowEntry(AgentoWebGlyph.Bell, stringResource(R.string.ml_notifications),
                "settings-push-diagnostics") { onEvent(WorkbenchEvent.OpenPushDiagnostics) },
        ),
        R.string.ml_support to listOf(
            SettingsRowEntry(AgentoWebGlyph.Guide, stringResource(R.string.ml_welcome),
                "settings-welcome") { onEvent(WorkbenchEvent.OpenWelcomeGuide) },
            SettingsRowEntry(AgentoWebGlyph.Report, stringResource(R.string.ml_report),
                "settings-content-reports") { onEvent(WorkbenchEvent.ReportAgentContent()) },
            SettingsRowEntry(AgentoWebGlyph.Info, stringResource(R.string.settings_version),
                "settings-version", state.appVersion) { open(SettingsPage.Version) },
        ),
    )
    val filter = query.trim().takeIf { searching }.orEmpty()
    val labels = sections.map { stringResource(it.first) }
    val workspaceDetails = if (filter.isBlank()) emptyList() else {
        fun openDetail(page: SettingsPage) {
            when {
                target == null -> open(SettingsPage.ComputerManagement)
                state.connection != AgentConnectionStatus.Connected -> open(SettingsPage.ComputerConfiguration)
                else -> open(page)
            }
        }
        listOf(
            SettingsRowEntry(AgentoWebGlyph.UsageStats, stringResource(R.string.usage_stats_title),
                "settings-search-usage", target?.label) { openDetail(SettingsPage.Usage) },
            SettingsRowEntry(AgentoWebGlyph.Folder, stringResource(R.string.settings_workspace_files),
                "settings-search-files", target?.label) { openDetail(SettingsPage.Files) },
            SettingsRowEntry(AgentoWebGlyph.Calendar, stringResource(R.string.settings_scheduled_work),
                "settings-search-schedule", target?.label) { openDetail(SettingsPage.Triggers) },
            SettingsRowEntry(AgentoWebGlyph.ShareNodes, stringResource(R.string.settings_connectors_mcp),
                "settings-search-connectors", target?.label) { openDetail(SettingsPage.Connectors) },
        ).filter { it.title.contains(filter, ignoreCase = true) }
    }
    val results = sections.mapIndexed { i, (label, rows) ->
        val matches = if (labels[i].contains(filter, ignoreCase = true)) rows
        else rows.filter { it.title.contains(filter, ignoreCase = true) || it.value?.contains(filter, ignoreCase = true) == true }
        if (label == R.string.ml_workspace) matches + workspaceDetails else matches
    }
    val showAccount = filter.isBlank() || stringResource(R.string.ml_profile).contains(filter, ignoreCase = true) ||
        stringResource(R.string.ml_privacy).contains(filter, ignoreCase = true)
    LazyColumn(
        state = rememberDestinationListState("settings-overview-scroll"),
        modifier = modifier.fillMaxSize().background(colors.canvas).imePadding()
            .mobileListEdges(root = true).testTag("settings-list"),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(start = gutter, end = gutter,
            top = bars.calculateTopPadding() + 12.dp, bottom = bars.calculateBottomPadding() + 94.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        item(key = "settings-header") {
            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth)) {
                MobileList.Header(stringResource(R.string.settings_title)) {
                    MobileList.Action(AgentoWebGlyph.Search, stringResource(R.string.ml_search), {
                        if (searching) query = ""
                        searching = !searching
                    })
                }
                ProjectSearchDisclosure(searching, query, { query = it },
                    stringResource(R.string.ml_search), "settings-search")
            }
        }
        if (showAccount) item(key = "settings-profile") {
            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).padding(top = 12.dp)) {
                SettingsAccountHeader(accountsViewModel, { open(SettingsPage.Account) }, onRequestGoogleSignIn)
            }
        }
        results.forEachIndexed { i, rows ->
            if (rows.isNotEmpty()) item(key = sections[i].first) {
                Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth().padding(top = 20.dp)) {
                    MobileList.Label(labels[i])
                    rows.forEachIndexed { index, row ->
                        MobileList.Item(row.glyph, row.title, modifier = Modifier.testTag(row.tag), value = row.value,
                            index = index, count = rows.size, settings = true, workspace = sections[i].first == R.string.ml_workspace,
                            onClick = row.open)
                    }
                }
            }
        }
        if (!showAccount && results.all { it.isEmpty() }) item {
            Text(stringResource(R.string.ml_no_results), Modifier.padding(top = 48.dp), color = colors.secondaryContent)
        }
    }
}

private data class SettingsRowEntry(
    val glyph: AgentoWebGlyph, val title: String, val tag: String, val value: String? = null, val open: () -> Unit,
)

private fun permissionModeLabel(value: String?): Int = when (value) {
    "", "full-auto" -> R.string.settings_permission_full_auto
    "approval" -> R.string.settings_permission_approval
    "conservative-auto" -> R.string.settings_permission_conservative_auto
    else -> R.string.settings_value_unknown
}

private fun settingsConnectionLabel(connection: AgentConnectionStatus): Int = when (connection) {
    AgentConnectionStatus.Connected -> R.string.settings_computer_online
    AgentConnectionStatus.Connecting, AgentConnectionStatus.Reconnecting -> R.string.settings_computer_connecting
    else -> R.string.settings_computer_offline
}


@Composable
private fun ComputerConfigurationSurface(
    state: WorkbenchUiState,
    brokerEnrollmentController: BrokerEnrollmentController?,
    onEvent: (WorkbenchEvent) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    val target = state.remoteTargets.firstOrNull { it.instanceId == state.activeRemoteTargetId }
    var enrollmentTargetId by remember { mutableStateOf<String?>(null) }
    Column(modifier.fillMaxSize().background(colors.canvas)) {
        SettingsWebHeader(title = stringResource(R.string.settings_workspace_tools),
            onBack = { onEvent(WorkbenchEvent.CloseSettingsPage) })
        val online = state.connection == AgentConnectionStatus.Connected
        val open: (SettingsPage) -> Unit = { onEvent(WorkbenchEvent.OpenSettingsPage(it)) }
        LazyColumn(state = rememberDestinationListState("settings-computer-configuration-scroll"),
            modifier = Modifier.weight(1f).fillMaxWidth().mobileListEdges(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(start = MobileList.gutter, end = MobileList.gutter, top = 12.dp,
                bottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues().calculateBottomPadding() + 30.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(22.dp)) {
            item {
                MobileList.Item(AgentoWebGlyph.Monitor,
                    target?.label ?: stringResource(R.string.settings_choose_computer),
                    modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth),
                    value = if (target == null) null else stringResource(if (online) R.string.sp_device_connected
                        else settingsConnectionLabel(state.connection)), positive = online,
                    onClick = { open(SettingsPage.ComputerManagement) })
            }
            if (target == null || target.accessState == RemoteTargetAccessState.Revoked) {
                item {
                    MobileList.Hero(AgentoWebGlyph.Monitor, stringResource(R.string.settings_computer_unavailable), null)
                    AgentoButton(stringResource(R.string.ml_devices), { open(SettingsPage.ComputerManagement) },
                        modifier = Modifier.padding(top = 16.dp), secondary = true)
                }
            } else if (!online) {
                item {
                    Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth().testTag("settings-offline-explanation"),
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        MobileList.Hero(AgentoWebGlyph.Monitor, stringResource(R.string.settings_computer_offline),
                            stringResource(R.string.settings_config_offline))
                        if (state.connection != AgentConnectionStatus.Connecting && state.connection != AgentConnectionStatus.Reconnecting) {
                            AgentoButton(stringResource(R.string.settings_connect_computer),
                                { onEvent(WorkbenchEvent.ConnectRemoteTarget(target.instanceId)) },
                                modifier = Modifier.widthIn(min = 168.dp, max = 224.dp))
                        }
                    }
                }
            } else {
                item {
                    Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()) {
                        MobileList.Label(stringResource(R.string.ml_tools))
                        MobileList.Item(AgentoWebGlyph.ShareNodes, stringResource(R.string.settings_connectors_mcp),
                            count = 4, onClick = { open(SettingsPage.Connectors) })
                        MobileList.Item(AgentoWebGlyph.Bot, stringResource(R.string.ml_agents),
                            index = 1, count = 4, onClick = { onEvent(WorkbenchEvent.OpenAgents) })
                        MobileList.Item(AgentoWebGlyph.Cpu, stringResource(R.string.settings_harnesses),
                            index = 2, count = 4, onClick = { open(SettingsPage.Harnesses) })
                        MobileList.Item(AgentoWebGlyph.Layer, stringResource(R.string.settings_model_providers),
                            index = 3, count = 4, onClick = { open(SettingsPage.ModelProviders) })
                    }
                }
                item {
                    Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()) {
                        MobileList.Label(stringResource(R.string.ml_workspace))
                        MobileList.Item(AgentoWebGlyph.Folder, stringResource(R.string.settings_workspace_files),
                            count = 3, onClick = { open(SettingsPage.Files) })
                        MobileList.Item(AgentoWebGlyph.Calendar, stringResource(R.string.settings_scheduled_work),
                            index = 1, count = 3, onClick = { open(SettingsPage.Triggers) })
                        MobileList.Item(AgentoWebGlyph.UsageStats, stringResource(R.string.settings_usage),
                            index = 2, count = 3, onClick = { open(SettingsPage.Usage) })
                    }
                }
                if (target.platform.equals("windows", ignoreCase = true) && brokerEnrollmentController != null) item {
                    MobileList.Item(AgentoWebGlyph.Fingerprint, stringResource(R.string.windows_broker_enrollment_title),
                        modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth).testTag("windows-broker-enrollment"),
                        subtitle = stringResource(R.string.windows_broker_enrollment_subtitle),
                        onClick = { enrollmentTargetId = target.instanceId })
                }
            }
        }
    }
    enrollmentTargetId?.let { id ->
        if (brokerEnrollmentController != null) BrokerPhoneEnrollmentDialog(id, brokerEnrollmentController) { enrollmentTargetId = null }
    }
}

@Composable
private fun BrokerPhoneEnrollmentDialog(
    targetInstanceId: String,
    controller: BrokerEnrollmentController,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var enrollment by remember(targetInstanceId) { mutableStateOf<BrokerPendingEnrollment?>(null) }
    var material by remember(targetInstanceId) { mutableStateOf<BrokerEnrollmentMaterial?>(null) }
    var loading by remember(targetInstanceId) { mutableStateOf(true) }
    var completing by remember(targetInstanceId) { mutableStateOf(false) }
    var completed by remember(targetInstanceId) { mutableStateOf(false) }
    var confirmationCode by remember(targetInstanceId) { mutableStateOf("") }
    var fingerprintConfirmed by remember(targetInstanceId) { mutableStateOf(false) }
    var error by remember(targetInstanceId) { mutableStateOf<String?>(null) }

    suspend fun refreshChallenge() {
        loading = true
        error = null
        confirmationCode = ""
        fingerprintConfirmed = false
        runCatching {
            material = controller.enrollmentMaterial()
            controller.enrollmentChallenge(targetInstanceId)
        }.onSuccess { enrollment = it }
            .onFailure {
                enrollment = null
                error = it.message
            }
        loading = false
    }

    androidx.compose.runtime.LaunchedEffect(targetInstanceId) { refreshChallenge() }

    com.andysagent.ragent.core.designsystem.AgentoAlertDialog(
        onDismissRequest = { if (!completing) onDismiss() },
        title = { Text(stringResource(R.string.windows_broker_enrollment_title)) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (loading) {
                    androidx.compose.material3.CircularProgressIndicator()
                } else if (completed) {
                    Text(stringResource(R.string.windows_broker_enrollment_complete))
                } else if (enrollment != null) {
                    Text(stringResource(R.string.windows_broker_enrollment_compare_instructions))
                    Text(
                        enrollment!!.challenge.verificationCode,
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        stringResource(
                            R.string.windows_broker_enrollment_fingerprint,
                            BrokerApprovalProtocol.fingerprint(enrollment!!.brokerPublicKey),
                        ),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        androidx.compose.material3.Checkbox(
                            checked = fingerprintConfirmed,
                            onCheckedChange = { fingerprintConfirmed = it },
                        )
                        Text(stringResource(R.string.windows_broker_enrollment_fingerprint_confirm))
                    }
                    androidx.compose.material3.OutlinedTextField(
                        value = confirmationCode,
                        onValueChange = { value ->
                            confirmationCode = value.filter(Char::isDigit).take(8)
                        },
                        label = { Text(stringResource(R.string.windows_broker_enrollment_enter_code)) },
                        singleLine = true,
                        keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                            keyboardType = androidx.compose.ui.text.input.KeyboardType.Number,
                        ),
                    )
                } else {
                    Text(stringResource(R.string.windows_broker_enrollment_start_admin))
                    material?.let { value ->
                        Text(stringResource(R.string.windows_broker_enrollment_device_id, value.deviceId))
                        Text(stringResource(R.string.windows_broker_enrollment_public_key))
                        val context = LocalContext.current
                        androidx.compose.material3.TextButton(
                            onClick = {
                                val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE)
                                    as android.content.ClipboardManager
                                clipboard.setPrimaryClip(
                                    android.content.ClipData.newPlainText(
                                        "Ragent Broker device public key",
                                        value.publicKeyBase64,
                                    ),
                                )
                            },
                            colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary),
                        ) {
                            Text(stringResource(R.string.windows_broker_enrollment_copy_key))
                        }
                        androidx.compose.foundation.text.selection.SelectionContainer {
                            Text(value.publicKeyBase64, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }
            }
        },
        confirmButton = {
            if (enrollment != null && !completed) {
                androidx.compose.material3.TextButton(
                    enabled = !completing && fingerprintConfirmed &&
                        confirmationCode == enrollment!!.challenge.verificationCode,
                    onClick = {
                        val current = enrollment ?: return@TextButton
                        completing = true
                        scope.launch {
                            runCatching {
                                controller.completeEnrollment(
                                    targetInstanceId,
                                    current.challenge.enrollmentId,
                                    confirmationCode,
                                )
                            }.onSuccess { completed = true }
                                .onFailure { error = it.message }
                            completing = false
                        }
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary),
                ) {
                    Text(if (completing) stringResource(R.string.windows_broker_enrollment_registering)
                        else stringResource(R.string.windows_broker_enrollment_confirm))
                }
            } else {
                androidx.compose.material3.TextButton(onClick = onDismiss, colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary)) {
                    Text(stringResource(R.string.windows_broker_enrollment_close))
                }
            }
        },
        dismissButton = {
            if (enrollment == null && !loading && !completed) {
                androidx.compose.material3.TextButton(onClick = { scope.launch { refreshChallenge() } }, colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary)) {
                    Text(stringResource(R.string.windows_broker_enrollment_refresh))
                }
            } else if (enrollment != null && !completed) {
                androidx.compose.material3.TextButton(onClick = { scope.launch { refreshChallenge() } }, colors = ButtonDefaults.textButtonColors(contentColor = LocalRagentColors.current.accentPrimary)) {
                    Text(stringResource(R.string.windows_broker_enrollment_refresh))
                }
            }
        },
    )
}


@Composable
private fun AccountPermissionPolicySettings(
    accountState: com.andysagent.ragent.feature.workbench.accounts.GoogleAccountUiState?,
    connected: Boolean,
    onSelect: (String) -> Unit,
    currentSessionId: String? = null,
    currentSessionRiskMode: String? = null,
    workbenchExecutionPolicyLocked: Boolean = false,
    onApplyToCurrentSession: ((String) -> Unit)? = null,
    onRevokeMcpRule: ((String) -> Unit)? = null,
) {
    if (LocalRestrictedDemoEnvironment.current) {
        Text(stringResource(R.string.demo_environment_limits), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(16.dp))
        return
    }
    val policy = accountState?.accountPermissionPolicy?.permissionPolicy
    val saving = accountState?.accountPermissionPolicySaving == true
    val loaded = policy != null
    val policyEnabled = loaded && !saving && connected
    val colors = LocalRagentColors.current
    val options = listOf(
        "approval" to R.string.settings_permission_approval,
        "full-auto" to R.string.settings_permission_full_auto,
        "conservative-auto" to R.string.settings_permission_conservative_auto,
    )

    Column(
        modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth),
    ) {
        MobileList.Hero(AgentoWebGlyph.ShieldSolid, stringResource(permissionModeLabel(policy)),
            stringResource(R.string.settings_policy_scope), Modifier.padding(bottom = 22.dp))
        if (!connected || !loaded || saving) {
            Text(stringResource(if (!connected) R.string.settings_config_offline
                else if (saving) R.string.journey_settings_saving else R.string.settings_value_unknown),
                color = colors.secondaryContent, style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.padding(bottom = 12.dp))
        }
        accountState?.errorMessage?.let {
            Text(stringResource(R.string.settings_policy_save_error), color = colors.stateError,
                style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 12.dp))
        }
        SettingsGroup(title = stringResource(R.string.ml_policy)) {
            Column(Modifier.selectableGroup()) {
                options.forEachIndexed { index, (value, titleRes) ->
                    if (index > 0) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = .65.dp,
                        color = colors.subtleOutline)
                    SettingsChoiceRow(
                        title = stringResource(titleRes),
                        selected = policy == value || (policy == "" && value == "full-auto"),
                        subtitle = stringResource(when (value) {
                            "approval" -> R.string.settings_policy_approval_hint
                            "conservative-auto" -> R.string.settings_policy_guarded_hint
                            else -> R.string.settings_policy_auto_hint
                        }),
                        modifier = Modifier.testTag("account-permission-policy-" + value),
                        enabled = policyEnabled,
                        onClick = { onSelect(value) },
                    )
                }
            }
        }
        Text(
            text = stringResource(R.string.settings_permission_support_note),
            style = MaterialTheme.typography.bodySmall,
            color = colors.secondaryContent,
            modifier = Modifier.padding(top = RagentSpacing.Compact),
        )
        if (connected && !currentSessionId.isNullOrBlank() && loaded && onApplyToCurrentSession != null) {
            val targetSessionRiskMode = when (policy) {
                "approval" -> "recommended"
                "conservative-auto" -> "conservative-auto"
                else -> "full-auto"
            }
            val alreadySynced = currentSessionRiskMode == targetSessionRiskMode
            val canApply = !saving && !workbenchExecutionPolicyLocked && !alreadySynced
            Spacer(Modifier.height(12.dp))
            SettingsGroup {
                AgentoSettingRow(
                    icon = AgentoWebGlyph.Check,
                    title = stringResource(
                        when {
                            workbenchExecutionPolicyLocked -> R.string.settings_policy_current_session_locked
                            alreadySynced -> R.string.settings_policy_current_session_synced
                            else -> R.string.settings_policy_apply_current_session
                        },
                    ),
                    modifier = Modifier.testTag("account-permission-policy-apply-session").semantics {
                        if (!canApply) disabled()
                    },
                    enabled = canApply,
                    showDivider = false,
                    onClick = { if (canApply) onApplyToCurrentSession(targetSessionRiskMode) },
                )
            }
        }
        if (connected && accountState?.mcpApprovalRulesLoaded == true) {
            val mcpRules = accountState.mcpApprovalRules
            val revokingId = accountState.revokingMcpRuleId
            Spacer(Modifier.height(20.dp))
            MobileList.Label(stringResource(R.string.settings_mcp_rules_title))
            Text(
                text = stringResource(R.string.settings_mcp_rules_note),
                style = MaterialTheme.typography.bodySmall,
                color = colors.secondaryContent,
                modifier = Modifier.padding(bottom = 10.dp),
            )
            SettingsGroup {
                if (mcpRules.isEmpty()) {
                    Text(
                        text = stringResource(R.string.settings_mcp_rules_empty),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.secondaryContent,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                    )
                } else {
                    mcpRules.forEachIndexed { index, rule ->
                        val isRevoking = revokingId == rule.id
                        val meta = listOfNotNull(
                            rule.provider.takeIf { it.isNotBlank() }?.uppercase(),
                            rule.serverName.takeIf { it.isNotBlank() },
                            rule.toolName?.takeIf { it.isNotBlank() },
                        ).joinToString(" · ")
                        AgentoSettingRow(
                            title = rule.displayLabel.ifBlank { rule.toolName ?: rule.serverName.ifBlank { rule.approvalKey } },
                            subtitle = meta.ifBlank { null },
                            trailing = {
                                androidx.compose.material3.TextButton(
                                    onClick = { onRevokeMcpRule?.invoke(rule.id) },
                                    enabled = !workbenchExecutionPolicyLocked && revokingId == null && onRevokeMcpRule != null,
                                ) {
                                    Text(
                                        text = stringResource(if (isRevoking) R.string.settings_mcp_rules_revoking else R.string.settings_mcp_rules_revoke),
                                        color = colors.stateError,
                                    )
                                }
                            },
                            enabled = !workbenchExecutionPolicyLocked && revokingId == null,
                            showDivider = index < mcpRules.lastIndex,
                            onClick = {
                                if (!workbenchExecutionPolicyLocked && revokingId == null) {
                                    onRevokeMcpRule?.invoke(rule.id)
                                }
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsDetailSurface(
    page: SettingsPage,
    state: WorkbenchUiState,
    accountsViewModel: AccountsViewModel?,
    appUpdateState: AppUpdateUiState,
    onCheckAppUpdate: () -> Unit,
    onStartAppUpdate: () -> Unit,
    onCompleteAppUpdate: () -> Unit,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
    onEvent: (WorkbenchEvent) -> Unit,
    modifier: Modifier,
) {
    val accountState = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value
    val title = when (page) {
        SettingsPage.Account -> stringResource(R.string.account_data_title)
        SettingsPage.PermissionMode -> stringResource(R.string.settings_permission_mode)
        SettingsPage.Language -> stringResource(R.string.settings_language)
        SettingsPage.Theme -> stringResource(R.string.settings_theme)
        SettingsPage.ComputerManagement -> stringResource(R.string.settings_manage_devices)
        SettingsPage.Voice -> stringResource(R.string.ml_voice)
        SettingsPage.ConnectionHelp -> stringResource(R.string.journey_connection_help)
        SettingsPage.IconLicenses -> stringResource(R.string.ml_licenses)
        SettingsPage.Version -> stringResource(R.string.settings_version)
        else -> return
    }
    val colors = LocalRagentColors.current
    val isDark = colors.canvas.red < 0.5f
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(colors.canvas),
    ) {
        Column(Modifier.fillMaxSize()) {
            SettingsWebHeader(onBack = { onEvent(WorkbenchEvent.CloseSettingsPage) }, title = title)
            val navBottom = com.andysagent.ragent.core.designsystem.remainingAppSystemBars().asPaddingValues().calculateBottomPadding()
            LazyColumn(
                state = rememberDestinationListState("settings-${page.name}-scroll"),
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .mobileListEdges().testTag("settings-detail-list"),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(
                    start = MobileList.gutter,
                    end = MobileList.gutter,
                    top = 12.dp,
                    bottom = navBottom + 30.dp,
                ),
                verticalArrangement = Arrangement.spacedBy(22.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                when (page) {
                    SettingsPage.Voice -> {
                        item(key = "voice-cloud-settings") {
                            val remainingMinutes = ((state.voice.cloudRemainingMs + 59_999L) / 60_000L)
                                .coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()
                            val cloudStatus = when {
                                accountState?.hasVerifiedAccountSession != true -> stringResource(R.string.voice_cloud_sign_in_required)
                                state.voice.cloudLimitMs > 0 && state.voice.cloudRemainingMs <= 0 -> stringResource(R.string.voice_cloud_quota_exceeded)
                                // The Accounts service reserves Number.MAX_SAFE_INTEGER for unlimited plans.
                                state.voice.cloudAvailable && state.voice.cloudLimitMs == 9_007_199_254_740_991L ->
                                    stringResource(R.string.voice_cloud_unlimited)
                                state.voice.cloudAvailable -> stringResource(R.string.voice_cloud_ready, remainingMinutes)
                                else -> stringResource(R.string.voice_cloud_unavailable)
                            }
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()) {
                                MobileList.Hero(AgentoWebGlyph.AudioLines, stringResource(R.string.voice_route_cloud),
                                    stringResource(R.string.voice_cloud_upload_disclosure))
                                MobileList.Label(stringResource(R.string.ml_voice_mode), Modifier.padding(top = 22.dp))
                                MobileList.Item(AgentoWebGlyph.SiteCloud, stringResource(R.string.voice_route_cloud),
                                    subtitle = cloudStatus, chevron = false)
                            }
                        }
                        item(key = "voice-read-replies") { AssistantReadReplySetting() }
                        if (state.voice.cloudConsentGranted ||
                            (state.voice.cloudAvailable && state.voice.cloudConsentKnown)) {
                            item(key = "voice-consent-action") {
                                val revoke = state.voice.cloudConsentGranted
                                AgentoButton(stringResource(if (revoke) R.string.voice_cloud_consent_revoke
                                    else R.string.voice_cloud_consent_accept),
                                    onClick = { onEvent(if (revoke) WorkbenchEvent.RevokeCloudVoiceConsent
                                        else WorkbenchEvent.AcceptCloudVoiceConsent) },
                                    enabled = !state.voice.cloudConsentBusy, secondary = revoke,
                                    actionWidth = AgentoActionWidth.Primary,
                                    modifier = Modifier.testTag(if (revoke) "voice-consent-revoke" else "voice-consent-grant"))
                            }
                        }
                    }
                    SettingsPage.Account -> {
                        item(key = "google-account-management") {
                            SettingsGoogleAccountManagement(
                                accountsViewModel = accountsViewModel,
                                onRequestGoogleSignIn = onRequestGoogleSignIn,
                            )
                        }
                        if (accountState?.hasVerifiedAccountSession != true) item(key = "account-data-requests") {
                            SettingsGroup(modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth)) {
                                Box(Modifier.padding(16.dp)) { AccountDataRequests(showTitle = false) }
                            }
                        }
                    }
                    SettingsPage.PermissionMode -> {
                        item(key = "account-permission-mode") {
                            AccountPermissionPolicySettings(
                                accountState = accountsViewModel?.state?.collectAsStateWithLifecycle()?.value,
                                connected = state.connection == AgentConnectionStatus.Connected,
                                onSelect = { accountsViewModel?.onEvent(AccountsEvent.SetAccountPermissionPolicy(it)) },
                                currentSessionId = state.sessionId,
                                currentSessionRiskMode = state.sessionRiskMode,
                                workbenchExecutionPolicyLocked = state.workbenchExecutionPolicyLocked,
                                onApplyToCurrentSession = { targetRiskMode ->
                                    onEvent(WorkbenchEvent.SetSessionRiskMode(targetRiskMode))
                                },
                                onRevokeMcpRule = { ruleId ->
                                    accountsViewModel?.onEvent(AccountsEvent.RevokeMcpApprovalRule(ruleId))
                                },
                            )
                        }
                    }
                    SettingsPage.Theme -> {
                        item(key = "theme-options") {
                            val themes = listOf(
                                AppTheme.System to R.string.theme_system,
                                AppTheme.Light to R.string.theme_light,
                                AppTheme.Dark to R.string.theme_dark,
                                AppTheme.Oled to R.string.theme_oled,
                                AppTheme.Amber to R.string.theme_amber,
                                AppTheme.Monet to R.string.theme_monet,
                            )
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()
                                .padding(vertical = 12.dp).selectableGroup(), verticalArrangement = Arrangement.spacedBy(22.dp)) {
                                themes.chunked(3).forEach { trio ->
                                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                        trio.forEach { (theme, titleRes) ->
                                            val enabled = theme != AppTheme.Monet || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                                            val selected = state.appTheme == theme
                                            val source = remember { MutableInteractionSource() }
                                            Column(Modifier.weight(1f).alpha(if (enabled) 1f else .45f)
                                                .testTag("settings-theme-" + theme.name.lowercase())
                                                .selectable(selected, interactionSource = source, indication = null,
                                                    enabled = enabled, role = Role.RadioButton,
                                                    onClick = { onEvent(WorkbenchEvent.SelectTheme(theme)) })
                                                .agentoPressScale(pressedScale = .965f, interactionSource = source),
                                                horizontalAlignment = Alignment.CenterHorizontally) {
                                                SettingsThemeSwatch(theme, selected)
                                                Text(stringResource(titleRes), Modifier.padding(top = 5.dp),
                                                    color = if (selected) colors.accentPrimary else colors.primaryContent,
                                                    textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium.copy(
                                                        fontSize = 14.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal))
                                            }
                                        }
                                    }
                                }
                                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                                    Text(stringResource(R.string.theme_monet_unavailable), color = colors.secondaryContent,
                                        style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                        item(key = "link_preview_group") {
                            SettingsGroup(title = stringResource(R.string.ml_chat),
                                modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth),
                            ) {
                                val themeColors = LocalRagentColors.current
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { onEvent(WorkbenchEvent.SetLinkPreviewEnabled(!state.linkPreviewEnabled)) }
                                        .padding(horizontal = 16.dp, vertical = 12.dp)
                                        .testTag("settings-link-preview-row"),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    AgentoWebIcon(
                                        glyph = AgentoWebGlyph.Globe,
                                        contentDescription = null,
                                        tint = themeColors.accentPrimary,
                                        modifier = Modifier.size(20.dp),
                                    )
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(2.dp),
                                    ) {
                                        Text(
                                            text = stringResource(R.string.settings_link_preview),
                                            color = themeColors.primaryContent,
                                            style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp),
                                        )
                                        Text(
                                            text = stringResource(R.string.settings_link_preview_subtitle),
                                            color = themeColors.secondaryContent,
                                            style = MaterialTheme.typography.bodySmall,
                                        )
                                    }
                                    AgentoSwitch(
                                        checked = state.linkPreviewEnabled,
                                        onCheckedChange = { onEvent(WorkbenchEvent.SetLinkPreviewEnabled(it)) },
                                    )
                                }
                            }
                        }
                    }
                    SettingsPage.Language -> {
                        item(key = "language_group") {
                            SettingsGroup(title = stringResource(R.string.ml_language),
                                modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth),
                            ) {
                                val languages = listOf(
                                    AppLanguage.System to R.string.language_system_title,
                                    AppLanguage.SimplifiedChinese to R.string.language_simplified_chinese_title,
                                    AppLanguage.TraditionalChinese to R.string.language_traditional_chinese_title,
                                    AppLanguage.English to R.string.language_english_title,
                                    AppLanguage.Japanese to R.string.language_japanese_title,
                                    AppLanguage.Korean to R.string.language_korean_title,
                                    AppLanguage.French to R.string.language_french_title,
                                    AppLanguage.Spanish to R.string.language_spanish_title,
                                )
                                Column(Modifier.selectableGroup()) {
                                    languages.forEachIndexed { index, (language, titleRes) ->
                                        if (index > 0) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = .65.dp, color = colors.subtleOutline)
                                        SettingsChoiceRow(
                                            title = stringResource(titleRes),
                                            selected = state.appLanguage == language,
                                            modifier = Modifier.testTag("settings-language-${language.name.lowercase()}"),
                                            onClick = { onEvent(WorkbenchEvent.SelectLanguage(language)) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                    SettingsPage.ConnectionHelp -> {
                        item {
                            MobileList.Hero(AgentoWebGlyph.Globe, stringResource(R.string.ml_help_prompt),
                                stringResource(R.string.ml_help_start))
                        }
                        item {
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()) {
                                MobileList.Label(stringResource(R.string.ml_help_check))
                                MobileList.Item(AgentoWebGlyph.User, stringResource(R.string.ml_help_match), count = 3,
                                    onClick = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Account)) })
                                MobileList.Item(AgentoWebGlyph.Monitor, stringResource(R.string.ml_help_status),
                                    index = 1, count = 3, onClick = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.ComputerManagement)) })
                                MobileList.Item(AgentoWebGlyph.Refresh, stringResource(R.string.ml_help_pair),
                                    index = 2, count = 3, onClick = { onEvent(WorkbenchEvent.OpenPairing) })
                            }
                        }
                        item {
                            Text(stringResource(R.string.ml_help_network), Modifier.widthIn(max = RagentSizes.ContentMaxWidth)
                                .padding(horizontal = 12.dp), color = colors.secondaryContent,
                                style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 24.sp))
                        }
                    }
                    SettingsPage.IconLicenses -> {
                        item {
                            val context = LocalContext.current
                            val notice = remember(context) {
                                context.assets.open("ICONS-NOTICE.txt").bufferedReader().use { it.readText() }
                            }
                            Text(notice, Modifier.widthIn(max = RagentSizes.ContentMaxWidth).padding(horizontal = 8.dp),
                                color = colors.primaryContent, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                    SettingsPage.Version -> {
                        item { MobileList.Hero(AgentoWebGlyph.RagentBrand, "Ragent", "Android · " + state.appVersion) }
                        item(key = "version-summary") {
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()
                                .testTag("settings-version-summary")) {
                                MobileList.Label(stringResource(R.string.ml_version))
                                MobileList.Item(AgentoWebGlyph.SitePackage, stringResource(R.string.settings_app_version),
                                    value = state.appVersion, count = 3, chevron = false)
                                MobileList.Item(AgentoWebGlyph.Cpu, stringResource(R.string.settings_build),
                                    value = state.appBuild, index = 1, count = 3, chevron = false)
                                MobileList.Item(AgentoWebGlyph.Device, stringResource(R.string.settings_android),
                                    value = Build.VERSION.RELEASE.orEmpty() + " · SDK " + Build.VERSION.SDK_INT,
                                    index = 2, count = 3, chevron = false)
                            }
                        }
                        item(key = "version-updates") {
                            val hasChannel = appUpdateState.channelLabel.isNotBlank()
                            val rowCount = if (hasChannel) 2 else 1
                            val statusText = when (appUpdateState.phase) {
                                AppUpdatePhase.Idle -> null
                                AppUpdatePhase.Checking -> stringResource(R.string.app_update_status_checking)
                                AppUpdatePhase.UpToDate -> stringResource(R.string.app_update_status_up_to_date)
                                AppUpdatePhase.Available -> stringResource(
                                    R.string.app_update_status_available,
                                    appUpdateState.latestVersion
                                        ?: appUpdateState.latestVersionCode?.let { "build $it" }
                                        ?: "",
                                )
                                AppUpdatePhase.Downloading -> appUpdateState.downloadProgress?.let {
                                    stringResource(R.string.app_update_status_downloading, it)
                                } ?: stringResource(R.string.app_update_status_downloading_indeterminate)
                                AppUpdatePhase.Downloaded -> stringResource(R.string.app_update_status_downloaded)
                                AppUpdatePhase.Installing -> stringResource(R.string.app_update_status_installing)
                                AppUpdatePhase.Error -> appUpdateState.errorMessage?.takeIf(String::isNotBlank)
                                    ?: stringResource(R.string.app_update_status_error)
                            }
                            val actionTitle = when (appUpdateState.phase) {
                                AppUpdatePhase.Available -> stringResource(R.string.app_update_action_update_now)
                                AppUpdatePhase.Downloaded -> stringResource(R.string.app_update_action_restart_install)
                                else -> stringResource(R.string.app_update_check_title)
                            }
                            val actionClick: (() -> Unit)? = when (appUpdateState.phase) {
                                AppUpdatePhase.Checking, AppUpdatePhase.Downloading, AppUpdatePhase.Installing -> null
                                AppUpdatePhase.Available -> onStartAppUpdate
                                AppUpdatePhase.Downloaded -> onCompleteAppUpdate
                                AppUpdatePhase.Idle, AppUpdatePhase.UpToDate, AppUpdatePhase.Error -> onCheckAppUpdate
                            }
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()
                                .testTag("settings-app-update-section")) {
                                MobileList.Label(stringResource(R.string.app_update_section_title))
                                if (hasChannel) {
                                    MobileList.Item(AgentoWebGlyph.SitePackage, stringResource(R.string.app_update_channel_label),
                                        value = appUpdateState.channelLabel, index = 0, count = rowCount, chevron = false)
                                }
                                MobileList.Item(
                                    AgentoWebGlyph.Info,
                                    actionTitle,
                                    value = statusText,
                                    index = if (hasChannel) 1 else 0,
                                    count = rowCount,
                                    chevron = actionClick != null,
                                    modifier = Modifier.testTag("settings-app-update-action"),
                                    onClick = actionClick,
                                )
                            }
                        }
                        item {
                            Column(Modifier.widthIn(max = RagentSizes.ContentMaxWidth).fillMaxWidth()) {
                                MobileList.Item(AgentoWebGlyph.Guide, stringResource(R.string.ml_licenses), count = 3,
                                    onClick = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.IconLicenses)) })
                                MobileList.Item(AgentoWebGlyph.ShieldSolid, stringResource(R.string.account_data_title),
                                    index = 1, count = 3, onClick = { onEvent(WorkbenchEvent.OpenSettingsPage(SettingsPage.Account)) })
                                MobileList.Item(AgentoWebGlyph.Report, stringResource(R.string.ml_report),
                                    index = 2, count = 3, onClick = { onEvent(WorkbenchEvent.ReportAgentContent()) })
                            }
                        }
                    }
                    else -> Unit
                }
            }
        }
    }
}

private fun settingsPageToWebParity(page: SettingsPage): WebParityPage? = when (page) {
    SettingsPage.Connectors -> WebParityPage.Connectors
    SettingsPage.ModelProviders -> WebParityPage.ModelProviders
    SettingsPage.Harnesses -> WebParityPage.Harnesses
    SettingsPage.ComputerManagement -> WebParityPage.Devices
    SettingsPage.Files -> WebParityPage.Files
    SettingsPage.Triggers -> WebParityPage.Triggers
    SettingsPage.Usage -> WebParityPage.Usage
    else -> null
}

private fun appLanguageLabelRes(language: AppLanguage): Int = when (language) {
    AppLanguage.System -> R.string.language_label_system
    AppLanguage.SimplifiedChinese -> R.string.language_label_simplified_chinese
    AppLanguage.TraditionalChinese -> R.string.language_label_traditional_chinese
    AppLanguage.English -> R.string.language_label_english
    AppLanguage.Japanese -> R.string.language_label_japanese
    AppLanguage.Korean -> R.string.language_label_korean
    AppLanguage.French -> R.string.language_label_french
    AppLanguage.Spanish -> R.string.language_label_spanish
}

private fun effectiveAppLanguage(language: AppLanguage, systemLocale: java.util.Locale): AppLanguage {
    if (language != AppLanguage.System) return language
    return when (systemLocale.language.lowercase(java.util.Locale.ROOT)) {
        "zh" -> when (systemLocale.country.uppercase(java.util.Locale.ROOT)) {
            "TW", "HK", "MO" -> AppLanguage.TraditionalChinese
            else -> AppLanguage.SimplifiedChinese
        }
        "ja" -> AppLanguage.Japanese
        "ko" -> AppLanguage.Korean
        "fr" -> AppLanguage.French
        "es" -> AppLanguage.Spanish
        else -> AppLanguage.English
    }
}

@Composable
private fun AppLanguageFlag(language: AppLanguage) {
    val glyph = when (language) {
        AppLanguage.SimplifiedChinese -> "简"
        AppLanguage.TraditionalChinese -> "繁"
        AppLanguage.English, AppLanguage.System -> "En"
        AppLanguage.Japanese -> "日"
        AppLanguage.Korean -> "한"
        AppLanguage.French -> "Fr"
        AppLanguage.Spanish -> "Es"
    }
    Text(
        text = glyph,
        modifier = Modifier.size(width = 30.dp, height = 22.dp),
        color = LocalRagentColors.current.textPrimary,
        fontFamily = FontFamily.SansSerif,
        fontSize = 16.sp,
        fontWeight = FontWeight.Medium,
        textAlign = TextAlign.Center,
        lineHeight = 20.sp,
    )
}

private fun appThemeLabelRes(theme: AppTheme): Int = when (theme) {
    AppTheme.System -> R.string.theme_system
    AppTheme.Dark -> R.string.theme_dark
    AppTheme.Light -> R.string.theme_light
    AppTheme.Oled -> R.string.theme_oled
    AppTheme.Amber -> R.string.theme_amber
    AppTheme.Monet -> R.string.theme_monet
}


@Composable
private fun RemoteTargetRow(
    target: RemoteTarget,
    selected: Boolean,
    connection: AgentConnectionStatus?,
    onClick: () -> Unit,
    showDivider: Boolean,
) {
    val (status, tone) = when {
        selected && connection == AgentConnectionStatus.Connected -> "Connected" to AgentoStatusTone.Success
        selected && connection == AgentConnectionStatus.Connecting -> "Connecting" to AgentoStatusTone.Running
        selected && connection == AgentConnectionStatus.AuthenticationRequired -> "Needs sign-in" to AgentoStatusTone.Warning
        selected -> "Offline" to AgentoStatusTone.Neutral
        target.accessState == RemoteTargetAccessState.Revoked -> "Revoked" to AgentoStatusTone.Error
        target.accessState == RemoteTargetAccessState.NeedsPairing -> "Needs pairing" to AgentoStatusTone.Warning
        target.accessState == RemoteTargetAccessState.Offline -> "Offline" to AgentoStatusTone.Neutral
        else -> "Available" to AgentoStatusTone.Neutral
    }
    AgentoSettingRow(
        icon = AgentoWebGlyph.Monitor,
        title = target.label,
        subtitle = listOfNotNull(target.platform, target.endpoint).joinToString(" · "),
        showDivider = showDivider,
        trailing = { AgentoStatus(if (selected) "Selected · $status" else status, tone) },
        onClick = onClick,
    )
}

@Composable
internal fun SettingsWebHeader(
    onBack: (() -> Unit)? = null,
    title: String? = null,
    subtitle: String? = null,
    backDescription: String? = null,
    backTag: String = "settings-back",
    onRefresh: (() -> Unit)? = null,
    refreshDescription: String? = null,
    refreshing: Boolean = false,
    refreshGlyph: AgentoWebGlyph = AgentoWebGlyph.Refresh,
) {
    val resolvedTitle = title ?: stringResource(R.string.settings_title)
    Box(Modifier.fillMaxWidth().statusBarsPadding(), contentAlignment = Alignment.Center) {
        com.andysagent.ragent.core.designsystem.AgentoSettingsHeader(
            title = resolvedTitle,
            onBack = onBack,
            backDescription = backDescription ?: stringResource(R.string.settings_back),
            backModifier = Modifier.testTag(backTag),
            subtitle = subtitle,
            onRefresh = onRefresh,
            refreshDescription = refreshDescription ?: resolvedTitle,
            refreshing = refreshing,
            refreshGlyph = refreshGlyph,
            modifier = Modifier.widthIn(max = RagentSizes.ContentMaxWidth),
        )
    }
}

@Composable
internal fun SettingsGroup(
    modifier: Modifier = Modifier,
    title: String? = null,
    footer: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalRagentColors.current
    Column(modifier.fillMaxWidth()) {
        if (title != null) MobileList.Label(title)
        Surface(modifier = Modifier.fillMaxWidth(), shape = AgentoShapes.CardLarge,
            color = colors.quietSurface, contentColor = colors.primaryContent) {
            Column(Modifier.fillMaxWidth(), content = content)
        }
        if (footer != null) {
            Text(
                text = footer,
                style = TextStyle(
                    fontSize = 12.sp,
                    color = colors.secondaryContent,
                ),
                modifier = Modifier.padding(start = 16.dp, top = 6.dp),
            )
        }
    }
}

@Composable
private fun SettingsChoiceRow(
    title: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    subtitle: String? = null,
    leading: (@Composable () -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val source = remember { MutableInteractionSource() }
    val accent = colors.accentPrimary
    Row(
        modifier = modifier.fillMaxWidth()
            .alpha(if (enabled) 1f else 0.52f)
            .selectable(selected = selected, enabled = enabled, role = Role.RadioButton,
                interactionSource = source, indication = null, onClick = onClick)
            .agentoPressScale(pressedScale = 0.985f, interactionSource = source)
            .heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        leading?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, color = colors.primaryContent,
                style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp,
                    lineHeight = 23.sp, letterSpacing = (-.28).sp, fontWeight = FontWeight(450)))
            subtitle?.let { Text(it, color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall) }
        }
        Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
            if (selected) {
                AgentoWebIcon(AgentoWebGlyph.Check, contentDescription = stringResource(R.string.settings_active),
                    modifier = Modifier.size(19.dp), tint = accent)
            }
        }
    }
}

@Composable
private fun SettingsThemeSwatch(theme: AppTheme, selected: Boolean) {
    val colors = LocalRagentColors.current
    val (background, ink) = when (theme) {
        AppTheme.Dark -> Color(0xFF262836) to Color(0xFFA9BAFF)
        AppTheme.Oled -> Color.Black to Color(0xFFC1C8DC)
        AppTheme.Amber -> Color(0xFF231D13) to Color(0xFFE4B462)
        AppTheme.Monet -> Color(0xFFEEFAF5) to Color(0xFF2D8878)
        else -> Color.White to Color(0xFF566BD8)
    }
    Box(Modifier.widthIn(max = 101.dp).fillMaxWidth()
        .then(if (selected) Modifier.border(2.dp, colors.accentPrimary, RoundedCornerShape(21.dp)) else Modifier)
        .padding(5.dp)) {
        Column(Modifier.fillMaxWidth().height(121.dp).clip(RoundedCornerShape(16.dp))
            .background(background)
            .then(if (theme == AppTheme.System) Modifier.background(Brush.linearGradient(
                .49f to Color.White, .5f to Color(0xFF24262C))) else Modifier)
            .border(1.dp, Color(0x33848797), RoundedCornerShape(16.dp)).padding(horizontal = 10.dp, vertical = 13.dp)) {
            Spacer(Modifier.height(3.dp))
            Box(Modifier.align(Alignment.CenterHorizontally).size(24.dp).background(ink, CircleShape))
            Spacer(Modifier.height(13.dp))
            Box(Modifier.fillMaxWidth(.95f).height(4.dp).background(Color(0x538E96A5), CircleShape))
            Spacer(Modifier.height(7.dp))
            Box(Modifier.fillMaxWidth(.74f).height(4.dp).background(Color(0x538E96A5), CircleShape))
            Spacer(Modifier.weight(1f))
            Box(Modifier.fillMaxWidth().height(13.dp).background(ink, CircleShape))
        }
    }
}

@Composable
private fun SettingsOverviewIcon(glyph: AgentoWebGlyph) {
    AgentoWebIcon(glyph, contentDescription = null, tint = LocalRagentColors.current.accentPrimary,
        modifier = Modifier.size(21.dp))
}

@Composable
private fun SettingsAccountHeader(
    accountsViewModel: AccountsViewModel?,
    onOpenAccountManagement: () -> Unit,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
) {
    val accountState by accountsViewModel?.state?.collectAsStateWithLifecycle() ?: remember {
        mutableStateOf(com.andysagent.ragent.feature.workbench.accounts.GoogleAccountUiState())
    }
    LaunchedEffect(accountsViewModel) { accountsViewModel?.onEvent(AccountsEvent.Refresh) }
    val signedIn = accountState.hasVerifiedAccountSession
    val unavailable = accountState.status == GoogleAccountStatus.VerificationUnavailable
    val checking = accountState.status == GoogleAccountStatus.Checking && accountsViewModel != null
    Column(Modifier.fillMaxWidth()) {
        MobileList.Profile(
            title = stringResource(R.string.ml_profile),
            subtitle = stringResource(when {
                signedIn -> R.string.ml_privacy
                checking -> R.string.settings_account_checking
                unavailable -> R.string.settings_account_unverified
                else -> R.string.settings_sign_in
            }),
            onClick = {
                when {
                    signedIn -> onOpenAccountManagement()
                    unavailable -> accountsViewModel?.onEvent(AccountsEvent.Refresh)
                    !checking -> onRequestGoogleSignIn(GoogleSignInRequest.Account)
                }
            },
            avatar = if (checking) ({ AgentoProgress(modifier = Modifier.size(20.dp)) }) else null,
        )
        if (unavailable && !signedIn) AgentoButton(stringResource(R.string.settings_retry_account_check),
            { accountsViewModel?.onEvent(AccountsEvent.Refresh) }, secondary = true,
            modifier = Modifier.padding(top = 8.dp), actionWidth = AgentoActionWidth.Primary)
        accountState.errorMessage?.let { AgentoErrorText(it) }
    }
}

@Composable
private fun SettingsGoogleAccountManagement(
    accountsViewModel: AccountsViewModel?,
    onRequestGoogleSignIn: (GoogleSignInRequest) -> Unit,
) {
    if (accountsViewModel == null) return
    val accountsState by accountsViewModel.state.collectAsStateWithLifecycle()
    LaunchedEffect(accountsViewModel) {
        accountsViewModel.onEvent(AccountsEvent.Refresh)
    }
    var confirmSignOut by rememberDestinationFlag("settings-confirm-sign-out")
    val profile = accountsState.accountProfile
    if (accountsState.hasVerifiedAccountSession) {
        MobileList.Hero(AgentoWebGlyph.User, profile?.displayName?.takeIf { it.isNotBlank() }
            ?: stringResource(R.string.ml_profile), profile?.email, Modifier.padding(bottom = 22.dp))
    }
    SettingsGroup(modifier = Modifier.fillMaxWidth().widthIn(max = RagentSizes.ContentMaxWidth)) {
        if (accountsState.hasVerifiedAccountSession) {
            val accountId = accountsState.accountId
            if (accountId != null && accountId.startsWith("acct_ragent_")) {
                accountsViewModel.mfa?.let { client ->
                    com.andysagent.ragent.feature.workbench.accounts.MfaSettingsEntry(accountId, client)
                }
            }
            Box(Modifier.padding(horizontal = 16.dp)) { AccountDataRequests(showTitle = false) }
            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                AgentoButton(
                    text = stringResource(R.string.settings_sign_out_phone),
                    onClick = { confirmSignOut = true },
                    actionWidth = AgentoActionWidth.Primary,
                    secondary = true,
                    secondaryContainerColor = LocalRagentColors.current.canvas,
                    labelMaxLines = 2,
                )
            }
        } else if (accountsState.status == GoogleAccountStatus.Checking) {
            Box(Modifier.fillMaxWidth().padding(RagentSpacing.Standard)) {
                AgentoProgress(modifier = Modifier.size(RagentSizes.Icon))
            }
        } else if (accountsState.status == GoogleAccountStatus.VerificationUnavailable) {
            Box(Modifier.fillMaxWidth().padding(RagentSpacing.Standard)) {
                AgentoButton(
                    text = stringResource(R.string.settings_retry_account_check),
                    onClick = { accountsViewModel.onEvent(AccountsEvent.Refresh) },
                    actionWidth = AgentoActionWidth.Primary,
                    secondary = true,
                )
            }
        } else {
            Box(Modifier.fillMaxWidth().padding(RagentSpacing.Standard)) {
                AgentoButton(
                    text = stringResource(R.string.settings_sign_in),
                    onClick = { onRequestGoogleSignIn(GoogleSignInRequest.Account) },
                    actionWidth = AgentoActionWidth.Primary,
                    leadingIcon = { GoogleBrandIcon() },
                )
            }
        }
        accountsState.errorMessage?.let { AgentoErrorText(it, Modifier.padding(RagentSpacing.Standard)) }
    }
    if (confirmSignOut) {
        AgentoDialog(
            title = stringResource(R.string.settings_sign_out_phone_title),
            confirmLabel = stringResource(R.string.settings_sign_out),
            destructive = true,
            dismissLabel = stringResource(R.string.settings_cancel),
            onConfirm = {
                confirmSignOut = false
                accountsViewModel.onEvent(AccountsEvent.Unbind)
            },
            onDismiss = { confirmSignOut = false },
        ) {
            Text(stringResource(R.string.settings_sign_out_phone_detail))
        }
    }
}

@Composable
private fun colorsForSettings() = LocalRagentColors.current

private fun com.andysagent.ragent.core.timeline.TimelineOperationKind.toAgentKind(): AgentOperationKind = when (this) {
    com.andysagent.ragent.core.timeline.TimelineOperationKind.Command -> AgentOperationKind.Command
    com.andysagent.ragent.core.timeline.TimelineOperationKind.FileEdit -> AgentOperationKind.FileEdit
    com.andysagent.ragent.core.timeline.TimelineOperationKind.Diff -> AgentOperationKind.Diff
    com.andysagent.ragent.core.timeline.TimelineOperationKind.Tool -> AgentOperationKind.Tool
    com.andysagent.ragent.core.timeline.TimelineOperationKind.SubAgent -> AgentOperationKind.SubAgent
    com.andysagent.ragent.core.timeline.TimelineOperationKind.Unknown -> AgentOperationKind.Unknown
}

private fun com.andysagent.ragent.core.timeline.TimelineOperationStatus.toAgentStatus(): AgentOperationStatus = when (this) {
    com.andysagent.ragent.core.timeline.TimelineOperationStatus.Pending -> AgentOperationStatus.Pending
    com.andysagent.ragent.core.timeline.TimelineOperationStatus.InProgress -> AgentOperationStatus.InProgress
    com.andysagent.ragent.core.timeline.TimelineOperationStatus.Completed -> AgentOperationStatus.Completed
    com.andysagent.ragent.core.timeline.TimelineOperationStatus.Failed -> AgentOperationStatus.Failed
}

private fun PreviewAccountsViewModel(): AccountsViewModel = AccountsViewModel(object : AccountsRepository {
    override suspend fun getGoogleAccountStatus(): GoogleAccountStatusResult =
        GoogleAccountStatusResult(enabled = true, bound = false, mode = "accounts")

    override suspend fun submitGoogleIdToken(idToken: String, alias: String?): GoogleTokenSubmitResult =
        GoogleTokenSubmitResult(bound = false, mode = "legacy")
})

@androidx.compose.ui.tooling.preview.Preview(showBackground = true, widthDp = 390, heightDp = 844)
@Composable
private fun WorkbenchScreenPreview() {
    com.andysagent.ragent.core.designsystem.RagentTheme {
        WorkbenchScreen(WorkbenchUiState(), accountsViewModel = PreviewAccountsViewModel())
    }
}

@androidx.compose.ui.tooling.preview.Preview(showBackground = true, widthDp = 1024, heightDp = 768)
@Composable
private fun WorkbenchExpandedPreview() {
    com.andysagent.ragent.core.designsystem.RagentTheme {
        WorkbenchScreen(
            WorkbenchUiState(destination = AgentoDestination.Home),
            accountsViewModel = PreviewAccountsViewModel(),
        )
    }
}
