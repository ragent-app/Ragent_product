import { stripAssistantControlBlocks } from './assistant-control-blocks.mjs';
import { isStructuredProviderRuntime } from './provider-contract.mjs';

const CLAUDE_BIDI_RUNTIME_FAMILY = 'claude-stream-json-bidi';
const CODEX_APP_SERVER_RUNTIME_FAMILY = 'codex-app-server-json';

// These runtimes expose an explicit end-of-turn frame. A normalized
// `status: completed` event from one of them is only a candidate; the sidecar
// must still persist the provider result before the control plane can claim
// success. Keeping this contract in one dependency-free module prevents the
// observer and sidecar from disagreeing about whether a process that
// disappears mid-turn may be synthesized as successful.
const TERMINAL_EVIDENCE_RUNTIME_FAMILIES = new Set([
  'claude-stream-json',
  CLAUDE_BIDI_RUNTIME_FAMILY,
  'codex-json',
  CODEX_APP_SERVER_RUNTIME_FAMILY,
  'copilot-json',
  'agy-json',
  'agy-stream-json',
  'agy-acp',
  'pi-rpc-jsonl',
  'cline-json',
  'qwen-code-acp',
  'kimi-code-acp',
  'hermes-acp',
]);

export function providerRequiresTerminalEvidence(runtimeFamily, { acp = false } = {}) {
  const family = typeof runtimeFamily === 'string' ? runtimeFamily.trim() : '';
  return acp || TERMINAL_EVIDENCE_RUNTIME_FAMILIES.has(family);
}

export function isProviderRunCompletionEvent(event, runtimeFamily = '', expectedProviderTurnId = '') {
  if (
    event?.type !== 'status'
    || typeof event.content !== 'string'
    || event.content.trim() !== 'completed'
  ) {
    return false;
  }
  if (runtimeFamily === CLAUDE_BIDI_RUNTIME_FAMILY) {
    return event.providerLifecycle === 'completed';
  }
  if (runtimeFamily === CODEX_APP_SERVER_RUNTIME_FAMILY) {
    if (event.providerLifecycle !== 'completed') return false;
    const expected = typeof expectedProviderTurnId === 'string' ? expectedProviderTurnId.trim() : '';
    return !expected || event.providerTurnId === expected;
  }
  return true;
}

// Raw-spool success evidence is used by the auth-recovery gate before the
// normal projection/finalization pass has necessarily persisted result.json.
// Keep this deliberately stricter than the display adapters: only an explicit
// provider success edge can veto a replay. Diagnostic stderr, partial text and
// generic "done" wording are never sufficient.
const ACP_RUNTIME_FAMILIES = new Set([
  'agy-acp',
  'qwen-code-acp',
  'kimi-code-acp',
  'hermes-acp',
  'deepseek-harness-acp',
]);
const TERMINAL_TOOL_LIFECYCLES = new Set(['completed', 'failed', 'cancelled', 'canceled', 'declined', 'denied']);
const DENIED_TOOL_LIFECYCLES = new Set(['declined', 'denied']);
const ACP_UPSTREAM_FATAL_RE = /(?:transport error|NOT_FOUND\s*\(code\s*404\)|Requested entity was not found|agent executor error)/i;

function sanitizeFailurePreview(text, maxChars = 240) {
  if (typeof text !== 'string') return '';
  const cleaned = text
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g, '[redacted-token]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length <= maxChars ? cleaned : `${cleaned.slice(0, Math.max(1, maxChars - 3)).trimEnd()}...`;
}

function readToolCorrelationId(event) {
  for (const key of ['providerToolUseId', 'toolCallId', 'providerItemId']) {
    const val = typeof event?.[key] === 'string' ? event[key].trim() : '';
    if (val) return val;
  }
  return '';
}

export function evaluateTerminalRunDeliverablesAndOperations(run, events = [], options = {}) {
  const {
    previewText = '',
    stderrText = '',
    result = null,
    cancelled = false,
    waitingForUser = false,
    structuredRuntime = null,
  } = options || {};
  if (
    cancelled === true
    || run?.cancelRequested === true
    || result?.cancelled === true
    || waitingForUser === true
    || run?.waitingForUser === true
    || run?.state === 'waiting_user'
  ) {
    return null;
  }
  const family = typeof run?.runtimeFamily === 'string' ? run.runtimeFamily.trim() : '';
  const isStructured = structuredRuntime === true
    || (structuredRuntime !== false && (
      ACP_RUNTIME_FAMILIES.has(family)
      || TERMINAL_EVIDENCE_RUNTIME_FAMILIES.has(family)
      || isStructuredProviderRuntime({ runtimeFamily: family, providerCapabilities: run?.providerCapabilities })
    ));
  if (!isStructured) return null;

  const list = Array.isArray(events) ? events : [];
  const hasEventAssistantReply = list.some((event) => (
    event?.type === 'message'
    && event.role === 'assistant'
    && typeof event.content === 'string'
    && stripAssistantControlBlocks(event.content).trim().length > 0
  ));
  const combinedDeltaText = list
    .filter((event) => event?.type === 'text_delta')
    .map((event) => (
      typeof event.content === 'string'
        ? event.content
        : (typeof event.delta === 'string'
          ? event.delta
          : (typeof event.text === 'string' ? event.text : ''))
    ))
    .join('');
  const hasDeltaAssistantReply = stripAssistantControlBlocks(combinedDeltaText).trim().length > 0;
  const resultTextCandidates = [result?.finalText, result?.outputText, result?.assistantText];
  const hasResultText = resultTextCandidates.some((value) => (
    typeof value === 'string' && stripAssistantControlBlocks(value).trim().length > 0
  ));
  const hasAssistantReply = hasEventAssistantReply || hasDeltaAssistantReply || hasResultText;

  const hasResultArtifacts = Boolean(
    (Array.isArray(result?.artifacts) && result.artifacts.length > 0)
    || (Array.isArray(result?.attachments) && result.attachments.length > 0)
    || (Array.isArray(result?.publishedResultAssets) && result.publishedResultAssets.length > 0)
    || list.some((event) => (
      event?.type === 'artifact'
      || (Array.isArray(event?.attachments) && event.attachments.length > 0)
      || (Array.isArray(event?.publishedResultAssets) && event.publishedResultAssets.length > 0)
    )),
  );
  // Codex can finish a plan-mode turn with a completed proposal as its only
  // output. Plan deltas are drafts and turn/plan/updated contains only steps.
  const hasPlanProposal = list.some((event) => (
    event?.type === 'plan' && event.role === 'assistant'
    && event.source === 'codex-app-server' && event.planIntent !== 'progress'
    && (event.state || event.status) === 'awaiting_decision'
    && typeof event.bodyMarkdown === 'string'
    && stripAssistantControlBlocks(event.bodyMarkdown).trim().length > 0
  ));
  const hasValidDeliverable = hasAssistantReply || hasResultArtifacts || hasPlanProposal;

  const startedToolIds = new Set();
  const terminalToolIds = new Set();
  let anonymousPendingTools = 0;
  let lastDeniedReason = '';
  for (const event of list) {
    if (!event || typeof event !== 'object') continue;
    const toolId = readToolCorrelationId(event);
    if (event.type === 'tool_use') {
      if (toolId) startedToolIds.add(toolId);
      else anonymousPendingTools += 1;
      continue;
    }
    if (event.type === 'approval_response') {
      const decision = typeof event.decision === 'string' ? event.decision.trim().toLowerCase() : '';
      const status = typeof event.status === 'string' ? event.status.trim().toLowerCase() : '';
      if (
        event.autoDenied === true
        || event.denied === true
        || DENIED_TOOL_LIFECYCLES.has(decision)
        || DENIED_TOOL_LIFECYCLES.has(status)
        || decision === 'reject'
        || decision === 'decline'
      ) {
        const candidateReason = sanitizeFailurePreview(
          typeof event.reason === 'string' && event.reason.trim()
            ? event.reason
            : (typeof event.error === 'string' && event.error.trim()
              ? event.error
              : (typeof event.message === 'string' && event.message.trim()
                ? event.message
                : (typeof event.reasonCode === 'string' ? event.reasonCode : ''))),
          180,
        );
        if (candidateReason) lastDeniedReason = candidateReason;
      }
      continue;
    }
    if (event.type === 'tool_result') {
      const lifecycle = typeof event.operationLifecycle === 'string' ? event.operationLifecycle.trim().toLowerCase() : '';
      const isTerminal = !lifecycle || TERMINAL_TOOL_LIFECYCLES.has(lifecycle) || Number.isInteger(event.exitCode) || event.isError === true;
      if (isTerminal) {
        if (toolId) terminalToolIds.add(toolId);
        else if (anonymousPendingTools > 0) anonymousPendingTools -= 1;
      }
      if (
        DENIED_TOOL_LIFECYCLES.has(lifecycle)
        || event.autoDenied === true
        || event.denied === true
      ) {
        const candidateReason = sanitizeFailurePreview(
          typeof event.error === 'string' && event.error.trim()
            ? event.error
            : (typeof event.reason === 'string' && event.reason.trim()
              ? event.reason
              : (typeof event.content === 'string' ? event.content : (typeof event.output === 'string' ? event.output : ''))),
          180,
        );
        if (candidateReason) lastDeniedReason = candidateReason;
      }
    }
  }
  const hasDanglingTool = anonymousPendingTools > 0 || [...startedToolIds].some((id) => !terminalToolIds.has(id));
  const preview = sanitizeFailurePreview(previewText || stderrText, 240);
  const hasFatalPreview = Boolean(preview && ACP_UPSTREAM_FATAL_RE.test(preview));

  if (hasDanglingTool) {
    if (lastDeniedReason) {
      return `Provider ended prematurely with an unfinished tool call after denial (${lastDeniedReason})`;
    }
    return hasFatalPreview
      ? `Provider ended prematurely without resolving an active tool call: ${preview}`
      : 'Provider ended prematurely with an unfinished tool call';
  }
  if (hasFatalPreview && !hasAssistantReply) {
    return ACP_RUNTIME_FAMILIES.has(family)
      ? `ACP provider ended prematurely without a reply: ${preview}`
      : `Provider ended prematurely without a reply: ${preview}`;
  }
  if (!hasValidDeliverable) {
    if (lastDeniedReason) {
      return `Turn ended without a valid deliverable after tool denial (${lastDeniedReason})`;
    }
    if (preview) {
      return `Turn ended without an assistant reply or deliverable: ${preview}`;
    }
    return 'Turn ended without an assistant reply or deliverable';
  }
  return null;
}

export function deriveAcpPrematureCompletionFailure(run, events = [], previewText = '') {
  const family = typeof run?.runtimeFamily === 'string' ? run.runtimeFamily.trim() : '';
  if (!ACP_RUNTIME_FAMILIES.has(family)) return null;
  return evaluateTerminalRunDeliverablesAndOperations(run, events, {
    previewText,
    structuredRuntime: true,
  });
}

export function isProviderSuccessfulTerminalPayload(payload, runtimeFamily = '', expectedProviderTurnId = '') {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  const family = typeof runtimeFamily === 'string' ? runtimeFamily.trim() : '';
  if (family === CODEX_APP_SERVER_RUNTIME_FAMILY) {
    if (payload.method !== 'turn/completed') return false;
    const turn = payload.params?.turn;
    const expected = typeof expectedProviderTurnId === 'string' ? expectedProviderTurnId.trim() : '';
    const actual = typeof turn?.id === 'string' ? turn.id.trim() : '';
    if (expected && actual !== expected) return false;
    return !payload.error
      && !turn?.error
      && String(turn?.status || '').trim().toLowerCase() === 'completed';
  }
  if (family === 'codex-json' || family === 'copilot-json') {
    if (payload.type !== 'turn.completed') return false;
    const status = String(payload.status || payload.turn?.status || '').trim().toLowerCase();
    return !['failed', 'error', 'interrupted', 'cancelled', 'canceled'].includes(status);
  }
  if (family === 'claude-stream-json' || family === CLAUDE_BIDI_RUNTIME_FAMILY) {
    if (payload.type !== 'result') return false;
    const reason = String(payload.terminal_reason || '').trim().toLowerCase();
    const hasResultField = Object.prototype.hasOwnProperty.call(payload, 'result');
    const invalidSuccessBody = payload.subtype === 'success'
      && (!hasResultField || typeof payload.result !== 'string');
    const resultText = typeof payload.result === 'string' ? payload.result.trim() : '';
    return payload.is_error !== true
      && payload.subtype !== 'error'
      && !payload.error
      && !invalidSuccessBody
      && !/^api\s+error\b/i.test(resultText)
      && !['api_error', 'error', 'failed', 'aborted', 'abort', 'cancelled', 'canceled', 'interrupted', 'timeout'].includes(reason);
  }
  if (family === 'agy-json' || family === 'agy-stream-json') {
    return payload.event === 'result'
      && String(payload.result?.status || '').trim().toUpperCase() === 'SUCCESS';
  }
  if (family === 'pi-rpc-jsonl') return payload.type === 'agent_end';
  if (family === 'cline-json') {
    return ['done', 'completed'].includes(String(payload.type || '').trim().toLowerCase());
  }
  if (family === 'agy-acp' || family === 'qwen-code-acp' || family === 'kimi-code-acp' || family === 'hermes-acp' || family === 'deepseek-harness-acp') {
    const isPromptId = payload.id === 'ragent-prompt'
      || (typeof payload.id === 'string' && payload.id.startsWith('ragent-prompt-'));
    if (!isPromptId || payload.error || !payload.result) return false;
    const stopReason = String(payload.result?.stopReason || payload.result?.stop_reason || '').trim().toLowerCase();
    return !['cancelled', 'canceled', 'refusal', 'max_tokens', 'max_turn_requests', 'error', 'failed', 'aborted', 'interrupted', 'timeout'].includes(stopReason);
  }
  return false;
}
