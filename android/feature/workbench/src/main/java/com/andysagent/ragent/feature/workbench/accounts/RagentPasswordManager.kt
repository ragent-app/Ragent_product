package com.andysagent.ragent.feature.workbench.accounts

import android.app.Activity
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.AutofillNode
import androidx.compose.ui.autofill.AutofillType
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalAutofill
import androidx.compose.ui.platform.LocalAutofillTree
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.credentials.CreatePasswordRequest
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPasswordOption
import androidx.credentials.PasswordCredential
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import com.andysagent.ragent.core.designsystem.*
import com.andysagent.ragent.feature.workbench.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

// Compose 1.7 exposes virtual fields through AutofillTree, including in a Dialog window.
@OptIn(ExperimentalComposeUiApi::class)
internal fun Modifier.accountAutofill(
    vararg types: AutofillType,
    onFill: (String) -> Unit,
): Modifier = composed {
    val service = LocalAutofill.current
    val tree = LocalAutofillTree.current
    val fill by rememberUpdatedState(onFill)
    val hints = types.toList()
    val node = remember(hints) { AutofillNode(autofillTypes = hints, onFill = { fill(it) }) }
    DisposableEffect(tree, node) {
        tree += node
        onDispose { tree.children.remove(node.id) }
    }
    onGloballyPositioned { node.boundingBox = it.boundsInWindow() }
        .onFocusChanged { focus ->
            if (focus.isFocused && node.boundingBox != null) service?.requestAutofillForNode(node)
            else service?.cancelAutofillForNode(node)
        }
}

@Composable
internal fun SavedPasswordButton(
    activity: Activity,
    enabled: Boolean,
    onSelected: (String, String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var choosing by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<Int?>(null) }
    AgentoButton(
        text = stringResource(R.string.ragent_auth_use_saved_password),
        secondary = true,
        actionWidth = AgentoActionWidth.Primary,
        secondaryContainerColor = LocalRagentColors.current.setupFill,
        leadingIcon = { AgentoWebIcon(AgentoWebGlyph.Key, null, Modifier.size(19.dp)) },
        enabled = enabled && !choosing,
        onClick = {
            choosing = true
            message = null
            scope.launch {
                val credential = try {
                    CredentialManager.create(activity).getCredential(
                        context = activity,
                        request = GetCredentialRequest(listOf(GetPasswordOption())),
                    ).credential as? PasswordCredential
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: GetCredentialCancellationException) {
                    return@launch
                } catch (_: NoCredentialException) {
                    message = R.string.ragent_auth_no_saved_password
                    return@launch
                } catch (_: GetCredentialException) {
                    null
                } catch (_: RuntimeException) {
                    null
                } finally {
                    choosing = false
                }
                if (credential != null) onSelected(credential.id, credential.password)
                else message = R.string.ragent_auth_password_manager_unavailable
            }
        },
    )
    message?.let { Text(stringResource(it)) }
}

/** Only offer verified credentials. Dismissing a system prompt cannot undo account success. */
fun ComponentActivity.offerRagentPasswordSave(identifier: String, password: String) {
    if (isFinishing || !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
    lifecycleScope.launch {
        try {
            CredentialManager.create(this@offerRagentPasswordSave).createCredential(
                context = this@offerRagentPasswordSave,
                request = CreatePasswordRequest(id = identifier, password = password),
            )
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: CreateCredentialException) {
            // The user declined or the provider does not support saving passwords.
        } catch (_: RuntimeException) {
            // Some devices have no credential provider installed.
        }
    }
}
