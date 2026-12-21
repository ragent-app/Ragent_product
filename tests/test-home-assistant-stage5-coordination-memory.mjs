#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = process.env.RAGENT_TEST_TMPDIR || process.env.TEMP || process.env.TMP || tmpdir();
mkdirSync(baseTmp, { recursive: true });
const tempRoot = mkdtempSync(join(baseTmp, 'ragent-home-stage5-'));
const instanceRoot = join(tempRoot, 'instance');
const configDir = join(instanceRoot, 'config');
const dataDir = join(instanceRoot, 'data');
const workRootDir = join(instanceRoot, 'workspace');
const memoryDir = join(instanceRoot, 'memory');

process.env.HOME = tempRoot;
process.env.USERPROFILE = tempRoot;
process.env.RAGENT_ALLOW_EXTERNAL_TEST_INSTANCE_OVERRIDES = '1';
process.env.RAGENT_INSTANCE_ROOT = instanceRoot;
process.env.RAGENT_CONFIG_DIR = configDir;
process.env.RAGENT_DATA_DIR = dataDir;
process.env.RAGENT_WORK_ROOT_DIR = workRootDir;
process.env.RAGENT_MEMORY_DIR = memoryDir;
process.env.RAGENT_AUTH_SESSION_SECRET = 'home-stage5-test-secret-1234567890';
process.env.RAGENT_RESPONSIBILITY_RUNTIME_ENABLED = '1';

mkdirSync(configDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
mkdirSync(workRootDir, { recursive: true });
mkdirSync(memoryDir, { recursive: true });
writeFileSync(join(configDir, 'auth.json'), JSON.stringify({ username: 'owner', passwordHash: 'unused' }), 'utf8');

const {
  clearAssistantMemory,
  computeProviderBindingKey,
  getAssistantMemory,
  recordHistorySummary,
  setAssistantPreference,
} = await import('../chat/home-assistant-memory.mjs');
const {
  coordinateSessionAction,
  queryAssistantOverview,
  resolveTargetSession,
} = await import('../chat/home-assistant-coordinator.mjs');
const {
  ensureHomeAssistantSession,
  runHomeAssistantAgentTurn,
} = await import('../chat/home-assistant-agent.mjs');
const {
  createSession,
  getSession,
  killAll,
} = await import('../chat/session-manager.mjs');

try {
  // 1. Layered memory isolation (per-principal & per-device), opt-in enforcement, dedup, single & full clear
  await assert.rejects(
    () => setAssistantPreference({
      principalId: 'principal-a',
      deviceId: 'device-a',
      key: 'tone',
      value: 'concise',
      optIn: false,
    }),
    (err) => err.statusCode === 400 && err.code === 'ASSISTANT_MEMORY_OPT_IN_REQUIRED',
  );

  await setAssistantPreference({
    principalId: 'principal-a',
    deviceId: 'device-a',
    key: 'tone',
    value: 'concise',
    optIn: true,
  });
  await setAssistantPreference({
    principalId: 'principal-a',
    deviceId: 'device-a',
    key: 'verbosity',
    value: 'short',
    optIn: true,
  });
  await setAssistantPreference({
    principalId: 'principal-a',
    deviceId: 'device-b',
    key: 'tone',
    value: 'detailed',
    optIn: true,
  });

  await recordHistorySummary({
    principalId: 'principal-a',
    deviceId: 'device-a',
    sourceKey: 'voice:session-1:chunk-1',
    summary: 'Initial summary',
  });
  await recordHistorySummary({
    principalId: 'principal-a',
    deviceId: 'device-a',
    sourceKey: 'voice:session-1:chunk-1',
    summary: 'Updated idempotent summary',
  });

  const memAA = await getAssistantMemory({ principalId: 'principal-a', deviceId: 'device-a' });
  const memAB = await getAssistantMemory({ principalId: 'principal-a', deviceId: 'device-b' });
  const memBA = await getAssistantMemory({ principalId: 'principal-b', deviceId: 'device-a' });

  assert.equal(memAA.preferences.tone.value, 'concise');
  assert.equal(memAB.preferences.tone.value, 'detailed', 'device scopes stay isolated');
  assert.deepEqual(memBA.preferences, {}, 'different principals cannot see each other memory');
  assert.equal(Object.keys(memAA.historySummaries).length, 1, 'stable sourceKey updates in place without duplicating');
  assert.equal(memAA.historySummaries['voice:session-1:chunk-1'].summary, 'Updated idempotent summary');

  await clearAssistantMemory({ principalId: 'principal-a', deviceId: 'device-a', key: 'tone' });
  const afterSingleClear = await getAssistantMemory({ principalId: 'principal-a', deviceId: 'device-a' });
  assert.equal(afterSingleClear.preferences.tone, undefined);
  assert.equal(afterSingleClear.preferences.verbosity.value, 'short');
  assert.equal(Object.keys(afterSingleClear.historySummaries).length, 1);

  await clearAssistantMemory({ principalId: 'principal-a', deviceId: 'device-a', clearSummaries: true });
  const afterFullClear = await getAssistantMemory({ principalId: 'principal-a', deviceId: 'device-a' });
  assert.deepEqual(afterFullClear.preferences, {});
  assert.deepEqual(afterFullClear.historySummaries, {});

  // 2. Provider-bound context isolation on provider switch & active-run deferral
  const keyCodex = computeProviderBindingKey({ principalId: 'principal-a', deviceId: 'device-a', tool: 'codex', providerProfile: '' });
  const keyClaude = computeProviderBindingKey({ principalId: 'principal-a', deviceId: 'device-a', tool: 'claude', providerProfile: '' });
  assert.notEqual(keyCodex, keyClaude);

  const initialSession = await ensureHomeAssistantSession({
    principalId: 'principal-a',
    runtime: { tool: 'codex', providerProfile: '', model: 'gpt-5', effort: 'medium' },
    language: 'en',
    deviceId: 'device-a',
  });
  assert.equal(initialSession.providerBindingKey, keyCodex);
  assert.equal(initialSession.contextEpoch, 1);
  assert.equal(initialSession.contextReset, false);
  assert.equal(initialSession.runtimeSwitchDeferred, false);

  const switchedIdle = await ensureHomeAssistantSession({
    principalId: 'principal-a',
    runtime: { tool: 'claude', providerProfile: '', model: 'claude-sonnet-4-6', effort: 'low' },
    existingSessionId: initialSession.id,
    language: 'en',
    deviceId: 'device-a',
  });
  assert.equal(switchedIdle.id, initialSession.id);
  assert.equal(switchedIdle.tool, 'claude');
  assert.equal(switchedIdle.providerBindingKey, keyClaude);
  assert.equal(switchedIdle.contextEpoch, 2, 'switching provider increments contextEpoch');
  assert.equal(switchedIdle.contextReset, true);
  assert.equal(switchedIdle.runtimeSwitchDeferred, false);

  let prefUpdatesWhileRunning = 0;
  let sendMessageWhileRunning = 0;
  const deferredTurn = await runHomeAssistantAgentTurn(
    {
      voiceSession: { ownerPrincipalId: 'principal-a', activeDeviceId: 'device-a', contextSummary: { agentSessionId: initialSession.id } },
      runtime: { tool: 'codex', providerProfile: '', model: 'gpt-5', effort: 'high' },
      utterance: 'Switch mid-run',
      requestId: 'req_deferred_1',
    },
    {
      resolveHomeRuntime: async (r) => r,
      buildAssistantCapabilitiesManifest: async () => ({ mode: 'model', executionSession: true }),
      getSession: async () => ({ ...(await getSession(initialSession.id)), activeRunId: 'run_busy_1' }),
      getRun: async () => ({ id: 'run_busy_1', state: 'running' }),
      updateSessionRuntimePreferences: async () => {
        prefUpdatesWhileRunning += 1;
        return null;
      },
      sendMessage: async () => {
        sendMessageWhileRunning += 1;
        return { run: { id: 'should_not_dispatch' } };
      },
    },
  );
  assert.equal(deferredTurn.deferredSwitch, true);
  assert.equal(deferredTurn.status, 'running');
  assert.equal(deferredTurn.runId, 'run_busy_1');
  assert.equal(prefUpdatesWhileRunning, 0, 'never alters runtime prefs mid-run');
  assert.equal(sendMessageWhileRunning, 0, 'never double-dispatches while prior run is active');

  // 3. Session coordination auth, self-target guard, ambiguity clarification, append/stop, idempotency
  const ownerActor = { role: 'owner', principalId: 'principal-a', assistantPrincipalId: 'principal-a' };
  const memberActor = { role: 'member', principalId: 'member-1' };

  await assert.rejects(
    () => queryAssistantOverview({ actor: memberActor }),
    (err) => err.statusCode === 403 && err.code === 'ASSISTANT_COORDINATION_FORBIDDEN',
  );
  await assert.rejects(
    () => coordinateSessionAction({
      action: 'create',
      name: 'Restricted',
      actor: ownerActor,
      authSession: { role: 'owner', workspaceAccess: { mode: 'shared' } },
    }),
    (err) => err.statusCode === 403 && err.code === 'ASSISTANT_COORDINATION_FORBIDDEN',
  );

  const releaseAlpha = await createSession(workRootDir, 'codex', 'Release Build Alpha');
  const releaseBeta = await createSession(workRootDir, 'codex', 'Release Build Beta');

  const overview = await queryAssistantOverview({ actor: ownerActor });
  assert.ok(overview.sessions.some((s) => s.id === releaseAlpha.id));
  assert.ok(overview.sessions.some((s) => s.id === releaseBeta.id));
  assert.ok(!overview.sessions.some((s) => s.id === initialSession.id), 'assistant_home excluded from coordinator overview');

  await assert.rejects(
    () => coordinateSessionAction({
      action: 'append',
      targetSessionId: initialSession.id,
      message: 'Loop back',
      actor: ownerActor,
    }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_SELF_TARGET_FORBIDDEN',
  );

  const resolvedSelf = await resolveTargetSession({ targetSessionId: initialSession.id, actor: ownerActor });
  assert.equal(resolvedSelf.status, 'forbidden');
  assert.equal(resolvedSelf.code, 'ASSISTANT_SELF_TARGET_FORBIDDEN');

  let appendDispatchCount = 0;
  const ambiguousRes = await coordinateSessionAction(
    {
      action: 'append',
      targetQuery: 'Release Build',
      message: 'Continue build',
      idempotencyKey: 'idem_ambig_1',
      actor: ownerActor,
    },
    {
      sendMessage: async () => {
        appendDispatchCount += 1;
        return { run: { id: 'unexpected' } };
      },
    },
  );
  assert.equal(ambiguousRes.status, 'clarification_required');
  assert.equal(ambiguousRes.mutated, false);
  assert.equal(ambiguousRes.candidates.length, 2);
  assert.equal(appendDispatchCount, 0, 'ambiguous target does not execute any side effect');

  const firstAppend = await coordinateSessionAction(
    {
      action: 'append',
      targetQuery: 'Alpha',
      message: 'Run smoke checks',
      idempotencyKey: 'idem_append_alpha_1',
      actor: ownerActor,
    },
    {
      sendMessage: async (sid, text) => {
        appendDispatchCount += 1;
        assert.equal(sid, releaseAlpha.id);
        assert.equal(text, 'Run smoke checks');
        return { run: { id: 'run_coord_1' } };
      },
    },
  );
  assert.equal(firstAppend.status, 'appended');
  assert.equal(firstAppend.sessionId, releaseAlpha.id);
  assert.equal(firstAppend.runId, 'run_coord_1');
  assert.equal(firstAppend.replayed, false);
  assert.equal(appendDispatchCount, 1);

  const replayAppend = await coordinateSessionAction(
    {
      action: 'append',
      targetQuery: 'Alpha',
      message: 'Run smoke checks',
      idempotencyKey: 'idem_append_alpha_1',
      actor: ownerActor,
    },
    {
      sendMessage: async () => {
        appendDispatchCount += 1;
        return { run: { id: 'should_not_rerun' } };
      },
    },
  );
  assert.equal(replayAppend.status, 'appended');
  assert.equal(replayAppend.runId, 'run_coord_1');
  assert.equal(replayAppend.replayed, true);
  assert.equal(appendDispatchCount, 1, 'idempotencyKey replays result without re-executing sendMessage');

  let cancelCount = 0;
  const stoppedRes = await coordinateSessionAction(
    {
      action: 'stop',
      targetSessionId: releaseBeta.id,
      idempotencyKey: 'idem_stop_beta_1',
      actor: ownerActor,
    },
    {
      cancelActiveRun: async (sid) => {
        cancelCount += 1;
        assert.equal(sid, releaseBeta.id);
        return { ok: true };
      },
    },
  );
  assert.equal(stoppedRes.status, 'stopped');
  assert.equal(stoppedRes.sessionId, releaseBeta.id);
  assert.equal(stoppedRes.cancelled, true);
  assert.equal(stoppedRes.replayed, false);
  assert.equal(cancelCount, 1);

  const createdViaCoord = await coordinateSessionAction({
    action: 'create',
    name: 'Coordinator Created',
    tool: 'codex',
    idempotencyKey: 'idem_create_1',
    actor: ownerActor,
  });
  assert.equal(createdViaCoord.status, 'created');
  assert.equal(createdViaCoord.replayed, false);
  assert.ok(createdViaCoord.sessionId);

  console.log('test-home-assistant-stage5-coordination-memory passed');
} finally {
  try { killAll?.(); } catch {}
  rmSync(tempRoot, { recursive: true, force: true });
}
