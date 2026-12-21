package com.andysagent.ragent.feature.workbench

import android.content.res.Configuration
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.designsystem.AgentoSetupAction
import com.andysagent.ragent.core.designsystem.AgentoAccountMark
import com.andysagent.ragent.core.designsystem.AgentoWebGlyph
import com.andysagent.ragent.core.designsystem.AgentoWebIcon
import com.andysagent.ragent.core.designsystem.AgentoGuideHeader
import com.andysagent.ragent.core.designsystem.AgentoShapes
import com.andysagent.ragent.core.designsystem.RagentTheme
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.feature.workbench.accounts.authMethodGlyph

@Composable
fun GoogleSignInGuideScreen(
    onContinue: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onContinueWithBrowser: (() -> Unit)? = null,
    onContinueWithDemo: (() -> Unit)? = null,
    onLocalRuntime: () -> Unit = {},
    showLocalRuntime: Boolean = false,
    onRegisterRagent: (() -> Unit)? = null,
    onContinueWithPasskey: (() -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val uriHandler = LocalUriHandler.current
    Box(modifier.fillMaxSize().background(colors.paper).testTag("account-sign-in-page"),
        contentAlignment = Alignment.TopCenter) {
        BoxWithConstraints(Modifier.widthIn(max = 460.dp).fillMaxSize()
            .windowInsetsPadding(WindowInsets.statusBars.only(WindowInsetsSides.Top))
            .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Bottom))
            .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) {
            val compact = maxHeight <= 730.dp
            val tight = maxHeight <= 650.dp
            val tileSize = if (tight) 68.dp else if (compact) 76.dp else 86.dp
            val actionGap = if (tight) 8.dp else if (compact) 10.dp else 12.dp
            // The 72 dp toolbar already includes 4 dp of the space above the tile.
            val spacing = if (onContinueWithPasskey != null) (maxHeight * .04f).coerceAtMost(40.dp)
                else if (compact) maxHeight * .05f else (maxHeight * .08f).coerceAtMost(78.dp)
            Column(Modifier.fillMaxSize(),
                horizontalAlignment = Alignment.CenterHorizontally) {
                AgentoGuideHeader(stringResource(R.string.welcome_back_to_connection), onBack)
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState())
                    .padding(horizontal = 28.dp)
                    .padding(top = if (tight) 12.dp else spacing - 4.dp, bottom = if (compact) 16.dp else 32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(tileSize)
                        .shadow(10.dp, AgentoShapes.SurfaceLargeShape,
                            ambientColor = colors.primaryContent.copy(alpha = .32f),
                            spotColor = colors.primaryContent.copy(alpha = .45f))
                        .background(Brush.linearGradient(listOf(colors.quietSurface, colors.canvas)),
                            AgentoShapes.SurfaceLargeShape),
                        contentAlignment = Alignment.Center) {
                        AgentoAccountMark(tileSize - 26.dp)
                    }
                    Spacer(Modifier.height(if (tight) 14.dp else if (compact) 21.dp else 29.dp))
                    Text(stringResource(R.string.journey_login_title), color = colors.primaryContent,
                        style = MaterialTheme.typography.headlineMedium.copy(fontSize = 32.sp, lineHeight = 40.sp,
                            fontWeight = FontWeight.Bold, letterSpacing = (-1.45).sp),
                        textAlign = TextAlign.Center, modifier = Modifier.semantics { heading() })
                    Spacer(Modifier.height(8.dp))
                    Text(stringResource(R.string.first_login_detail), style = MaterialTheme.typography.bodyLarge.copy(
                        fontSize = 15.sp, lineHeight = 24.sp, letterSpacing = (-.3).sp),
                        color = colors.secondaryContent, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(if (tight) 23.dp else spacing - 2.dp))
                    onContinueWithPasskey?.let { passkey ->
                        AgentoSetupAction(stringResource(R.string.mfa_login), passkey, monochrome = true,
                            modifier = Modifier.testTag("account-sign-in-passkey"),
                            icon = { AgentoWebIcon(authMethodGlyph("passkey"), null, Modifier.size(24.dp), tint = colors.paper) })
                        Spacer(Modifier.height(actionGap))
                    }
                    onContinueWithDemo?.let { login ->
                        AgentoSetupAction(stringResource(R.string.first_login_ragent), login, monochrome = true,
                            secondary = onContinueWithPasskey != null,
                            modifier = Modifier.testTag("account-sign-in-ragent"),
                            icon = { AgentoAccountMark(24.dp, darkBackground = if (onContinueWithPasskey == null)
                                colors.primaryContent.red < .5f else colors.paper.red < .5f) })
                        Spacer(Modifier.height(actionGap))
                    }
                    AgentoSetupAction(stringResource(R.string.first_login_google), onContinue,
                        secondary = onContinueWithDemo != null, monochrome = true,
                        modifier = Modifier.testTag("account-sign-in-google"),
                        icon = { GoogleBrandIcon(Modifier.size(24.dp)) })
                    Spacer(Modifier.height(actionGap))
                    onContinueWithBrowser?.let { browser ->
                        Box(Modifier.heightIn(min = 50.dp).clickable(role = Role.Button, onClick = browser)
                            .padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                            Text(stringResource(R.string.sign_in_guide_continue_with_browser),
                                color = colors.secondaryContent, style = MaterialTheme.typography.labelLarge.copy(
                                    fontWeight = FontWeight.Medium))
                        }
                    }
                    if (showLocalRuntime) OnboardingTextAction(stringResource(R.string.local_runtime_entry), onLocalRuntime, quiet = true)
                    onRegisterRagent?.let { register ->
                        Spacer(Modifier.height(if (compact) 8.dp else 24.dp))
                        Box(Modifier.fillMaxWidth().height(.7.dp).background(colors.primaryContent.copy(alpha = .09f)))
                        Spacer(Modifier.height(if (compact) 8.dp else 18.dp))
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) {
                            Text(stringResource(R.string.first_no_account), style = MaterialTheme.typography.bodyMedium,
                                color = colors.secondaryContent, modifier = Modifier.weight(1f, fill = false))
                            OnboardingTextAction(stringResource(R.string.ragent_register_title), register,
                                Modifier.testTag("account-register-ragent"))
                        }
                    }
                }
                val privacy = stringResource(R.string.first_privacy)
                val notice = stringResource(R.string.first_read_privacy, privacy)
                val linkStart = notice.indexOf(privacy)
                Box(Modifier.padding(bottom = if (compact) 4.dp else 14.dp)
                    .heightIn(min = 48.dp).clickable(role = Role.Button) {
                        runCatching { uriHandler.openUri(ACCOUNT_PRIVACY_URL) }
                    }.padding(horizontal = 16.dp), contentAlignment = Alignment.Center) {
                    Text(androidx.compose.ui.text.buildAnnotatedString {
                        append(notice)
                        if (linkStart >= 0) addStyle(androidx.compose.ui.text.SpanStyle(
                            textDecoration = TextDecoration.Underline), linkStart, linkStart + privacy.length)
                    }, color = colors.secondaryContent, style = MaterialTheme.typography.bodySmall.copy(
                        fontSize = 12.5.sp, letterSpacing = (-.15).sp, fontWeight = FontWeight.Medium),
                        textAlign = TextAlign.Center)
                }
            }
        }
    }
}
@Preview(name = "Google sign-in guide", showBackground = true, widthDp = 320, heightDp = 640)
@Preview(name = "Expanded sign-in", showBackground = true, widthDp = 840, heightDp = 900)
@Composable
private fun GoogleSignInGuidePreview() {
    RagentTheme {
        GoogleSignInGuideScreen(onContinue = {}, onBack = {})
    }
}

@Preview(
    name = "Google sign-in guide dark",
    showBackground = true,
    widthDp = 390,
    heightDp = 844,
    uiMode = Configuration.UI_MODE_NIGHT_YES,
)
@Composable
private fun GoogleSignInGuideDarkPreview() {
    RagentTheme(darkTheme = true) {
        GoogleSignInGuideScreen(onContinue = {}, onBack = {})
    }
}
