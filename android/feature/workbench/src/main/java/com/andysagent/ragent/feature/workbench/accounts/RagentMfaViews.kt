package com.andysagent.ragent.feature.workbench.accounts

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.BitmapFactory
import android.os.Build
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.andysagent.ragent.core.auth.*
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.feature.workbench.ManagementAction
import com.andysagent.ragent.feature.workbench.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.time.Instant

internal fun authMethodGlyph(method: String): AgentoWebGlyph = when (method) {
    "passkey" -> AgentoWebGlyph.Key
    "email" -> AgentoWebGlyph.Mail
    "totp" -> AgentoWebGlyph.ShieldSolid
    else -> AgentoWebGlyph.Key
}

private enum class Method(val wire: String, val title: Int) {
    Passkey("passkey", R.string.mfa_passkey),
    Email("email", R.string.mfa_email),
    Totp("totp", R.string.mfa_totp);

    val glyph get() = authMethodGlyph(wire)
    val supportedHere get() = this != Passkey || Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
}

@Composable
internal fun MfaSettingsEntry(accountId: String, client: RagentMfaClient) {
    val colors = LocalRagentColors.current
    var open by remember(accountId) { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { open = true }
        .heightIn(min = 58.dp).padding(horizontal = 20.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        AgentoWebIcon(AgentoWebGlyph.ShieldSolid, null, Modifier.size(21.dp), tint = colors.primaryContent)
        Text(stringResource(R.string.mfa_title), Modifier.weight(1f), color = colors.primaryContent,
            style = MaterialTheme.typography.titleMedium)
        AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(17.dp), tint = colors.secondaryContent)
    }
    if (open) key(accountId) { ManageFactors(accountId, client) { open = false } }
}

@Composable
private fun ManageFactors(accountId: String, client: RagentMfaClient, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    val locale = LocalConfiguration.current.locales[0].toLanguageTag()
    var list by remember { mutableStateOf<RagentMfaResponse?>(null) }
    var selected by remember { mutableStateOf<Method?>(null) }
    var pending by remember { mutableStateOf<RagentMfaResponse?>(null) }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<RagentAuthError?>(null) }
    fun reset() {
        selected = null
        pending = null
        password = ""
        error = null
    }
    fun request(change: RagentMfaChange? = null) {
        if (busy) return
        busy = true
        error = null
        password = ""
        scope.launch {
            try {
                val response = client.accountMfa(accountId, change, locale)
                when {
                    response.status == "verification_required" && response.verification != null -> pending = response
                    response.status == "setup_required" && response.setup != null -> pending = response
                    response.available -> {
                        list = response
                        reset()
                    }
                    else -> error = RagentAuthError.Unavailable
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = accountAuthError(failure)
            } finally { busy = false }
        }
    }
    LaunchedEffect(accountId) { request() }
    val method = selected
    val state = list
    val step = pending
    if (method == null || state == null) {
        AgentoCredentialForm(
            title = stringResource(R.string.mfa_title), subtitle = stringResource(R.string.mfa_explain),
            icon = AgentoWebGlyph.RagentBrand, closeLabel = stringResource(R.string.ct_back), onClose = close,
            submitLabel = stringResource(if (state == null) R.string.project_retry else R.string.temporary_pairing_done),
            onSubmit = { if (state == null) request() else close() }, canSubmit = !busy, busy = busy,
            footer = { VerificationNotice(busy, error) },
        ) {
            if (state != null) AgentoCredentialGroup {
                Method.entries.filter { (it.supportedHere && it.wire in state.supported) || it.wire in state.methods }
                    .forEachIndexed { index, candidate ->
                        if (index > 0) AgentoCredentialDivider()
                        MethodRow(candidate, null, !busy, stringResource(if (candidate.wire in state.methods)
                            R.string.mfa_active else R.string.mfa_inactive)) { selected = candidate }
                    }
            }
        }
        return
    }
    val active = method.wire in state.methods
    val action = if (active) "disable" else "enable"
    if (step != null) {
        // The app may override LocalContext with a language-only Context. A
        // Credential Manager prompt must use the window's Activity instead.
        val context = LocalView.current.context
        val activity = remember(context) {
            generateSequence(context) { (it as? ContextWrapper)?.baseContext }.filterIsInstance<Activity>().firstOrNull()
        }
        VerificationForm(activity ?: context, client, step.verification, step.setup, busy, error, confirm = { proof ->
            request(if (step.setup != null) RagentMfaChange.confirm(proof)
                else RagentMfaChange.verify(action, method.wire, proof))
        }, back = { reset() })
        return
    }
    AgentoCredentialForm(
        title = stringResource(method.title),
        subtitle = stringResource(if (active) R.string.mfa_disable_password else R.string.mfa_enable_password),
        icon = AgentoWebGlyph.RagentBrand, closeLabel = stringResource(R.string.ct_back), onClose = { reset() },
        submitLabel = stringResource(if (active) R.string.mfa_disable else R.string.mfa_enable),
        onSubmit = { request(RagentMfaChange.start(action, method.wire, password)) },
        canSubmit = password.length in 10..256, busy = busy, footer = { VerificationNotice(busy, error) },
    ) {
        AgentoCredentialGroup {
            AgentoCredentialField(password, { password = it.take(256); error = null },
                stringResource(R.string.ragent_login_password), enabled = !busy, stacked = true, secret = true)
        }
    }
}

private suspend fun passkey(context: Context, options: JsonObject, create: Boolean = false): JsonObject? {
    try {
        val manager = CredentialManager.create(context)
        val result = if (create) {
            val request = CreatePublicKeyCredentialRequest(requestJson = options.toString())
            val response = manager.createCredential(context, request) as CreatePublicKeyCredentialResponse
            response.registrationResponseJson
        } else {
            val request = GetCredentialRequest(listOf(GetPublicKeyCredentialOption(options.toString())))
            val response = manager.getCredential(context, request).credential as PublicKeyCredential
            response.authenticationResponseJson
        }
        return Json.parseToJsonElement(result).jsonObject
    } catch (_: GetCredentialCancellationException) {
        return null
    } catch (_: CreateCredentialCancellationException) {
        return null
    }
}

@Composable
internal fun PasskeySignIn(
    activity: Activity, state: RagentAccountAuthUiState,
    begin: suspend () -> RagentPasskeyLogin,
    finish: (RagentPasskeyLogin, JsonObject) -> Unit,
    usePassword: () -> Unit,
    dismiss: () -> Unit,
) {
    var attempt by remember { mutableIntStateOf(0) }
    var requesting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<RagentAuthError?>(null) }
    LaunchedEffect(attempt) {
        if (state.busy || (state.error != null && attempt == 0)) return@LaunchedEffect
        requesting = true
        error = null
        try {
            val login = begin()
            val credential = passkey(activity, login.options.publicKey)
            if (credential == null) dismiss() else finish(login, credential)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = if (failure is AccountSessionException) accountAuthError(failure)
                else RagentAuthError.PasskeyUnavailable
        } finally { requesting = false }
    }
    val busy = requesting || state.busy
    AgentoCredentialForm(
        title = stringResource(R.string.mfa_login), subtitle = stringResource(R.string.mfa_system_prompt),
        icon = AgentoWebGlyph.RagentBrand, onClose = dismiss, closeLabel = stringResource(R.string.ct_back),
        submitLabel = stringResource(R.string.project_retry), onSubmit = { attempt++ },
        canSubmit = !busy, busy = busy, afterSubmit = {
            ManagementAction(stringResource(R.string.first_login_ragent), usePassword, enabled = !busy, emphasized = true)
        },
    ) { VerificationNotice(busy, error ?: state.error) }
}

@Composable
private fun VerificationNotice(busy: Boolean, error: RagentAuthError?) {
    if (busy) AgentoProgress(modifier = Modifier.size(24.dp))
    else if (error != null) Text(stringResource(error.messageId()), textAlign = TextAlign.Center,
        color = MaterialTheme.colorScheme.error)
}

@Composable
private fun MethodRow(method: Method, selected: Boolean?, enabled: Boolean, detail: String? = null, onClick: () -> Unit) {
    val colors = LocalRagentColors.current
    val action = if (selected == null) Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        else Modifier.selectable(selected, enabled = enabled, role = Role.RadioButton, onClick = onClick)
    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 62.dp).padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        AgentoWebIcon(method.glyph, null, Modifier.size(22.dp), tint = colors.primaryContent)
        Column(Modifier.weight(1f)) {
            Text(stringResource(method.title), style = MaterialTheme.typography.titleMedium, color = colors.primaryContent)
            if (method == Method.Passkey) Text(stringResource(R.string.decision_recommended),
                style = MaterialTheme.typography.bodySmall, color = colors.accentPrimary)
        }
        if (detail != null) Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.secondaryContent)
        if (selected == true) AgentoWebIcon(AgentoWebGlyph.Check, null, Modifier.size(20.dp), tint = colors.accentPrimary)
        if (selected == null) AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(16.dp), tint = colors.secondaryContent)
    }
}

@Composable
private fun AuthenticatorSetup(setup: RagentMfaSetup) {
    val bitmap = remember(setup.id) {
        val data = setup.qrDataUrl?.takeIf { it.startsWith("data:image/png;base64,") && it.length < 512_000 }
        if (data == null) null else runCatching {
            val bytes = Base64.decode(data.substringAfter(','), Base64.DEFAULT)
            val dims = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, dims)
            if (dims.outWidth in 1..1024 && dims.outHeight in 1..1024)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap() else null
        }.getOrNull()
    }
    if (bitmap != null) Image(bitmap, stringResource(R.string.mfa_totp), Modifier.size(164.dp))
    setup.secret?.let { secret ->
        SelectionContainer {
            Text(secret, Modifier.padding(12.dp), textAlign = TextAlign.Center, fontFamily = FontFamily.Monospace,
                color = LocalRagentColors.current.primaryContent)
        }
    }
}

@Composable
internal fun VerificationForm(
    context: Context,
    client: RagentMfaClient,
    verification: RagentMfaVerification?,
    setup: RagentMfaSetup?,
    busy: Boolean,
    error: RagentAuthError?,
    confirm: (RagentMfaProof) -> Unit,
    back: () -> Unit,
) {
    val id = setup?.id ?: requireNotNull(verification).id
    key(id) {
        val methods = Method.entries.filter {
            it.supportedHere && if (setup != null) it.wire == setup.method else it.wire in requireNotNull(verification).methods
        }
        var selected by remember { mutableStateOf(methods.firstOrNull()) }
        var waiting by remember { mutableStateOf(false) }
        var notice by remember { mutableStateOf<RagentAuthError?>(null) }
        var edited by remember(busy, error) { mutableStateOf(false) }
        var sent by remember { mutableStateOf(setup?.method == "email") }
        var cooldown by remember { mutableIntStateOf(if (sent) setup?.cooldownSeconds ?: 60 else 0) }
        var code by remember(selected) { mutableStateOf("") }
        var expired by remember { mutableStateOf(false) }
        LaunchedEffect(id) {
            val end = runCatching { Instant.parse(setup?.expiresAt ?: verification?.expiresAt).toEpochMilli() }.getOrNull()
            if (end != null) {
                delay((end - System.currentTimeMillis()).coerceAtLeast(0))
                expired = true
                code = ""
            }
        }
        LaunchedEffect(cooldown) {
            if (cooldown > 0) { delay(1000L); cooldown-- }
        }
        val locale = LocalConfiguration.current.locales[0].toLanguageTag()
        val scope = rememberCoroutineScope()
        val locked = busy || waiting
        val invalid = expired || error == RagentAuthError.VerificationExpired || notice == RagentAuthError.VerificationExpired
        val method = selected
        val send = {
            if (!locked && cooldown <= 0) {
                waiting = true
                notice = null
                scope.launch {
                    try {
                        cooldown = client.sendMfaCode(id, locale).coerceIn(1, 300)
                        sent = true
                        code = ""
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        notice = accountAuthError(failure)
                    } finally { waiting = false }
                }
            }
            Unit
        }
        val sendFirst = method == Method.Email && !sent
        val passkeyMethod = method == Method.Passkey
        val subtitle = when {
            setup == null -> R.string.mfa_choose
            passkeyMethod -> R.string.mfa_system_prompt
            method == Method.Totp -> R.string.mfa_totp_setup
            else -> R.string.ragent_auth_code_sent
        }
        val submit = when {
            method == null || invalid -> R.string.ct_back
            sendFirst -> R.string.ragent_auth_send_code
            passkeyMethod && setup != null -> R.string.mfa_create
            passkeyMethod -> R.string.mfa_use
            else -> R.string.mfa_verify
        }
        AgentoCredentialForm(
            title = stringResource(if (setup == null) R.string.mfa_title else method?.title ?: R.string.mfa_title),
            subtitle = stringResource(subtitle), icon = AgentoWebGlyph.RagentBrand,
            closeLabel = stringResource(R.string.ct_back), onClose = back, busy = locked,
            submitLabel = stringResource(submit),
            canSubmit = method == null || invalid || sendFirst || passkeyMethod || code.length == 6,
            onSubmit = {
                when {
                    method == null || invalid -> back()
                    sendFirst -> send()
                    passkeyMethod -> {
                        waiting = true
                        notice = null
                        scope.launch {
                            try {
                                val options = requireNotNull(setup?.publicKey ?: verification?.publicKey)
                                val credential = passkey(context, options, create = setup != null)
                                if (credential != null) confirm(RagentMfaProof(id, "passkey", credential = credential))
                            } catch (cancelled: CancellationException) {
                                throw cancelled
                            } catch (_: Exception) {
                                notice = RagentAuthError.PasskeyUnavailable
                            } finally { waiting = false }
                        }
                    }
                    else -> {
                        confirm(RagentMfaProof(id, method.wire, code = code))
                        code = ""
                    }
                }
            },
            footer = {
                VerificationNotice(locked, when {
                    invalid -> RagentAuthError.VerificationExpired
                    method == null -> RagentAuthError.Unavailable
                    else -> notice ?: error.takeUnless { edited }
                })
            },
            afterSubmit = {
                if (!invalid && method == Method.Email && sent) {
                    ManagementAction(if (cooldown > 0) "${cooldown}s" else stringResource(R.string.ragent_auth_send_code),
                        send, enabled = !locked && cooldown == 0, emphasized = true)
                }
            },
        ) {
            if (verification != null && methods.isNotEmpty()) {
                AgentoCredentialGroup(Modifier.selectableGroup()) {
                    methods.forEachIndexed { index, candidate ->
                        if (index > 0) AgentoCredentialDivider()
                        MethodRow(candidate, candidate == selected, !locked && !invalid) {
                            notice = null
                            edited = true
                            selected = candidate
                        }
                    }
                }
            }
            if (!invalid && method != null && !passkeyMethod && !sendFirst) {
                if (setup != null && method == Method.Totp) AuthenticatorSetup(setup)
                if (setup == null && method == Method.Email) {
                    Text(stringResource(R.string.ragent_auth_code_sent), Modifier.padding(top = 14.dp),
                        style = MaterialTheme.typography.bodyMedium, color = LocalRagentColors.current.secondaryContent)
                }
                AgentoCredentialGroup(Modifier.padding(top = 14.dp)) {
                    AgentoCredentialField(code, { value ->
                        code = value.filter { it in '0'..'9' }.take(6)
                        edited = true
                        notice = null
                    },
                        stringResource(R.string.ragent_auth_code), enabled = !locked, keyboard = KeyboardType.Number,
                        placeholder = "000000", stacked = true)
                }
            }
        }
    }
}
