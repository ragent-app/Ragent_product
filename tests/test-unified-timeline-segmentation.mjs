#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createCodexAppServerAdapter } from '../chat/adapters/codex-app-server.mjs';
import { createClaudeAdapter } from '../chat/adapters/claude.mjs';
import { createClaudeBidiAdapter } from '../chat/adapters/claude-bidi.mjs';
import { buildClaudeBidiUserMessage } from '../chat/claude-bidi-protocol.mjs';
import { getProviderEventDedupKey } from '../chat/provider-event-dedup.mjs';
import { buildSessionDisplayEvents } from '../chat/session-display-events.mjs';
import {
  buildRunInputConfirmationIndex,
  normalizeDeliveryState,
  projectOrderedTimelineEntries,
} from '../chat/timeline-projection-core.mjs';
import {
  groupEventsIntoRunTurns,
  mergeIncomingTimelineEvents,
  projectAssistantTimelineEntries,
  reconcilePendingInputs,
} from '../static/web-remote/timeline-order.js';

// 1. Adapter wire parsing: Codex userMessage + ragent.input_delivery + dedup
{
  const codex = createCodexAppServerAdapter();
  const dispatched = codex.parseLine(JSON.stringify({
    type: 'ragent.input_delivery',
    provider: 'codex',
    steerId: 'steer-1',
    requestId: 'req-steer-1',
    nativeInputId: 'req-steer-1',
    deliveryState: 'pending_acceptance',
    confirmationSource: 'codex_turn_steer_dispatched',
  }));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].type, 'input_confirmation');
  assert.equal(dispatched[0].deliveryState, 'pending_acceptance');

  const nativeItem = codex.parseLine(JSON.stringify({
    method: 'item/started',
    params: {
      threadId: 'thr-1',
      turnId: 'turn-1',
      item: { id: 'um-1', type: 'userMessage', clientId: 'req-steer-1', content: [] },
    },
  }));
  assert.equal(nativeItem.length, 1);
  assert.equal(nativeItem[0].type, 'input_confirmation');
  assert.equal(nativeItem[0].deliveryState, 'accepted');
  assert.equal(nativeItem[0].confirmationSource, 'codex_user_message');
  assert.equal(nativeItem[0].requestId, 'req-steer-1');
  assert.equal(nativeItem[0].nativeInputId, 'um-1');

  const dupItem = codex.parseLine(JSON.stringify({
    method: 'item/completed',
    params: {
      threadId: 'thr-1',
      turnId: 'turn-1',
      item: { id: 'um-1', type: 'userMessage', clientId: 'req-steer-1', content: [] },
    },
  }));
  assert.equal(
    getProviderEventDedupKey({ ...nativeItem[0], runId: 'run-1' }),
    getProviderEventDedupKey({ ...dupItem[0], runId: 'run-1' }),
    'item/started and item/completed userMessage confirmations must dedup to one key',
  );
}

// 2. Claude Bidi protocol + adapter UUID confirmations
{
  const envelope = buildClaudeBidiUserMessage({ text: 'steer', sessionId: 's1', uuid: 'req-claude-1' });
  assert.equal(envelope.uuid, 'req-claude-1');

  const bidi = createClaudeBidiAdapter();
  const replayed = bidi.parseLine(JSON.stringify({
    type: 'user',
    uuid: 'req-claude-1',
    isReplay: true,
    message: { role: 'user', content: 'steer' },
  }));
  assert.equal(replayed[0].type, 'input_confirmation');
  assert.equal(replayed[0].deliveryState, 'replayed');
  assert.equal(replayed[0].confirmationSource, 'claude_replay');

  const multiUuidEvents = bidi.parseLine(JSON.stringify({
    type: 'assistant',
    user_message_uuids: ['req-claude-1', 'req-claude-2'],
    message: { id: 'msg-after', role: 'assistant', content: [{ type: 'text', text: 'Answering both steers' }] },
  }));
  assert.equal(multiUuidEvents[0].type, 'input_confirmation');
  assert.deepEqual(multiUuidEvents[0].nativeInputIds, ['req-claude-1', 'req-claude-2']);
  assert.equal(multiUuidEvents[1].type, 'message');
  assert.equal(multiUuidEvents[1].role, 'assistant');
}

// 3. Codex active-run steer: pending_acceptance stays BELOW continuing old segment,
//    then promotes in place to its accepted boundary and seals snapshot merging.
{
  const historyBeforeAccept = [
    { seq: 1, type: 'message', role: 'user', runId: 'run-codex', requestId: 'req-0', content: 'Analyze repo' },
    { seq: 2, type: 'message', role: 'assistant', runId: 'run-codex', providerMessageId: 'am-0', content: 'First part' },
    {
      seq: 3,
      type: 'message',
      role: 'user',
      runId: 'run-codex',
      requestId: 'req-steer-1',
      steerId: 'steer-1',
      deliveryState: 'pending_acceptance',
      source: 'codex-app-server-steer',
      content: 'Also check tests',
    },
    { seq: 4, type: 'message', role: 'assistant', runId: 'run-codex', providerMessageId: 'am-0', content: 'First part continued' },
  ];
  const pendingDisplay = buildSessionDisplayEvents(historyBeforeAccept, {
    sessionRunning: true,
    activeRunId: 'run-codex',
  });
  assert.deepEqual(
    pendingDisplay.map((e) => `${e.role}:${e.content}`),
    ['user:Analyze repo', 'assistant:First part continued', 'user:Also check tests'],
    'while pending_acceptance, continuing first segment stays ABOVE the steered user bubble and merges cleanly',
  );
  assert.equal(pendingDisplay[2].deliveryState, 'pending_acceptance');

  const historyAfterAccept = [
    ...historyBeforeAccept,
    {
      seq: 5,
      type: 'input_confirmation',
      runId: 'run-codex',
      requestId: 'req-steer-1',
      nativeInputId: 'um-1',
      deliveryState: 'accepted',
      confirmationSource: 'codex_user_message',
    },
    { seq: 6, type: 'message', role: 'assistant', runId: 'run-codex', providerMessageId: 'am-1', content: 'Sure, test results:' },
  ];
  const acceptedDisplay = buildSessionDisplayEvents(historyAfterAccept, {
    sessionRunning: true,
    activeRunId: 'run-codex',
  });
  assert.deepEqual(
    acceptedDisplay.map((e) => `${e.role}:${e.content}`),
    [
      'user:Analyze repo',
      'assistant:First part continued',
      'user:Also check tests',
      'assistant:Sure, test results:',
    ],
    'once native userMessage confirms acceptance at seq 5, Segment 0 stays above steer and Segment 1 opens below',
  );
  assert.equal(acceptedDisplay[2].deliveryState, 'accepted');
  assert.equal(acceptedDisplay[2].segmentId, 'seg:run-codex:1');
  assert.equal(acceptedDisplay[3].segmentId, 'seg:run-codex:1');
}

// 4. Claude legacy isReplay-only must NOT split old generation until new assistant block arrives
{
  const replayOnlyBeforeNewGen = [
    { seq: 1, type: 'message', role: 'user', runId: 'run-cl', requestId: 'r0', content: 'Q1' },
    { seq: 2, type: 'message', role: 'assistant', runId: 'run-cl', providerMessageId: 'cl-1', content: 'Start ' },
    {
      seq: 3,
      type: 'message',
      role: 'user',
      runId: 'run-cl',
      requestId: 'r1',
      deliveryState: 'pending_acceptance',
      source: 'claude-bidi-steer',
      content: 'Q2',
    },
    { seq: 4, type: 'input_confirmation', runId: 'run-cl', requestId: 'r1', nativeInputId: 'r1', deliveryState: 'replayed', confirmationSource: 'claude_replay' },
    { seq: 5, type: 'message', role: 'assistant', runId: 'run-cl', providerMessageId: 'cl-1', content: 'Start finish' },
  ];
  const stillPending = buildSessionDisplayEvents(replayOnlyBeforeNewGen, {
    sessionRunning: true,
    activeRunId: 'run-cl',
  });
  assert.deepEqual(
    stillPending.map((e) => `${e.role}:${e.content}`),
    ['user:Q1', 'assistant:Start finish', 'user:Q2'],
    'replayed input without new assistant generation stays pending_acceptance below old segment',
  );
  assert.equal(stillPending[2].deliveryState, 'pending_acceptance');

  const withNextGen = [
    ...replayOnlyBeforeNewGen,
    { seq: 6, type: 'message', role: 'assistant', runId: 'run-cl', providerMessageId: 'cl-2', content: 'Now answering Q2' },
  ];
  const promoted = buildSessionDisplayEvents(withNextGen, {
    sessionRunning: true,
    activeRunId: 'run-cl',
  });
  assert.deepEqual(
    promoted.map((e) => `${e.role}:${e.content}`),
    ['user:Q1', 'assistant:Start finish', 'user:Q2', 'assistant:Now answering Q2'],
    'next assistant generation promotes replay-only steer cleanly into Segment 1',
  );
  assert.equal(promoted[2].deliveryState, 'accepted');
}

// 5. Multi-steer native ordering + requeued undelivered steer zero-duplication
{
  const multiSteerHistory = [
    { seq: 1, type: 'message', role: 'user', runId: 'run-m', requestId: 'r0', content: 'Start' },
    { seq: 2, type: 'message', role: 'user', runId: 'run-m', requestId: 'rA', steerId: 'sA', deliveryState: 'pending_acceptance', content: 'Steer A' },
    { seq: 3, type: 'message', role: 'user', runId: 'run-m', requestId: 'rB', steerId: 'sB', deliveryState: 'pending_acceptance', content: 'Steer B' },
    { seq: 4, type: 'message', role: 'assistant', runId: 'run-m', providerMessageId: 'am-0', content: 'Initial answer' },
    { seq: 5, type: 'input_confirmation', runId: 'run-m', requestId: 'rB', nativeInputId: 'uB', deliveryState: 'accepted', confirmationSource: 'codex_user_message' },
    { seq: 6, type: 'input_confirmation', runId: 'run-m', requestId: 'rA', nativeInputId: 'uA', deliveryState: 'accepted', confirmationSource: 'codex_user_message' },
    { seq: 7, type: 'message', role: 'assistant', runId: 'run-m', providerMessageId: 'am-1', content: 'Answered B then A' },
  ];
  const multiDisplay = buildSessionDisplayEvents(multiSteerHistory, { sessionRunning: false });
  assert.deepEqual(
    multiDisplay.map((e) => e.content),
    ['Start', 'Initial answer', 'Steer B', 'Steer A', 'Answered B then A'],
    'native acceptance order determines order of co-accepted steers',
  );

  // Requeue deduplication: rC ended in followUpQueue with userMessageAlreadyRecorded
  const requeuedHistory = [
    { seq: 1, type: 'message', role: 'user', runId: 'run-q', requestId: 'r0', content: 'Initial' },
    { seq: 2, type: 'message', role: 'user', runId: 'run-q', requestId: 'rC', steerId: 'sC', deliveryState: 'pending_acceptance', content: 'Will requeue' },
    { seq: 3, type: 'message', role: 'assistant', runId: 'run-q', content: 'Done initial' },
    { seq: 4, type: 'status', runId: 'run-q', runState: 'completed', content: 'completed' },
  ];
  const requeuedDisplay = buildSessionDisplayEvents(requeuedHistory, {
    sessionRunning: false,
    runSteerStates: { 'run-q': [{ id: 'sC', requestId: 'rC', state: 'undelivered', requeuedAt: '2026-12-22T00:00:00Z' }] },
    followUpQueue: [{ requestId: 'rC', text: 'Will requeue', userMessageAlreadyRecorded: true }],
  });
  assert.equal(
    requeuedDisplay.some((e) => e.requestId === 'rC'),
    false,
    'requeued steer present in followUpQueue is omitted from ended run display events so it does not appear twice',
  );
}

// 6. Legacy history without native confirmation preserves original seq order
{
  const legacy = [
    { seq: 1, type: 'message', role: 'user', runId: 'legacy-1', requestId: 'lr0', content: 'Legacy Q1' },
    { seq: 2, type: 'message', role: 'user', runId: 'legacy-1', requestId: 'lr1', source: 'codex-app-server-steer', content: 'Legacy Steer' },
    { seq: 3, type: 'message', role: 'assistant', runId: 'legacy-1', content: 'Legacy Reply' },
  ];
  const legacyDisplay = buildSessionDisplayEvents(legacy, { sessionRunning: false });
  assert.deepEqual(legacyDisplay.map((e) => e.content), ['Legacy Q1', 'Legacy Steer', 'Legacy Reply']);
}

// 7. Shared Web timeline-order.js: single run group, pending below stream, strict ID dedupe
{
  const serverEvents = [
    { id: 'u0', seq: 1, type: 'message', role: 'user', runId: 'run-w', requestId: 'rw0', content: 'Identical text' },
    { id: 'a0', seq: 2, type: 'message', role: 'assistant', runId: 'run-w', requestId: 'rw0', messagePhase: 'final_answer', content: 'First seg answer' },
    { id: 'u1', seq: 3, displaySeq: 2, type: 'message', role: 'user', runId: 'run-w', requestId: 'rw1', deliveryState: 'pending_acceptance', content: 'Identical text' },
  ];
  // Pending input with DIFFERENT requestId but IDENTICAL text must NOT be dropped by text matching!
  const pendingKept = reconcilePendingInputs(
    serverEvents,
    [
      { requestId: 'rw1', text: 'Identical text' },
      { requestId: 'rw2', text: 'Identical text' },
      { requestId: 'rq1', text: 'Queued text' },
    ],
    [{ requestId: 'rq1', text: 'Queued text' }],
  );
  assert.deepEqual(pendingKept.map((p) => p.requestId), ['rw2'], 'reconcilePendingInputs must dedup strictly by requestId/followUpQueue, never text');

  const turnsPending = groupEventsIntoRunTurns(serverEvents, { isSessionWorking: true });
  assert.equal(turnsPending.length, 1, 'same-run pending steer stays in same run turn group');
  assert.equal(turnsPending[0].segments.length, 1);
  assert.equal(turnsPending[0].pendingInputs.length, 1);
  assert.equal(turnsPending[0].pendingInputs[0].requestId, 'rw1');

  // After delta promotes rw1 -> accepted at displaySeq 4 and opens new reply at seq 5
  const merged = mergeIncomingTimelineEvents(serverEvents, [
    { id: 'u1', seq: 3, lastEventSeq: 4, displaySeq: 4, type: 'message', role: 'user', runId: 'run-w', requestId: 'rw1', deliveryState: 'accepted', segmentId: 'seg:run-w:1', content: 'Identical text' },
    { id: 'a1', seq: 5, type: 'message', role: 'assistant', runId: 'run-w', requestId: 'rw1', messagePhase: 'final_answer', segmentId: 'seg:run-w:1', content: 'Second seg answer' },
  ]);
  const turnsAccepted = groupEventsIntoRunTurns(merged, { isSessionWorking: false });
  assert.equal(turnsAccepted.length, 1, 'accepted steer STILL stays inside same run group (one run duration header)');
  assert.equal(turnsAccepted[0].pendingInputs.length, 0);
  assert.equal(turnsAccepted[0].segments.length, 2);
  assert.equal(turnsAccepted[0].segments[0].outsideEntries[0].content, 'First seg answer');
  assert.equal(turnsAccepted[0].segments[1].userEvent.id, 'u1');
  assert.equal(turnsAccepted[0].segments[1].outsideEntries[0].content, 'Second seg answer');

  // Shared assistant timeline helper
  const assistantRows = projectAssistantTimelineEntries(
    [
      { role: 'user', id: 'req-a1', text: 'Same text' },
      { role: 'assistant', id: 'ans-1', text: 'Working above pending' },
    ],
    new Map([
      ['req-a1', { id: 'req-a1', text: 'Same text' }],
      ['req-a2', { id: 'req-a2', text: 'Same text' }],
    ]),
  );
  assert.deepEqual(
    assistantRows.map((r) => `${r.role}:${r.id}:${r.local ? 'local' : 'native'}`),
    ['user:req-a1:native', 'assistant:ans-1:native', 'user:req-a2:local'],
  );
}

console.log('test-unified-timeline-segmentation: ok');
