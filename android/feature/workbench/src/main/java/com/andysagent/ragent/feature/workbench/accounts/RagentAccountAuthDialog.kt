package com.andysagent.ragent.feature.workbench.accounts

import android.app.Activity
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AlternateEmail
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.AutofillType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import com.andysagent.ragent.core.designsystem.*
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
) {
    if (!state.open) return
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
        RagentAuthMode.SignIn -> R.string.account_password_heading
        RagentAuthMode.Register -> R.string.ragent_register_title
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_title
    }
    val submitRes = when (state.mode) {
        RagentAuthMode.SignIn -> R.string.ragent_auth_tab_signin
        RagentAuthMode.Register -> R.string.ragent_register_submit
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_submit
    }
    val signingIn = state.mode == RagentAuthMode.SignIn
    val registering = state.mode == RagentAuthMode.Register
    val subtitleRes = when (state.mode) {
        RagentAuthMode.SignIn -> R.string.account_password_subtitle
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
        submitWidth = if (signingIn) AgentoActionWidth.Short else AgentoActionWidth.Primary,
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
                    stringResource(
                        when (error) {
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
                            RagentAuthError.Failed -> R.string.ragent_login_failed_error
                        },
                    ),
                    color = MaterialTheme.colorScheme.error,
                )
            }
        },
        afterSubmit = {
            if (signingIn) {
                savedPassword()
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween) {
                    ManagementAction(stringResource(R.string.ragent_auth_tab_reset),
                        { onSelectMode(RagentAuthMode.ResetPassword) }, modifier = Modifier.weight(1f, fill = false),
                        enabled = canChangeMode, emphasized = true)
                    ManagementAction(stringResource(R.string.ragent_auth_tab_register),
                        { onSelectMode(RagentAuthMode.Register) }, modifier = Modifier.weight(1f, fill = false),
                        enabled = canChangeMode, emphasized = true)
                }
            } else {
                ManagementAction(stringResource(R.string.ragent_auth_tab_signin),
                    { onSelectMode(RagentAuthMode.SignIn) }, enabled = canChangeMode, emphasized = true)
                if (!registering) ManagementAction(stringResource(R.string.ragent_auth_tab_register),
                    { onSelectMode(RagentAuthMode.Register) }, enabled = canChangeMode, emphasized = true)
            }
        },
    ) {
        key(state.mode) {
            AgentoCredentialGroup {
                if (signingIn) {
                    AgentoCredentialField(state.identifier, onIdentifierChanged, stringResource(R.string.ragent_login_email_or_username),
                        enabled = !state.busy, keyboard = KeyboardType.Email,
                        placeholder = stringResource(R.string.ragent_login_email_or_username),
                        leadingIcon = { Icon(Icons.Rounded.AlternateEmail, null, Modifier.size(21.dp), colors.primaryContent) },
                        inputModifier = Modifier.accountAutofill(AutofillType.Username, AutofillType.EmailAddress, onFill = onIdentifierChanged))
                    AgentoCredentialDivider()
                    AgentoCredentialField(state.password, onPasswordChanged, stringResource(R.string.ragent_login_password),
                        enabled = !state.busy, secret = true, placeholder = stringResource(R.string.ragent_login_password),
                        leadingIcon = { Icon(Icons.Rounded.Lock, null, Modifier.size(21.dp), colors.primaryContent) },
                        inputModifier = Modifier.accountAutofill(AutofillType.Password, onFill = onPasswordChanged))
                } else {
                    AgentoCredentialField(state.email, onEmailChanged, stringResource(R.string.ragent_auth_email),
                        enabled = canChangeMode, stacked = true, keyboard = KeyboardType.Email,
                        inputModifier = Modifier.accountAutofill(
                            if (registering) AutofillType.NewUsername else AutofillType.Username,
                            AutofillType.EmailAddress, onFill = onEmailChanged))
                    AgentoCredentialDivider()
                    BoxWithConstraints(Modifier.fillMaxWidth()) {
                        val codeLabel = if (state.codeCooldownSeconds > 0) "${state.codeCooldownSeconds}s"
                            else stringResource(R.string.ragent_auth_send_code)
                        val codeField: @Composable (Modifier) -> Unit = { layout ->
                            AgentoCredentialField(state.code, onCodeChanged, stringResource(R.string.ragent_auth_code),
                                enabled = !state.busy, keyboard = KeyboardType.Number, modifier = layout, stacked = true)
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
                    AgentoCredentialField(state.password, onPasswordChanged, stringResource(R.string.ragent_auth_new_password),
                        enabled = !state.busy, stacked = true, secret = true,
                        inputModifier = Modifier.accountAutofill(AutofillType.NewPassword, onFill = onPasswordChanged))
                    if (registering) {
                        AgentoCredentialDivider()
                        AgentoCredentialField(state.displayName, onDisplayNameChanged, stringResource(R.string.ragent_auth_display_name),
                            enabled = !state.busy, stacked = true)
                    }
                }
            }
        }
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
