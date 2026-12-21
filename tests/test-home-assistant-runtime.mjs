#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const baseTmp = process.env.RAGENT_TEST_TMPDIR || process.env.TEMP || process.env.TMP || tmpdir();
mkdirSync(baseTmp, { recursive: true });
const tempRoot = mkdtempSync(join(baseTmp, 'ragent-home-runtime-'));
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
process.env.RAGENT_AUTH_SESSION_SECRET = 'home-runtime-test-secret-1234567890';
process.env.RAGENT_RESPONSIBILITY_RUNTIME_ENABLED = '1';

mkdirSync(configDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });
mkdirSync(workRootDir, { recursive: true });
mkdirSync(memoryDir, { recursive: true });
writeFileSync(join(configDir, 'auth.json'), JSON.stringify({ username: 'owner', passwordHash: 'unused' }), 'utf8');

const { resolveHomeRuntime, inspectHomeRuntimeReadiness } = await import('../chat/home-assistant-runtime.mjs');
const { createNativeProviderRegistry } = await import('../lib/provider-runtime/registry.mjs');
const { createVoiceButlerService } = await import('../chat/responsibility-voice-assistant.mjs');

try {
  // 1. Structured errors on resolveHomeRuntime
  await assert.rejects(
    () => resolveHomeRuntime({ tool: 'unknown', providerProfile: 'p1' }),
    (err) => err.statusCode === 400 && err.code === 'ASSISTANT_RUNTIME_INVALID' && err.failureStage === 'harness' && err.invalidField === 'tool',
  );

  await assert.rejects(
    () => resolveHomeRuntime({ tool: 'codex', providerProfile: 'missing_profile' }),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_RUNTIME_UNAVAILABLE' &&
      err.failureStage === 'provider' && err.reasonCode === 'PROVIDER_MISSING' &&
      err.nextAction === 'configure_provider' && Boolean(err.requestId),
  );

  const registry = createNativeProviderRegistry({ configDir });
  const authRes = await registry.upsertAuthProfile({
    id: 'auth_disabled',
    agentType: 'codex',
    authType: 'api-key',
    storageType: 'secret-store',
    storageRef: 'secret_auth_disabled',
  });
  assert.equal(authRes.ok, true);
  const pDisabled = await registry.upsertProviderProfile({
    id: 'prov_disabled',
    agentType: 'codex',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    authProfileId: 'auth_disabled',
    enabled: false,
  });
  assert.equal(pDisabled.ok, true);
  const pNeedsLogin = await registry.upsertProviderProfile({
    id: 'prov_auth_disabled',
    agentType: 'codex',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    authProfileId: 'auth_disabled',
    enabled: true,
    status: 'needs-login',
  });
  assert.equal(pNeedsLogin.ok, true);
  const pWrongAgent = await registry.upsertProviderProfile({
    id: 'prov_wrong_agent',
    agentType: 'claude',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    authProfileId: 'auth_disabled',
    enabled: true,
  });
  assert.equal(pWrongAgent.ok, true);

  await assert.rejects(
    () => resolveHomeRuntime({ tool: 'codex', providerProfile: 'prov_disabled' }),
    (err) => err.statusCode === 409 && err.reasonCode === 'PROVIDER_DISABLED' && err.nextAction === 'configure_provider',
  );
  await assert.rejects(
    () => resolveHomeRuntime({ tool: 'codex', providerProfile: 'prov_wrong_agent' }),
    (err) => err.statusCode === 409 && err.reasonCode === 'PROVIDER_HARNESS_MISMATCH' && err.nextAction === 'configure_provider',
  );
  await assert.rejects(
    () => resolveHomeRuntime({ tool: 'codex', providerProfile: 'prov_auth_disabled' }),
    (err) => err.statusCode === 409 && err.reasonCode === 'AUTH_EXPIRED' && err.failureStage === 'auth' && err.nextAction === 'reauthorize_provider',
  );

  // 2. inspectHomeRuntimeReadiness modes
  const unconfigured = await inspectHomeRuntimeReadiness(null);
  assert.equal(unconfigured.mode, 'unconfigured');
  assert.equal(unconfigured.ready, false);
  assert.equal(unconfigured.nextAction, 'configure_runtime');

  const builtin = await inspectHomeRuntimeReadiness({
    rowVersion: 2,
    contextSummary: { assistantHome: true, assistantMode: 'builtin' },
  });
  assert.equal(builtin.mode, 'builtin');
  assert.equal(builtin.ready, true);
  assert.equal(builtin.configVersion, 2);

  const broken = await inspectHomeRuntimeReadiness({
    rowVersion: 3,
    contextSummary: {
      assistantHome: true,
      assistantMode: 'model',
      runtime: { tool: 'codex', providerProfile: 'prov_auth_disabled', model: 'gpt-5@prov_auth_disabled', effort: '' },
    },
  });
  assert.equal(broken.mode, 'model');
  assert.equal(broken.ready, false);
  assert.equal(broken.failureStage, 'auth');
  assert.equal(broken.reasonCode, 'AUTH_EXPIRED');
  assert.equal(broken.nextAction, 'reauthorize_provider');

  // 3. Explicit builtin mode vs unconfigured & versioned saves
  const voice = createVoiceButlerService();
  const actor = { kind: 'user', role: 'owner', principalId: 'owner-1', assistantPrincipalId: 'owner-1', assistantHomeOnly: true };
  const initialList = await voice.listVoiceSessions({ assistantHome: true }, actor);
  assert.equal(initialList.readiness.mode, 'unconfigured');

  const created = await voice.createVoiceSession({ assistantHome: true, runtime: null, deviceType: 'android' }, actor);
  assert.equal(created.session.contextSummary.assistantMode, 'builtin');
  assert.equal(created.readiness.mode, 'builtin');
  assert.equal(created.readiness.ready, true);

  // Builtin mode must not return runtime_setup_required on read-only prompt
  const turn = await voice.submitVoiceTurn(created.session.id, {
    asr: { transcript: 'hello', confidence: 0.99 },
    promptForRuntime: true,
  }, actor);
  assert.equal(turn.outcome, 'answered');

  // Stale expectedConfigVersion must be rejected with ASSISTANT_CONFIG_CONFLICT
  await assert.rejects(
    () => voice.createVoiceSession({ assistantHome: true, runtime: null, expectedConfigVersion: 999 }, actor),
    (err) => err.statusCode === 409 && err.code === 'ASSISTANT_CONFIG_CONFLICT',
  );

  console.log('PASS: test-home-assistant-runtime');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
