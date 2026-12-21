import {
  approvalRequestEvent,
  approvalResponseEvent,
  messageEvent,
  reasoningEvent,
  statusEvent,
  toolResultEvent,
  toolUseEvent,
  textDeltaEvent,
  usageEvent,
} from '../normalizer.mjs';
import { explanationForApproval } from '../risk-explanation.mjs';
import { readRememberableMcpApprovalTarget } from '../mcp-trust-policy.mjs';
import { acpInputDescription, acpTitleDescription } from '../provider-activity-description.mjs';
import {
  normalizeProviderToolLifecycle,
  readProviderToolCallId,
  serializeProviderToolValue,
} from '../provider-tool-normalization.mjs';

export function acpRequest(id, method, params = {}) {
  return `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`;
}

export function buildAcpStartInput({
  clientName = 'Ragent',
  clientVersion = '1.0',
  protocolVersion = 1,
  clientCapabilities = {},
} = {}) {
  const capabilities = clientCapabilities && typeof clientCapabilities === 'object' && !Array.isArray(clientCapabilities)
    ? clientCapabilities
    : {};
  return acpRequest('ragent-initialize', 'initialize', {
    protocolVersion,
    clientInfo: { name: clientName, version: clientVersion },
    clientCapabilities: capabilities,
  });
}

export function buildAcpSessionInput({
  cwd,
  mcpServers = [],
  resumeSessionId = '',
  additionalDirectories = [],
  allowedTools = null,
} = {}) {
  const noToolsAllowed = Array.isArray(allowedTools) && allowedTools.length === 0;
  const servers = !noToolsAllowed && Array.isArray(mcpServers)
    ? mcpServers.filter((server) => server && typeof server === 'object' && (server.command || server.url))
    : [];
  const extraDirs = Array.isArray(additionalDirectories)
    ? [...new Set(additionalDirectories.map((dir) => text(dir)).filter(Boolean))]
    : [];
  const normalizedResumeId = text(resumeSessionId);
  const commonParams = {
    cwd: cwd || '',
    mcpServers: servers,
    ...(extraDirs.length > 0 ? { additionalDirectories: extraDirs } : {}),
  };
  return normalizedResumeId
    ? acpRequest('ragent-session-load', 'session/load', {
      sessionId: normalizedResumeId,
      ...commonParams,
    })
    : acpRequest('ragent-session-new', 'session/new', commonParams);
}

export function isAcpInitializeAccepted(payload) {
  return payload?.jsonrpc === '2.0' && payload.id === 'ragent-initialize'
    && !payload.error && payload.result?.protocolVersion === 1;
}

export function buildAcpPromptInput(sessionId, prompt, requestId = 'ragent-prompt') {
  return acpRequest(requestId, 'session/prompt', {
    sessionId, prompt: [{ type: 'text', text: typeof prompt === 'string' ? prompt : '' }],
  });
}

export function buildAcpModeSwitchInput(sessionId, modeId, availableModes, requestId = 'ragent-set-mode') {
  if (!text(sessionId) || !text(modeId) || !Array.isArray(availableModes)
      || !availableModes.some((mode) => mode?.id === modeId || mode?.value === modeId)) return null;
  return acpRequest(requestId, 'session/set_mode', { sessionId, modeId });
}

export function acpAvailableModesFromResponse(payload) {
  const modes = payload?.result?.modes?.availableModes;
  if (Array.isArray(modes)) return modes;
  const modeOption = acpConfigOptionsFromResponse(payload).find((option) => option?.id === 'mode') || null;
  return Array.isArray(modeOption?.options) ? modeOption.options : [];
}

export function isAcpModeSwitchAccepted(payload, requestId = 'ragent-set-mode') {
  return isAcpObjectResponseAccepted(payload, requestId);
}

export function acpConfigOptionsFromResponse(payload) {
  return Array.isArray(payload?.result?.configOptions) ? payload.result.configOptions : [];
}

export function acpConfigOptionValue(payload, configId) {
  const target = text(configId);
  if (!target) return '';
  const match = acpConfigOptionsFromResponse(payload).find((option) => option?.id === target);
  return text(match?.currentValue);
}

export function acpAvailableModelsFromResponse(payload) {
  const models = payload?.result?.models?.availableModels;
  if (Array.isArray(models)) return models;
  const modelOption = acpConfigOptionsFromResponse(payload).find((option) => option?.id === 'model') || null;
  return Array.isArray(modelOption?.options) ? modelOption.options : [];
}

export function buildAcpSetConfigOptionInput(sessionId, configId, value, requestId = 'ragent-set-config-option') {
  const normalizedSessionId = text(sessionId);
  const normalizedConfigId = text(configId);
  const normalizedValue = typeof value === 'string' ? value.trim() : '';
  if (!normalizedSessionId || !normalizedConfigId || !normalizedValue) return null;
  return acpRequest(requestId, 'session/set_config_option', {
    sessionId: normalizedSessionId,
    configId: normalizedConfigId,
    value: normalizedValue,
  });
}

export function isAcpConfigOptionAccepted(payload, requestId = 'ragent-set-config-option') {
  return isAcpObjectResponseAccepted(payload, requestId);
}

export function buildAcpCancelNotification(sessionId) {
  const normalizedSessionId = text(sessionId);
  if (!normalizedSessionId) return null;
  return `${JSON.stringify({
    jsonrpc: '2.0',
    method: 'session/cancel',
    params: { sessionId: normalizedSessionId },
  })}\n`;
}

export function buildAcpCloseSessionInput(sessionId, requestId = 'ragent-session-close') {
  const normalizedSessionId = text(sessionId);
  if (!normalizedSessionId) return null;
  return acpRequest(requestId, 'session/close', { sessionId: normalizedSessionId });
}

export function isAcpSessionClosed(payload, requestId = 'ragent-session-close') {
  return isAcpObjectResponseAccepted(payload, requestId);
}

function isAcpObjectResponseAccepted(payload, requestId) {
  return payload?.jsonrpc === '2.0' && payload.id === requestId
    && !payload.error && payload.result !== null
    && typeof payload.result === 'object' && !Array.isArray(payload.result);
}

function isValidAcpRequestId(id) {
  return (typeof id === 'string' && id.length > 0 && id.length <= 256)
    || (typeof id === 'number' && Number.isSafeInteger(id));
}

export function parseAcpPermissionRequest(request, expectedSessionId = '') {
  if (request?.jsonrpc !== '2.0' || request?.method !== 'session/request_permission') return null;
  if (!isValidAcpRequestId(request.id)) return null;
  const sessionId = text(request.params?.sessionId || request.params?.session_id);
  const requiredSession = text(expectedSessionId);
  if (!sessionId || (requiredSession && sessionId !== requiredSession)) return null;
  const rawToolCall = request.params?.toolCall && typeof request.params.toolCall === 'object'
    ? request.params.toolCall
    : {};
  const explicitName = text(rawToolCall.name || rawToolCall.toolName || rawToolCall.tool_name);
  const explicitTitle = text(rawToolCall.title);
  const options = Array.isArray(request.params?.options)
    ? request.params.options
      .filter((option) => option && typeof option === 'object' && text(option.optionId))
      .map((option) => ({
        optionId: text(option.optionId),
        name: text(option.name),
        kind: text(option.kind),
      }))
    : [];
  return {
    id: request.id,
    sessionId,
    toolCall: {
      toolCallId: readProviderToolCallId(rawToolCall) || text(rawToolCall.id),
      name: explicitName || explicitTitle,
      title: explicitTitle,
      kind: text(rawToolCall.kind),
      status: text(rawToolCall.status),
      input: rawToolCall.rawInput ?? rawToolCall.input ?? rawToolCall.args ?? null,
    },
    options,
  };
}

export function buildAcpPermissionResponse(request, decisionOrOptions = {}, expectedSessionId = '') {
  const spec = typeof decisionOrOptions === 'string'
    ? { kind: decisionOrOptions }
    : (decisionOrOptions && typeof decisionOrOptions === 'object' ? decisionOrOptions : {});
  const parsed = parseAcpPermissionRequest(request, spec.sessionId || expectedSessionId);
  if (!parsed) return null;

  const requestedKind = text(spec.kind || spec.decision);
  const requestedOptionId = text(spec.optionId);
  let outcome = null;

  if (requestedKind === 'cancelled') {
    outcome = { outcome: 'cancelled' };
  } else if (requestedOptionId) {
    const exactOption = parsed.options.find((option) => option.optionId === requestedOptionId);
    if (!exactOption) return null;
    outcome = { outcome: 'selected', optionId: exactOption.optionId };
  } else if (requestedKind) {
    let matched = parsed.options.find((option) => option.kind === requestedKind) || null;
    if (!matched && requestedKind === 'allow_always' && spec.allowFallbackToOnce === true) {
      matched = parsed.options.find((option) => option.kind === 'allow_once') || null;
    }
    if (matched) {
      outcome = { outcome: 'selected', optionId: matched.optionId };
    } else if (requestedKind === 'reject_once') {
      outcome = { outcome: 'cancelled' };
    } else {
      return null;
    }
  } else {
    return null;
  }

  return {
    line: `${JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: { outcome } })}\n`,
    outcome,
    optionId: outcome.optionId || '',
    cancelled: outcome.outcome === 'cancelled',
  };
}

export function buildAcpApprovalId(provider, requestId) {
  const normalizedProvider = text(provider) || 'acp';
  if (requestId === undefined || requestId === null || requestId === '') return '';
  return `${normalizedProvider}:${String(requestId).trim()}`;
}

const ACP_NON_COMMAND_HELPER_TOOLS = new Set([
  'command_status',
  'read_terminal',
  'search_web',
  'read_url_content',
  'view_file_outline',
  'view_code_item',
]);

export function describeAcpPermissionToolCall(toolCall = {}) {
  const tc = toolCall && typeof toolCall === 'object' ? toolCall : {};
  const input = tc.input && typeof tc.input === 'object' && !Array.isArray(tc.input) ? tc.input : {};
  const name = text(tc.name);
  const kind = text(tc.kind).toLowerCase();
  const isMcpToolCall = name === 'call_mcp_tool' || name.startsWith('mcp__');
  const isNonCommandHelper = ACP_NON_COMMAND_HELPER_TOOLS.has(name);
  const approvalKind = name === 'AskUserQuestion'
    ? 'question'
    : name === 'ExitPlanMode'
      ? 'plan'
      : isMcpToolCall || isNonCommandHelper
        ? 'permissions'
        : ((kind === 'execute' && name !== 'send_command_input') || ['run_command', 'bash', 'Bash', 'PowerShell', 'powershell'].includes(name))
          ? 'command'
          : (['edit', 'write', 'delete', 'move'].includes(kind)
              || ['write_to_file', 'write_file', 'replace_file_content', 'multi_replace_file_content', 'edit_file', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name))
            ? 'file_change'
            : 'permissions';

  let command = '';
  if (approvalKind === 'command') {
    const rawCommand = input.CommandLine ?? input.commandLine ?? input.command ?? input.cmd ?? input.script;
    if (typeof rawCommand === 'string') {
      command = rawCommand.trim();
    } else if (Array.isArray(rawCommand)) {
      command = rawCommand.map((part) => text(String(part ?? ''))).filter(Boolean).join(' ');
    }
  }

  const filePaths = [];
  for (const key of ['Path', 'TargetFile', 'target_file', 'file_path', 'filePath', 'FilePath', 'path', 'AbsolutePath', 'absolute_path', 'DirectoryPath', 'SearchDirectory', 'SearchPath', 'File']) {
    const candidate = text(input[key]);
    if (candidate && !filePaths.includes(candidate)) filePaths.push(candidate);
  }
  const cwd = text(input.cwd || input.Cwd || input.workingDirectory || input.WorkingDirectory);
  const title = text(tc.title) || name || 'Tool permission';
  const reason = text(input.toolSummary || input.summary || input.description)
    || (command ? '' : (text(tc.title) && text(tc.title) !== name ? text(tc.title) : name));

  return {
    name,
    kind,
    approvalKind,
    command,
    cwd,
    filePaths,
    title,
    reason,
    input,
  };
}

// ACP v1 reverse-RPC requests must receive an explicit decision. For an
// unattended Run, only a one-time reject option is safe to select: an
// allow_* option would widen authority and reject_always would persist policy.
export function buildAcpUnattendedPermissionDenial(request, sessionId) {
  if (!text(sessionId)) return null;
  const response = buildAcpPermissionResponse(request, 'reject_once', sessionId);
  return response ? { line: response.line, cancelled: response.cancelled } : null;
}

export function isAcpResponse(payload, id) {
  return payload && payload.id === id && (Object.hasOwn(payload, 'result') || payload.error);
}

export function acpSessionIdFromResponse(payload) {
  return text(payload?.result?.sessionId || payload?.result?.session_id);
}

export function acpResponseError(payload) {
  return text(payload?.error?.message || payload?.error?.data?.message);
}

function text(value) { return typeof value === 'string' ? value.trim() : ''; }
function finiteNonNegativeNumber(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}
function rawChunkPartText(part) {
  if (typeof part === 'string') return part;
  if (!part || typeof part !== 'object') return '';
  if (typeof part.text === 'string') return part.text;
  if (typeof part.thinking === 'string') return part.thinking;
  if (typeof part.content === 'string') return part.content;
  return '';
}
function rawContentOf(update) {
  const content = update?.content ?? update?.message ?? update?.text;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(rawChunkPartText).join('');
  return rawChunkPartText(content);
}
function flushBufferedAcpMessage(messageState, fields, extra = {}) {
  if (!messageState || !messageState.text) return [];
  const content = messageState.text;
  const providerMessageId = messageState.activeMessageId;
  const providerSessionId = extra.providerSessionId || messageState.activeSessionId;
  messageState.text = '';
  messageState.activeMessageId = '';
  messageState.deltaOrdinal = 0;
  if (!content.trim()) return [];
  return [messageEvent('assistant', content, undefined, {
    ...fields,
    ...(providerSessionId ? { providerSessionId } : {}),
    ...(providerMessageId ? { providerMessageId } : {}),
    providerContentBlockIndex: 0,
    providerSnapshot: true,
    providerSnapshotComplete: true,
    ...extra,
  })];
}
function normalizeAcpUsageFields(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const inputTokens = finiteNonNegativeNumber(usage.inputTokens ?? usage.input_tokens);
  const outputTokens = finiteNonNegativeNumber(usage.outputTokens ?? usage.output_tokens);
  const cachedInputTokens = finiteNonNegativeNumber(
    usage.cachedReadTokens ?? usage.cache_read_tokens ?? usage.cachedInputTokens ?? usage.cached_input_tokens,
  );
  const reasoningTokens = finiteNonNegativeNumber(
    usage.thoughtTokens ?? usage.thinking_tokens ?? usage.reasoningTokens ?? usage.reasoning_tokens,
  );
  const contextTokens = finiteNonNegativeNumber(usage.totalTokens ?? usage.total_tokens ?? usage.contextTokens);
  const contextWindowTokens = finiteNonNegativeNumber(usage.contextWindowTokens ?? usage.size);
  const fields = {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    ...(contextWindowTokens !== undefined ? { contextWindowTokens } : {}),
  };
  return Object.keys(fields).length > 0 ? fields : null;
}

export function parseAcpEvent(line, {
  provider = 'external-harness',
  runtimeFamily = 'acp',
  toolCalls = null,
  autoApprovedIds = null,
  recentAutoDenials = null,
  messageState = null,
  sessionState = null,
  sessionCwd = '',
} = {}) {
  let payload;
  try { payload = JSON.parse(String(line || '').trim()); } catch { return []; }
  if (payload?.ragent_intermediate === true || payload?.ragent_acp_replay === true) {
    return [];
  }
  const fields = { provider, runtimeFamily };
  if (payload?.type === 'ragent.approval_response') {
    const approvalId = text(payload.approvalId);
    if ((payload.autoApproved === true || payload.autoDenied === true) && approvalId) {
      autoApprovedIds?.add?.(approvalId);
      if (payload.autoDenied === true && Array.isArray(recentAutoDenials)) {
        recentAutoDenials.push({
          approvalId,
          decisionSource: text(payload.decisionSource) || 'ragent_auto_deny',
          riskMode: text(payload.riskMode),
          reasonCode: text(payload.reasonCode),
          reason: text(payload.reason),
          toolName: text(payload.toolName),
          providerToolUseId: text(payload.providerToolUseId),
        });
        if (recentAutoDenials.length > 32) recentAutoDenials.shift();
      }
      return [];
    }
    const responseEvent = approvalResponseEvent({
      approvalId,
      decision: payload.decision,
      status: payload.status,
      source: text(payload.provider) || runtimeFamily || provider,
      providerRequestId: payload.providerRequestId,
      providerMethod: payload.providerMethod,
    });
    return responseEvent ? [{ ...responseEvent, ...fields }] : [];
  }
  if (payload?.method === 'session/request_permission') {
    const permissionReq = parseAcpPermissionRequest(payload);
    if (!permissionReq) return [];
    const approvalId = buildAcpApprovalId(provider, permissionReq.id);
    if (approvalId && autoApprovedIds?.has?.(approvalId)) return [];
    const details = describeAcpPermissionToolCall(permissionReq.toolCall);
    const rememberTarget = readRememberableMcpApprovalTarget({
      providerMethod: 'session/request_permission',
      params: {
        acpToolName: permissionReq.toolCall.name || details.name,
        input: details.input,
        toolCall: permissionReq.toolCall,
      },
    });
    const effectiveCwd = details.cwd || text(sessionCwd);
    const requestEvent = approvalRequestEvent({
      approvalId,
      providerRequestId: String(permissionReq.id),
      providerMethod: 'session/request_permission',
      providerItemId: permissionReq.toolCall.toolCallId,
      providerToolUseId: permissionReq.toolCall.toolCallId,
      operation: details.name,
      kind: details.approvalKind,
      title: details.title,
      reason: details.reason,
      command: details.command,
      cwd: effectiveCwd,
      filePaths: details.filePaths,
      permissions: { options: permissionReq.options },
      ...(rememberTarget ? { canApproveAlways: true, mcpApprovalTarget: rememberTarget } : {}),
      status: 'pending',
      source: runtimeFamily,
      ...(details.command
        ? { explanation: explanationForApproval({ command: details.command, cwd: effectiveCwd, providerDescription: details.reason }) }
        : {}),
    });
    const flushedBeforePerm = flushBufferedAcpMessage(
      messageState,
      fields,
      permissionReq.sessionId ? { providerSessionId: permissionReq.sessionId, messagePhase: 'commentary' } : { messagePhase: 'commentary' },
    );
    return requestEvent
      ? [...flushedBeforePerm, { ...requestEvent, ...fields, ...(permissionReq.sessionId ? { providerSessionId: permissionReq.sessionId } : {}) }]
      : flushedBeforePerm;
  }
  const paramsSessionId = text(payload.params?.sessionId || payload.params?.session_id);
  if (payload.method === 'session/update') {
    if (sessionState?.handshakeSeen && !sessionState.sessionReady) {
      return [];
    }
    const update = payload.params?.update || payload.params || {};
    const rawContent = rawContentOf(update);
    const toolCallId = readProviderToolCallId(update) || text(update.id);
    const messageId = text(update.messageId || update.message_id || update.id);
    const identity = {
      ...fields,
      ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}),
      ...(toolCallId ? { providerToolUseId: toolCallId } : {}),
      ...(messageId ? { providerMessageId: messageId } : {}),
    };
    if (update.sessionUpdate === 'agent_message_chunk' && rawContent) {
      if (!messageState) return [textDeltaEvent(0, rawContent, identity)];
      const emitted = [];
      if (messageState.text && messageId && messageState.activeMessageId && messageId !== messageState.activeMessageId) {
        emitted.push(...flushBufferedAcpMessage(messageState, fields));
      }
      if (!messageState.text) {
        messageState.blockOrdinal += 1;
        messageState.deltaOrdinal = 0;
        messageState.activeMessageId = messageId || `acp-msg:${messageState.blockOrdinal}`;
        messageState.activeSessionId = paramsSessionId || messageState.activeSessionId;
      } else if (paramsSessionId && !messageState.activeSessionId) {
        messageState.activeSessionId = paramsSessionId;
      }
      messageState.text += rawContent;
      messageState.deltaOrdinal += 1;
      emitted.push(textDeltaEvent(0, rawContent, {
        ...identity,
        providerMessageId: messageState.activeMessageId,
        messageBlockIndex: 0,
        providerContentBlockIndex: 0,
        providerEventId: `${messageState.activeMessageId}:text:${messageState.deltaOrdinal}`,
      }));
      return emitted;
    }
    if (update.sessionUpdate === 'agent_thought_chunk' && rawContent) return [reasoningEvent(rawContent, {
      ...identity,
      providerBlockId: messageId || 'thinking:0',
      blockIndex: 0,
      providerLifecycle: 'delta',
      reasoningLifecycle: 'delta',
      operationLifecycle: 'delta',
      state: 'running',
    })];
    if (update.sessionUpdate === 'usage_update') {
      const used = finiteNonNegativeNumber(update.used);
      const size = finiteNonNegativeNumber(update.size);
      if (used === undefined && size === undefined) return [];
      return [usageEvent({
        ...(used !== undefined ? { contextTokens: used } : {}),
        ...(size !== undefined ? { contextWindowTokens: size } : {}),
        contextSource: 'provider_context_window',
        ...fields,
        ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}),
      })];
    }
    if (update.sessionUpdate === 'tool_call') {
      const flushedBeforeTool = flushBufferedAcpMessage(
        messageState,
        fields,
        { ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}), messagePhase: 'commentary' },
      );
      const explicitName = text(update.name || update.toolName || update.tool_name);
      const explicitTitle = text(update.title);
      const toolName = explicitName || explicitTitle || 'tool';
      const input = update.rawInput ?? update.input ?? update.args ?? '';
      const kind = text(update.kind);
      if (toolCallId && toolCalls instanceof Map) {
        toolCalls.set(toolCallId, { toolName, explicitName, title: explicitTitle, kind, input });
      }
      const inputDesc = acpInputDescription(input, explicitName || toolName);
      const titleDesc = acpTitleDescription(explicitTitle, explicitName);
      return [...flushedBeforeTool, toolUseEvent(toolName, input, {
        ...identity,
        ...(explicitTitle ? { providerTitle: explicitTitle, operationTitle: explicitTitle } : {}),
        ...(inputDesc.activityDescription ? inputDesc : titleDesc),
        ...(kind ? { providerToolKind: kind } : {}),
        operationLifecycle: 'started',
      })];
    }
    if (update.sessionUpdate === 'tool_call_update') {
      const known = toolCallId && toolCalls instanceof Map ? toolCalls.get(toolCallId) : null;
      const explicitName = text(update.name || update.toolName || update.tool_name);
      const explicitTitle = text(update.title);
      const toolName = explicitName || known?.toolName || explicitTitle || 'tool';
      const title = explicitTitle || known?.title || '';
      const kind = text(update.kind) || known?.kind || '';
      const input = update.rawInput ?? update.input ?? update.args ?? known?.input;
      const lifecycle = normalizeProviderToolLifecycle(update.status || update.state, { update: true });
      const failed = ['failed', 'cancelled'].includes(lifecycle);
      const output = update.rawOutput ?? update.output ?? update.content ?? update.status ?? '';
      if (toolCallId && toolCalls instanceof Map) {
        if (lifecycle !== 'delta') toolCalls.delete(toolCallId);
        else toolCalls.set(toolCallId, { toolName, explicitName: explicitName || known?.explicitName || '', title, kind, input });
      }
      const changedInput = update.rawInput ?? update.input ?? update.args;
      let autoDenial = null;
      if (failed && Array.isArray(recentAutoDenials) && recentAutoDenials.length > 0) {
        const idx = recentAutoDenials.findIndex((entry) => (
          (toolCallId && entry.providerToolUseId && entry.providerToolUseId === toolCallId)
          || (toolName && entry.toolName && entry.toolName === toolName)
        ));
        if (idx >= 0) autoDenial = recentAutoDenials.splice(idx, 1)[0];
      }
      const rawOutputText = serializeProviderToolValue(output);
      const outputText = autoDenial
        ? `[Ragent auto-denied (${[autoDenial.riskMode, autoDenial.reasonCode].filter(Boolean).join(' / ') || 'unattended'})] ${autoDenial.reason || 'Denied by execution policy'}${rawOutputText ? `\n${rawOutputText}` : ''}`
        : rawOutputText;
      const inputDesc = acpInputDescription(input, explicitName || known?.explicitName || toolName);
      const titleDesc = acpTitleDescription(lifecycle === 'delta' ? explicitTitle : title, explicitName || known?.explicitName || '');
      return [toolResultEvent(toolName, outputText, failed ? 1 : (lifecycle === 'completed' ? 0 : undefined), {
        ...identity,
        ...(title ? { providerTitle: title, operationTitle: title } : {}),
        ...(inputDesc.activityDescription ? inputDesc : titleDesc),
        ...(changedInput != null ? { toolInput: serializeProviderToolValue(changedInput), providerInputUpdate: true } : {}),
        ...(kind ? { providerToolKind: kind } : {}),
        ...(autoDenial ? {
          autoDenied: true,
          decisionSource: autoDenial.decisionSource || 'ragent_auto_deny',
          ...(autoDenial.riskMode ? { autoDenyRiskMode: autoDenial.riskMode } : {}),
          ...(autoDenial.reasonCode ? { autoDenyReasonCode: autoDenial.reasonCode } : {}),
          ...(autoDenial.reason ? { autoDenyReason: autoDenial.reason } : {}),
        } : {}),
        operationLifecycle: lifecycle,
      })];
    }
    return [];
  }
  if (payload.error) {
    return [
      ...flushBufferedAcpMessage(messageState, fields),
      statusEvent(`error: ${text(payload.error.message) || 'ACP request failed'}`, { ...fields, runState: 'failed' }),
    ];
  }
  if ((payload.id === 'ragent-session-new' || payload.id === 'ragent-session-load') && !payload.error) {
    const responseSessionId = acpSessionIdFromResponse(payload);
    if (responseSessionId && messageState && !messageState.activeSessionId) {
      messageState.activeSessionId = responseSessionId;
    }
    return [statusEvent(payload.id === 'ragent-session-load' ? 'ACP session resumed' : 'ACP session started', {
      ...fields,
      ...(responseSessionId ? { providerSessionId: responseSessionId } : {}),
    })];
  }
  const promptId = typeof payload.id === 'string' && (payload.id === 'ragent-prompt' || payload.id.startsWith('ragent-prompt-'));
  if (promptId && payload.result) {
    const events = [];
    const usage = normalizeAcpUsageFields(payload.result.usage);
    if (usage) {
      events.push(usageEvent({
        ...usage,
        contextSource: 'provider_turn_usage',
        ...fields,
        ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}),
      }));
    }
    const stopReason = text(payload.result.stopReason || payload.result.stop_reason);
    const normalizedStop = stopReason.toLowerCase();
    const cancelled = normalizedStop === 'cancelled' || normalizedStop === 'canceled';
    const incompleteStop = ['refusal', 'max_tokens', 'max_turn_requests', 'error', 'failed', 'aborted', 'interrupted', 'timeout'].includes(normalizedStop);
    events.push(...flushBufferedAcpMessage(messageState, fields, {
      ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}),
      ...(!incompleteStop && !cancelled ? { messagePhase: 'final_answer' } : {}),
    }));
    const content = cancelled ? 'cancelled' : incompleteStop ? `error: ACP turn stopped (${stopReason})` : 'completed';
    const runState = cancelled ? 'cancelled' : incompleteStop ? 'failed' : 'completed';
    events.push(statusEvent(content, {
      ...fields,
      ...(paramsSessionId ? { providerSessionId: paramsSessionId } : {}),
      runState,
      ...(stopReason ? { stopReason } : {}),
    }));
    return events;
  }
  return [];
}

export function createAcpEventParser({ provider = 'external-harness', runtimeFamily = 'acp', sessionCwd = '' } = {}) {
  const toolCalls = new Map();
  const autoApprovedIds = new Set();
  const recentAutoDenials = [];
  const messageState = {
    blockOrdinal: 0,
    deltaOrdinal: 0,
    activeSessionId: '',
    activeMessageId: '',
    text: '',
  };
  const sessionState = {
    handshakeSeen: false,
    sessionReady: false,
  };
  return {
    parseLine(line) {
      let payload = null;
      try { payload = JSON.parse(String(line || '').trim()); } catch { payload = null; }
      if (payload && typeof payload === 'object') {
        if (payload.id === 'ragent-initialize' && isAcpInitializeAccepted(payload)) {
          sessionState.handshakeSeen = true;
          sessionState.sessionReady = false;
        } else if (
          (payload.id === 'ragent-session-new' || payload.id === 'ragent-session-load')
          && !payload.error
          && payload.result !== undefined
          && (payload.id === 'ragent-session-load' || Boolean(acpSessionIdFromResponse(payload)))
        ) {
          sessionState.sessionReady = true;
        }
      }
      return parseAcpEvent(line, {
        provider,
        runtimeFamily,
        toolCalls,
        autoApprovedIds,
        recentAutoDenials,
        messageState,
        sessionState,
        sessionCwd,
      });
    },
    seedAutoApprovedIds(ids = []) {
      for (const id of Array.isArray(ids) ? ids : []) {
        const trimmed = text(id);
        if (trimmed) autoApprovedIds.add(trimmed);
      }
    },
    flush() {
      toolCalls.clear();
      return flushBufferedAcpMessage(messageState, { provider, runtimeFamily });
    },
    reset() {
      toolCalls.clear();
      messageState.blockOrdinal = 0;
      messageState.deltaOrdinal = 0;
      messageState.activeSessionId = '';
      messageState.activeMessageId = '';
      messageState.text = '';
      sessionState.handshakeSeen = false;
      sessionState.sessionReady = false;
    },
  };
}
