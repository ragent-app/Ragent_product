#!/usr/bin/env node
import assert from 'assert/strict';
import {
  buildEventBlockEvents,
  buildSessionDisplayEvents,
  filterSessionDisplayPushEvents,
} from '../chat/session-display-events.mjs';
import {
  createClaudeFinalizedAssistantReplayFingerprint,
  getProviderEventDedupKey,
} from '../chat/provider-event-dedup.mjs';
import {
  buildAsyncQuestionReplyText,
  extractAnsweredQuestionItemIds,
  parseAsyncQuestionItemId,
  parseAsyncQuestionReplyEnvelope,
} from '../chat/codex-async-question-reply.mjs';

const history = [
  { seq: 1, type: 'message', role: 'user', requestId: 'req-1', content: 'Inspect the timeline' },
  { seq: 2, type: 'reasoning', role: 'assistant', content: 'Reading the renderer. ' },
  { seq: 3, type: 'reasoning', role: 'assistant', content: 'Checking event identity.' },
  { seq: 4, type: 'message', role: 'assistant', runId: 'run-1', content: 'I found the first issue.' },
  { seq: 5, type: 'tool_use', role: 'assistant', runId: 'run-1', providerToolUseId: 'tool-1', toolName: 'bash', toolInput: 'rg timeline' },
  { seq: 6, type: 'tool_result', role: 'system', runId: 'run-1', providerToolUseId: 'tool-1', output: 'matches', exitCode: 0 },
  { seq: 7, type: 'message', role: 'assistant', runId: 'run-1', content: 'The operation stays between these two messages.' },
  { seq: 8, type: 'message', role: 'user', requestId: 'req-2', content: 'Continue' },
  { seq: 9, type: 'message', role: 'assistant', runId: 'run-2', content: 'Second turn.' },
];

const display = buildSessionDisplayEvents(history, { sessionRunning: false });
assert.deepEqual(
  display.map((event) => event.type),
  ['message', 'thinking_block', 'message', 'operation', 'message', 'message', 'message'],
  'the display projection must retain every visible chronological segment',
);
assert.deepEqual(
  display.map((event) => event.seq),
  [1, 2, 4, 5, 7, 8, 9],
  'layout sequence is sourced solely from durable history order',
);
assert.equal(display[1].blockEndSeq, 3, 'contiguous reasoning becomes one stable thinking entity');
assert.equal(display[3].startSeq, 5, 'an operation keeps its original tool-use position');
assert.equal(display[3].endSeq, 6, 'a result revises the operation instead of creating another row');
assert.equal(display[3].state, 'completed');
assert.equal(display[4].content, 'The operation stays between these two messages.');
assert.notEqual(
  display[2].timelineEntityId,
  display[4].timelineEntityId,
  'two assistant messages from one run are independent transcript entities',
);

const revisionHistory = [
  { seq: 1, type: 'message', role: 'assistant', streamItemId: 'provider-message-1', content: 'partial' },
  { seq: 2, type: 'message', role: 'assistant', streamItemId: 'provider-message-1', content: 'complete' },
];
const revisions = buildSessionDisplayEvents(revisionHistory);
assert.equal(revisions.length, 1, 'an explicit provider identity updates one display row');
assert.equal(revisions[0].content, 'complete');

const providerAliasHistory = [
  {
    seq: 10,
    type: 'message',
    role: 'assistant',
    runId: 'run-alias', canonicalMessageId: 'explicit-alias',
    providerItemId: 'live-item',
    content: 'The answer is',
  },
  {
    seq: 11,
    type: 'message',
    role: 'assistant',
    runId: 'run-alias', canonicalMessageId: 'explicit-alias',
    providerMessageId: 'final-message',
    content: 'The answer is ready.',
  },
];
const providerAliases = buildSessionDisplayEvents(providerAliasHistory);
assert.equal(providerAliases.length, 1, 'provider item and final message aliases must render as one durable row');
assert.equal(providerAliases[0].seq, 10, 'the first snapshot keeps the message position');
assert.equal(providerAliases[0].content, 'The answer is ready.', 'the final snapshot keeps the complete content');

const finalReplyWithPublishedAssets = buildSessionDisplayEvents([
  {
    seq: 20,
    type: 'message',
    role: 'assistant',
    runId: 'run-assets', canonicalMessageId: 'asset-answer',
    requestId: 'request-assets',
    responseId: 'response-assets',
    providerMessageId: 'final-message-assets',
    content: '正式结论：仿真验证已完成，问题定位为回调线程饥饿。',
  },
  {
    seq: 21,
    type: 'message',
    role: 'assistant',
    source: 'result_file_assets', canonicalMessageId: 'asset-answer', textMode: 'metadata',
    resultRunId: 'run-assets',
    requestId: 'request-assets',
    responseId: 'response-assets',
    content: '',
    attachments: [{ assetId: 'report-assets', originalName: 'report.md' }],
  },
]);
assert.equal(finalReplyWithPublishedAssets.length, 1, 'asset publication metadata should revise the final reply row');
assert.equal(
  finalReplyWithPublishedAssets[0].content,
  '正式结论：仿真验证已完成，问题定位为回调线程饥饿。',
  'an empty result_file_assets body must not erase the final assistant conclusion',
);
assert.equal(finalReplyWithPublishedAssets[0].attachments[0].assetId, 'report-assets');

const replayFingerprint = createClaudeFinalizedAssistantReplayFingerprint('claude-replay-session', '恢复辅助实例。');
const replayedSnapshots = buildSessionDisplayEvents([
  {
    seq: 30,
    type: 'message',
    role: 'assistant',
    runId: 'run-replay',
    provider: 'claude',
    runtimeFamily: 'claude-stream-json',
    providerSessionId: 'claude-replay-session',
    providerSnapshotKind: 'finalized-assistant',
    providerReplayFingerprint: replayFingerprint,
    content: '恢复辅助实例。',
  },
  { seq: 31, type: 'tool_use', role: 'assistant', runId: 'run-replay', providerToolUseId: 'tool-replay', toolName: 'Bash', toolInput: 'true' },
  { seq: 32, type: 'tool_result', role: 'system', runId: 'run-replay', providerToolUseId: 'tool-replay', output: 'ok', exitCode: 0 },
  {
    seq: 33,
    type: 'message',
    role: 'assistant',
    runId: 'run-replay',
    provider: 'claude',
    runtimeFamily: 'claude-stream-json',
    providerSessionId: 'claude-replay-session',
    providerSnapshotKind: 'finalized-assistant',
    providerReplayFingerprint: replayFingerprint,
    content: '恢复辅助实例。',
  },
]);
assert.equal(
  replayedSnapshots.filter((event) => event.type === 'message').length,
  1,
  'a persisted Claude replay fingerprint merges duplicate snapshots even when an operation separates them',
);
assert.equal(
  replayedSnapshots.filter((event) => event.type === 'operation').length,
  1,
  'cross-boundary replay merging keeps the original operation visible',
);

const legacyReplayedSnapshots = buildSessionDisplayEvents([
  {
    seq: 34,
    type: 'message',
    role: 'assistant',
    runId: 'run-legacy-replay',
    provider: 'claude',
    runtimeFamily: 'claude-stream-json',
    providerSessionId: 'claude-legacy-session',
    content: '旧记录也应去重。',
  },
  { seq: 35, type: 'tool_use', role: 'assistant', runId: 'run-legacy-replay', providerToolUseId: 'tool-legacy', toolName: 'Bash', toolInput: 'true' },
  { seq: 36, type: 'tool_result', role: 'system', runId: 'run-legacy-replay', providerToolUseId: 'tool-legacy', output: 'ok', exitCode: 0 },
  {
    seq: 37,
    type: 'message',
    role: 'assistant',
    runId: 'run-legacy-replay',
    provider: 'claude',
    runtimeFamily: 'claude-stream-json',
    providerSessionId: 'claude-legacy-session',
    content: '旧记录也应去重。',
  },
]);
assert.equal(
  legacyReplayedSnapshots.filter((event) => event.type === 'message').length,
  2,
  'legacy content alone cannot prove that two separate events are the same message',
);

const distinctSameText = buildSessionDisplayEvents([
  { seq: 40, type: 'message', role: 'assistant', runId: 'run-distinct', provider: 'claude', providerSessionId: 'claude-distinct', providerMessageId: 'message-a', content: '同样的正文。' },
  { seq: 41, type: 'message', role: 'assistant', runId: 'run-distinct', provider: 'claude', providerSessionId: 'claude-distinct', providerMessageId: 'message-b', content: '同样的正文。' },
]);
assert.equal(distinctSameText.length, 2, 'same text with distinct provider identities must remain visible as two messages');

// Claude finalized-assistant snapshots carry an explicit providerSnapshotKind
// marker. Relays re-emit such snapshots under a fresh message/frame id, so
// within one unbroken assistant segment of one run the marker unlocks
// bounded revision collapse (identical / contained / shifted-overlap bodies)
// without ever applying global text dedup to unmarked rows.
const claudeSnapshot = (seq, runId, messageId, content, extra = {}) => ({
  seq,
  type: 'message',
  role: 'assistant',
  runId,
  provider: 'claude',
  runtimeFamily: 'claude-stream-json',
  providerMessageId: messageId,
  providerSnapshotKind: 'finalized-assistant',
  providerSnapshot: true,
  providerSnapshotComplete: true,
  content,
  ...extra,
});

const markedIdenticalTwins = buildSessionDisplayEvents([
  claudeSnapshot(50, 'run-twins', 'msg-a', '同样的快照重发。'),
  claudeSnapshot(51, 'run-twins', 'msg-b', '同样的快照重发。'),
]);
assert.equal(markedIdenticalTwins.length, 2, 'distinct upstream ids remain distinct even with identical snapshot bodies');
assert.equal(markedIdenticalTwins[0].seq, 50, 'the first snapshot keeps the timeline position');
assert.equal(markedIdenticalTwins[0].content, '同样的快照重发。');

const shiftedReemission = buildSessionDisplayEvents([
  claudeSnapshot(52, 'run-shift', 'msg-c', 'Smoke replay 现在可以顺利通过了：状态 completed，任务 #1 已完成。'),
  claudeSnapshot(53, 'run-shift', 'msg-d', '可以顺利通过了：状态 completed，任务 #1 已完成。现在继续预处理确定性检查，并定位障碍物张量的代码路径。'),
]);
assert.equal(shiftedReemission.length, 2, 'overlapping text cannot establish a revision identity');
assert.equal(
  shiftedReemission[1].content,
  '可以顺利通过了：状态 completed，任务 #1 已完成。现在继续预处理确定性检查，并定位障碍物张量的代码路径。',
  'the longer revision body survives the collapse',
);

const unrelatedMarkedPair = buildSessionDisplayEvents([
  claudeSnapshot(54, 'run-unrel', 'msg-e', '第一条独立结论。'),
  claudeSnapshot(55, 'run-unrel', 'msg-f', '第二条不同方向的结论。'),
]);
assert.equal(unrelatedMarkedPair.length, 2, 'unrelated consecutive snapshots stay separate');

const userBoundarySeparates = buildSessionDisplayEvents([
  claudeSnapshot(56, 'run-bound', 'msg-g', '边界前的一段结论。'),
  { seq: 57, type: 'message', role: 'user', content: '继续' },
  claudeSnapshot(58, 'run-bound', 'msg-h', '边界前的一段结论。'),
]);
assert.equal(userBoundarySeparates.length, 3, 'a user message seals the snapshot chain even for identical bodies');

const thinkingBetween = buildSessionDisplayEvents([
  claudeSnapshot(59, 'run-think', 'msg-i', '推理后的同一段结论。'),
  { seq: 60, type: 'thinking_block', role: 'assistant', state: 'completed', content: '思考内容', blockStartSeq: 60, blockEndSeq: 60 },
  claudeSnapshot(61, 'run-think', 'msg-j', '推理后的同一段结论。'),
]);
assert.equal(
  thinkingBetween.filter((event) => event.type === 'message').length,
  2,
  'thinking does not make distinct upstream message ids aliases',
);

const markedSameIdRevision = buildSessionDisplayEvents([
  claudeSnapshot(62, 'run-grow', 'msg-k', 'Part one.'),
  claudeSnapshot(63, 'run-grow', 'msg-k', 'Part one. Part two.'),
]);
assert.equal(markedSameIdRevision.length, 1, 'same-id accumulating snapshots keep merging through the scope path');
assert.equal(markedSameIdRevision[0].content, 'Part one. Part two.');

const attachmentHistory = [
  { seq: 1, type: 'message', role: 'assistant', content: 'The file is ready.', attachments: [{ assetId: 'file-1', originalName: 'report.csv' }] },
];
const attachmentDisplay = buildSessionDisplayEvents(attachmentHistory);
assert.equal(attachmentDisplay.length, 1, 'attachments remain at their message position instead of moving to the end of a turn');
assert.equal(attachmentDisplay[0].attachments[0].assetId, 'file-1');

const hiddenPrompt = { seq: 2, type: 'message', role: 'system', systemPromptKey: 'agent.perMessageSystemPrompt', content: 'internal' };
const visible = buildSessionDisplayEvents([
  { seq: 1, type: 'message', role: 'user', content: 'hello' },
  hiddenPrompt,
  { seq: 3, type: 'status', role: 'system', content: 'thinking' },
  { seq: 4, type: 'status', role: 'system', content: 'Preparing environment' },
]);
assert.deepEqual(visible.map((event) => event.seq), [1, 4], 'internal prompts and transport-only status records stay outside the timeline');

const compacted = buildSessionDisplayEvents([
  { seq: 1, type: 'message', role: 'user', content: 'hello' },
  { seq: 2, type: 'context_barrier', role: 'system', content: 'Internal context marker' },
  { seq: 3, type: 'message', role: 'assistant', source: 'context_compaction_handoff', content: 'Internal handoff' },
  { seq: 4, type: 'message', role: 'assistant', content: 'Visible answer' },
]);
assert.deepEqual(compacted.map((event) => event.seq), [1, 4], 'compaction internals must not appear as conversation messages');

const plan = '<ragent-collaboration-plan>{"schemaVersion":1}</ragent-collaboration-plan>';
const pushed = [
  ...filterSessionDisplayPushEvents([{ type: 'text_delta', role: 'assistant', runId: 'run-live', text: `Visible ${plan.slice(0, 18)}` }]),
  ...filterSessionDisplayPushEvents([{ type: 'text_delta', role: 'assistant', runId: 'run-live', text: `${plan.slice(18)} tail` }]),
];
assert.deepEqual(pushed.map((event) => event.text), ['Visible ', ' tail'], 'live protocol control blocks remain hidden across delta boundaries');

const [approved] = filterSessionDisplayPushEvents([{
  type: 'approved_action_batch_request',
  batchId: 'batch-1',
  actions: [{ actionId: 'act-1', operation: 'agent.create', agentPayload: { systemPrompt: 'private' }, semanticProjection: { proof: 'private' } }],
}]);
assert.equal(approved.actions[0].agentPayload, undefined, 'executor payload is removed from client projection');
assert.equal(approved.actions[0].semanticProjection, undefined, 'semantic proof is removed from client projection');

const block = buildEventBlockEvents(history, 2, 6);
assert.deepEqual(block.map((event) => event.type), ['reasoning', 'reasoning', 'message', 'tool_use', 'tool_result']);

const regeneratedDisplay = buildSessionDisplayEvents([
  { seq: 1, type: 'message', role: 'user', requestId: 'req-orig', runId: 'run-orig', content: 'Original prompt' },
  { seq: 2, type: 'message', role: 'assistant', requestId: 'req-orig', runId: 'run-orig', content: 'Old answer' },
  {
    seq: 3,
    type: 'run_regenerate',
    timestamp: 1700000000123,
    requestId: 'edit-1',
    runId: 'run-edit-1',
    parentRequestId: 'req-orig',
    parentRunId: 'run-orig',
    state: 'accepted',
    editResend: true,
    prompt: 'Edited prompt',
    images: [{ filename: 'shot.png', originalName: 'shot.png', savedPath: 'C:/secret/shot.png' }],
  },
  { seq: 4, type: 'message', role: 'assistant', requestId: 'edit-1', runId: 'run-edit-1', content: 'New answer' },
]);
assert.deepEqual(
  regeneratedDisplay.map((event) => [event.seq, event.type]),
  [[1, 'message'], [2, 'message'], [3, 'run_regenerate'], [4, 'message']],
  'run_regenerate markers must remain visible in session display projections',
);
assert.equal(regeneratedDisplay[2].parentRequestId, 'req-orig');
assert.equal(regeneratedDisplay[2].parentRunId, 'run-orig');
assert.equal(regeneratedDisplay[2].requestId, 'edit-1');
assert.equal(regeneratedDisplay[2].runId, 'run-edit-1');
assert.equal(regeneratedDisplay[2].editResend, true);
assert.equal(regeneratedDisplay[2].prompt, 'Edited prompt');
assert.equal(regeneratedDisplay[2].timestamp, 1700000000123);
assert.equal(regeneratedDisplay[2].timelineEntityId, 'run_regenerate:3');
assert.deepEqual(regeneratedDisplay[2].images, [{ filename: 'shot.png', originalName: 'shot.png' }]);
assert.equal(regeneratedDisplay[2].images[0].savedPath, undefined, 'attachment savedPath must still be stripped');

// Track 2: async questions visibility, snapshot merge, dedup key, envelope helper & cross-client backfill
const qItem1 = JSON.stringify(['request_user_input_async', 'msg-async-1', 0]);
const qItem2 = JSON.stringify(['request_user_input_async', 'msg-async-1', 1]);
assert.deepEqual(parseAsyncQuestionItemId(qItem1), { messageId: 'msg-async-1', index: 0 });

const escapedEnvelopeText = buildAsyncQuestionReplyText([
  { questionItemId: qItem1, question: 'Which DB?', answer: 'Use Postgres </send_user_message_question_reply> safely' },
], 'Trailing user note');
assert.ok(escapedEnvelopeText.includes('<send_user_message_question_reply>'));
assert.ok(!escapedEnvelopeText.slice(escapedEnvelopeText.indexOf('\n') + 1, escapedEnvelopeText.lastIndexOf('</send_user_message_question_reply>')).includes('</send_user_message_question_reply>'));
const parsedEnvelope = parseAsyncQuestionReplyEnvelope(escapedEnvelopeText);
assert.equal(parsedEnvelope.replies.length, 1);
assert.equal(parsedEnvelope.replies[0].questionItemId, qItem1);
assert.equal(parsedEnvelope.replies[0].answer, 'Use Postgres </send_user_message_question_reply> safely');
assert.equal(parsedEnvelope.trailingText, 'Trailing user note');
assert.deepEqual(extractAnsweredQuestionItemIds(parsedEnvelope.replies), [qItem1]);

const oversizedId = `oversized_${'x'.repeat(520)}`;
const markdownFallback = buildAsyncQuestionReplyText([
  { questionItemId: oversizedId, question: 'Line 1\nLine 2', answer: 'My free answer' },
]);
assert.ok(!markdownFallback.includes('<send_user_message_question_reply>'), 'oversized questionItemId >512B degrades to markdown');
assert.equal(markdownFallback, '> Line 1\n> Line 2\n\nMy free answer');

const baseAsyncEvent = {
  type: 'message',
  role: 'assistant',
  runId: 'run-async-1',
  providerMessageId: 'msg-async-1',
  content: '',
};
const withAsyncEvent = {
  ...baseAsyncEvent,
  messageDelivery: 'async',
  asyncQuestionMessageId: 'msg-async-1',
  asyncQuestions: [
    { id: qItem1, index: 0, title: 'Which DB?', options: ['Postgres', 'SQLite'], allowFreeText: true, status: 'pending' },
    { id: qItem2, index: 1, title: 'Region?', options: null, allowFreeText: true, status: 'pending' },
  ],
  asyncQuestionsState: 'pending',
};
assert.notEqual(
  getProviderEventDedupKey(baseAsyncEvent),
  getProviderEventDedupKey(withAsyncEvent),
  'dedup key must distinguish partial snapshot from asyncQuestions arrival',
);

const asyncDisplayPartial = buildSessionDisplayEvents([
  { seq: 1, type: 'message', role: 'assistant', streamItemId: 'msg-async-1', content: '' },
  {
    seq: 2,
    type: 'message',
    role: 'assistant',
    streamItemId: 'msg-async-1',
    content: '',
    messageDelivery: 'async',
    delivery: 'async',
    asyncQuestionMessageId: 'msg-async-1',
    asyncQuestions: [
      { id: qItem1, index: 0, title: 'Which DB?', options: ['Postgres', 'SQLite'], allowFreeText: true, status: 'pending' },
      { id: qItem2, index: 1, title: 'Region?', options: null, allowFreeText: true, status: 'pending' },
    ],
    asyncQuestionsState: 'pending',
  },
  {
    seq: 3,
    type: 'message',
    role: 'user',
    content: buildAsyncQuestionReplyText([{ questionItemId: qItem1, question: 'Which DB?', answer: 'Postgres' }]),
  },
]);
assert.equal(asyncDisplayPartial.length, 2, 'empty-text async question snapshot remains visible and merges by streamItemId');
assert.equal(asyncDisplayPartial[0].messageDelivery, 'async');
assert.equal(asyncDisplayPartial[0].asyncQuestionsState, 'partial');
assert.equal(asyncDisplayPartial[0].asyncQuestions[0].status, 'answered');
assert.equal(asyncDisplayPartial[0].asyncQuestions[0].answeredText, 'Postgres');
assert.equal(asyncDisplayPartial[0].asyncQuestions[1].status, 'pending');

const asyncDisplayComplete = buildSessionDisplayEvents([
  {
    seq: 1,
    type: 'message',
    role: 'assistant',
    providerMessageId: 'msg-async-1',
    content: 'Quick questions:',
    messageDelivery: 'async',
    asyncQuestionMessageId: 'msg-async-1',
    asyncQuestions: [
      { id: qItem1, index: 0, title: 'Which DB?', status: 'pending' },
      { id: qItem2, index: 1, title: 'Region?', status: 'pending' },
    ],
  },
  {
    seq: 2,
    type: 'message',
    role: 'user',
    content: 'Answered via structured field',
    asyncQuestionReplies: [
      { questionItemId: qItem1, question: 'Which DB?', answer: 'SQLite' },
      { questionItemId: qItem2, question: 'Region?', answer: 'ap-east' },
    ],
  },
]);
assert.equal(asyncDisplayComplete[0].asyncQuestionsState, 'answered');
assert.deepEqual(asyncDisplayComplete[0].asyncQuestions.map((q) => [q.status, q.answeredText]), [
  ['answered', 'SQLite'],
  ['answered', 'ap-east'],
]);

const [liveUserPush] = filterSessionDisplayPushEvents([
  {
    type: 'message',
    role: 'user',
    content: buildAsyncQuestionReplyText([{ questionItemId: qItem2, question: 'Region?', answer: 'us-west' }]),
  },
]);
assert.deepEqual(liveUserPush.answeredQuestionItemIds, [qItem2]);

// Defect #3: Coalesce duplicate plan events by planId and hide matching assistant markdown,
// while preserving distinct progress plans across runs.
{
  const planBody = '1. Inspect ACP replay\n2. Fix policy inheritance';
  const planDisplay = buildSessionDisplayEvents([
    { seq: 1, type: 'message', role: 'user', runId: 'run-plan-1', content: 'Make a plan' },
    { seq: 2, type: 'message', role: 'assistant', runId: 'run-plan-1', content: planBody },
    { seq: 3, type: 'plan', role: 'assistant', runId: 'run-plan-1', planId: 'plan-dup-1', planIntent: 'proposal', state: 'awaiting_decision', bodyMarkdown: planBody },
    { seq: 4, type: 'plan', role: 'assistant', runId: 'run-plan-1', planId: 'plan-dup-1', planIntent: 'proposal', state: 'superseded', bodyMarkdown: planBody },
    { seq: 5, type: 'plan', role: 'assistant', runId: 'run-prog-1', planId: 'shared-prog', planIntent: 'progress', state: 'executing', items: [{ step: 'A' }] },
    { seq: 6, type: 'plan', role: 'assistant', runId: 'run-prog-2', planId: 'shared-prog', planIntent: 'progress', state: 'completed', items: [{ step: 'A', completed: true }] },
  ]);
  const proposals = planDisplay.filter((e) => e.type === 'plan' && e.planId === 'plan-dup-1');
  assert.equal(proposals.length, 1, 'same planId proposal must coalesce into one plan card');
  assert.equal(proposals[0].seq, 3, 'coalesced plan card keeps earliest seq position');
  assert.equal(proposals[0].state, 'superseded', 'coalesced plan card adopts latest state');
  assert.equal(
    planDisplay.filter((e) => e.type === 'message' && e.role === 'assistant').length,
    0,
    'assistant message duplicating native plan bodyMarkdown in same run must be suppressed',
  );
  assert.equal(
    planDisplay.filter((e) => e.type === 'plan' && e.planId === 'shared-prog').length,
    2,
    'progress plans across distinct runs keep separate cards',
  );

  const wrappedPlanDisplay = buildSessionDisplayEvents([
    { seq: 1, type: 'message', role: 'user', runId: 'run-plan-wrap', content: 'Plan it' },
    { seq: 2, type: 'message', role: 'assistant', runId: 'run-plan-wrap', content: `Here is the plan:\n<proposed_plan>\n${planBody}\n</proposed_plan>` },
    { seq: 3, type: 'plan', role: 'assistant', runId: 'run-plan-wrap', planId: 'plan-wrap-1', planIntent: 'proposal', state: 'awaiting_decision', bodyMarkdown: planBody },
  ]);
  assert.equal(
    wrappedPlanDisplay.filter((e) => e.type === 'message' && e.role === 'assistant').length,
    0,
    'assistant message wrapping <proposed_plan> matching plan bodyMarkdown must be suppressed',
  );
}

// Defect #6C: collectUnresolvedAssistantFileReferences ignores source #L anchors,
// internal plan scratch files, directories, and existing external file:// citations (including %20) on Windows/POSIX.
{
  const { mkdtempSync, writeFileSync, rmSync } = await import('fs');
  const { tmpdir } = await import('os');
  const { join } = await import('path');
  const { pathToFileURL } = await import('url');
  const { collectUnresolvedAssistantFileReferences, isPathWithinRoot } = await import('../chat/session-result-files.mjs');
  const workDir = mkdtempSync(join(tmpdir(), 'ragent-rf-filter-work-'));
  const extDir = mkdtempSync(join(tmpdir(), 'ragent-rf-filter-ext-'));
  try {
    const extFile = join(extDir, 'external-notes.md');
    const spacedFile = join(extDir, 'my notes.md');
    writeFileSync(extFile, '# External notes\n', 'utf8');
    writeFileSync(spacedFile, '# Spaced notes\n', 'utf8');
    assert.equal(isPathWithinRoot(extFile, extDir), true, 'isPathWithinRoot must work on native platform separators');
    const failures = await collectUnresolvedAssistantFileReferences(
      { folder: workDir },
      [
        {
          type: 'message',
          role: 'assistant',
          seq: 10,
          content: [
            `Reviewed [external-notes.md](${pathToFileURL(extFile).href}), [my notes.md](${pathToFileURL(spacedFile).href}), [folder](${pathToFileURL(extDir).href}), and [code.mjs](${pathToFileURL(extFile).href}#L10-L20).`,
            'Drafted [implementation_plan.md](implementation_plan.md).',
            'Missing deliverable: [report](../outside-missing-deliverable.pdf).',
          ].join('\n'),
        },
      ],
    );
    assert.deepEqual(
      failures.map((f) => f.candidate),
      ['../outside-missing-deliverable.pdf'],
      'should suppress external/directory/source/plan noise while keeping genuine unresolved deliverable links',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(extDir, { recursive: true, force: true });
  }
}

console.log('test-session-display-events: ok');
