package com.andysagent.ragent.feature.workbench.accounts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.andysagent.ragent.core.designsystem.AgentoAlertDialog as AlertDialog
import com.andysagent.ragent.core.designsystem.LocalRagentColors
import com.andysagent.ragent.feature.workbench.R

@Composable
fun RagentAccountAuthDialog(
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
) {
    if (!state.open) return
    val colors = LocalRagentColors.current
    val titleRes = when (state.mode) {
        RagentAuthMode.SignIn -> R.string.ragent_login_title
        RagentAuthMode.Register -> R.string.ragent_register_title
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_title
    }
    val submitRes = when (state.mode) {
        RagentAuthMode.SignIn -> R.string.demo_sign_in_submit
        RagentAuthMode.Register -> R.string.ragent_register_submit
        RagentAuthMode.ResetPassword -> R.string.ragent_reset_submit
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(dismissOnBackPress = !state.busy, dismissOnClickOutside = !state.busy),
        title = { Text(stringResource(titleRes)) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    FilterChip(
                        selected = state.mode == RagentAuthMode.SignIn,
                        onClick = { onSelectMode(RagentAuthMode.SignIn) },
                        enabled = !state.busy && !state.sendingCode,
                        label = { Text(stringResource(R.string.ragent_auth_tab_signin)) },
                    )
                    FilterChip(
                        selected = state.mode == RagentAuthMode.Register,
                        onClick = { onSelectMode(RagentAuthMode.Register) },
                        enabled = !state.busy && !state.sendingCode,
                        label = { Text(stringResource(R.string.ragent_auth_tab_register)) },
                    )
                    FilterChip(
                        selected = state.mode == RagentAuthMode.ResetPassword,
                        onClick = { onSelectMode(RagentAuthMode.ResetPassword) },
                        enabled = !state.busy && !state.sendingCode,
                        label = { Text(stringResource(R.string.ragent_auth_tab_reset)) },
                    )
                }

                when (state.mode) {
                    RagentAuthMode.SignIn -> {
                        Text(stringResource(R.string.ragent_login_description))
                        OutlinedTextField(
                            value = state.identifier,
                            onValueChange = onIdentifierChanged,
                            label = { Text(stringResource(R.string.ragent_login_email_or_username)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
                        )
                        OutlinedTextField(
                            value = state.password,
                            onValueChange = onPasswordChanged,
                            label = { Text(stringResource(R.string.ragent_login_password)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        )
                    }
                    RagentAuthMode.Register -> {
                        Text(stringResource(R.string.ragent_register_description))
                        OutlinedTextField(
                            value = state.email,
                            onValueChange = onEmailChanged,
                            label = { Text(stringResource(R.string.ragent_auth_email)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedTextField(
                                value = state.code,
                                onValueChange = onCodeChanged,
                                label = { Text(stringResource(R.string.ragent_auth_code)) },
                                enabled = !state.busy,
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            )
                            OutlinedButton(
                                onClick = onSendCode,
                                enabled = state.canSendCode,
                            ) {
                                Text(
                                    if (state.codeCooldownSeconds > 0) "${state.codeCooldownSeconds}s"
                                    else stringResource(R.string.ragent_auth_send_code),
                                )
                            }
                        }
                        OutlinedTextField(
                            value = state.password,
                            onValueChange = onPasswordChanged,
                            label = { Text(stringResource(R.string.ragent_auth_new_password)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        )
                        OutlinedTextField(
                            value = state.displayName,
                            onValueChange = onDisplayNameChanged,
                            label = { Text(stringResource(R.string.ragent_auth_display_name)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    RagentAuthMode.ResetPassword -> {
                        Text(stringResource(R.string.ragent_reset_description))
                        OutlinedTextField(
                            value = state.email,
                            onValueChange = onEmailChanged,
                            label = { Text(stringResource(R.string.ragent_auth_email)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedTextField(
                                value = state.code,
                                onValueChange = onCodeChanged,
                                label = { Text(stringResource(R.string.ragent_auth_code)) },
                                enabled = !state.busy,
                                singleLine = true,
                                modifier = Modifier.weight(1f),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            )
                            OutlinedButton(
                                onClick = onSendCode,
                                enabled = state.canSendCode,
                            ) {
                                Text(
                                    if (state.codeCooldownSeconds > 0) "${state.codeCooldownSeconds}s"
                                    else stringResource(R.string.ragent_auth_send_code),
                                )
                            }
                        }
                        OutlinedTextField(
                            value = state.password,
                            onValueChange = onPasswordChanged,
                            label = { Text(stringResource(R.string.ragent_auth_new_password)) },
                            enabled = !state.busy,
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            visualTransformation = PasswordVisualTransformation(),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        )
                    }
                }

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
                                RagentAuthError.RateLimited -> R.string.demo_sign_in_error_rate
                                RagentAuthError.Network -> R.string.demo_sign_in_error_network
                                RagentAuthError.ExistingConnections -> R.string.ragent_login_connections_error
                                RagentAuthError.Failed -> R.string.ragent_login_failed_error
                            },
                        ),
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                if (state.busy || state.sendingCode) CircularProgressIndicator()
            }
        },
        confirmButton = {
            TextButton(
                onClick = onSubmit,
                enabled = state.canSubmit,
                colors = ButtonDefaults.textButtonColors(contentColor = colors.accentPrimary),
            ) {
                Text(stringResource(submitRes))
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                enabled = !state.busy,
                colors = ButtonDefaults.textButtonColors(contentColor = colors.accentPrimary),
            ) {
                Text(stringResource(R.string.demo_sign_in_cancel))
            }
        },
    )
}
