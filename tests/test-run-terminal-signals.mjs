#!/usr/bin/env node
import assert from 'assert/strict';
import {
  evaluateTerminalRunDeliverablesAndOperations,
  isProviderRunCompletionEvent,
  isProviderSuccessfulTerminalPayload,
} from '../chat/run-terminal-signals.mjs';

assert.equal(
  isProviderRunCompletionEvent({
    type: 'status',
    content: 'completed',
    providerLifecycle: 'task_notification',
  }, 'claude-stream-json-bidi'),
  false,
  'Claude background task completion must not terminate the parent bidi run',
);

assert.equal(
  isProviderRunCompletionEvent({
    type: 'status',
    content: 'completed',
    providerLifecycle: 'completed',
  }, 'claude-stream-json-bidi'),
  true,
  'Claude top-level result completion should terminate the bidi run',
);

assert.equal(
  isProviderRunCompletionEvent({ type: 'status', content: 'completed' }, 'codex-app-server-json'),
  false,
  'Codex completion must carry an explicit provider lifecycle',
);

assert.equal(
  isProviderRunCompletionEvent({
    type: 'status',
    content: 'completed',
    providerLifecycle: 'completed',
    providerTurnId: 'turn-current',
  }, 'codex-app-server-json', 'turn-current'),
  true,
  'the current Codex turn completion should be accepted',
);

assert.equal(
  isProviderRunCompletionEvent({
    type: 'status',
    content: 'completed',
    providerLifecycle: 'completed',
    providerTurnId: 'turn-old',
  }, 'codex-app-server-json', 'turn-current'),
  false,
  'a stale Codex turn completion should be ignored by the observer',
);

assert.equal(
  isProviderRunCompletionEvent({ type: 'status', content: 'completed' }, 'other-runtime'),
  true,
  'other runtimes retain their existing completion behavior',
);

assert.equal(
  isProviderSuccessfulTerminalPayload({
    id: 'ragent-prompt-recover-1',
    result: { stopReason: 'end_turn' },
  }, 'agy-acp'),
  true,
  'ACP single recoverable follow-up prompt counts as terminal evidence',
);

assert.equal(
  evaluateTerminalRunDeliverablesAndOperations(
    { id: 'run-recover-ok', runtimeFamily: 'agy-acp' },
    [
      { type: 'tool_use', providerToolUseId: 'c1', toolName: 'run_command' },
      { type: 'approval_response', decision: 'denied', autoDenied: true, recoverable: true, reasonCode: 'windows_operand_unverified', reason: 'full-auto: [windows_operand_unverified] dynamic' },
      { type: 'tool_result', providerToolUseId: 'c1', operationLifecycle: 'declined', autoDenied: true },
      { type: 'tool_use', providerToolUseId: 'c2', toolName: 'run_command' },
      { type: 'tool_result', providerToolUseId: 'c2', operationLifecycle: 'completed', output: 'clean' },
      { type: 'message', role: 'assistant', content: 'Repository is clean.' },
    ],
    { structuredRuntime: true },
  ),
  null,
  'run succeeding after single recoverable denial must complete cleanly',
);

const failedAfterExhausted = evaluateTerminalRunDeliverablesAndOperations(
  { id: 'run-recover-fail', runtimeFamily: 'agy-acp' },
  [
    { type: 'tool_use', providerToolUseId: 'c1', toolName: 'run_command' },
    { type: 'approval_response', decision: 'denied', autoDenied: true, reasonCode: 'windows_operand_unverified', reason: '[windows_operand_unverified] Set-Location target invalid' },
    { type: 'tool_result', providerToolUseId: 'c1', operationLifecycle: 'declined', autoDenied: true },
  ],
  { structuredRuntime: true },
);
assert.match(failedAfterExhausted || '', /windows_operand_unverified/);

console.log('test-run-terminal-signals: ok');
