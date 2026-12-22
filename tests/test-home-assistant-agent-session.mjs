#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = process.env.RAGENT_TEST_TMPDIR || process.env.TEMP || process.env.TMP || tmpdir();
mkdirSync(baseTmp, { recursive: true });
const tempRoot = mkdtempSync(join(baseTmp, 'ragent-home-agent-'));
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
process.env.RAGENT_AUTH_SESSION_SECRET = 'home-agent-test-secret-1234567890';
process.env.RAGENT_RESPONSIBILITY_RUNTIME_ENABLED = '1';

mkdirSync(configDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
mkdirSync(workRootDir, { recursive: true });
mkdirSync(memoryDir, { recursive: true });
writeFileSync(join(configDir, 'auth.json'), JSON.stringify({ username: 'owner', passwordHash: 'unused' }), 'utf8');

const { buildAssistantCapabilitiesManifest } = await import('../chat/home-assistant-runtime.mjs');
const {
  ensureHomeAssistantSession,
  getAssistantWorkspaceDir,
  runHomeAssistantAgentTurn,
} = await import('../chat/home-assistant-agent.mjs');
const {
  createSession,
  delegateSession,
  findAssistantHomeSession,
  getSession,
  killAll,
  listSessions,
} = await import('../chat/session-manager.mjs');

try {
  const principalId = 'owner_stage4_test';
  const expectedWorkspace = getAssistantWorkspaceDir(principalId);
  assert.ok(expectedWorkspace.includes('assistant-workspaces'), 'workspace path isolates home assistant directory');

  // 1. ensureHomeAssistantSession creates & reuses an assistant_home session with userAddressable: false
  const created = await ensureHomeAssistantSession({
    principalId,
    runtime: { tool: 'codex', providerProfile: '', model: 'gpt-5', effort: 'medium' },
    language: 'zh-CN',
  });
  assert.equal(created.sessionKind, 'assistant_home');
  assert.equal(created.assistantPrincipalId, principalId);
  assert.equal(created.userAddressable, false);
  assert.notEqual(created.sessionClass, 'ROOT_LEADERSHIP', 'assistant_home must never be classified as ROOT_LEADERSHIP');
  assert.equal(created.folder, expectedWorkspace);

  const persisted = await findAssistantHomeSession(principalId);
  assert.equal(persisted?.id, created.id);
  assert.notEqual(persisted?.sessionClass, 'ROOT_LEADERSHIP');

  // 1b. Self-heal legacy assistant_home metadata loaded from disk (e.g. after upgrading from 0.2.3)
  const { findSessionMeta, flushSessionsMetaNow, withSessionsMetaMutation } = await import('../chat/session-meta-store.mjs');
  const { readFileSync, utimesSync } = await import('node:fs');
  const { CHAT_SESSIONS_FILE } = await import('../lib/config.mjs');
  await flushSessionsMetaNow();
  const legacyDisk = JSON.parse(readFileSync(CHAT_SESSIONS_FILE, 'utf8'));
  legacyDisk.push({
    id: 'sess_legacy_home',
    sessionKind: 'assistant_home',
    sessionPlane: 'user',
    sessionClass: 'ROOT_LEADERSHIP',
    userAddressable: true,
    folder: expectedWorkspace,
    tool: 'codex',
    name: 'Legacy Home',
  });
  writeFileSync(CHAT_SESSIONS_FILE, JSON.stringify(legacyDisk, null, 2), 'utf8');
  const bump = new Date(Date.now() + 2000);
  utimesSync(CHAT_SESSIONS_FILE, bump, bump);
  const healed = await findSessionMeta('sess_legacy_home');
  assert.equal(healed?.userAddressable, false);
  assert.notEqual(healed?.sessionClass, 'ROOT_LEADERSHIP');
  await withSessionsMetaMutation(async (metas, save) => {
    const idx = metas.findIndex((m) => m.id === 'sess_legacy_home');
    if (idx !== -1) { metas.splice(idx, 1); await save(metas); }
  });

  // 1c. Real sendMessage on assistant_home must never throw COLLABORATION_ROOT_REQUIRED
  const { sendMessage: realSendMessage } = await import('../chat/session-manager.mjs');
  try {
    await realSendMessage(created.id, 'What can you do', [], {
      requestId: 'req_real_collab_guard_test',
      source: 'assistant_home',
      interactionMode: 'agent',
    });
  } catch (err) {
    assert.notEqual(err?.code, 'COLLABORATION_ROOT_REQUIRED', 'sendMessage must not reject assistant_home with COLLABORATION_ROOT_REQUIRED');
    assert.ok(!String(err?.message || '').includes('Only a user root session can configure collaboration'),
      `unexpected collaboration root error: ${err?.message}`);
  }

  const reused = await ensureHomeAssistantSession({
    principalId,
    runtime: { tool: 'claude', providerProfile: '', model: 'claude-sonnet-4-6', effort: 'low' },
    existingSessionId: created.id,
    language: 'zh-CN',
  });
  assert.equal(reused.id, created.id, 'reuses the existing assistant_home session for the same principal');
  assert.equal(reused.tool, 'claude', 'updates runtime preferences when idle');

  // 2. listSessions() excludes assistant_home sessions by default while keeping normal sessions visible
  const normalSession = await createSession(workRootDir, 'codex', 'Normal Session');
  const visible = await listSessions();
  assert.ok(visible.some((s) => s.id === normalSession.id), 'normal session stays visible in listSessions');
  assert.ok(!visible.some((s) => s.id === created.id), 'assistant_home session is hidden from standard listSessions');
  const withHidden = await listSessions({ includeNonUserAddressable: true });
  assert.ok(withHidden.some((s) => s.id === created.id), 'includeNonUserAddressable can still surface hidden records');

  // 3. buildAssistantCapabilitiesManifest accurately reports runtime capabilities without hallucinating browser
  const capUnconfigured = await buildAssistantCapabilitiesManifest({ mode: 'unconfigured', runtime: null });
  assert.equal(capUnconfigured.mode, 'unconfigured');
  assert.equal(capUnconfigured.executionSession, false);
  assert.equal(capUnconfigured.workspaceFiles, false);
  assert.equal(capUnconfigured.commands, false);
  assert.equal(capUnconfigured.browser.available, false);
  assert.equal(capUnconfigured.webSearch.available, false);
  assert.equal(capUnconfigured.mcpAndSkills.available, false);
  assert.equal(capUnconfigured.mcpAndSkills.count, 0);

  const capBuiltin = await buildAssistantCapabilitiesManifest({ mode: 'builtin', runtime: null });
  assert.equal(capBuiltin.mode, 'builtin');
  assert.equal(capBuiltin.executionSession, false);
  assert.equal(capBuiltin.browser.available, false);
  assert.deepEqual(capBuiltin.shortcuts, ['progress', 'decisions', 'files']);

  const capModel = await buildAssistantCapabilitiesManifest({
    mode: 'model',
    runtime: { tool: 'codex', providerProfile: 'prof_1', model: 'gpt-5' },
    authSession: { role: 'owner', principalId },
  });
  assert.equal(capModel.mode, 'model');
  assert.equal(capModel.executionSession, true);
  assert.equal(capModel.workspaceFiles, true);
  assert.equal(capModel.commands, true);
  assert.equal(capModel.browser.available, false, 'never claims browser without configured browser MCP');
  assert.equal(capModel.browser.reason, 'browser_tool_not_configured');
  assert.equal(capModel.webSearch.available, true);
  assert.equal(capModel.webSearch.mode, 'native');

  const capWorkspaceGuest = await buildAssistantCapabilitiesManifest({
    mode: 'model',
    runtime: { tool: 'codex', providerProfile: 'prof_1', model: 'gpt-5' },
    authSession: { role: 'owner', principalId, workspaceAccess: { mode: 'shared' } },
  });
  assert.equal(capWorkspaceGuest.executionSession, false, 'workspace-restricted authSession does not get executionSession');

  // 4. Self-recursion guards (409 ASSISTANT_SELF_DELEGATION_FORBIDDEN)
  await assert.rejects(
    () => createSession(workRootDir, 'codex', 'Nested', {
      sessionKind: 'assistant_home',
      delegatedFromSessionId: created.id,
    }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_SELF_DELEGATION_FORBIDDEN',
  );
  await assert.rejects(
    () => createSession(workRootDir, 'codex', 'Child', {
      sessionKind: 'assistant_home',
      parentSessionId: created.id,
    }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_SELF_DELEGATION_FORBIDDEN',
  );
  await assert.rejects(
    () => delegateSession(created.id, { targetSessionKind: 'assistant_home', task: 'recurse' }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_SELF_DELEGATION_FORBIDDEN',
  );
  await assert.rejects(
    () => delegateSession(created.id, { targetSessionId: created.id, task: 'self' }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_SELF_DELEGATION_FORBIDDEN',
  );

  // 5. runHomeAssistantAgentTurn projects reply on terminal run and surfaces pendingApprovals on waiting_approval
  const fakeRuntime = { tool: 'codex', providerProfile: 'prof_1', model: 'gpt-5', effort: 'medium' };
  const fakeAgentSession = await getSession(created.id);
  const completedTurn = await runHomeAssistantAgentTurn(
    {
      voiceSession: { ownerPrincipalId: principalId, contextSummary: { agentSessionId: created.id } },
      runtime: fakeRuntime,
      utterance: 'Summarize today workspace status',
      language: 'en',
      requestId: 'req_term_1',
    },
    {
      resolveHomeRuntime: async () => fakeRuntime,
      buildAssistantCapabilitiesManifest: async () => capModel,
      getSession: async () => fakeAgentSession,
      updateSessionRuntimePreferences: async (id, prefs) => ({ ...fakeAgentSession, ...prefs, id }),
      sendMessage: async () => ({ run: { id: 'run_term_1', state: 'running' } }),
      getRun: async () => ({ id: 'run_term_1', state: 'completed', finalizedAt: Date.now() }),
      getSessionTimelineBundle: async () => ({
        sessionRunning: false,
        displayEvents: [
          { id: 'u1', type: 'message', role: 'user', runId: 'run_term_1', requestId: 'req_term_1', content: 'Summarize today workspace status' },
          { id: 'a1', type: 'message', role: 'assistant', runId: 'run_term_1', requestId: 'req_term_1', content: 'Workspace check passed.' },
        ],
      }),
      pollIntervalMs: 1,
    },
  );
  assert.equal(completedTurn.agentSessionId, created.id);
  assert.equal(completedTurn.runId, 'run_term_1');
  assert.equal(completedTurn.status, 'completed');
  assert.equal(completedTurn.responseText, 'Workspace check passed.');
  assert.deepEqual(completedTurn.pendingApprovals, []);
  assert.equal(completedTurn.timeline.length, 2);

  const waitingTurn = await runHomeAssistantAgentTurn(
    {
      voiceSession: { ownerPrincipalId: principalId, contextSummary: { agentSessionId: created.id } },
      runtime: fakeRuntime,
      utterance: 'Delete temp folder',
      language: 'zh-CN',
      requestId: 'req_wait_1',
    },
    {
      resolveHomeRuntime: async () => fakeRuntime,
      buildAssistantCapabilitiesManifest: async () => capModel,
      getSession: async () => fakeAgentSession,
      updateSessionRuntimePreferences: async (id, prefs) => ({ ...fakeAgentSession, ...prefs, id }),
      sendMessage: async () => ({ run: { id: 'run_wait_1', state: 'running' } }),
      getRun: async () => ({ id: 'run_wait_1', state: 'waiting_approval' }),
      getSessionTimelineBundle: async () => ({
        sessionRunning: true,
        runActivity: { state: 'waiting_approval', actionRequired: true },
        displayEvents: [
          { id: 'u2', type: 'message', role: 'user', runId: 'run_wait_1', requestId: 'req_wait_1', content: 'Delete temp folder' },
          {
            type: 'approval_request',
            approvalId: 'apr_home_1',
            runId: 'run_wait_1',
            kind: 'command',
            title: 'Confirm cleanup command',
            command: 'rm -rf tmp-demo',
            reason: 'Destructive workspace cleanup',
            status: 'pending',
          },
        ],
      }),
      pollIntervalMs: 1,
    },
  );
  assert.equal(waitingTurn.status, 'waiting_approval');
  assert.equal(waitingTurn.agentSessionId, created.id);
  assert.equal(waitingTurn.pendingApprovals.length, 1);
  assert.equal(waitingTurn.pendingApprovals[0].approvalId, 'apr_home_1');
  assert.equal(waitingTurn.pendingApprovals[0].title, 'Confirm cleanup command');

  console.log('test-home-assistant-agent-session passed');
} finally {
  try { killAll?.(); } catch {}
  rmSync(tempRoot, { recursive: true, force: true });
}
