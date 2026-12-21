package com.andysagent.ragent.feature.workbench

import android.content.Intent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.andysagent.ragent.core.designsystem.*

private const val COMPUTER_RELEASES_URL = "https://www.agentoncloud.com/download.html"

@Composable
fun PairingScanGuideDialog(
    onScan: () -> Unit,
    onDismiss: () -> Unit,
    onLogin: (() -> Unit)? = null,
    onTemporaryAccess: (() -> Unit)? = null,
    onLocalRuntime: (() -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val configuration = LocalConfiguration.current
    val context = LocalContext.current
    var step by rememberSaveable { mutableIntStateOf(0) }
    var help by rememberSaveable { mutableStateOf(false) }
    var example by rememberSaveable { mutableStateOf(false) }
    val temporaryAccess = onTemporaryAccess.takeIf { step == 0 }
    fun open(action: () -> Unit) {
        onDismiss()
        action()
    }
    val back: () -> Unit = {
        when {
            help -> help = false
            example -> example = false
            step == 0 -> onDismiss()
            else -> step = 0
        }
    }
    Dialog(onDismissRequest = back, properties = DialogProperties(
        usePlatformDefaultWidth = false, decorFitsSystemWindows = false,
    )) {
        CompositionLocalProvider(LocalContext provides context, LocalConfiguration provides configuration) {
            AgentoSystemSafeArea {
                if (example) {
                    FirstUseExample(onClose = { example = false }, onConnect = { example = false })
                    return@AgentoSystemSafeArea
                }
                AgentoGuideBackground {
                    Column(Modifier.widthIn(max = 460.dp).fillMaxSize().testTag("computer-setup-guide"),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        AgentoGuideHeader(stringResource(R.string.pairing_back), back,
                            stringResource(R.string.settings_connect_computer),
                            stringResource(if (temporaryAccess != null) R.string.journey_temporary else R.string.first_example),
                            onExample = { if (temporaryAccess != null) open(temporaryAccess) else example = true },
                            exampleModifier = if (temporaryAccess != null) Modifier.testTag("temporary-access-entry") else Modifier)
                        Row(Modifier.padding(top = 1.dp, bottom = 5.dp).semantics { stateDescription = "${step + 1} / 2" },
                            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            repeat(2) { index ->
                                Box(Modifier.size(if (step == index) 19.dp else 7.dp, 7.dp).background(
                                    if (step == index) colors.accentPrimary else colors.primaryContent.copy(alpha = .09f),
                                    AgentoShapes.Pill))
                            }
                        }
                        Crossfade(targetState = step, modifier = Modifier.weight(1f).fillMaxWidth(),
                            animationSpec = tween(motionPolicy().duration(RagentMotion.Navigation)),
                            label = "Pairing guide") { page ->
                            BoxWithConstraints(Modifier.fillMaxSize()) {
                                val compact = maxHeight < 580.dp
                                val shortPreview = maxHeight < 485.dp
                                val narrow = maxHeight < 650.dp
                                // Keep the primary action reachable while larger text or an
                                // unusually short window scrolls the instructions separately.
                                val pinActions = maxHeight >= 280.dp
                                Column(Modifier.fillMaxWidth().then(if (pinActions) Modifier.fillMaxHeight()
                                    else Modifier.verticalScroll(rememberScrollState())).padding(horizontal = 23.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally) {
                                    Column(Modifier.fillMaxWidth().then(if (pinActions)
                                        Modifier.weight(1f).verticalScroll(rememberScrollState()) else Modifier),
                                        horizontalAlignment = Alignment.CenterHorizontally) {
                                    if (page == 0) InstallOnComputer(compact, narrow) else CreateDesktopCode(narrow, shortPreview)
                                    if (page == 0 && onLocalRuntime != null) OnboardingTextAction(
                                        stringResource(R.string.local_runtime_entry), { open(onLocalRuntime) },
                                        leadingIcon = AgentoWebGlyph.Device,
                                    )
                                    Spacer(Modifier.height(if (compact) 8.dp else 16.dp))
                                    }
                                    OnboardingActionDock(Modifier.padding(horizontal = 5.dp)) {
                                        AgentoSetupAction(
                                            stringResource(if (page == 0) R.string.first_next else R.string.welcome_scan_pairing_code),
                                            onClick = { if (page == 0) step = 1 else onScan() },
                                            modifier = Modifier.testTag("computer-setup-next"),
                                            monochrome = true,
                                            icon = if (page == 1) ({
                                                AgentoWebIcon(AgentoWebGlyph.ScanLine, null, Modifier.size(20.dp), colors.paper)
                                            }) else null,
                                        )
                                        when {
                                            page != 0 -> OnboardingTextAction(stringResource(R.string.first_no_code), { help = true })
                                            onLogin != null -> ConnectionShortcuts(onScan, { open(onLogin) }, loginTag = "setup-sign-in")
                                            else -> OnboardingTextAction(stringResource(R.string.first_scan_now), onScan)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if (help) ConnectionSheet(stringResource(R.string.first_no_code), { help = false }) {
                Text(stringResource(R.string.pairing_setup_guide_desktop), color = colors.primaryContent,
                    style = MaterialTheme.typography.bodyLarge)
                AgentoSetupAction(stringResource(R.string.welcome_scan_pairing_code), monochrome = true,
                    onClick = { help = false; onScan() })
            }
        }
    }
}

@Composable
private fun PreparationTitle(title: String, detail: String) {
    val colors = LocalRagentColors.current
    val short = LocalConfiguration.current.screenHeightDp < 620
    Text(title, Modifier.fillMaxWidth().semantics { heading() }, color = colors.primaryContent,
        textAlign = TextAlign.Center, style = MaterialTheme.typography.headlineMedium.copy(
            fontSize = if (short) 23.sp else 28.sp, lineHeight = if (short) 28.sp else 36.sp,
            fontWeight = FontWeight.Bold, letterSpacing = (-1).sp))
    Spacer(Modifier.height(if (short) 6.dp else 12.dp))
    Text(detail, Modifier.fillMaxWidth().testTag("computer-setup-instructions"),
        color = colors.secondaryContent, textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyLarge.copy(fontSize = if (short) 14.sp else 15.5.sp,
            lineHeight = if (short) 20.sp else 25.sp, letterSpacing = (-.35).sp))
}

@Composable
private fun InstallOnComputer(compact: Boolean, narrow: Boolean) {
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val colors = LocalRagentColors.current
    var feedback by rememberSaveable { mutableStateOf<Int?>(null) }
    Spacer(Modifier.height(if (compact) 4.dp else if (narrow) 20.dp else 32.dp))
    AgentoInstallArtwork(Modifier.widthIn(max = if (compact) 76.dp else if (narrow) 177.dp else 238.dp))
    Spacer(Modifier.height(if (compact) 4.dp else if (narrow) 19.dp else 24.dp))
    PreparationTitle(stringResource(R.string.first_step1), stringResource(R.string.first_step1_hint))
    Spacer(Modifier.height(if (compact) 8.dp else if (narrow) 20.dp else 32.dp))
    Column(Modifier.fillMaxWidth().padding(horizontal = 5.dp)
        .background(colors.quietSurface, AgentoShapes.CatalogGroup)
        .border(.7.dp, colors.primaryContent.copy(alpha = .09f), AgentoShapes.CatalogGroup)
        .padding(horizontal = 10.dp).padding(top = if (compact) 8.dp else 20.dp, bottom = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Text("agentoncloud.com/download.html", color = colors.primaryContent, textAlign = TextAlign.Center,
            style = MaterialTheme.typography.titleMedium.copy(fontSize = if (compact) 14.sp else 16.sp, letterSpacing = (-.45).sp))
        Spacer(Modifier.height(if (compact) 6.dp else 14.dp))
        Box(Modifier.fillMaxWidth().height(.7.dp).background(colors.primaryContent.copy(alpha = .09f)))
        Spacer(Modifier.height(4.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            OnboardingTextAction(stringResource(R.string.first_send),
                modifier = Modifier.weight(1f), leadingIcon = AgentoWebGlyph.Share, onClick = {
                    feedback = null
                    runCatching {
                        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_TEXT, COMPUTER_RELEASES_URL)
                        }, context.getString(R.string.first_send)))
                    }.onFailure { feedback = R.string.journey_link_failed }
                })
            Box(Modifier.width(1.dp).height(16.dp).background(colors.subtleOutline))
            OnboardingTextAction(stringResource(if (feedback == R.string.journey_link_copied)
                R.string.journey_link_copied else R.string.first_copy),
                modifier = Modifier.weight(1f), leadingIcon = AgentoWebGlyph.Copy, onClick = {
                    clipboard.setText(AnnotatedString(COMPUTER_RELEASES_URL))
                    feedback = R.string.journey_link_copied
                })
        }
    }
    if (feedback == R.string.journey_link_failed) Text(stringResource(R.string.journey_link_failed),
        color = colors.secondaryContent, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
}

@Composable
private fun CreateDesktopCode(compact: Boolean, short: Boolean) {
    val colors = LocalRagentColors.current
    Spacer(Modifier.height(if (short) 8.dp else if (compact) 25.dp else 48.dp))
    PreparationTitle(stringResource(R.string.first_step2), stringResource(R.string.first_step2_hint))
    Spacer(Modifier.height(if (short) 8.dp else if (compact) 21.dp else 32.dp))
    // Illustration only. Never show a fake pairing code or a fake clickable control.
    AgentoDesktopPairingPreview(stringResource(R.string.onboarding_desktop_preview),
        stringResource(R.string.first_pair), stringResource(R.string.first_regular),
        stringResource(R.string.first_temp), stringResource(R.string.onboarding_create_code), compact = short)
    Spacer(Modifier.height(if (short) 8.dp else 20.dp))
    Text(stringResource(R.string.first_step2_note), color = colors.secondaryContent,
        textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium)
}
