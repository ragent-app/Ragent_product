package com.andysagent.ragent.core.designsystem

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

/** Separate secure window. Input state belongs to the caller and is never saved here. */
@Composable
fun AgentoCredentialForm(
    title: String,
    subtitle: String,
    icon: AgentoWebGlyph,
    closeLabel: String,
    onClose: () -> Unit,
    submitLabel: String,
    onSubmit: () -> Unit,
    canSubmit: Boolean,
    busy: Boolean,
    submitModifier: Modifier = Modifier,
    submitWidth: AgentoActionWidth = AgentoActionWidth.Primary,
    onBack: (() -> Unit)? = null,
    backLabel: String = closeLabel,
    footer: @Composable ColumnScope.() -> Unit = {},
    afterSubmit: @Composable ColumnScope.() -> Unit = {},
    compactAccountHeader: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalRagentColors.current
    val context = LocalContext.current
    val configuration = LocalConfiguration.current
    Dialog(
        onDismissRequest = { if (!busy) (onBack ?: onClose)() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
            dismissOnClickOutside = false,
            dismissOnBackPress = !busy,
            securePolicy = SecureFlagPolicy.SecureOn,
        ),
    ) {
        CompositionLocalProvider(LocalContext provides context, LocalConfiguration provides configuration) {
            AgentoSystemSafeArea {
                val account = icon == AgentoWebGlyph.RagentBrand
                val short = configuration.screenHeightDp < 760
                val compact = account && compactAccountHeader
                val keyboard = WindowInsets.ime.getBottom(androidx.compose.ui.platform.LocalDensity.current) > 0
                val codex = icon == AgentoWebGlyph.MarkCodex
                val glyph = if (codex) { if (short) 56.dp else 66.dp } else if (short) 44.dp else 52.dp
                val actions: @Composable ColumnScope.() -> Unit = {
                    footer()
                    AgentoSetupAction(submitLabel, onSubmit, canSubmit && !busy, submitModifier,
                        actionWidth = submitWidth, monochrome = account)
                    afterSubmit()
                }
                Box(Modifier.fillMaxSize().background(colors.paper).imePadding(), contentAlignment = Alignment.TopCenter) {
                    Column(Modifier.widthIn(max = 460.dp).fillMaxSize()) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = if (keyboard) 0.dp else 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            if (account || onBack != null) AgentoSetupClose(backLabel, onBack ?: onClose, back = true, enabled = !busy)
                            else Spacer(Modifier.size(48.dp))
                            if (!account) AgentoSetupClose(closeLabel, onClose, enabled = !busy)
                        }
                        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp).padding(bottom = if (compact) 10.dp else 24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally) {
                            if (!account || !keyboard) {
                                Spacer(Modifier.height(if (compact) 4.dp else if (account) 28.dp else if (short || keyboard) 16.dp else 44.dp))
                                if (account) Box(Modifier.size(50.dp, if (compact) 36.dp else 54.dp), contentAlignment = Alignment.Center) {
                                    AgentoAccountMark(if (compact) 34.dp else 50.dp)
                                } else AgentoWebIcon(icon, null, Modifier.size(glyph), tint = colors.primaryContent)
                                Spacer(Modifier.height(if (compact) 8.dp else if (account) 19.dp else if (codex) 12.dp else 16.dp))
                            }
                            Text(title, modifier = Modifier.semantics { heading() }, textAlign = TextAlign.Center,
                                style = MaterialTheme.typography.headlineSmall.copy(fontSize = if (account) 30.sp else 26.sp,
                                    lineHeight = if (account) 36.sp else MaterialTheme.typography.headlineSmall.lineHeight,
                                    fontWeight = FontWeight.SemiBold, letterSpacing = (-.85).sp),
                                color = colors.primaryContent)
                            if (subtitle.isNotBlank()) Text(subtitle, Modifier.padding(top = if (compact) 4.dp else if (account) 10.dp else 8.dp),
                                color = colors.secondaryContent, style = MaterialTheme.typography.bodyMedium.copy(fontSize = 15.sp,
                                    lineHeight = if (account) 24.sp else MaterialTheme.typography.bodyMedium.lineHeight),
                                textAlign = TextAlign.Center)
                            Spacer(Modifier.height(if (compact) 10.dp else if (account) { if (keyboard) 16.dp else 28.dp } else if (short || keyboard) 24.dp else 48.dp))
                            content()
                            if (account) Column(Modifier.fillMaxWidth().padding(top = if (compact) 10.dp else 20.dp),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(if (compact) 6.dp else 12.dp), content = actions)
                        }
                        if (!account) Column(Modifier.fillMaxWidth().heightIn(max = 196.dp).verticalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp).padding(top = 8.dp, bottom = when {
                                keyboard -> 4.dp
                                short -> 12.dp
                                else -> 28.dp
                            }), horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp), content = actions)
                    }
                }
            }
        }
    }
}
@Composable
fun AgentoCredentialGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalRagentColors.current
    Column(modifier.fillMaxWidth().clip(AgentoShapes.AssistantBubble)
        .background(colors.setupFill)
        .padding(horizontal = 16.dp), content = content)
}

@Composable
fun AgentoCredentialDivider() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(LocalRagentColors.current.primaryContent.copy(alpha = .07f)))
}

@Composable
fun AgentoCredentialField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    inputModifier: Modifier = Modifier,
    placeholder: String = "",
    secret: Boolean = false,
    stacked: Boolean = false,
    keyboard: KeyboardType = if (secret) KeyboardType.Password else KeyboardType.Text,
    leadingIcon: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val leftAligned = stacked || leadingIcon != null
    val textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp,
        textAlign = if (leftAligned) TextAlign.Start else TextAlign.End)
    val field: @Composable (Modifier) -> Unit = { layout ->
        BasicTextField(value, onValueChange = onChange,
            modifier = layout.then(inputModifier).heightIn(min = 48.dp).semantics { contentDescription = label },
            enabled = enabled, singleLine = true,
            visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = keyboard),
            textStyle = textStyle.copy(color = colors.primaryContent), cursorBrush = SolidColor(colors.accentPrimary),
            decorationBox = { inner ->
                Box(Modifier.fillMaxWidth(), contentAlignment = if (leftAligned) Alignment.CenterStart else Alignment.CenterEnd) {
                    if (value.isEmpty() && placeholder.isNotEmpty()) Text(placeholder, maxLines = 1,
                        color = colors.secondaryContent, style = textStyle)
                    inner()
                }
            })
    }
    if (leadingIcon != null) {
        Row(modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp)) {
            leadingIcon()
            field(Modifier.weight(1f))
            trailing?.invoke()
        }
    } else if (stacked) {
        Column(modifier.fillMaxWidth().padding(top = 12.dp)) {
            Text(label, color = colors.primaryContent, style = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp))
            field(Modifier.fillMaxWidth())
        }
    } else {
        Row(modifier.fillMaxWidth().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(label, Modifier.widthIn(max = 148.dp), color = colors.primaryContent,
                style = MaterialTheme.typography.titleSmall.copy(fontSize = 16.sp))
            field(Modifier.weight(1f))
            trailing?.invoke()
        }
    }
}
