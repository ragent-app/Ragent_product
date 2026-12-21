import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runGenerator } from '../scripts/generate-design-tokens.mjs';
import { buildRunActivityProjection } from '../chat/run-activity-projection.mjs';

const rootDir = resolve(import.meta.dirname, '..');

function testDesignTokensInSync() {
  const { stale } = runGenerator({ check: true });
  assert.deepEqual(stale, [], `Design token outputs are out of date: ${stale.join(', ')}`);
  const tokens = JSON.parse(readFileSync(resolve(rootDir, 'shared/chat-tokens.json'), 'utf8'));
  const css = readFileSync(resolve(rootDir, 'static/web-remote/chat-tokens.generated.css'), 'utf8');
  const kt = readFileSync(
    resolve(rootDir, 'android/core/designsystem/src/main/java/com/andysagent/ragent/core/designsystem/ChatDesignTokens.kt'),
    'utf8',
  );
  assert.ok(css.includes(`--ragent-bubble-outer-corner: ${tokens.userBubble.outerCorner}px;`));
  assert.ok(css.includes(`--ragent-bubble-inner-corner: ${tokens.userBubble.innerCorner}px;`));
  assert.ok(css.includes(`--ragent-bubble-pad-x: ${tokens.userBubble.horizontalPadding}px;`));
  assert.ok(css.includes(`--ragent-bubble-min-height: ${tokens.userBubble.minHeight}px;`));
  assert.ok(css.includes(`--ragent-bubble-group-gap: ${tokens.userBubble.groupGap}px;`));
  assert.ok(kt.includes(`UserBubbleOuterCorner = ${tokens.userBubble.outerCorner}.dp`));
  assert.ok(kt.includes(`UserBubbleInnerCorner = ${tokens.userBubble.innerCorner}.dp`));
  assert.ok(kt.includes(`UserBubbleHorizontalPadding = ${tokens.userBubble.horizontalPadding}.dp`));
  assert.ok(kt.includes(`UserBubbleMinHeight = ${tokens.userBubble.minHeight}.dp`));
  assert.ok(kt.includes(`UserBubbleGroupGap = ${tokens.userBubble.groupGap}.dp`));
}

function testConcurrentOperationCountAndDescriptionScope() {
  const events = [
    // Other run operation: must be ignored
    { type: 'operation', operationId: 'op-old', runId: 'run-old', state: 'running', startSeq: 1, title: 'Old op' },
    // Orphan operation in current run: must be excluded
    {
      type: 'operation',
      operationId: 'op-orphan',
      runId: 'run-cur',
      state: 'running',
      startSeq: 2,
      title: 'Orphan',
      diagnostics: [{ code: 'orphan_operation' }],
    },
    // Completed op in current run: must not inflate active count
    { type: 'operation', operationId: 'op-done', runId: 'run-cur', state: 'completed', startSeq: 3, title: 'Done' },
    // Two active attributable ops in current run
    {
      type: 'operation',
      operationId: 'op-1',
      runId: 'run-cur',
      state: 'running',
      startSeq: 4,
      toolCall: { kind: 'read', title: 'Read', input: { file_path: '/work/a.js' } },
      presentation: {
        kind: 'read',
        labelKind: 'read',
        subject: 'a.js',
        detail: '/work/a.js',
        activityDescription: 'Reading configuration file',
        activityDescriptionSource: 'provider_title',
        activityDescriptionSeq: 4,
      },
    },
    {
      type: 'operation',
      operationId: 'op-2',
      runId: 'run-cur',
      state: 'running',
      startSeq: 5,
      toolCall: { kind: 'execute', title: 'Bash', input: { command: 'npm test', description: 'Run project tests' } },
      presentation: {
        kind: 'execute',
        labelKind: 'execute',
        subject: 'npm test',
        detail: 'npm test',
        activityDescription: 'Run project tests',
        activityDescriptionSource: 'tool_input_description',
        activityDescriptionSeq: 5,
      },
    },
  ];

  const projected = buildRunActivityProjection(events, {
    sessionRunning: true,
    run: { id: 'run-cur', state: 'working', startedAt: Date.now() - 3000 },
  });
  assert.equal(projected.operationId, 'op-2');
  assert.equal(projected.activeOperationCount, 2);
  assert.equal(projected.activityDescription, 'Run project tests');
  assert.equal(projected.activityDescriptionSource, 'tool_input_description');
  assert.equal(projected.activityDescriptionSeq, 5);
}

function testWebRemoteStatusHeaderMarkupAndNoBottomLiveRow() {
  const chatView = readFileSync(resolve(rootDir, 'static/web-remote/chat-view.js'), 'utf8');
  const html = readFileSync(resolve(rootDir, 'static/web-remote/index.html'), 'utf8');
  assert.ok(html.includes('./chat-tokens.generated.css'), 'index.html must include chat-tokens.generated.css');
  assert.ok(chatView.includes('turn-status-header'), 'chat-view.js must render unified turn-status-header');
  assert.ok(!chatView.includes("live.className = 'live-thinking-row'"), 'chat-view.js must not render bottom live-thinking-row');
}

testDesignTokensInSync();
testConcurrentOperationCountAndDescriptionScope();
testWebRemoteStatusHeaderMarkupAndNoBottomLiveRow();
console.log('test-chat-phase3-status-and-tokens: ok');
