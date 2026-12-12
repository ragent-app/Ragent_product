import { buildOperationProjection } from './operation-projection.mjs';
import { needsActivityDescriptionLocalization, safeActivityDescription } from './provider-activity-description.mjs';
import { redactSensitiveText } from './tool-call-schema.mjs';
import { parseJsonObjectText } from './session-text-parsing.mjs';
import { backgroundAiQueue } from './background-ai-queue.mjs';
import { beginOperation } from './operation-ledger.mjs';
import { runDetachedAssistantPrompt } from './session-detached-assistant.mjs';
import { isEnvToggleEnabled } from '../lib/env-toggle.mjs';

const ACTION_SUMMARIES_ENV = 'RAGENT_ACTION_SUMMARIES';
const ACTION_SUMMARY_MAX_OPS = 16;
const ACTION_SUMMARY_TIMEOUT_MS = 75_000;
const SKIPPED_INTERNAL_OPS = new Set([
  'context_compaction',
  'context_compaction_worker',
  'reply_self_check',
  'reply_self_repair',
  'action_summary',
]);

const inFlightByRun = new Map();

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function clipText(value, maxChars = 220) {
  const clean = redactSensitiveText(trimString(value)).replace(/\s+/gu, ' ');
  if (!clean || clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function isActionSummaryEnabled(env = process.env) {
  return isEnvToggleEnabled(env[ACTION_SUMMARIES_ENV], { defaultValue: true });
}

export function collectOperationsNeedingActionSummary(operations = [], { uiLanguage = '' } = {}) {
  const list = Array.isArray(operations) ? operations : [];
  const items = [];
  for (const op of list) {
    if (!op || !op.operationId) continue;
    const existingActionSummary = trimString(op.actionSummary);
    if (existingActionSummary && !needsActivityDescriptionLocalization(existingActionSummary, uiLanguage)) continue;
    const pres = op.presentation && typeof op.presentation === 'object' ? op.presentation : {};
    const existingActivityDesc = trimString(pres.activityDescription);
    if (pres.activityDescriptionSource === 'tool_input_description'
        && existingActivityDesc
        && !needsActivityDescriptionLocalization(existingActivityDesc, uiLanguage)) {
      continue;
    }
    const outputHead = Array.isArray(op.outputPreview?.head) ? op.outputPreview.head.join(' ') : '';
    const inputText = op.input && typeof op.input === 'object' && Object.keys(op.input).length > 0
      ? JSON.stringify(op.input)
      : '';
    items.push({
      operationId: op.operationId,
      providerToolUseId: trimString(op.providerToolUseId),
      toolName: trimString(op.toolName) || trimString(op.kind) || 'tool',
      kind: trimString(pres.labelKind || pres.kind || op.kind) || 'other',
      ...(existingActivityDesc ? { activityDescription: clipText(existingActivityDesc, 140) } : {}),
      detail: clipText(op.command || pres.detail || op.detail || op.title, 240),
      input: clipText(inputText, 220),
      outputPreview: clipText(outputHead, 160),
    });
    if (items.length >= ACTION_SUMMARY_MAX_OPS) break;
  }
  return items;
}

export function buildActionSummaryPrompt(items = [], { uiLanguage = '' } = {}) {
  const lang = trimString(uiLanguage).toLowerCase();
  const languageHint = lang.startsWith('zh')
    ? 'Write EVERY summary in concise natural Simplified Chinese (<= 40 characters), translating any English activityDescription into Chinese.'
    : lang.startsWith('ja')
      ? 'Write EVERY summary in concise natural Japanese (<= 40 characters), translating any non-Japanese activityDescription into Japanese.'
      : lang.startsWith('ko')
        ? 'Write EVERY summary in concise natural Korean (<= 40 characters), translating any non-Korean activityDescription into Korean.'
        : 'Write every summary in concise natural language matching the task context (Chinese if the prompt/paths suggest Chinese, otherwise concise English <= 80 characters).';
  return [
    'Summarize each executed agent action into one short, human-readable phrase describing WHAT it actually did or checked (not raw shell syntax or file paths alone).',
    languageHint,
    'Never include secrets, tokens, or raw command flags unless essential to meaning.',
    'Return ONLY a single JSON object mapping each "operationId" to its summary string. No markdown fences, no commentary.',
    '',
    'Actions:',
    JSON.stringify(items, null, 2),
  ].join('\n');
}

export function parseActionSummaryBatchResponse(modelText, items = []) {
  const parsed = parseJsonObjectText(modelText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const itemById = new Map((Array.isArray(items) ? items : []).map((item) => [item.operationId, item]));
  const results = [];
  for (const [opId, rawSummary] of Object.entries(parsed)) {
    const item = itemById.get(opId);
    if (!item) continue;
    const summary = safeActivityDescription(typeof rawSummary === 'string' ? rawSummary : '');
    if (!summary) continue;
    results.push({
      operationId: item.operationId,
      providerToolUseId: item.providerToolUseId,
      summary,
    });
  }
  return results;
}

export async function runActionSummaryBatch({
  session,
  run,
  events = [],
  appendEvent,
  broadcastSessionInvalidation,
  promptRunner = runDetachedAssistantPrompt,
} = {}) {
  if (!session?.id || !run?.id) return { ok: false, skipped: 'missing-context' };
  const runEvents = (Array.isArray(events) ? events : []).filter((event) => event?.runId === run.id);
  const { operations } = buildOperationProjection(runEvents);
  const items = collectOperationsNeedingActionSummary(operations, { uiLanguage: session.uiLanguage || '' });
  if (items.length === 0) return { ok: true, skipped: 'all-covered', count: 0 };

  const prompt = buildActionSummaryPrompt(items, { uiLanguage: session.uiLanguage || '' });
  const rawReply = await promptRunner(session, prompt, {
    tool: run.tool || session.tool,
    model: run.model || session.model,
    effort: 'low',
    thinking: false,
    maxTurns: 1,
    allowedTools: [],
    timeoutMs: ACTION_SUMMARY_TIMEOUT_MS,
    usageTracking: { operation: 'action_summary_batch' },
  });
  const summaries = parseActionSummaryBatchResponse(rawReply, items);
  if (summaries.length === 0) return { ok: false, skipped: 'empty-parse', count: 0 };

  for (const entry of summaries) {
    await appendEvent(session.id, {
      type: 'tool_summary',
      runId: run.id,
      targetOperationId: entry.operationId,
      ...(entry.providerToolUseId ? { providerToolUseId: entry.providerToolUseId } : {}),
      summary: entry.summary,
      summarySource: 'ai_action_summary',
    });
  }
  broadcastSessionInvalidation?.(session.id);
  return { ok: true, count: summaries.length };
}

export function scheduleRunActionSummaries({
  session,
  run,
  manifest,
  isInternalSession,
  loadHistory,
  appendEvent,
  broadcastSessionInvalidation,
} = {}) {
  if (!session?.id || !run?.id || !isActionSummaryEnabled()) return null;
  if (typeof isInternalSession === 'function' && isInternalSession(session)) return null;
  if (SKIPPED_INTERNAL_OPS.has(trimString(manifest?.internalOperation))) return null;

  const key = `${session.id}:${run.id}`;
  if (inFlightByRun.has(key)) return inFlightByRun.get(key);

  const op = beginOperation({
    operation: 'action_summary_batch',
    sessionId: session.id,
    provider: run.tool || session.tool || '',
    model: run.model || session.model || '',
  });
  const promise = backgroundAiQueue.enqueue(
    `action-summary:${key}`,
    async () => {
      const history = await loadHistory(session.id, { includeBodies: false });
      const events = Array.isArray(history) ? history : (Array.isArray(history?.events) ? history.events : []);
      return runActionSummaryBatch({
        session,
        run,
        events,
        appendEvent,
        broadcastSessionInvalidation,
      });
    },
    {
      operationId: op.operationId,
      operation: op.operation,
      sessionId: op.sessionId,
      provider: op.provider,
      model: op.model,
      attempt: op.attempt,
      timeoutMs: ACTION_SUMMARY_TIMEOUT_MS + 5_000,
    },
  ).catch((error) => {
    console.error(`[action-summary] Failed for ${session.id.slice(0, 8)}/${run.id.slice(0, 12)}: ${error?.message || error}`);
    return { ok: false, error: error?.message || String(error) };
  });

  inFlightByRun.set(key, promise);
  const cleanup = () => {
    if (inFlightByRun.get(key) === promise) inFlightByRun.delete(key);
  };
  promise.then(cleanup, cleanup);
  return promise;
}
