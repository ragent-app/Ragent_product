package com.andysagent.ragent.feature.workbench.accounts

import android.app.Activity
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AlternateEmail
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.AutofillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.core.auth.RagentMfaClient
import com.andysagent.ragent.core.auth.RagentMfaProof
import com.andysagent.ragent.core.auth.RagentPasskeyLogin
import kotlinx.serialization.json.JsonObject
import com.andysagent.ragent.feature.workbench.ManagementAction
import com.andysagent.ragent.feature.workbench.R

@Composable
fun RagentAccountAuthDialog(
    activity: Activity,
    state: RagentAccountAuthUiState,
    onSelectMode: (RagentAuthMode) -> Unit,
    onIdentifierChanged: (String) -> Unit,
    onEmailChanged: (String) -> Unit,
    onCodeChanged: (String) -> Unit,
    onPasswordChanged: (String) -> Unit,
    onDisplayNameChanged: (String) -> Unit,
    onSendCode: () -> Unit,
    onSubmit: () -> Unit,
    onSavedPassword: (String, String) -> Unit,
    onDismiss: () -> Unit,
    mfa: RagentMfaClient,
    onVerify: (RagentMfaProof) -> Unit,
    onReturnToPassword: () -> Unit,
    beginPasskeyLogin: suspend () -> RagentPasskeyLogin,
    finishPasskeyLogin: (RagentPasskeyLogin, JsonObject) -> Unit,
) {
    if (!state.open) return
    if (state.mode == RagentAuthMode.Passkey) {
        PasskeySignIn(activity, state, beginPasskeyLogin, finishPasskeyLogin, onReturnToPassword, onDismiss)
        return
    }
    state.verification?.let {
        VerificationForm(activity, mfa, it.verification, null, state.busy, state.error, onVerify, onReturnToPassword)
        return
    }
    AccountCredentialPage(
        state, onSelectMode, onIdentifierChanged, onEmailChanged, onCodeChanged, onPasswordChanged,
        onDisplayNameChanged, onSendCode, onSubmit, onDismiss,
    ) { SavedPasswordButton(activity, enabled = !state.busy, onSelected = onSavedPassword) }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun AccountCredentialPage(
    state: RagentAccountAuthUiState,
    onSelectMode: (RagentAuthMode) -> Unit,
    onIdentifierChanged: (String) -> Unit,
    onEmailChanged: (String) -> Unit,
    onCodeChanged: (String) -> Unit,
    onPasswordChanged: (String) -> Unit,
    onDisplayNameChanged: (String) -> Unit,
    onSendCode: () -> Unit,
    onSubmit: () -> Unit,
    onDismiss: () -> Unit,
    savedPassword: @Composable () -> Unit,
) {
    val colors = LocalRagentColors.current
    val titleRes = when (state.mode) {
        RagentAuthMode.SignIn, RagentAuthMode.Passkey -> R.string.account_password_heading
        RagentAuthMode.Register -> R.string.ragent_register_title
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_title
    }
    val submitRes = when (state.mode) {
        RagentAuthMode.SignIn, RagentAuthMode.Passkey -> R.string.ragent_auth_tab_signin
        RagentAuthMode.Register -> R.string.ragent_register_submit
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_submit
    }
    val signingIn = state.mode == RagentAuthMode.SignIn
    val registering = state.mode == RagentAuthMode.Register
    val subtitleRes = when (state.mode) {
        RagentAuthMode.SignIn, RagentAuthMode.Passkey -> R.string.account_password_subtitle
        RagentAuthMode.Register -> R.string.ragent_register_description
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_description
    }
    val canChangeMode = !state.busy && !state.sendingCode
    AgentoCredentialForm(
        title = stringResource(titleRes),
        subtitle = stringResource(subtitleRes),
        icon = AgentoWebGlyph.RagentBrand,
        closeLabel = stringResource(R.string.settings_cancel),
        backLabel = stringResource(R.string.ct_back),
        onClose = onDismiss,
        submitLabel = stringResource(submitRes),
        submitWidth = AgentoActionWidth.Primary,
        compactAccountHeader = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp < 640,
        onSubmit = onSubmit,
        canSubmit = state.canSubmit,
        busy = state.busy,
        footer = {
            if (state.busy || state.sendingCode) AgentoProgress(modifier = Modifier.size(24.dp))
            if (state.infoCodeSent) {
                Text(stringResource(R.string.ragent_auth_code_sent), color = colors.accentPrimary)
            }
            if (state.infoPasswordReset) {
                Text(stringResource(R.string.ragent_reset_done), color = colors.accentPrimary)
            }
            state.error?.let { error ->
                Text(
                    stringResource(error.messageId()),
                    color = MaterialTheme.colorScheme.error,
                )
            }
        },
        afterSubmit = {
            Row(Modifier.agentoActionWidth(AgentoActionWidth.Primary)) {
                if (signingIn) AccountLink(stringResource(R.string.ragent_auth_tab_reset), canChangeMode) {
                    onSelectMode(RagentAuthMode.ResetPassword)
                } else AccountLink(stringResource(R.string.ragent_auth_tab_signin), canChangeMode) {
                    onSelectMode(RagentAuthMode.SignIn)
                }
                if (!registering) AccountLink(stringResource(R.string.ragent_auth_tab_register), canChangeMode) {
                    onSelectMode(RagentAuthMode.Register)
                }
            }
            if (signingIn) savedPassword()
        },
    ) {
        key(state.mode) {
            AgentoCredentialGroup {
                if (signingIn) {
                    AccountField(state.identifier, onIdentifierChanged, stringResource(R.string.ragent_login_email_or_username),
                        enabled = !state.busy, keyboard = KeyboardType.Email,
                        leadingIcon = { Icon(Icons.Rounded.AlternateEmail, null, Modifier.size(21.dp), colors.primaryContent) },
                        inputModifier = Modifier.accountAutofill(AutofillType.Username, AutofillType.EmailAddress, onFill = onIdentifierChanged))
                    AgentoCredentialDivider()
                    AccountField(state.password, onPasswordChanged, stringResource(R.string.ragent_login_password),
                        enabled = !state.busy, secret = true,
                        leadingIcon = { Icon(Icons.Rounded.Lock, null, Modifier.size(21.dp), colors.primaryContent) },
                        inputModifier = Modifier.accountAutofill(AutofillType.Password, onFill = onPasswordChanged))
                } else {
                    AccountField(state.email, onEmailChanged, stringResource(R.string.ragent_auth_email),
                        enabled = canChangeMode, keyboard = KeyboardType.Email,
                        inputModifier = Modifier.accountAutofill(
                            if (registering) AutofillType.NewUsername else AutofillType.Username,
                            AutofillType.EmailAddress, onFill = onEmailChanged))
                    AgentoCredentialDivider()
                    BoxWithConstraints(Modifier.fillMaxWidth()) {
                        val codeLabel = if (state.codeCooldownSeconds > 0) "${state.codeCooldownSeconds}s"
                            else stringResource(R.string.ragent_auth_send_code)
                        val codeField: @Composable (Modifier) -> Unit = { layout ->
                            AccountField(state.code, onCodeChanged, stringResource(R.string.ragent_auth_code),
                                enabled = !state.busy, keyboard = KeyboardType.Number, modifier = layout)
                        }
                        // Keep room for all six digits even at large system font scales.
                        if (maxWidth < 248.dp * LocalDensity.current.fontScale.coerceAtLeast(1f)) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                codeField(Modifier.fillMaxWidth())
                                ManagementAction(codeLabel, onSendCode, modifier = Modifier.heightIn(min = 50.dp),
                                    enabled = state.canSendCode, emphasized = true)
                            }
                        } else {
                            Row(verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                codeField(Modifier.weight(1f))
                                ManagementAction(codeLabel, onSendCode,
                                    modifier = Modifier.widthIn(max = 144.dp).heightIn(min = 50.dp),
                                    enabled = state.canSendCode, emphasized = true)
                            }
                        }
                    }
                    AgentoCredentialDivider()
                    AccountField(state.password, onPasswordChanged, stringResource(R.string.ragent_auth_new_password),
                        enabled = !state.busy, secret = true,
                        inputModifier = Modifier.accountAutofill(AutofillType.NewPassword, onFill = onPasswordChanged))
                    if (registering) {
                        AgentoCredentialDivider()
                        AccountField(state.displayName, onDisplayNameChanged, stringResource(R.string.ragent_auth_display_name),
                            enabled = !state.busy)
                    }
                }
            }
        }
    }
}

@Composable
private fun RowScope.AccountLink(label: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = LocalRagentColors.current
    Text(
        label,
        Modifier.weight(1f).alignByBaseline().heightIn(min = 48.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 13.dp),
        color = if (enabled) colors.accentPrimary else colors.disabledContent,
        style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp, lineHeight = 22.sp),
        textAlign = TextAlign.Center,
    )
}

// Keep one label per field. The Material decoration follows both focus and the
// actual value, including updates supplied by Autofill without a focus event.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AccountField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    enabled: Boolean,
    modifier: Modifier = Modifier,
    inputModifier: Modifier = Modifier,
    secret: Boolean = false,
    keyboard: KeyboardType = if (secret) KeyboardType.Password else KeyboardType.Text,
    leadingIcon: (@Composable () -> Unit)? = null,
) {
    val colors = LocalRagentColors.current
    val interaction = remember { MutableInteractionSource() }
    val transformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None
    Row(modifier.fillMaxWidth().heightIn(min = 58.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp)) {
        leadingIcon?.invoke()
        BasicTextField(
            value = value,
            onValueChange = onChange,
            modifier = Modifier.weight(1f).then(inputModifier).heightIn(min = 58.dp)
                .semantics { contentDescription = label },
            enabled = enabled,
            singleLine = true,
            interactionSource = interaction,
            visualTransformation = transformation,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = keyboard),
            cursorBrush = SolidColor(colors.accentPrimary),
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp, color = colors.primaryContent),
            decorationBox = { editor ->
                TextFieldDefaults.DecorationBox(
                    value = value,
                    innerTextField = editor,
                    enabled = enabled,
                    singleLine = true,
                    visualTransformation = transformation,
                    interactionSource = interaction,
                    label = { Text(label, Modifier.clearAndSetSemantics { }) },
                    contentPadding = PaddingValues(vertical = 8.dp),
                    colors = TextFieldDefaults.colors(
                        focusedLabelColor = colors.secondaryContent,
                        unfocusedLabelColor = colors.secondaryContent,
                        disabledLabelColor = colors.disabledContent,
                    ),
                    container = {},
                )
            },
        )
    }
}

@Preview(widthDp = 320, heightDp = 640)
@Preview(widthDp = 840, heightDp = 900, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AccountSignInPreview() {
    RagentTheme {
        AccountCredentialPage(RagentAccountAuthUiState(), {}, {}, {}, {}, {}, {}, {}, {}, {}, {})
    }
}

@Preview(widthDp = 390, heightDp = 844)
@Preview(widthDp = 720, heightDp = 900, uiMode = android.content.res.Configuration.UI_MODE_NIGHT_YES)
@Composable
private fun AccountRegisterPreview() {
    RagentTheme {
        AccountCredentialPage(RagentAccountAuthUiState(mode = RagentAuthMode.Register), {}, {}, {}, {}, {}, {}, {}, {}, {}, {})
    }
}

internal fun RagentAuthError.messageId(): Int = when (this) {
    RagentAuthError.Credentials -> R.string.ragent_login_credentials_error
    RagentAuthError.EmailTaken -> R.string.ragent_auth_email_taken_error
    RagentAuthError.InvalidEmail -> R.string.ragent_auth_invalid_email_error
    RagentAuthError.InvalidPassword -> R.string.ragent_auth_invalid_password_error
    RagentAuthError.InvalidCode -> R.string.ragent_auth_invalid_code_error
    RagentAuthError.ExpiredCode -> R.string.ragent_auth_expired_code_error
    RagentAuthError.CodeCooldown -> R.string.ragent_auth_code_cooldown_error
    RagentAuthError.AccountLocked -> R.string.ragent_auth_account_locked_error
    RagentAuthError.EmailUnavailable -> R.string.ragent_auth_email_unavailable_error
    RagentAuthError.Unavailable -> R.string.ragent_login_unavailable_error
    RagentAuthError.RateLimited -> R.string.account_password_rate_error
    RagentAuthError.Network -> R.string.account_password_network_error
    RagentAuthError.HostNotFound -> R.string.account_password_dns_error
    RagentAuthError.ExistingConnections -> R.string.ragent_login_connections_error
    RagentAuthError.VerificationExpired -> R.string.mfa_expired
    RagentAuthError.VerificationFailed -> R.string.mfa_failed
    RagentAuthError.PasskeyUnavailable -> R.string.mfa_passkey_unavailable
    RagentAuthError.DeviceMismatch -> R.string.ragent_auth_device_mismatch_error
    RagentAuthError.BindingRevoked -> R.string.ragent_auth_binding_revoked_error
    RagentAuthError.BindingExpired -> R.string.ragent_auth_binding_expired_error
    RagentAuthError.Failed -> R.string.ragent_login_failed_error
}
