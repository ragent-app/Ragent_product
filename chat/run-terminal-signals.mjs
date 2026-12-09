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
]);
const ACP_TERMINAL_TOOL_LIFECYCLES = new Set(['completed', 'failed', 'cancelled', 'canceled', 'declined']);
const ACP_UPSTREAM_FATAL_RE = /(?:transport error|NOT_FOUND\s*\(code\s*404\)|Requested entity was not found|agent executor error)/i;

export function deriveAcpPrematureCompletionFailure(run, events = [], previewText = '') {
  const family = typeof run?.runtimeFamily === 'string' ? run.runtimeFamily.trim() : '';
  if (!ACP_RUNTIME_FAMILIES.has(family)) return null;
  const list = Array.isArray(events) ? events : [];
  const hasAssistantReply = list.some((event) => (
    event?.type === 'message'
    && event.role === 'assistant'
    && typeof event.content === 'string'
    && event.content.trim().length > 0
  ));
  if (hasAssistantReply) return null;

  const startedToolIds = new Set();
  const terminalToolIds = new Set();
  for (const event of list) {
    const toolId = typeof event?.providerToolUseId === 'string' ? event.providerToolUseId.trim() : '';
    if (!toolId) continue;
    if (event.type === 'tool_use') {
      startedToolIds.add(toolId);
    } else if (event.type === 'tool_result') {
      const lifecycle = typeof event.operationLifecycle === 'string' ? event.operationLifecycle.trim().toLowerCase() : '';
      if (!lifecycle || ACP_TERMINAL_TOOL_LIFECYCLES.has(lifecycle) || Number.isInteger(event.exitCode)) {
        terminalToolIds.add(toolId);
      }
    }
  }
  const hasDanglingTool = [...startedToolIds].some((id) => !terminalToolIds.has(id));
  const preview = typeof previewText === 'string' ? previewText.replace(/\s+/g, ' ').trim() : '';
  const hasFatalPreview = Boolean(preview && ACP_UPSTREAM_FATAL_RE.test(preview));
  if (!hasDanglingTool && !hasFatalPreview) return null;

  return hasFatalPreview
    ? `ACP provider ended prematurely without a reply: ${preview.slice(0, 240)}`
    : 'ACP provider ended prematurely with an unfinished tool call and no assistant reply';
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
  if (family === 'agy-acp' || family === 'qwen-code-acp' || family === 'kimi-code-acp' || family === 'hermes-acp') {
    if (payload.id !== 'ragent-prompt' || payload.error || !payload.result) return false;
    const stopReason = String(payload.result?.stopReason || payload.result?.stop_reason || '').trim().toLowerCase();
    return !['cancelled', 'canceled', 'refusal', 'max_tokens', 'max_turn_requests', 'error', 'failed', 'aborted', 'interrupted', 'timeout'].includes(stopReason);
  }
  return false;
}
