import assert from 'node:assert/strict';
import {
  buildActionSummaryPrompt,
  collectOperationsNeedingActionSummary,
  isActionSummaryEnabled,
  parseActionSummaryBatchResponse,
  runActionSummaryBatch,
} from '../chat/action-summary-fallback.mjs';
import { buildOperationProjection } from '../chat/operation-projection.mjs';

const prevEnv = process.env.RAGENT_ACTION_SUMMARIES;
delete process.env.RAGENT_ACTION_SUMMARIES;
assert.equal(isActionSummaryEnabled(), true, 'action summary fallback is enabled by default');
process.env.RAGENT_ACTION_SUMMARIES = '0';
assert.equal(isActionSummaryEnabled(), false, 'RAGENT_ACTION_SUMMARIES=0 disables action summary fallback');
delete process.env.RAGENT_ACTION_SUMMARIES;

const events = [
  {
    seq: 1,
    runId: 'run-1',
    type: 'tool_use',
    toolName: 'Bash',
    toolInput: JSON.stringify({ command: 'cat package.json', description: 'Read package manifest' }),
    activityDescription: 'Read package manifest',
    activityDescriptionSource: 'tool_input_description',
    providerToolUseId: 'tu-native',
    operationLifecycle: 'started',
  },
  {
    seq: 2,
    runId: 'run-1',
    type: 'tool_result',
    toolName: 'Bash',
    providerToolUseId: 'tu-native',
    output: '{}',
    exitCode: 0,
    operationLifecycle: 'completed',
  },
  {
    seq: 3,
    runId: 'run-1',
    type: 'tool_use',
    toolName: 'Bash',
    toolInput: JSON.stringify({ command: 'pwsh -Command "Get-Process node | Select-Object -First 3"' }),
    providerToolUseId: 'tu-raw',
    operationLifecycle: 'started',
  },
  {
    seq: 4,
    runId: 'run-1',
    type: 'tool_result',
    toolName: 'Bash',
    providerToolUseId: 'tu-raw',
    output: 'node 1234',
    exitCode: 0,
    operationLifecycle: 'completed',
  },
  {
    seq: 5,
    runId: 'run-2',
    type: 'tool_use',
    toolName: 'Bash',
    toolInput: JSON.stringify({ command: 'git status' }),
    providerToolUseId: 'tu-other-run',
    operationLifecycle: 'started',
  },
];

const projected = buildOperationProjection(events.filter((e) => e.runId === 'run-1')).operations;
const missing = collectOperationsNeedingActionSummary(projected);
assert.equal(missing.length, 1, 'should skip operation with native description and operations from other runs');
assert.equal(missing[0].providerToolUseId, 'tu-raw');

const prompt = buildActionSummaryPrompt(missing);
assert.match(prompt, /operationId/);
assert.match(prompt, /Get-Process node/);

const parsed = parseActionSummaryBatchResponse([
  '```json',
  JSON.stringify({
    [missing[0].operationId]: '检查当前运行的 Node 进程',
    'unknown-op': 'Should be ignored',
  }),
  '```',
].join('\n'), missing);
assert.deepEqual(parsed, [{
  operationId: missing[0].operationId,
  providerToolUseId: 'tu-raw',
  summary: '检查当前运行的 Node 进程',
}]);

const appended = [];
let invalidatedSession = null;
const batchResult = await runActionSummaryBatch({
  session: { id: 'sess-1', tool: 'codex', model: 'gpt-5' },
  run: { id: 'run-1', tool: 'codex', model: 'gpt-5' },
  events,
  promptRunner: async () => JSON.stringify({
    [missing[0].operationId]: '检查前三个 Node 进程状态',
  }),
  appendEvent: async (_sid, evt) => {
    appended.push(evt);
  },
  broadcastSessionInvalidation: (sid) => {
    invalidatedSession = sid;
  },
});

assert.equal(batchResult.ok, true);
assert.equal(batchResult.count, 1);
assert.equal(invalidatedSession, 'sess-1');
assert.equal(appended.length, 1);
assert.equal(appended[0].type, 'tool_summary');
assert.equal(appended[0].targetOperationId, missing[0].operationId);
assert.equal(appended[0].providerToolUseId, 'tu-raw');
assert.equal(appended[0].summarySource, 'ai_action_summary');
assert.equal(appended[0].summary, '检查前三个 Node 进程状态');

if (prevEnv !== undefined) process.env.RAGENT_ACTION_SUMMARIES = prevEnv;
console.log('test-action-summary-fallback: ok');
