import { execFile as execFileCallback, spawn as spawnProcess } from 'child_process';
import { WORKBENCH_EXECUTION_POLICY, assertWorkbenchExecution } from '../lib/workbench-execution-policy.mjs';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { connect as connectSocket } from 'net';
import { homedir } from 'os';
import { delimiter, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import {
  CHAT_PORT,
  CHAT_RUNS_DIR,
  CLAUDE_MANAGED_HOME_DIR,
  CODEX_MANAGED_HOME_DIR,
  CONFIG_DIR,
} from '../lib/config.mjs';
import { parseScopedCodexModel } from './models.mjs';
import { getRunManifest, updateRun, updateRunManifest } from './runs.mjs';
import { normalizeRunAuthRecovery } from '../lib/provider-runtime/run-auth-recovery.mjs';
import { resolveCodexRuntimeRolloutSources } from '../lib/provider-runtime/codex-rollout-sources.mjs';
import {
  pickRunnerEnvAllowlist,
  pickRunnerGuiEnvironment,
  stripDeniedRunnerEnvKeys,
} from '../lib/runner-env.mjs';
import { resolveRunnerProxyEnvironment } from '../lib/network-proxy.mjs';
import { serializeUserShellEnvSnapshot, userShellEnv } from '../lib/user-shell-env.mjs';
import { ensureHarnessCompatible } from '../lib/harness-registry.mjs';
import { assertRunLaunchBoundary, assertRunManifestExecutionBoundary } from './run-execution-boundary.mjs';
import { resolveWindowsOwnerHostEndpoint } from './windows-owner-runner-client.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const runnerEntry = join(__dirname, 'runner-sidecar.mjs');
const execFileAsync = promisify(execFileCallback);
const SYSTEMD_MAIN_PID_RETRIES = 8;
const SYSTEMD_MAIN_PID_RETRY_DELAY_MS = 50;

export const DETACHED_RUNNER_PROCESS_LAUNCH_MODE = 'detached-process';
export const PROOT_RUNNER_PROCESS_LAUNCH_MODE = 'proot-process';
export const DETACHED_RUNNER_SYSTEMD_LAUNCH_MODE = 'systemd-transient-service';
export const DETACHED_RUNNER_SUPERVISOR_LAUNCH_MODE = 'runner-supervisor';
// The lifecycle broker owns one transient systemd unit per Run.  Keeping this
// as a distinct mode lets the reconciler distinguish the new cgroup contract
// from legacy supervisor children during a rolling upgrade.
export const DETACHED_RUNNER_LIFECYCLE_LAUNCH_MODE = 'runner-lifecycle';
const RUNNER_LIFECYCLE_TIMEOUT_MS = Number.parseInt(
  process.env.RAGENT_RUNNER_LIFECYCLE_TIMEOUT_MS || '120000',
  10,
);
export const runnerLifecycleTimeoutMs = Number.isFinite(RUNNER_LIFECYCLE_TIMEOUT_MS) && RUNNER_LIFECYCLE_TIMEOUT_MS > 0
  ? RUNNER_LIFECYCLE_TIMEOUT_MS : 120_000;
export const PROVIDER_PREPARATION_MAX_ATTEMPTS = 1;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseSystemdMainPid(value) {
  const pid = Number.parseInt(String(value || '').trim(), 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function sanitizeSystemdUnitFragment(value) {
  const normalized = String(value || '').trim().replace(/[^A-Za-z0-9:_.@-]+/g, '_');
  return normalized || 'unknown';
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function prependWindowsHarnessBinDirs(environment) {
  if (process.platform !== 'win32') return environment;
  const harnessRoot = trimString(environment?.RAGENT_HARNESS_ROOT);
  if (!harnessRoot) return environment;
  const currentPath = trimString(environment?.PATH);
  const entries = [
    join(harnessRoot, 'codex', 'node_modules', '.bin'),
    join(harnessRoot, 'claude', 'node_modules', '.bin'),
    currentPath,
  ].filter(Boolean);
  const seen = new Set();
  return {
    ...environment,
    PATH: entries.filter((entry) => {
      const key = entry.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).join(delimiter),
  };
}

function safePreparationCode(value, fallback = '') {
  const normalized = trimString(value);
  return /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(normalized) ? normalized : fallback;
}

function providerPreparationGuidance(app, causeCode) {
  const label = ({ codex: 'Codex', claude: 'Claude', agy: 'AgY' })[trimString(app)] || 'Agent';
  switch (safePreparationCode(causeCode).toLowerCase()) {
    case 'native-provider-not-selected':
      return `No ${label} provider is configured on this computer. Open Ragent Settings > Providers, add or select a ${label} provider, then retry.`;
    case 'credential-missing':
      return `The selected ${label} provider has no usable credential on this computer. Reconnect or replace its credential in Ragent Settings > Providers, then retry.`;
    case 'provider-disabled':
      return `The selected ${label} provider is disabled on this computer. Enable it in Ragent Settings > Providers, then retry.`;
    case 'provider-not-ready':
      return `The selected ${label} provider is not ready on this computer. Complete its setup in Ragent Settings > Providers, then retry.`;
    case 'codex_retire_busy':
      return 'Another Codex session is still using the previous account process. Wait for it to finish, then retry.';
    case 'codex_handoff_unavailable':
    case 'codex_home_retired':
    case 'codex_account_handoff_required':
    case 'codex_retire_protocol':
    case 'codex_retire_timeout':
      return 'The shared Codex account process is not ready. Retry shortly; if it remains unavailable, restart the Ragent instance.';
    case 'codex_handoff_credentials_diverged':
    case 'codex_handoff_credentials_invalid':
      return 'Codex account credentials could not be reconciled safely. Finish active sessions, reconnect the account in Ragent Settings > Providers, and retry.';
    case 'codex_account_unverified':
      return 'The Codex account identity could not be verified. Reconnect the account in Ragent Settings > Providers, then retry.';
    case 'HARNESS_INSTALL_IN_PROGRESS':
      return `The ${label} runtime is currently being installed or upgraded. Wait for it to finish, then retry.`;
    case 'HARNESS_NOT_INSTALLED':
      return `The ${label} runtime is not installed or its executable was not found. Install it in Ragent Settings > Providers, then retry.`;
    case 'HARNESS_PROBE_TIMEOUT':
      return `The ${label} runtime version check timed out. Check system load or reinstall ${label}, then retry.`;
    case 'HARNESS_PROBE_FAILED':
      return `The ${label} runtime failed its health/version check.`;
    case 'HARNESS_VERSION_UNSUPPORTED':
      return `The installed ${label} runtime version is outside the range supported by this version of Ragent.`;
    default:
      return '';
  }
}

export function providerPreparationEvidence({
  state,
  stage,
  attempt = 1,
  maxAttempts = PROVIDER_PREPARATION_MAX_ATTEMPTS,
  errorCode = '',
  causeCode = '',
  providerId = '',
  app = '',
  agySessionStorageDir = '',
  startedAt = null,
  finishedAt = null,
} = {}) {
  return {
    state,
    stage: safePreparationCode(stage, 'provider-home'),
    attempt: Number.isSafeInteger(attempt) && attempt > 0 ? attempt : 1,
    maxAttempts: Number.isSafeInteger(maxAttempts) && maxAttempts > 0
      ? maxAttempts : PROVIDER_PREPARATION_MAX_ATTEMPTS,
    ...(safePreparationCode(errorCode) ? { errorCode: safePreparationCode(errorCode) } : {}),
    ...(safePreparationCode(causeCode) ? { causeCode: safePreparationCode(causeCode) } : {}),
    ...(trimString(providerId) ? { providerId: trimString(providerId) } : {}),
    ...(trimString(app) ? { app: trimString(app) } : {}),
    ...(trimString(agySessionStorageDir) ? { agySessionStorageDir: trimString(agySessionStorageDir) } : {}),
    ...(startedAt ? { startedAt } : {}),
    ...(finishedAt ? { finishedAt } : {}),
  };
}

export async function persistProviderPreparation(runId, preparation) {
  await updateRun(runId, (current) => ({
    ...current,
    providerPreparation: preparation,
  }), { preserveOwner: true }).catch(() => null);
}

export function createProviderPreparationError(message, {
  app,
  providerId,
  stage = 'provider-home',
  causeCode = '',
  sourceError = null,
  startedAt = null,
} = {}) {
  const error = sourceError instanceof Error ? sourceError : new Error(message);
  const sourceCode = safePreparationCode(error.code);
  const normalizedCauseCode = safePreparationCode(
    causeCode || error.causeCode || sourceCode,
  );
  const errorCode = /^(?:PROVIDER_HOME_|MCP_|HARNESS_)/.test(sourceCode)
    ? sourceCode
    : (/^(?:PROVIDER_HOME_|MCP_|HARNESS_)/.test(normalizedCauseCode)
      ? normalizedCauseCode
      : 'PROVIDER_HOME_PREPARE_FAILED');
  // Keep credentials and provider configuration private while making the
  // common setup failures actionable for a remote phone user.
  const guidance = providerPreparationGuidance(app, normalizedCauseCode);
  const detail = trimString(sourceError?.message);
  error.message = guidance
    ? (detail && !guidance.includes(detail) ? `${guidance} (${detail})` : guidance)
    : (message || detail);
  error.code = errorCode;
  error.stage = safePreparationCode(stage, 'provider-home');
  if (normalizedCauseCode) error.causeCode = normalizedCauseCode;
  error.providerPreparation = providerPreparationEvidence({
    state: 'failed',
    stage,
    attempt: Number.isSafeInteger(error.attempt) ? error.attempt : 1,
    maxAttempts: Number.isSafeInteger(error.maxAttempts)
      ? error.maxAttempts : PROVIDER_PREPARATION_MAX_ATTEMPTS,
    errorCode,
    causeCode: normalizedCauseCode,
    providerId,
    app,
    startedAt,
    finishedAt: new Date().toISOString(),
  });
  return error;
}

function resolveRunnerGuiEnvironment() {
  return pickRunnerGuiEnvironment({ ...userShellEnv, ...process.env });
}

export function resolveProviderHomesDir(providerHomesDir, app, providerId) {
  const baseDir = trimString(providerHomesDir);
  const normalizedApp = trimString(app).toLowerCase();
  const normalizedProviderId = trimString(providerId);
  if (!baseDir || !normalizedProviderId) return baseDir;
  const providerKey = createHash('sha256')
    .update(`${normalizedApp}:${normalizedProviderId}`)
    .digest('hex')
    .slice(0, 32);
  return join(baseDir, 'by-provider', providerKey);
}

export function resolveCodexProviderHomesDir(providerHomesDir, providerId) {
  return resolveProviderHomesDir(providerHomesDir, 'codex', providerId);
}

export function resolveRunProviderSelection(manifest) {
  const runtimeFamily = trimString(manifest?.options?.runtimeFamily || manifest?.runtimeFamily);
  const tool = trimString(manifest?.tool);
  // Only built-in provider tools own the managed provider homes. Custom tools
  // may intentionally reuse a provider-shaped runtime family (for example a
  // deterministic codex-json test double) without having provider state to
  // synchronize.
  const isClaude = tool === 'claude' || tool === 'claude-bidi';
  const isCodex = tool === 'codex' || tool === 'codex-cli';
  const isAgy = tool === 'agy'
    || runtimeFamily === 'agy-json'
    || runtimeFamily === 'agy-stream-json'
    || runtimeFamily === 'agy-acp';
  const genericApp = {
    'pi-rpc-jsonl': 'pi',
    'deepseek-harness-acp': 'deepseek-harness',
    'qwen-code-acp': 'qwen-code',
    'opencode-json': 'opencode',
    'kimi-code-acp': 'kimi-code',
    'goose-headless': 'goose',
    'openhands-headless': 'openhands',
    'copilot-json': 'copilot',
    'hermes-acp': 'hermes',
    'cline-json': 'cline',
    'kilo-json': 'kilo',
  }[runtimeFamily] || '';
  const explicitProfile = trimString(manifest?.options?.providerProfile);
  // Native-mode claude model ids carry the same `model@providerId` suffix as
  // codex ones (chat/models.mjs emits them per provider profile); the suffix
  // must contribute to provider selection here but never reach the CLI's
  // --model flag (resolveClaudeRuntimeModelAlias strips it at spawn).
  const modelProviderId = (isCodex || isClaude || isAgy)
    ? parseScopedCodexModel(trimString(manifest?.options?.model)).providerId
    : '';
  return {
    app: isClaude ? 'claude' : (isCodex ? 'codex' : (isAgy ? 'agy' : genericApp)),
    providerId: explicitProfile || modelProviderId,
    runtimeFamily,
  };
}

export async function prepareDetachedRunnerProvider(runId, {
  environment = process.env,
  runnerReadable = false,
  readManifestImpl = getRunManifest,
  prepareNativeImpl = null,
} = {}) {
  const manifest = await readManifestImpl(runId);
  if (!manifest) return { environment, manifest: null, app: '', providerId: '' };
  assertRunManifestExecutionBoundary(manifest);
  if (manifest.options?.temporaryControlAuthority) await assertRunLaunchBoundary(runId);
  const selection = resolveRunProviderSelection(manifest);
  if (WORKBENCH_EXECUTION_POLICY) {
    assertWorkbenchExecution({ agentType: selection.app || manifest.tool || '',
      model: manifest.options?.model || WORKBENCH_EXECUTION_POLICY.model,
      ...(selection.providerId ? { providerProfileId: selection.providerId } : {}) });
  }
  const runtimeFamily = trimString(manifest?.options?.runtimeFamily || manifest?.runtimeFamily);
  if (!selection.app) return { environment, manifest, ...selection };

  try {
    await ensureHarnessCompatible(selection.app);
  } catch (error) {
    const resolvedCauseCode = safePreparationCode(error?.code || error?.causeCode) || 'HARNESS_INCOMPATIBLE';
    const detail = trimString(error?.message) || `${selection.app} harness compatibility check failed`;
    const preparedError = createProviderPreparationError(
      detail,
      {
        app: selection.app,
        providerId: selection.providerId,
        stage: 'harness-compatibility',
        causeCode: resolvedCauseCode,
        sourceError: error,
      },
    );
    await persistProviderPreparation(runId, preparedError.providerPreparation);
    throw preparedError;
  }

  const startedAt = new Date().toISOString();
  await persistProviderPreparation(runId, providerPreparationEvidence({
    state: 'preparing',
    stage: 'provider-home',
    attempt: 1,
    maxAttempts: PROVIDER_PREPARATION_MAX_ATTEMPTS,
    providerId: selection.providerId,
    app: selection.app,
    startedAt,
  }));

  const providerHomesDir = trimString(environment.RAGENT_PROVIDER_HOMES_DIR)
    || dirname(selection.app === 'codex' ? CODEX_MANAGED_HOME_DIR : CLAUDE_MANAGED_HOME_DIR);
  const { prepareNativeRunProviderHome } = await import('../lib/provider-runtime/run-provider-prepare.mjs');
  let nativeResult = null;
  try {
    nativeResult = await (prepareNativeImpl || prepareNativeRunProviderHome)(runId, manifest, {
      configDir: trimString(environment.RAGENT_NATIVE_REGISTRY_DIR)
        || trimString(environment.RAGENT_CONFIG_DIR)
        || CONFIG_DIR,
      providerHomesRoot: providerHomesDir,
      externalCodexAuthFile: trimString(environment.RAGENT_EXTERNAL_CODEX_AUTH_FILE)
        || (trimString(environment.RAGENT_EXTERNAL_CODEX_HOME)
          ? join(trimString(environment.RAGENT_EXTERNAL_CODEX_HOME), 'auth.json')
          : join(homedir(), '.codex', 'auth.json')),
      // Codex OAuth is machine-local. Do not let a launcher environment flag
      // opt a Run back into the user's ~/.codex refresh-token chain.
      externalOAuthOwnership: false,
      // The sidecar no longer holds this lock for ordinary Codex Runs. It
      // connects to the machine-local app-server broker instead, allowing
      // independent threads on the same account to run concurrently.
      holdNativeOAuthLock: false,
      forceRunScopedHome: manifest.executionScope?.accessMode === 'read',
      runnerReadable,
    });
    if (nativeResult?.ok !== true) {
      throw createProviderPreparationError(
        `Native ${selection.app} provider preparation failed (${selection.providerId || 'unselected'})`,
        {
          app: selection.app,
          providerId: selection.providerId,
          stage: 'provider-home',
          causeCode: nativeResult?.reason,
          startedAt,
        },
      );
    }
  } catch (error) {
    try { await nativeResult?.oauthLock?.release?.(); } catch {}
    const preparedError = createProviderPreparationError(
      `Native ${selection.app} provider preparation failed (${selection.providerId || 'unselected'})`,
      {
        app: selection.app,
        providerId: selection.providerId,
        stage: error?.stage || 'provider-home',
        causeCode: error?.causeCode || error?.reason || '',
        sourceError: error,
        startedAt,
      },
    );
    await persistProviderPreparation(runId, preparedError.providerPreparation);
    throw preparedError;
  }
  if (nativeResult?.snapshot) {
    const snapshot = nativeResult.snapshot;
    await updateRunManifest(runId, (current) => ({
      ...current,
      nativeRuntimeSnapshot: snapshot,
    })).catch(async () => {
      // The run can continue, but an advisory reviewer must not silently
      // resolve a fresh provider profile when the frozen selection was lost.
      await updateRun(runId, current => current ? { ...current,
        approvalReviewAvailability: 'provider_snapshot_missing' } : current).catch(() => null);
    });
    if (Number.isSafeInteger(snapshot.credentialVersion)
        || trimString(snapshot.credentialInstanceId)) {
      await updateRun(runId, (current) => {
        if (!current) return current;
        const existing = current.authRecovery
          ? normalizeRunAuthRecovery(current.authRecovery)
          : null;
        const recovery = existing || normalizeRunAuthRecovery({});
        const next = {
          ...recovery,
          ...(recovery.authCredentialVersion === null
            && Number.isSafeInteger(snapshot.credentialVersion)
            ? { authCredentialVersion: snapshot.credentialVersion }
            : {}),
          ...(recovery.credentialInstanceId || !trimString(snapshot.credentialInstanceId)
            ? {}
            : { credentialInstanceId: trimString(snapshot.credentialInstanceId) }),
          ...(recovery.resumeId
            ? {}
            : {
              resumeId: trimString(
                current.codexThreadId
                  || current.claudeSessionId
                  || current.agyConversationId
                  || current.providerResumeId,
              ),
            }),
        };
        if (JSON.stringify(existing || null) === JSON.stringify(next)) return current;
        return { ...current, authRecovery: next };
      }).catch(() => null);
    }
  }
  if (!nativeResult.providerId) {
    await nativeResult?.oauthLock?.release?.();
    await persistProviderPreparation(runId, providerPreparationEvidence({
      state: 'ready',
      stage: 'verified',
      providerId: selection.providerId,
      app: selection.app,
      startedAt,
      finishedAt: new Date().toISOString(),
    }));
    return { environment, manifest, ...selection };
  }
  let codexRolloutSources = [];
  if (selection.app === 'codex' && nativeResult.oauthAccountId && nativeResult.homeDir) {
    try {
      codexRolloutSources = await resolveCodexRuntimeRolloutSources({
        configDir: trimString(environment.RAGENT_NATIVE_REGISTRY_DIR) || trimString(environment.RAGENT_CONFIG_DIR) || CONFIG_DIR,
        providerHomesRoot: providerHomesDir, homeRoot: nativeResult.homeDir, accountId: nativeResult.oauthAccountId,
      });
    } catch (error) {
      await nativeResult?.oauthLock?.release?.();
      throw error;
    }
  }
  await persistProviderPreparation(runId, providerPreparationEvidence({
    state: 'ready',
    stage: 'verified',
    attempt: nativeResult.preparation?.attempt || 1,
    maxAttempts: nativeResult.preparation?.maxAttempts || PROVIDER_PREPARATION_MAX_ATTEMPTS,
    providerId: nativeResult.providerId,
    app: selection.app,
    ...(selection.app === 'agy' && trimString(nativeResult.agySessionStorageDir)
      ? { agySessionStorageDir: trimString(nativeResult.agySessionStorageDir) }
      : {}),
    startedAt,
    finishedAt: new Date().toISOString(),
  }));
  return {
    manifest,
    app: selection.app,
    providerId: nativeResult.providerId,
    providerHomesDir: nativeResult.homeDir,
    codexRolloutSources,
    environment: {
      ...environment,
      RAGENT_PROVIDER_HOMES_DIR: nativeResult.homeDir,
      RAGENT_CODEX_ROLLOUT_SOURCES: JSON.stringify(codexRolloutSources),
      ...(selection.app === 'codex'
        ? { RAGENT_CODEX_HOME_DIR: trimString(nativeResult.codexHomeDir) }
        : {}),
      ...(selection.app === 'agy'
        ? {
          RAGENT_AGY_HOME_DIR: trimString(nativeResult.agyHomeDir),
          ...(trimString(nativeResult.agyGeminiDir) ? { RAGENT_AGY_GEMINI_DIR: trimString(nativeResult.agyGeminiDir) } : {}),
          ...(trimString(nativeResult.agyAppDataDir) ? { RAGENT_AGY_APP_DATA_DIR: trimString(nativeResult.agyAppDataDir) } : {}),
          ...(trimString(nativeResult.agySessionStorageDir)
            ? { RAGENT_AGY_SESSION_STORAGE_DIR: trimString(nativeResult.agySessionStorageDir) }
            : {}),
        }
        : {}),
      ...(nativeResult.providerId
        ? { RAGENT_PROVIDER_PROFILE_ID: nativeResult.providerId }
        : {}),
      ...(nativeResult.oauthLock?.path && nativeResult.oauthLock?.token
        ? {
          RAGENT_NATIVE_OAUTH_LOCK_PATH: nativeResult.oauthLock.path,
          RAGENT_NATIVE_OAUTH_LOCK_TOKEN: nativeResult.oauthLock.token,
        }
        : {}),
      ...(selection.app === 'codex' && nativeResult.snapshot?.serviceTier
        ? { RAGENT_CODEX_SERVICE_TIER: nativeResult.snapshot.serviceTier }
        : {}),
    },
    nativeRuntimeSnapshot: nativeResult.snapshot || null,
  };
}

export function buildDetachedRunnerUnitName(runId, { launchAttempt = 0 } = {}) {
  const normalizedAttempt = Number.isSafeInteger(Number(launchAttempt)) && Number(launchAttempt) > 0
    ? Math.floor(Number(launchAttempt))
    : 0;
  return `ragent-runner-${sanitizeSystemdUnitFragment(runId)}${normalizedAttempt > 0 ? `-a${normalizedAttempt}` : ''}`;
}

export function detectSystemdManagerScope(cgroupText) {
  const text = String(cgroupText || '');
  if (/(^|\n)\d+::\/system\.slice\/[^\n]+\.service(?:\n|$)/.test(text)) {
    return 'system';
  }
  if (/(^|\n)\d+::\/user\.slice\/.*\/[^\n]+\.service(?:\n|$)/.test(text)) {
    return 'user';
  }
  return null;
}

export function getCurrentSystemdManagerScope({
  platform = process.platform,
  readFileSyncImpl = readFileSync,
} = {}) {
  if (platform !== 'linux') return null;
  try {
    return detectSystemdManagerScope(readFileSyncImpl('/proc/self/cgroup', 'utf8'));
  } catch {
    return null;
  }
}

export function shouldUseSystemdDetachedRunner({
  platform = process.platform,
  env = process.env,
  scope = getCurrentSystemdManagerScope({ platform }),
} = {}) {
  return platform === 'linux'
    && env?.RAGENT_DISABLE_SYSTEMD_DETACHED_RUNNER !== '1'
    && (scope === 'system' || scope === 'user');
}

export function buildDetachedRunnerEnvironment({
  launchMode,
  unitName = null,
  unitScope = null,
  proxyEnv = {},
} = {}) {
  const sandboxMode = String(process.env.IS_SANDBOX || '').trim();
  const projectRoot = process.env.RAGENT_PROJECT_ROOT || join(__dirname, '..');
  // Bounded test-injection channel: integration tests toggle deterministic
  // sidecar behavior (synthetic pre-spawn failure, finalization-metrics throw)
  // via RAGENT_TEST_* keys, which the shared allowlist would otherwise strip.
  // The strip gate below still removes deny-listed and credential-shaped keys
  // (e.g. RAGENT_TEST_TOKEN), so this cannot smuggle config or secrets into a
  // Run.  In production the control plane never sets RAGENT_TEST_*, so this
  // is a no-op there.
  const testOverrides = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('RAGENT_TEST_') && value !== undefined && value !== null) {
      testOverrides[key] = value;
    }
  }
  // Explicit allowlist inheritance: only the shared runner allowlist keys are
  // copied from process.env, plus the explicit overrides below.  The second
  // strip gate guarantees production config/socket/credential keys can never
  // reach the Run even if they are introduced by an override.
  const env = prependWindowsHarnessBinDirs(stripDeniedRunnerEnvKeys({
    ...pickRunnerEnvAllowlist(process.env),
    ...resolveRunnerGuiEnvironment(),
    ...proxyEnv,
    ...testOverrides,
    // HOME is on the shared allowlist but is always overridden here so it
    // matches the OS user the sidecar will actually run as, never a stale
    // value from the caller's environment.  os.homedir() resolves the home of
    // the current process — the supervisor daemon runs as ragent-runner and
    // the plain-process fallback runs as the control user — so HOME is correct
    // in both paths.
    HOME: homedir(),
    RAGENT_CHAT_BASE_URL: `http://127.0.0.1:${CHAT_PORT}`,
    RAGENT_PROJECT_ROOT: projectRoot,
    // Populated only from the verified provider-home registry below, never
    // inherited from the service environment or a user shell snapshot.
    RAGENT_CODEX_ROLLOUT_SOURCES: '[]',
    // Controlled spool write-back channel: the sidecar writes run results to
    // the control plane's chat-runs directory without being told the
    // production RAGENT_CONFIG_DIR.
    RAGENT_RUN_SPOOL_DIR: CHAT_RUNS_DIR,
    RAGENT_USER_SHELL_ENV_B64: serializeUserShellEnvSnapshot(),
    RAGENT_RUNNER_LAUNCH_MODE: launchMode || DETACHED_RUNNER_PROCESS_LAUNCH_MODE,
    ...(launchMode === PROOT_RUNNER_PROCESS_LAUNCH_MODE ? { RAGENT_RUNTIME_MODE: 'proot' } : {}),
    ...(unitName ? { RAGENT_RUNNER_UNIT_NAME: unitName } : {}),
    ...(unitScope ? { RAGENT_RUNNER_UNIT_SCOPE: unitScope } : {}),
    ...(launchMode === PROOT_RUNNER_PROCESS_LAUNCH_MODE ? { IS_SANDBOX: '0' } : (sandboxMode ? {} : { IS_SANDBOX: '1' })),
  }));
  return env;
}

function normalizeSupervisorSocketPath(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function shouldUseRunnerSupervisor({ env = process.env } = {}) {
  if (env?.RAGENT_RUNTIME_MODE === 'proot') return false;
  return !!normalizeSupervisorSocketPath(env?.RAGENT_RUNNER_SUPERVISOR_SOCKET);
}

export function shouldUseRunnerLifecycleBroker({ env = process.env } = {}) {
  if (env?.RAGENT_RUNTIME_MODE === 'proot') return false;
  return !!normalizeSupervisorSocketPath(env?.RAGENT_RUNNER_LIFECYCLE_SOCKET);
}

export function isWindowsManagedRunnerPlatform(platform = process.platform) {
  return platform === 'win32';
}

export async function launchDetachedRunnerViaLifecycleBroker(runId, {
  socketPath = process.env.RAGENT_RUNNER_LIFECYCLE_SOCKET,
  connectImpl = connectSocket,
  launchAttempt = 0,
  issueScopeGrant = null,
  timeoutMs = runnerLifecycleTimeoutMs,
  requireDistinctUid = process.platform === 'linux' && String(process.env.RAGENT_RUNNER_SAME_USER ?? '1').trim() === '0',
} = {}) {
  const normalizedSocketPath = normalizeSupervisorSocketPath(socketPath);
  if (!normalizedSocketPath) {
    const error = new Error('Runner lifecycle broker socket is not configured');
    error.launchDefinitelyNotSubmitted = true;
    throw error;
  }
  const guiEnvironment = resolveRunnerGuiEnvironment();
  let scopeGrant = null;
  if (process.platform === 'linux' && process.env.RAGENT_LINUX_RUN_SCOPE_GRANTS === '1') {
    try {
      const issue = issueScopeGrant || (await import('./linux-run-scope-issuance.mjs')).issueLinuxRunScopeGrant;
      scopeGrant = await issue(runId, launchAttempt);
    } catch {
      // A missing optional privileged capability must not duplicate or block
      // an otherwise valid ordinary Run.
      console.warn(`[runner-lifecycle] unable to issue privileged Run scope for ${runId}`);
    }
  }
  const unavailableError = (message) => {
    const error = new Error(message);
    error.code = 'RUNNER_BROKER_UNAVAILABLE';
    return error;
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    let submitted = false;
    let awaitingCapabilities = requireDistinctUid;
    let buffer = '';
    const socket = connectImpl(normalizedSocketPath);
    const finish = (error, result = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) {
        if (submitted && error.launchDefinitelyNotSubmitted !== true) error.launchMayHaveBeenAccepted = true;
        else if (!submitted) error.launchDefinitelyNotSubmitted = true;
        reject(error);
      }
      else resolve(result);
    };
    const timer = setTimeout(() => {
      finish(unavailableError(`Runner lifecycle broker timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();

    const submitLaunch = () => {
      submitted = true;
      socket.write(`${JSON.stringify({
        type: 'launch',
        ...(requireDistinctUid ? { requireDistinctUid: true } : {}),
        runId,
        launchAttempt: Number.isSafeInteger(Number(launchAttempt)) && Number(launchAttempt) >= 0
          ? Math.floor(Number(launchAttempt))
          : 0,
        ...(scopeGrant ? { scopeGrant } : {}),
        ...(Object.keys(guiEnvironment).length > 0 ? { guiEnvironment } : {}),
      })}\n`);
    };
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      if (awaitingCapabilities) socket.write(`${JSON.stringify({ type: 'capabilities' })}\n`);
      else submitLaunch();
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      let newlineIndex;
      while (!settled && (newlineIndex = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        let response;
        try {
          response = JSON.parse(line);
        } catch (error) {
          finish(unavailableError(`Invalid runner lifecycle response: ${error.message}`));
          return;
        }
        if (awaitingCapabilities) {
          if (response?.ok !== true || response.protocol !== 'ragent-runner-lifecycle-v2'
              || response.strictDistinctUid !== true) {
            finish(unavailableError('Runner lifecycle broker does not support required separate identity'));
            return;
          }
          awaitingCapabilities = false;
          submitLaunch();
          continue;
        }
        if (response?.ok !== true) {
          const error = new Error(response?.error || 'Runner lifecycle broker rejected launch request');
          error.code = response?.code || 'RUNNER_LAUNCH_REJECTED';
          if (response?.ok === false && response.launchDefinitelyNotSubmitted === true) {
            if (error.code === 'RUNNER_WORKSPACE_ACCESS_DENIED') error.launchDefinitelyNotSubmitted = true;
            else if (/^(?:PROVIDER_HOME_|MCP_|HARNESS_)/.test(error.code)) {
              error.launchDefinitelyNotSubmitted = true;
              error.launchStage = 'provider-preparation';
            }
          }
          finish(error);
          return;
        }
        finish(null, {
          pid: Number.isInteger(response.pid) && response.pid > 0 ? response.pid : null,
          unitName: response.unitName || null,
          unitScope: response.unitScope || 'system',
          supervisorSocket: null,
          launchMode: DETACHED_RUNNER_LIFECYCLE_LAUNCH_MODE,
          launchAttempt: Number.isSafeInteger(response.launchAttempt) ? response.launchAttempt : 0,
          ...(scopeGrant ? { privilegedContextRegistered: response.privilegedContextRegistered === true } : {}),
        });
      }
    });
    socket.once('error', (error) => {
      error.code = 'RUNNER_BROKER_UNAVAILABLE';
      finish(error);
    });
    socket.once('end', () => {
      if (!settled) finish(unavailableError('Runner lifecycle broker closed without a response'));
    });
  });
}

// On managed Windows installations the supervisor's public pipe is owned by
// the SCM service host. Its native client verifies the actual pipe server PID
// against SCM before transmitting the run-bound request or OAuth lock token.
export function exchangeWindowsSupervisorRequest(request, { timeoutMs = 30000, spawnImpl = spawnProcess,
  executable = join(dirname(process.execPath), '..', 'Ragent.ServiceHost.exe') } = {}) {
  const encoded = `${JSON.stringify(request)}\n`;
  if (Buffer.byteLength(encoded, 'utf8') > 16384) return Promise.reject(new Error('Runner supervisor request is too large'));
  return new Promise((resolve, reject) => {
    let child, settled = false, output = '', handedOff = false, responseReceived = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) {
        if (handedOff && !responseReceived) error.launchMayHaveBeenAccepted = true;
        else if (!handedOff) error.launchDefinitelyNotSubmitted = true;
        child?.kill(); reject(error);
      } else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`Runner supervisor timed out after ${timeoutMs}ms`)), timeoutMs);
    timer.unref?.();
    try { child = spawnImpl(executable, ['--runner-supervisor-pipe'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
    catch { finish(new Error('Runner supervisor native client is unavailable')); return; }
    child.once('error', () => finish(new Error('Runner supervisor native client is unavailable')));
    child.stdin.once('error', () => finish(new Error('Runner supervisor native client is unavailable')));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => { output += chunk; if (Buffer.byteLength(output, 'utf8') > 16384) finish(new Error('Runner supervisor response is too large')); });
    child.once('close', code => {
      if (code !== 0) { finish(new Error('Runner supervisor native client rejected the connection')); return; }
      try {
        const response = JSON.parse(output.trim());
        if (response?.ok !== true && response?.ok !== false) throw new Error('Invalid runner supervisor response');
        responseReceived = true;
        if (!response.ok) { const error = new Error(response.error || 'Runner supervisor rejected launch request'); error.launchStage = 'supervisor-rejection'; if (typeof response.code === 'string') error.code = response.code; throw error; }
        finish(null, response);
      } catch (error) { finish(error); }
    });
    handedOff = true;
    child.stdin.end(encoded);
  });
}

export async function launchDetachedRunnerViaSupervisor(runId, {
  socketPath = process.env.RAGENT_RUNNER_SUPERVISOR_SOCKET,
  connectImpl = connectSocket,
  timeoutMs = Number.parseInt(process.env.RAGENT_RUNNER_SUPERVISOR_TIMEOUT_MS || '30000', 10),
  prepareProviderImpl = prepareDetachedRunnerProvider,
  resolveOwnerHostImpl = resolveWindowsOwnerHostEndpoint,
} = {}) {
  const normalizedSocketPath = normalizeSupervisorSocketPath(socketPath);
  if (!normalizedSocketPath) {
    const error = new Error('Runner supervisor socket is not configured');
    error.launchDefinitelyNotSubmitted = true;
    throw error;
  }

  let prepared;
  try {
    const proxyEnv = await resolveRunnerProxyEnvironment();
    const baseEnv = buildDetachedRunnerEnvironment({
      launchMode: DETACHED_RUNNER_SUPERVISOR_LAUNCH_MODE,
      proxyEnv,
    });
    prepared = await prepareProviderImpl(runId, {
      environment: baseEnv,
      runnerReadable: true,
    });
  } catch (error) {
    error.launchDefinitelyNotSubmitted = true;
    error.launchStage = 'provider-preparation';
    throw error;
  }
  const providerHomesDir = trimString(prepared?.providerId)
    ? trimString(prepared?.providerHomesDir)
    : '';

  let oauthLockHandedOff = false;
  try {
    const managedWindows = process.platform === 'win32' && process.env.RAGENT_WINDOWS_SERVICE_MODE === '1'
      && process.env.RAGENT_WINDOWS_SERVICE_ROLE === 'control' && connectImpl === connectSocket;
    let ownerHost = null;
    if (managedWindows) {
      ownerHost = await resolveOwnerHostImpl();
      if (!ownerHost?.pipeName || !ownerHost?.authToken) {
        const error = new Error('An active logged-in Windows owner desktop session is required to execute runs');
        error.code = 'OWNER_SESSION_UNAVAILABLE';
        error.launchDefinitelyNotSubmitted = true;
        throw error;
      }
    }
    const request = {
      type: 'launch', runId,
      ...(providerHomesDir ? { providerHomesDir } : {}),
      ...(prepared?.codexRolloutSources?.length ? { codexRolloutSources: prepared.codexRolloutSources } : {}),
      ...(prepared?.oauthLock?.path && prepared?.oauthLock?.token ? { oauthLockPath: prepared.oauthLock.path, oauthLockToken: prepared.oauthLock.token } : {}),
      ...(ownerHost ? { ownerHostPipe: ownerHost.pipeName, ownerHostToken: ownerHost.authToken } : {}),
    };
    let result;
    if (managedWindows) {
      if (normalizedSocketPath.toLowerCase() !== '\\\\.\\pipe\\ragent-runner-supervisor-owner') {
        const error = new Error('Runner supervisor pipe is not the installed endpoint');
        error.launchDefinitelyNotSubmitted = true;
        throw error;
      }
      const response = await exchangeWindowsSupervisorRequest(request, { timeoutMs });
      result = { pid: Number.isInteger(response.pid) && response.pid > 0 ? response.pid : null,
        unitName: null, unitScope: null, supervisorSocket: normalizedSocketPath, launchMode: DETACHED_RUNNER_SUPERVISOR_LAUNCH_MODE };
    } else result = await new Promise((resolve, reject) => {
    let settled = false;
    let submitted = false;
    let responseReceived = false;
    let buffer = '';
    const socket = connectImpl(normalizedSocketPath);
    const finish = (error, result = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) {
        if (submitted && !responseReceived) error.launchMayHaveBeenAccepted = true;
        else if (!submitted) error.launchDefinitelyNotSubmitted = true;
        reject(error);
      } else resolve(result);
    };
    const timer = setTimeout(() => {
      finish(new Error(`Runner supervisor timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref?.();

    socket.setEncoding('utf8');
    socket.once('connect', () => {
      submitted = true;
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const newlineIndex = buffer.indexOf('\n');
      if (newlineIndex < 0) return;
      let response;
      try {
        response = JSON.parse(buffer.slice(0, newlineIndex));
      } catch (error) {
        finish(new Error(`Invalid runner supervisor response: ${error.message}`));
        return;
      }
      if (response?.ok !== true && response?.ok !== false) {
        finish(new Error('Invalid runner supervisor response'));
        return;
      }
      responseReceived = true;
      if (!response.ok) {
        const error = new Error(response.error || 'Runner supervisor rejected launch request');
        error.launchStage = 'supervisor-rejection';
        if (typeof response?.code === 'string') error.code = response.code;
        finish(error);
        return;
      }
      finish(null, {
        pid: Number.isInteger(response.pid) && response.pid > 0 ? response.pid : null,
        unitName: null,
        unitScope: null,
        supervisorSocket: normalizedSocketPath,
        launchMode: DETACHED_RUNNER_SUPERVISOR_LAUNCH_MODE,
      });
    });
    socket.once('error', (error) => finish(error));
    socket.once('end', () => {
      if (!settled) finish(new Error('Runner supervisor closed without a response'));
    });
    });
    oauthLockHandedOff = true;
    return result;
  } finally {
    if (!oauthLockHandedOff) {
      try { await prepared?.oauthLock?.release?.(); } catch {}
    }
  }
}

function appendSystemdEnvironmentArgs(args, env) {
  for (const [key, value] of Object.entries(env || {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (value === undefined || value === null) continue;
    const normalized = String(value);
    if (normalized.includes('\0')) continue;
    args.push('--setenv', `${key}=${normalized}`);
  }
}

function buildSystemctlArgs(scope, ...args) {
  return scope === 'user'
    ? ['--user', ...args]
    : args;
}

function buildSystemdRunArgs(scope, ...args) {
  return scope === 'user'
    ? ['--user', ...args]
    : args;
}

export async function readSystemdUnitMainPid(unitName, {
  scope = 'system',
  execFileImpl = execFileAsync,
  retries = SYSTEMD_MAIN_PID_RETRIES,
  retryDelayMs = SYSTEMD_MAIN_PID_RETRY_DELAY_MS,
} = {}) {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const { stdout } = await execFileImpl(
        'systemctl',
        buildSystemctlArgs(scope, 'show', '--property=MainPID', '--value', unitName),
        { timeout: 2_000, maxBuffer: 128 * 1024 },
      );
      const pid = parseSystemdMainPid(stdout);
      if (pid) {
        return pid;
      }
    } catch {
      // Retry a few times while systemd populates the transient unit metadata.
    }
    if (attempt < (retries - 1)) {
      await sleep(retryDelayMs);
    }
  }
  return null;
}

export async function launchDetachedRunnerViaSystemd(runId, {
  scope = getCurrentSystemdManagerScope(),
  execFileImpl = execFileAsync,
  unitName = buildDetachedRunnerUnitName(runId),
  workingDirectory = process.cwd(),
  processExecPath = process.execPath,
  runnerScriptPath = runnerEntry,
  prepareProviderImpl = prepareDetachedRunnerProvider,
} = {}) {
  const launchMode = DETACHED_RUNNER_SYSTEMD_LAUNCH_MODE;
  let baseEnv;
  let prepared;
  try {
    const proxyEnv = await resolveRunnerProxyEnvironment();
    baseEnv = buildDetachedRunnerEnvironment({ launchMode, unitName, unitScope: scope, proxyEnv });
    prepared = await prepareProviderImpl(runId, { environment: baseEnv });
  } catch (error) {
    error.launchDefinitelyNotSubmitted = true;
    error.launchStage = 'provider-preparation';
    throw error;
  }
  const env = prepared?.environment || baseEnv;
  const args = [
    ...buildSystemdRunArgs(scope),
    '--quiet',
    '--collect',
    '--no-block',
    '--service-type=exec',
    '--unit',
    unitName,
    '--working-directory',
    workingDirectory,
    '--description',
    `Ragent detached runner ${runId}`,
  ];
  appendSystemdEnvironmentArgs(args, env);
  args.push(processExecPath, runnerScriptPath, runId);
  let oauthLockHandedOff = false;
  try {
    await execFileImpl('systemd-run', args, {
      env,
      timeout: 5_000,
      maxBuffer: 1024 * 1024,
    });
    oauthLockHandedOff = true;
    const pid = await readSystemdUnitMainPid(unitName, { scope, execFileImpl });
    return {
      pid,
      unitName,
      unitScope: scope,
      launchMode,
    };
  } finally {
    if (!oauthLockHandedOff) {
      try { await prepared?.oauthLock?.release?.(); } catch {}
    }
  }
}

export async function spawnDetachedRunnerAsProcess(runId, {
  spawnImpl = spawnProcess,
  processExecPath = process.execPath,
  runnerScriptPath = runnerEntry,
  prepareProviderImpl = prepareDetachedRunnerProvider,
  launchMode = DETACHED_RUNNER_PROCESS_LAUNCH_MODE,
} = {}) {
  let baseEnv;
  let prepared;
  try {
    const proxyEnv = await resolveRunnerProxyEnvironment();
    baseEnv = buildDetachedRunnerEnvironment({ launchMode, proxyEnv });
    prepared = await prepareProviderImpl(runId, { environment: baseEnv });
  } catch (error) {
    error.launchDefinitelyNotSubmitted = true;
    error.launchStage = 'provider-preparation';
    throw error;
  }
  const env = prepared?.environment || baseEnv;
  let oauthLockHandedOff = false;
  try {
    const child = spawnImpl(processExecPath, [runnerScriptPath, runId], {
      detached: true,
      stdio: 'ignore',
      env,
    });
    if (launchMode === PROOT_RUNNER_PROCESS_LAUNCH_MODE) {
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    }
    child.unref?.();
    oauthLockHandedOff = true;
    return {
      pid: child.pid ?? null,
      unitName: null,
      unitScope: null,
      launchMode,
    };
  } catch (error) {
    if (error && error.launchMayHaveBeenAccepted !== true) {
      error.launchDefinitelyNotSubmitted = true;
    }
    throw error;
  } finally {
    if (!oauthLockHandedOff) {
      try { await prepared?.oauthLock?.release?.(); } catch {}
    }
  }
}

export async function scheduleRunCapabilityDiscovery(runId, {
  readManifest = getRunManifest,
  schedule = null,
  homesRoot = '',
} = {}) {
  const manifest = await readManifest(runId);
  const selection = resolveRunProviderSelection(manifest);
  const providerId = trimString(manifest?.nativeRuntimeSnapshot?.providerProfileId) || selection.providerId;
  if (WORKBENCH_EXECUTION_POLICY || selection.app !== 'codex' || !providerId || manifest?.executionScope?.accessMode === 'read') return;
  const scheduleSync = schedule || (await import('./codex-capability-sync.mjs')).scheduleCodexCapabilitySync;
  scheduleSync(providerId, homesRoot ? { managedHomeDir: join(homesRoot, 'codex') } : {});
}

export function createDetachedRunnerSpawner({
  execFileImpl = execFileAsync,
  spawnImpl = spawnProcess,
  getScopeImpl = getCurrentSystemdManagerScope,
  connectImpl = connectSocket,
  platform = process.platform,
  assertExecutionBoundaryImpl = assertRunLaunchBoundary,
  scheduleRunDiscoveryImpl = scheduleRunCapabilityDiscovery,
  prepareProviderImpl = prepareDetachedRunnerProvider,
} = {}) {
  return async function spawnDetachedRunner(runId, { launchAttempt = 0 } = {}) {
    // All launch strategies, including lifecycle and legacy fallbacks, share
    // this gate before preparing credentials or contacting a broker.
    try { await assertExecutionBoundaryImpl(runId); }
    catch (error) { error.launchDefinitelyNotSubmitted = true; throw error; }
    const launch = async () => {
    // Separate Linux runner identities are enforced only by the lifecycle
    // broker. Legacy supervisor, systemd, and process paths cannot substitute.
    const lifecycleRequired = process.env.RAGENT_RUNNER_LIFECYCLE_REQUIRED === '1'
      || (platform === 'linux' && String(process.env.RAGENT_RUNNER_SAME_USER ?? '1').trim() === '0');
    if (lifecycleRequired && !shouldUseRunnerLifecycleBroker()) {
      const error = new Error('Runner lifecycle broker is required but its socket is not configured');
      error.code = 'RUNNER_BROKER_UNAVAILABLE';
      error.launchDefinitelyNotSubmitted = true;
      throw error;
    }
    if (shouldUseRunnerLifecycleBroker()) {
      try {
        return await launchDetachedRunnerViaLifecycleBroker(runId, { connectImpl, launchAttempt });
      } catch (error) {
        // A lost acknowledgement after submission is ambiguous. Another
        // launcher could start a second copy of the same Run.
        if (error?.launchMayHaveBeenAccepted === true || error?.launchStage === 'provider-preparation') throw error;
        // These are authoritative safety refusals, not transport outages.
        // Retrying through another launcher could bypass identity checks or
        // start a second copy while a previous unit is still draining.
        if (['RUNNER_IDENTITY_INVALID', 'RUNNER_UNIT_STATUS_UNAVAILABLE', 'RUNNER_UNIT_DRAINING', 'RUNNER_WORKSPACE_ACCESS_DENIED', 'READ_ONLY_RUNTIME_REFUSED'].includes(error?.code)) throw error;
        if (lifecycleRequired) {
          if (error?.code !== 'RUNNER_BROKER_UNAVAILABLE') throw error;
          const unavailable = new Error(`Required runner lifecycle broker is unavailable: ${error?.message || String(error)}`);
          unavailable.code = 'RUNNER_BROKER_UNAVAILABLE';
          unavailable.launchDefinitelyNotSubmitted = true;
          throw unavailable;
        }
        console.error(`[runs] Failed to launch runner via lifecycle broker: ${error?.message || String(error)}; trying legacy launch strategies.`);
      }
    }
    if (shouldUseRunnerSupervisor()) {
      try {
        return await launchDetachedRunnerViaSupervisor(runId, { connectImpl, prepareProviderImpl });
      } catch (error) {
        if (error?.launchMayHaveBeenAccepted || error?.providerPreparation
            || ['provider-preparation', 'supervisor-rejection'].includes(error?.launchStage)) throw error;
        if (error?.code === 'WINDOWS_EXECUTION_IDENTITY_UNSAFE'
            || error?.code === 'WINDOWS_EXECUTION_IDENTITY_UNAVAILABLE') throw error;
        if (process.env.RAGENT_RUNNER_SUPERVISOR_REQUIRED === '1'
          || isWindowsManagedRunnerPlatform(platform)) {
          if (error?.code && !['ENOENT', 'ECONNREFUSED', 'EPIPE', 'ECONNRESET'].includes(error.code)) throw error;
          const unavailable = new Error(`Required runner supervisor is unavailable: ${error?.message || String(error)}`, { cause: error });
          unavailable.code = error?.code || 'RUNNER_SUPERVISOR_UNAVAILABLE';
          if (error?.launchDefinitelyNotSubmitted) unavailable.launchDefinitelyNotSubmitted = true;
          throw unavailable;
        }
        console.error(`[runs] Failed to launch detached runner ${runId} via runner supervisor: ${error?.message || String(error)}; trying legacy launch strategies.`);
      }
    }
    if (isWindowsManagedRunnerPlatform(platform)) {
      const error = new Error(
        'Windows managed runner requires an available runner lifecycle or supervisor broker; refusing detached-process fallback',
      );
      error.code = 'WINDOWS_RUNNER_BROKER_REQUIRED';
      error.launchDefinitelyNotSubmitted = true;
      throw error;
    }
    if (process.env.RAGENT_RUNTIME_MODE === 'proot') {
      return spawnDetachedRunnerAsProcess(runId, { spawnImpl, prepareProviderImpl, launchMode: PROOT_RUNNER_PROCESS_LAUNCH_MODE });
    }
    const scope = getScopeImpl({ platform });
    if (shouldUseSystemdDetachedRunner({ platform, scope })) {
      try {
        return await launchDetachedRunnerViaSystemd(runId, { scope, execFileImpl, prepareProviderImpl });
      } catch (error) {
        if (error?.providerPreparation || error?.launchStage === 'provider-preparation') throw error;
        // A timeout or signal can interrupt systemd-run after it submitted the
        // unit. A second launch could then run the same request twice.
        if (error?.code === 'ETIMEDOUT' || error?.killed === true || error?.signal) throw error;
        console.error(`[runs] Failed to launch detached runner ${runId} via systemd-run (${scope}): ${error?.message || String(error)}; falling back to plain detached process.`);
      }
    }
    return spawnDetachedRunnerAsProcess(runId, { spawnImpl, prepareProviderImpl });
    };
    const result = await launch();
    // Discovery is advisory and must not delay or fail a successfully launched
    // task. Resolve its actual provider again in the control process; never
    // infer a different account or start a separate authenticated broker.
    void Promise.resolve().then(() => scheduleRunDiscoveryImpl(runId)).catch(() => {});
    return result;
  };
}

export const spawnDetachedRunner = createDetachedRunnerSpawner();
