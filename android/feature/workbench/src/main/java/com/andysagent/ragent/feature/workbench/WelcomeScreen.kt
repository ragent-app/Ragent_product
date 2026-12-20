package com.andysagent.ragent.feature.workbench

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.designsystem.AgentoButton
import com.andysagent.ragent.core.designsystem.AgentoActionWidth
import com.andysagent.ragent.core.designsystem.AgentoIconButton
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.RagentTheme
import com.andysagent.ragent.core.designsystem.RagentTextStyles
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.core.designsystem.AgentoSetupAction
import com.andysagent.ragent.core.designsystem.AgentoSetupBackground
import com.andysagent.ragent.core.designsystem.AgentoSetupClose
import com.andysagent.ragent.core.designsystem.AgentoSetupRow
import com.andysagent.ragent.core.designsystem.AssistantRing

@Composable
fun WelcomeScreen(
    onConnectComputer: () -> Unit,
    onScanPairing: () -> Unit,
    signedIn: Boolean = false,
    modifier: Modifier = Modifier,
    onLogin: () -> Unit = {},
) {
    val colors = LocalRagentColors.current
    var example by rememberSaveable(signedIn) { mutableStateOf(false) }
    if (example) {
        FirstUseExample(onClose = { example = false }, onConnect = { example = false; onConnectComputer() })
        return
    }
    Box(modifier.fillMaxSize()) {
        AgentoSetupBackground {
            BoxWithConstraints(Modifier.align(Alignment.Center).widthIn(max = 480.dp).fillMaxSize()
                .systemBarsPadding().windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) {
                val compact = maxHeight <= 650.dp
                val art = minOf(maxWidth * if (compact) .83f else .9f, maxHeight * if (compact) .39f else .45f, 362.dp)
                val title = (maxWidth.value * .0835f).coerceIn(26f, 34f).sp
                val body = (maxWidth.value * .041f).coerceIn(14f, 17f)
                val gap = if (compact) 18.dp else (maxHeight * .05f).coerceIn(18.dp, 50.dp) - 1.5.dp
                val heroBottom = when {
                    signedIn -> if (compact) 22.dp else (maxHeight * .07f).coerceIn(32.dp, 70.dp)
                    compact -> 6.dp
                    else -> (maxHeight * .025f).coerceIn(10.dp, 30.dp)
                }
                Column(Modifier.fillMaxWidth().testTag(if (signedIn) "connect-computer-page" else "welcome-entry-page")
                    .verticalScroll(rememberScrollState()).heightIn(min = maxHeight)
                    .padding(top = if (compact) 23.dp else 9.dp + (maxHeight * .036f).coerceIn(14.dp, 38.dp)),
                    horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.SpaceBetween) {
                    OnboardingWordmark()
                    Column(Modifier.fillMaxWidth().padding(top = 16.dp,
                        bottom = heroBottom),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        AccountConnectionIllustration(compact = false, modifier = Modifier.widthIn(max = art).offset(y = 3.dp))
                        Spacer(Modifier.height(gap))
                        Text(stringResource(if (signedIn) R.string.journey_connect_title else R.string.setup_front_title),
                            style = MaterialTheme.typography.headlineMedium.copy(fontSize = title,
                                lineHeight = title * 1.32f, fontWeight = FontWeight.Bold, letterSpacing = (-1.6).sp),
                            color = colors.primaryContent, textAlign = TextAlign.Center,
                            modifier = Modifier.padding(horizontal = 16.dp).semantics { heading() })
                        Spacer(Modifier.height(if (compact) 14.dp else 12.dp))
                        Text(stringResource(if (signedIn) R.string.onboarding_connect_summary else R.string.setup_front_summary),
                            style = MaterialTheme.typography.bodyLarge.copy(fontSize = body.sp,
                                letterSpacing = if (compact) (-.34).sp else 0.sp,
                                lineHeight = (body * 1.66f).sp, lineBreak = LineBreak.Heading),
                            color = colors.secondaryContent, textAlign = TextAlign.Center,
                            modifier = Modifier.padding(horizontal = 20.dp))
                        if (!signedIn) OnboardingTextAction(
                            stringResource(R.string.first_example), { example = true },
                            trailingIcon = AgentoWebGlyph.ChevronRight, fontSize = 15.sp,
                        )
                    }
                    OnboardingActionDock(Modifier.widthIn(max = 420.dp).padding(horizontal = 28.dp)) {
                        AgentoSetupAction(stringResource(R.string.journey_setup_computer), onConnectComputer,
                            welcome = true,
                            modifier = Modifier.testTag(if (signedIn) "connect-my-computer" else "welcome-connect"))
                        if (signedIn) {
                            OnboardingTextAction(stringResource(R.string.welcome_scan_pairing_code), onScanPairing)
                        } else {
                            ConnectionShortcuts(onScanPairing, onLogin, loginTag = "welcome-sign-in")
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ConnectionShortcuts(onScan: () -> Unit, onLogin: () -> Unit, loginTag: String) {
    Row(Modifier.widthIn(max = 248.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        OnboardingTextAction(stringResource(R.string.first_scan_shortcut), onScan,
            Modifier.weight(1f), leadingIcon = AgentoWebGlyph.ScanLine, fontSize = 15.sp)
        Spacer(Modifier.size(1.dp, 14.dp).background(LocalRagentColors.current.primaryContent.copy(alpha = .14f)))
        OnboardingTextAction(stringResource(R.string.first_login_shortcut), onLogin,
            Modifier.weight(1f).testTag(loginTag), leadingIcon = AgentoWebGlyph.UserCircle, fontSize = 15.sp)
    }
}

/** A read-only product tour. No fake device, conversation, account or session is created. */
@Composable
internal fun FirstUseExample(onClose: () -> Unit, onConnect: () -> Unit) {
    val colors = LocalRagentColors.current
    var item by remember { mutableStateOf<Int?>(null) }
    val prompts = listOf(R.string.ragent_home_prompt1, R.string.ragent_home_prompt2, R.string.ragent_home_prompt3)
    val details = listOf(R.string.first_demo_decisions, R.string.first_demo_progress, R.string.first_demo_files)
    BackHandler(onBack = onClose)
    Column(Modifier.fillMaxSize().background(colors.paper).systemBarsPadding().padding(horizontal = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            AgentoSetupClose(stringResource(R.string.pairing_close), onClose)
        }
        Box(Modifier.weight(1f).widthIn(max = 354.dp), contentAlignment = Alignment.Center) {
            Column(Modifier.verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                AssistantRing(false, 0f)
                Text(stringResource(R.string.ragent_home_title), color = colors.primaryContent,
                    style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
                Text(stringResource(R.string.first_preview_note), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
                ConnectionRows(onPaper = true) {
                    prompts.forEachIndexed { index, prompt ->
                        AgentoSetupRow(stringResource(prompt), null,
                            if (index == item) stringResource(details[index]) else null,
                            { item = index.takeUnless { it == item } }, divider = index < prompts.lastIndex)
                    }
                }
            }
        }
        AgentoSetupAction(stringResource(R.string.journey_setup_computer), onConnect,
            modifier = Modifier.widthIn(max = 354.dp).padding(vertical = 16.dp))
    }
}
enum class AccountComputerLookup { Loading, Empty, Available, Failed }

@Composable
fun AccountComputerLookupScreen(state: AccountComputerLookup, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalRagentColors.current
    Column(modifier.fillMaxSize().background(colors.canvas).systemBarsPadding().padding(24.dp)
        .testTag("account-computer-lookup"), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally) {
        if (state == AccountComputerLookup.Loading && LocalLookupRecoveryVisible.current) return@Column
        if (state == AccountComputerLookup.Loading) {
            com.andysagent.ragent.core.designsystem.AgentoProgress(modifier = Modifier.size(28.dp))
        } else if (state == AccountComputerLookup.Failed) {
            AgentoWebIcon(AgentoWebGlyph.Monitor, null, Modifier.size(32.dp), colors.secondaryContent)
        }
        Spacer(Modifier.height(20.dp))
        Text(stringResource(if (state == AccountComputerLookup.Failed) R.string.journey_devices_failed else R.string.journey_devices_loading),
            style = MaterialTheme.typography.titleMedium, color = colors.primaryContent,
            textAlign = TextAlign.Center)
        if (state == AccountComputerLookup.Failed) {
            Spacer(Modifier.height(10.dp))
            Text(stringResource(R.string.onboarding_lookup_failed_hint), color = colors.secondaryContent,
                style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center,
                modifier = Modifier.widthIn(max = 280.dp))
            Spacer(Modifier.height(24.dp))
            AgentoButton(stringResource(R.string.journey_devices_retry), onClick = onRetry,
                modifier = Modifier.testTag("retry-account-computers"),
                actionWidth = AgentoActionWidth.Short,
                labelMaxLines = 3, contentPadding = androidx.compose.foundation.layout.PaddingValues(20.dp, 14.dp))
        }
    }
}

/** Keeps launch on the onboarding route while persisted setup state is loading. */
@Composable
fun WelcomeLaunchScreen(modifier: Modifier = Modifier) {
    val colors = LocalRagentColors.current
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(colors.canvas)
            .windowInsetsPadding(WindowInsets.statusBars.only(WindowInsetsSides.Top))
            .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Bottom)),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "Ragent",
            style = RagentTextStyles.brandDisplay,
            color = colors.primaryContent,
        )
    }
}

@Composable
fun ConnectionMethodsScreen(
    onBack: () -> Unit,
    onTryDirectConnection: () -> Unit = {},
    onScanTemporary: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    val colors = LocalRagentColors.current
    Box(modifier.fillMaxSize().background(colors.canvas), contentAlignment = Alignment.TopCenter) {
        OnboardingPageContent(
            Modifier.widthIn(max = 440.dp).fillMaxSize().systemBarsPadding()
                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)),
            header = {
                Box(Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
                    Box(Modifier.align(Alignment.Center)) { OnboardingWordmark() }
                    AgentoIconButton(onBack, stringResource(R.string.pairing_back), Modifier.align(Alignment.CenterStart)) {
                        AgentoWebIcon(AgentoWebGlyph.Back, null, Modifier.size(22.dp), colors.primaryContent)
                    }
                }
            },
        ) { compact ->
            AgentoWebIcon(AgentoWebGlyph.Clock, null, Modifier.size(48.dp), colors.accentPrimary)
            Spacer(Modifier.height(20.dp))
            Text(stringResource(R.string.journey_temporary), color = colors.primaryContent,
                style = MaterialTheme.typography.headlineMedium.copy(fontSize = 28.sp, lineHeight = 36.sp,
                    fontWeight = FontWeight.SemiBold, letterSpacing = (-0.4).sp),
                modifier = Modifier.semantics { heading() })
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.journey_temporary_summary), color = colors.accentPrimary,
                style = MaterialTheme.typography.labelLarge)
            Spacer(Modifier.height(24.dp))
            Column(Modifier.widthIn(max = 304.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.first_connect_temporary_detail), color = colors.primaryContent,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 23.sp))
                Text(stringResource(R.string.onboarding_temporary_path), color = colors.primaryContent,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp, lineHeight = 23.sp))
                Text(stringResource(R.string.onboarding_temporary_permissions), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 22.sp))
                Text(stringResource(R.string.onboarding_temporary_expiry), color = colors.secondaryContent,
                    style = MaterialTheme.typography.bodyMedium.copy(fontSize = 14.sp, lineHeight = 22.sp))
            }
            Spacer(Modifier.height(if (compact) 24.dp else 32.dp))
            AgentoButton(stringResource(R.string.temporary_pairing_scan), onScanTemporary,
                Modifier.testTag("temporary-scan"), actionWidth = AgentoActionWidth.Primary,
                decision = true, labelMaxLines = 3,
                contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 24.dp, vertical = 14.dp),
                labelStyle = MaterialTheme.typography.labelLarge.copy(fontSize = 16.sp, lineHeight = 22.sp))
        }
    }
}

@Preview(showBackground = true, widthDp = 390, heightDp = 844)
@Preview(showBackground = true, widthDp = 320, heightDp = 568, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Preview(showBackground = true, widthDp = 840, heightDp = 900)
@Composable
private fun WelcomePreview() {
    RagentTheme {
        WelcomeScreen(
            onConnectComputer = {},
            onScanPairing = {},
        )
    }
}

@Preview(showBackground = true, widthDp = 320, heightDp = 640)
@Preview(showBackground = true, widthDp = 840, heightDp = 900, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun SignedInWelcomePreview() {
    RagentTheme {
        WelcomeScreen(
            onConnectComputer = {},
            onScanPairing = {},
            signedIn = true,
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun ConnectionMethodsPreview() {
    RagentTheme {
        ConnectionMethodsScreen(onBack = {})
    }
}
