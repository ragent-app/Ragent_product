package com.andysagent.ragent.feature.workbench

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.font.FontWeight
import com.andysagent.ragent.core.model.RuntimeConnectionState
import com.andysagent.ragent.core.designsystem.*

@Composable
internal fun ProviderToolbar(
    state: WebParityUiState,
    onEvent: (WebParityEvent) -> Unit,
    targetConnectionStates: Map<String, RuntimeConnectionState>,
    addEnabled: Boolean,
    onAdd: (() -> Unit)?,
) {
    val showAdd = onAdd != null && !LocalRestrictedDemoEnvironment.current
    if (!state.providerCrossInstance && !showAdd) return
    val colors = LocalRagentColors.current
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = MobileList.gutter, vertical = 4.dp)) {
        val maxAction = if (state.providerCrossInstance) maxWidth * .5f else maxWidth
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically) {
            if (state.providerCrossInstance) {
                ProviderInstanceSelector(state, onEvent, Modifier.weight(1f), targetConnectionStates)
            }
            if (showAdd && onAdd != null) {
                val label = stringResource(R.string.sp_add_provider)
                val style = MaterialTheme.typography.labelLarge.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium)
                val labelWidth = rememberTextMeasurer().measure(label, style, maxLines = 1).size.width
                val compact = with(LocalDensity.current) { labelWidth.toDp() } + 40.dp > maxAction
                val tint = if (addEnabled) colors.accentPrimary else colors.disabledContent
                Row(Modifier.widthIn(max = maxAction).heightIn(min = 48.dp)
                    .agentoPressScale(onClick = onAdd.takeIf { addEnabled })
                    .semantics(mergeDescendants = true) {
                        role = Role.Button
                        if (!addEnabled) disabled()
                        if (compact) contentDescription = label
                    }
                    .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    AgentoWebIcon(AgentoWebGlyph.Plus, null, Modifier.size(20.dp), tint = tint)
                    Text(if (compact) stringResource(R.string.sp_add) else label, style = style,
                        color = tint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
internal fun ProviderAddTargetPicker(
    state: WebParityUiState,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    ConnectionSheet(stringResource(R.string.settings_choose_computer), onDismiss) {
        ConnectionRows {
            state.providerInstances.forEachIndexed { index, target ->
                val enabled = target.available && !target.loading && !state.actionInProgress &&
                    state.providerOAuthJob?.terminal != false
                AgentoSetupRow(
                    label = target.instance.label, icon = AgentoWebGlyph.Monitor,
                    detail = when {
                        target.loading -> stringResource(R.string.pi_loading)
                        !target.available -> stringResource(R.string.pi_config_unconfirmed)
                        else -> null
                    },
                    enabled = enabled, divider = index < state.providerInstances.lastIndex,
                    modifier = Modifier.testTag("provider-add-target-${target.instance.id}"),
                    onClick = { onPick(target.instance.id) },
                )
            }
        }
    }
}

@Composable
private fun ProviderInstanceSelector(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit,
    modifier: Modifier,
    targetConnectionStates: Map<String, RuntimeConnectionState> = emptyMap()) {
    var expanded by remember { mutableStateOf(false) }
    val selected = state.providerInstances.firstOrNull { it.instance.id == state.providerTargetId }
    val canSwitch = !state.actionInProgress && state.providerOAuthJob?.terminal != false
    val colors = LocalRagentColors.current
    Box(modifier) {
        Row(Modifier.heightIn(min = 48.dp).clip(AgentoShapes.Pill)
            .background(colors.quietSurface)
            .clickable(enabled = canSwitch, role = Role.Button) { expanded = true }
            .testTag("provider-instance-selector").padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AgentoWebIcon(AgentoWebGlyph.Monitor, null, Modifier.size(16.dp), tint = colors.secondaryContent)
            Text(selected?.instance?.label ?: stringResource(R.string.pi_all), Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.labelLarge.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
            AgentoWebIcon(AgentoWebGlyph.ChevronDown, null, Modifier.size(16.dp), tint = colors.secondaryContent)
        }
        AgentoDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }, opaqueFallback = true) {
            DropdownMenuItem(text = { Text(stringResource(R.string.pi_all)) },
                onClick = { expanded = false; onEvent(WebParityEvent.SelectProviderInstance(null)) },
                modifier = Modifier.testTag("provider-instance-all"))
            state.providerInstances.forEach { target ->
                DropdownMenuItem(text = { Column {
                    Text(target.instance.label)
                    Text(stringResource(when { target.loading -> R.string.pi_loading
                        target.available -> R.string.pi_config_read
                        targetConnectionStates[target.instance.id] == RuntimeConnectionState.Connected -> R.string.pi_transport_connected
                        else -> R.string.pi_config_unconfirmed }),
                        style = MaterialTheme.typography.bodySmall)
                } }, onClick = { expanded = false; onEvent(WebParityEvent.SelectProviderInstance(target.instance.id)) },
                    modifier = Modifier.testTag("provider-instance-${target.instance.id}"))
            }
        }
    }
}

@Composable
internal fun ProviderInstanceFailureText(failure: ProviderInstanceFailure?, modifier: Modifier = Modifier) {
    if (failure == null) return
    val message = when (failure.kind) {
        ProviderInstanceFailureKind.Unauthorized -> stringResource(R.string.pi_error_unauthorized)
        ProviderInstanceFailureKind.Forbidden -> stringResource(R.string.pi_error_forbidden)
        ProviderInstanceFailureKind.NotFound -> stringResource(R.string.pi_error_not_found)
        ProviderInstanceFailureKind.Server -> stringResource(R.string.pi_error_server, failure.httpStatusCode ?: 500)
        ProviderInstanceFailureKind.Http -> stringResource(R.string.pi_error_http, failure.httpStatusCode ?: 0)
        ProviderInstanceFailureKind.Network -> stringResource(R.string.pi_error_network)
        ProviderInstanceFailureKind.Unknown -> stringResource(R.string.pi_error_unknown)
    }
    Text(message, modifier = modifier, style = MaterialTheme.typography.bodyMedium,
        color = LocalRagentColors.current.secondaryContent)
}

@Composable
internal fun AccountProvidersOverview(state: WebParityUiState, onEvent: (WebParityEvent) -> Unit) {
    val restricted = LocalRestrictedDemoEnvironment.current
    val groups = remember(state.providerInstances, restricted) { accountProviderGroups(state.providerInstances, restricted) }
    val colors = LocalRagentColors.current
    val gutter = MobileList.gutter
    LazyColumn(contentPadding = PaddingValues(start = gutter, end = gutter, top = 12.dp, bottom = 80.dp),
        modifier = Modifier.fillMaxSize().mobileListEdges().testTag("provider-account-overview")) {
        if (state.providerInstances.isEmpty() && !state.refreshing) item { Text(stringResource(R.string.pi_no_instances)) }
        val unconfirmed = state.providerInstances.filter { !it.available || it.loading }
        if (unconfirmed.isNotEmpty()) item {
            Text(stringResource(R.string.pi_unconfirmed, unconfirmed.joinToString("、") { it.instance.label }),
                Modifier.padding(top = 8.dp, bottom = 4.dp), style = MaterialTheme.typography.bodySmall,
                color = colors.secondaryContent)
        }
        if (groups.isEmpty() && !state.refreshing && state.providerInstances.any { it.available }) item {
            Text(stringResource(R.string.pi_empty), Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                style = MaterialTheme.typography.bodyMedium, color = colors.secondaryContent)
            if (!restricted) {
                val connected = state.providerInstances.filter { it.available && !it.loading }
                Column(Modifier.fillMaxWidth().clip(AgentoShapes.AssistantBubble).background(colors.quietSurface)) {
                    connected.forEachIndexed { index, target ->
                        AgentoSettingRow(icon = AgentoWebGlyph.Monitor, title = target.instance.label,
                            showDivider = index < connected.lastIndex,
                            enabled = !state.actionInProgress && state.providerOAuthJob?.terminal != false,
                            onClick = { onEvent(WebParityEvent.SelectProviderInstance(target.instance.id)) })
                    }
                }
            }
        }
        listOf(false, true).forEach { local ->
          val section = groups.filter { it.provider.machineLocal == local }
          if (section.isNotEmpty()) item(key = "section-$local") {
              MobileList.Label(stringResource(if (local) R.string.pi_local else R.string.pi_shared),
                  Modifier.padding(top = if (local || unconfirmed.isNotEmpty()) 12.dp else 0.dp))
          }
          items(section, key = { it.key }) { group ->
            SettingsGroup(Modifier.padding(bottom = 12.dp).testTag("provider-group-${group.key}")) {
                if (local) {
                    ProviderInstanceEntry(group.copies.first(), onEvent, group.provider.name)
                } else {
                    Row(Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        AgentoWebIcon(runtimeMark(group.provider.agentType), null, Modifier.size(24.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(group.provider.name, style = MaterialTheme.typography.titleMedium)
                            if (group.copies.size > 1) Text(stringResource(
                                when {
                                    group.copies.any { copy -> state.providerInstances.any { it.instance.id == copy.instance.id && it.loading } } -> R.string.pi_compare_pending
                                    group.configurationMatches -> R.string.pi_matching
                                    group.configurationDiffers -> R.string.pi_different
                                    else -> R.string.pi_compare_pending
                                }, group.copies.size), style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp),
                                color = if (group.configurationDiffers) colors.waiting else colors.secondaryContent)
                        }
                    }
                    group.copies.forEach { copy ->
                        AgentoDivider(Modifier.padding(start = 16.dp + 24.dp + 12.dp))
                        ProviderInstanceEntry(copy, onEvent)
                    }
                    if (!group.provider.machineLocal && group.provider.syncId.isBlank()) {
                        Text(stringResource(R.string.pi_legacy), Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                            style = MaterialTheme.typography.bodySmall,
                            color = LocalRagentColors.current.secondaryContent)
                    }
                    if (!group.provider.machineLocal && group.provider.syncId.isNotBlank()) {
                        val absent = state.providerInstances.filter { target -> target.available && !target.loading &&
                            target.snapshot.providers.all { it.machineLocal || it.syncId.isNotBlank() } &&
                            group.copies.none { it.instance.id == target.instance.id } }
                        if (absent.isNotEmpty()) Text(stringResource(R.string.pi_not_observed, absent.joinToString("、") { it.instance.label }),
                            Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
                            style = MaterialTheme.typography.bodySmall, color = colors.secondaryContent)
                    }
                }
            }
          }
        }
    }
}

@Composable
private fun ProviderInstanceEntry(copy: ProviderInstanceCopy, onEvent: (WebParityEvent) -> Unit, title: String? = null) {
    val colors = LocalRagentColors.current
    val credentialState = stringResource(if (copy.provider.ready) R.string.pi_credentials_saved else R.string.sp_credentials_missing)
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
        .clickable(role = Role.Button) { onEvent(WebParityEvent.SelectProviderInstance(copy.instance.id)) }
        .semantics { stateDescription = credentialState }
        .testTag("provider-manage-${copy.instance.id}-${copy.provider.id}").padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) {
            if (title != null) AgentoWebIcon(runtimeMark(copy.provider.agentType), null, Modifier.size(24.dp))
            else AgentoWebIcon(AgentoWebGlyph.Monitor, null, Modifier.size(16.dp), tint = colors.secondaryContent)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title ?: copy.instance.label, style = MaterialTheme.typography.bodyMedium.copy(
                fontSize = if (title != null) 16.sp else 15.sp, fontWeight = if (title != null) FontWeight.Medium else FontWeight.Normal))
            if (title != null) Text(copy.instance.label, style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp), color = colors.secondaryContent)
            if (!copy.provider.ready) Text(credentialState, style = MaterialTheme.typography.labelSmall, color = colors.error)
        }
        AgentoWebIcon(AgentoWebGlyph.ChevronRight, null, Modifier.size(16.dp), tint = colors.tertiaryContent)
    }
}
