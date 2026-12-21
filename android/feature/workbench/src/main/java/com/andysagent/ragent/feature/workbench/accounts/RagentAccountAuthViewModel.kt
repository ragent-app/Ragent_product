package com.andysagent.ragent.feature.workbench.accounts

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.andysagent.ragent.core.auth.AccountSessionException
import com.andysagent.ragent.core.auth.RagentMfaProof
import com.andysagent.ragent.core.auth.RagentMfaRequired
import com.andysagent.ragent.core.auth.RagentPasskeyLogin
import com.andysagent.ragent.core.domain.GoogleAccountProfile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

enum class RagentAuthMode { SignIn, Register, ResetPassword, Passkey }

enum class RagentAuthError {
    Credentials,
    EmailTaken,
    InvalidEmail,
    InvalidPassword,
    InvalidCode,
    ExpiredCode,
    CodeCooldown,
    AccountLocked,
    EmailUnavailable,
    Unavailable,
    RateLimited,
    Network,
    HostNotFound,
    ExistingConnections,
    VerificationExpired,
    VerificationFailed,
    PasskeyUnavailable,
    DeviceMismatch,
    BindingRevoked,
    BindingExpired,
    Failed,
}

data class RagentAccountAuthUiState(
    val open: Boolean = false,
    val mode: RagentAuthMode = RagentAuthMode.SignIn,
    val identifier: String = "",
    val email: String = "",
    val code: String = "",
    val password: String = "",
    val displayName: String = "",
    val busy: Boolean = false,
    val sendingCode: Boolean = false,
    val codeCooldownSeconds: Int = 0,
    val infoCodeSent: Boolean = false,
    val infoPasswordReset: Boolean = false,
    val error: RagentAuthError? = null,
    val verification: RagentMfaRequired? = null,
    val signedInProfile: GoogleAccountProfile? = null,
) {
    val canSendCode: Boolean
        get() = email.trim().contains("@") && email.trim().length <= 254 && !busy && !sendingCode && codeCooldownSeconds <= 0

    val canSubmit: Boolean
        get() {
            if (busy || sendingCode || verification != null) return false
            return when (mode) {
                RagentAuthMode.Passkey -> false
                RagentAuthMode.SignIn -> {
                    val id = identifier.trim()
                    if (id.contains("@")) {
                        id.length <= 254 && password.length in 10..256
                    } else {
                        Regex("^[a-z0-9._-]{3,80}$").matches(id) && password.length in 16..256
                    }
                }
                RagentAuthMode.Register -> {
                    email.trim().contains("@") &&
                        email.trim().length <= 254 &&
                        Regex("^\\d{6}$").matches(code.trim()) &&
                        password.length in 10..256 &&
                        password.isNotBlank()
                }
                RagentAuthMode.ResetPassword -> {
                    email.trim().contains("@") &&
                        email.trim().length <= 254 &&
                        Regex("^\\d{6}$").matches(code.trim()) &&
                        password.length in 10..256 &&
                        password.isNotBlank()
                }
            }
        }

    override fun toString() = "RagentAccountAuthUiState(open=$open,mode=$mode,busy=$busy,error=$error)"
}

/** Passwords and verification codes remain in memory only and are cleared on completion, dismissal, or failure. */
class RagentAccountAuthViewModel(
    private val signIn: suspend (identifier: String, password: String) -> GoogleAccountProfile,
    private val sendCode: suspend (email: String, purpose: String) -> Int,
    private val register: suspend (email: String, code: String, password: String, displayName: String) -> GoogleAccountProfile,
    private val resetPassword: suspend (email: String, code: String, newPassword: String) -> Unit,
    private val verifyLogin: (suspend (RagentMfaRequired, RagentMfaProof) -> GoogleAccountProfile)? = null,
    private val finishPasskey: (suspend (RagentPasskeyLogin, JsonObject) -> GoogleAccountProfile)? = null,
) : ViewModel() {
    private val mutableState = MutableStateFlow(RagentAccountAuthUiState())
    val state = mutableState.asStateFlow()
    private var submitJob: Job? = null
    private var codeJob: Job? = null
    private var cooldownJob: Job? = null
    private var passwordToOffer: String? = null
    private var expiryJob: Job? = null

    private fun clearPending() {
        passwordToOffer = null
        expiryJob?.cancel()
        cooldownJob?.cancel()
        codeJob?.cancel()
    }

    fun open(initialMode: RagentAuthMode = RagentAuthMode.SignIn) {
        if (!mutableState.value.busy) {
            clearPending()
            mutableState.value = RagentAccountAuthUiState(open = true, mode = initialMode)
        }
    }

    fun selectMode(mode: RagentAuthMode) {
        val current = mutableState.value
        if (current.busy || current.sendingCode || current.mode == mode || current.verification != null) return
        clearPending()
        mutableState.value = current.copy(
            mode = mode,
            password = "",
            code = "",
            error = null,
            codeCooldownSeconds = 0,
            infoCodeSent = false,
            infoPasswordReset = false,
        )
    }

    fun identifierChanged(value: String) {
        if (!mutableState.value.busy) {
            mutableState.value = mutableState.value.copy(
                identifier = value.take(254),
                error = null,
                infoPasswordReset = false,
            )
        }
    }

    fun emailChanged(value: String) {
        if (!mutableState.value.busy) {
            mutableState.value = mutableState.value.copy(
                email = value.take(254),
                error = null,
                infoCodeSent = false,
                infoPasswordReset = false,
            )
        }
    }

    fun codeChanged(value: String) {
        if (!mutableState.value.busy) {
            mutableState.value = mutableState.value.copy(
                code = value.filter(Char::isDigit).take(6),
                error = null,
            )
        }
    }

    fun passwordChanged(value: String) {
        if (!mutableState.value.busy) {
            mutableState.value = mutableState.value.copy(
                password = value.take(256),
                error = null,
            )
        }
    }

    fun displayNameChanged(value: String) {
        if (!mutableState.value.busy) {
            mutableState.value = mutableState.value.copy(
                displayName = value.take(80),
                error = null,
            )
        }
    }

    fun dismiss() {
        if (!mutableState.value.busy) {
            clearPending()
            mutableState.value = RagentAccountAuthUiState()
        }
    }

    fun consumeSuccess() {
        clearPending()
        mutableState.value = RagentAccountAuthUiState()
    }

    fun requestEmailCode() {
        val input = mutableState.value
        if (!input.open || !input.canSendCode || codeJob?.isActive == true) return
        val purpose = if (input.mode == RagentAuthMode.ResetPassword) "reset_password" else "register"
        mutableState.value = input.copy(sendingCode = true, error = null, infoCodeSent = false)
        codeJob = viewModelScope.launch {
            try {
                val cooldown = sendCode(input.email.trim(), purpose).coerceIn(10, 300)
                mutableState.value = mutableState.value.copy(
                    sendingCode = false,
                    infoCodeSent = true,
                    codeCooldownSeconds = cooldown,
                )
                startCooldown(cooldown)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val mapped = accountAuthError(error)
                val cooldownSeconds = (error as? AccountSessionException)
                    ?.takeIf { mapped == RagentAuthError.CodeCooldown && (it.retryAfterMs ?: 0L) > 0L }
                    ?.retryAfterMs
                    ?.let { ((it + 999L) / 1000L).toInt().coerceIn(1, 300) }
                mutableState.value = mutableState.value.copy(
                    sendingCode = false,
                    error = mapped,
                    codeCooldownSeconds = cooldownSeconds ?: mutableState.value.codeCooldownSeconds,
                )
                if (cooldownSeconds != null) startCooldown(cooldownSeconds)
            }
        }
    }

    fun signInWithSavedPassword(identifier: String, password: String) {
        val current = mutableState.value
        if (!current.open || current.mode != RagentAuthMode.SignIn || current.busy || current.verification != null) return
        val input = current.copy(identifier = identifier, password = password, error = null)
        if (!input.canSubmit) {
            mutableState.value = current.copy(password = "", error = RagentAuthError.Credentials)
            return
        }
        mutableState.value = input
        submit()
    }

    fun submit(onPasswordAccepted: ((String, String) -> Unit)? = null) {
        val input = mutableState.value
        if (!input.open || !input.canSubmit || submitJob?.isActive == true) return
        mutableState.value = input.copy(busy = true, error = null, infoPasswordReset = false)
        submitJob = viewModelScope.launch {
            try {
                when (input.mode) {
                    RagentAuthMode.Passkey -> return@launch
                    RagentAuthMode.SignIn -> {
                        val profile = signIn(input.identifier.trim(), input.password)
                        cooldownJob?.cancel()
                        mutableState.value = RagentAccountAuthUiState(signedInProfile = profile)
                    }
                    RagentAuthMode.Register -> {
                        val profile = register(
                            input.email.trim(),
                            input.code.trim(),
                            input.password,
                            input.displayName.trim(),
                        )
                        cooldownJob?.cancel()
                        mutableState.value = RagentAccountAuthUiState(signedInProfile = profile)
                    }
                    RagentAuthMode.ResetPassword -> {
                        val targetEmail = input.email.trim()
                        resetPassword(targetEmail, input.code.trim(), input.password)
                        cooldownJob?.cancel()
                        mutableState.value = RagentAccountAuthUiState(
                            open = true,
                            mode = RagentAuthMode.SignIn,
                            identifier = targetEmail,
                            infoPasswordReset = true,
                        )
                    }
                }
                val identifier = if (input.mode == RagentAuthMode.SignIn) input.identifier else input.email
                onPasswordAccepted?.invoke(identifier.trim(), input.password)
            } catch (pending: RagentMfaRequired) {
                clearPending()
                // Manual passwords are offered to the system only after the second
                // factor succeeds. Do not retain an Activity or a saved password.
                passwordToOffer = input.password.takeIf { onPasswordAccepted != null }
                val identifier = input.identifier
                mutableState.value = RagentAccountAuthUiState(open = true, identifier = identifier, verification = pending)
                expiryJob = viewModelScope.launch {
                    val expiresAt = java.time.Instant.parse(pending.verification.expiresAt)
                    delay((expiresAt.toEpochMilli() - System.currentTimeMillis()).coerceIn(0L, 600_000L))
                    passwordToOffer = null
                    if (!mutableState.value.busy && mutableState.value.verification === pending) {
                        mutableState.value = RagentAccountAuthUiState(open = true, identifier = identifier,
                            error = RagentAuthError.VerificationExpired)
                    }
                }
            } catch (cancelled: CancellationException) {
                mutableState.value = RagentAccountAuthUiState()
                throw cancelled
            } catch (error: Exception) {
                mutableState.value = mutableState.value.copy(
                    busy = false,
                    password = "",
                    error = accountAuthError(error),
                )
            }
        }
    }

    fun returnToPassword() {
        val current = mutableState.value
        if (current.busy) return
        clearPending()
        mutableState.value = RagentAccountAuthUiState(open = true, identifier = current.identifier)
    }

    fun verify(proof: RagentMfaProof, offerSave: (String, String) -> Unit) {
        val input = mutableState.value
        val pending = input.verification ?: return
        if (proof.id != pending.verification.id) return
        completeLogin {
            val profile = requireNotNull(verifyLogin)(pending, proof)
            passwordToOffer?.let { offerSave(input.identifier.trim(), it) }
            profile
        }
    }

    fun finishPasskeyLogin(login: RagentPasskeyLogin, credential: JsonObject) {
        if (mutableState.value.mode != RagentAuthMode.Passkey) return
        completeLogin { requireNotNull(finishPasskey)(login, credential) }
    }

    private fun completeLogin(operation: suspend () -> GoogleAccountProfile) {
        val input = mutableState.value
        if (!input.open || input.busy || submitJob?.isActive == true) return
        mutableState.value = input.copy(busy = true, error = null)
        submitJob = viewModelScope.launch {
            try {
                val profile = operation()
                clearPending()
                mutableState.value = RagentAccountAuthUiState(signedInProfile = profile)
            } catch (cancelled: CancellationException) {
                clearPending()
                mutableState.value = RagentAccountAuthUiState()
                throw cancelled
            } catch (error: Exception) {
                val reason = accountAuthError(error)
                if (reason == RagentAuthError.VerificationExpired && input.verification != null) {
                    clearPending()
                    mutableState.value = RagentAccountAuthUiState(open = true, identifier = input.identifier, error = reason)
                } else mutableState.value = input.copy(error = reason)
            }
        }
    }

    private fun startCooldown(seconds: Int) {
        cooldownJob?.cancel()
        cooldownJob = viewModelScope.launch {
            var remaining = seconds
            while (remaining > 0) {
                delay(1_000L)
                remaining -= 1
                mutableState.value = mutableState.value.copy(codeCooldownSeconds = remaining)
            }
        }
    }
}

internal fun accountAuthError(error: Exception): RagentAuthError {
    val sessionError = error as? AccountSessionException
    // OkHttpRagentTransport deliberately strips request URLs and exception
    // messages. Match only its fixed diagnostic for a failed host lookup.
    if (sessionError?.statusCode == 0 && sessionError.code == "NETWORK_ERROR" &&
        sessionError.message == "Network request failed (UnknownHostException)") return RagentAuthError.HostNotFound
    return when (sessionError?.code) {
        "ragent_mfa_invalid" -> RagentAuthError.VerificationFailed
        "account_session_already_signed_in", "account_session_superseded",
        "ragent_mfa_expired", "account_session_expired", "owner_auth_transaction_expired",
        "owner_auth_account_session_expired", "owner_auth_account_session_consumed" -> RagentAuthError.VerificationExpired
        "ragent_mfa_rate_limited" -> RagentAuthError.RateLimited
        "ragent_mfa_unavailable" -> RagentAuthError.Unavailable
        "ragent_passkey_invalid", "ragent_passkey_unavailable" -> RagentAuthError.PasskeyUnavailable
        "owner_auth_account_device_mismatch", "owner_auth_account_device_namespace_mismatch" -> RagentAuthError.DeviceMismatch
        "owner_auth_binding_revoked" -> RagentAuthError.BindingRevoked
        "owner_auth_binding_expired", "owner_auth_binding_mismatch" -> RagentAuthError.BindingExpired
        "account_session_response_invalid" -> RagentAuthError.Failed
        "demo_existing_connections" -> RagentAuthError.ExistingConnections
        "ragent_auth_email_taken" -> RagentAuthError.EmailTaken
        "ragent_auth_email_invalid" -> RagentAuthError.InvalidEmail
        "ragent_auth_password_invalid" -> RagentAuthError.InvalidPassword
        "ragent_auth_code_invalid" -> RagentAuthError.InvalidCode
        "ragent_auth_code_expired" -> RagentAuthError.ExpiredCode
        "ragent_auth_code_cooldown" -> RagentAuthError.CodeCooldown
        "ragent_auth_code_locked", "ragent_auth_account_locked" -> RagentAuthError.AccountLocked
        "ragent_auth_email_unavailable", "ragent_auth_email_delivery_failed" -> RagentAuthError.EmailUnavailable
        "ragent_auth_registration_unavailable", "ragent_auth_unavailable" -> RagentAuthError.Unavailable
        else -> when (sessionError?.statusCode) {
            400, 401 -> RagentAuthError.Credentials
            403, 404, 501 -> RagentAuthError.Unavailable
            429 -> RagentAuthError.RateLimited
            0, 408, 502, 503, 504 -> RagentAuthError.Network
            else -> RagentAuthError.Failed
        }
    }
}
