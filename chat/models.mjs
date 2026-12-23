import { filterWorkbenchModels, workbenchToolAllowed } from '../lib/workbench-execution-policy.mjs';
import { isCodexTextModel } from '../static/chat/codex-text-model.js';
import { readFile, rm, writeFile } from 'fs/promises';
import { createHash, randomUUID } from 'crypto';
import { homedir } from 'os';
import { dirname, join, resolve } from 'path';
import { CODEX_MANAGED_HOME_DIR, CONFIG_DIR } from '../lib/config.mjs';
import { getToolDefinitionAsync } from '../lib/tools.mjs';
import { CODEX_SERVICE_TIER_OPTIONS } from '../lib/codex-service-tier.mjs';
import { AGY_EFFORT_LEVELS, discoverAgyModels } from '../lib/agy-manager.mjs';
import { AGY_AUTH_RELATIVE_PATH } from '../lib/agy-runtime.mjs';
import { lookupModelContextWindowTokens } from './model-context-windows.mjs';
import { classifyOfficialCodexDiscoveryFailure } from './codex-model-cache-policy.mjs';
import { acquireNativeOAuthLock } from '../lib/provider-runtime/oauth-lock.mjs';
import { catalogSlot, removeProviderCatalog, readPersistentCatalog, writePersistentCatalog, CATALOG_MAX_AGE_MS } from './codex-model-persistent-cache.mjs';
import { normalizeModelCatalog, sourceFromModelOrigins } from '../lib/provider-runtime/model-catalog.mjs';
import { getHarnessProviderProtocols } from '../lib/provider-runtime/harness-bridge.mjs';
import { internalHarnessId, resolveInternalHarnessCommandPath } from '../lib/harness-paths.mjs';
import { discoverClaudeSetupTokenModels } from './claude-model-discovery.mjs';
import { acquireAgyAccountLock } from '../lib/provider-runtime/agy-account-lock.mjs';

const agyModelsCache = new Map();
const agyModelRefreshes = new Map();
const claudeSetupModelsCache = new Map();
const claudeSetupModelRefreshes = new Map();
const MODEL_CATALOG_CACHE_MAX_ENTRIES = 128;

function cacheGet(map, key) {
  if (!map.has(key)) return undefined;
  const value = map.get(key);
  map.delete(key);
  map.set(key, value);
  return value;
}

const catalogOwners = new WeakMap();
const invalidatedJobs = new WeakSet();
let viewRevision = 0;

function cacheSet(map, key, value, owner = '') {
  if (owner) catalogOwners.set(value, owner);
  map.delete(key);
  map.set(key, value);
  while (map.size > MODEL_CATALOG_CACHE_MAX_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  return value;
}

// Provider model discovery is an upstream fan-out. Keep the request window
// small and deterministic so a large credential catalog cannot create one
// socket/timer per provider or reorder the model picker by response latency.
async function mapWithConcurrency(items, concurrency, mapper) {
  const source = Array.isArray(items) ? items : [];
  if (source.length === 0) return [];
  const results = new Array(source.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < source.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(source[index], index);
    }
  };
  await Promise.all(Array.from({
    length: Math.min(Math.max(1, concurrency), source.length),
  }, () => worker()));
  return results;
}

const CODEX_DEFAULT_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh'];
const CODEX_GPT_56_EFFORT_LEVELS = [...CODEX_DEFAULT_EFFORT_LEVELS, 'max'];
const CODEX_GPT_56_SOL_EFFORT_LEVELS = [...CODEX_GPT_56_EFFORT_LEVELS, 'ultra'];
const CODEX_GPT_6_ASTRA_EFFORT_LEVELS = [...CODEX_GPT_56_SOL_EFFORT_LEVELS];
const CLI_FAILURE_COOLDOWN_MS = 10_000;
const BRIDGED_HARNESS_IDS = new Set(['pi', 'qwen-code', 'opencode', 'kimi-code', 'goose', 'openhands', 'copilot', 'hermes']);
const TOOL_HARNESS_ALIASES = Object.freeze({
  'claude-bidi': 'claude',
  'codex-cli': 'codex',
});

export function refreshAgyModelsInBackground(providerProfile = '') {
  return getModelsForTool('agy', { providerProfile, fast: false }).catch(() => null);
}

const MODEL_EFFORT_LEVEL_PATHS = [
  'supported_effort_levels',
  'supportedEffortLevels',
  'effort_levels',
  'effortLevels',
  'supported_reasoning_levels',
  'supportedReasoningLevels',
  'reasoning_effort_levels',
  'reasoningEffortLevels',
  'reasoning_levels',
  'reasoningLevels',
  'supported_reasoning_efforts',
  'supportedReasoningEfforts',
  'supported_efforts',
  'supportedEfforts',
  'reasoning.levels',
  'reasoning.supported_levels',
  'reasoning.supportedLevels',
  'effort.levels',
  'effort.supported_levels',
  'effort.supportedLevels',
  'capabilities.reasoning.levels',
  'capabilities.reasoning.supported_levels',
  'capabilities.reasoning.supportedLevels',
  'capabilities.supported_reasoning_levels',
  'capabilities.supportedReasoningLevels',
  'capabilities.effort_levels',
  'capabilities.effortLevels',
  'capabilities.effort.levels',
  'capabilities.effort.supported_levels',
  'capabilities.effort.supportedLevels',
];

const MODEL_EFFORT_SUPPORT_PATHS = [
  'supports_reasoning',
  'supportsReasoning',
  'reasoning_supported',
  'reasoningSupported',
  'supports_effort',
  'supportsEffort',
  'supports_reasoning_effort',
  'supportsReasoningEffort',
  'reasoning.supported',
  'effort.supported',
  'capabilities.supports_reasoning',
  'capabilities.supportsReasoning',
  'capabilities.supports_effort',
  'capabilities.supportsEffort',
  'capabilities.reasoning.supported',
  'capabilities.effort.supported',
];

const MODEL_EFFORT_DEFAULT_PATHS = [
  'default_effort',
  'defaultEffort',
  'defaultReasoningEffort',
  'default_reasoning_effort',
  'default_reasoning',
  'defaultReasoning',
  'reasoning.default',
  'reasoning.default_effort',
  'reasoning.defaultEffort',
  'effort.default',
  'capabilities.reasoning.default',
  'capabilities.effort.default',
];

const MODEL_SERVICE_TIER_PATHS = [
  'service_tiers',
  'serviceTiers',
  'supported_service_tiers',
  'supportedServiceTiers',
  'service_tier_options',
  'serviceTierOptions',
  'serviceTier.values',
  'serviceTier.tiers',
  'capabilities.service_tiers',
  'capabilities.serviceTiers',
  'capabilities.serviceTier.values',
  'capabilities.serviceTier.tiers',
];

const MODEL_FAST_SUPPORT_PATHS = [
  'supports_fast',
  'supportsFast',
  'supports_service_tier_fast',
  'supportsServiceTierFast',
  'fast_mode',
  'fastMode',
  'serviceTier.supportsFast',
  'service_tier.supports_fast',
  'capabilities.serviceTier.supportsFast',
  'capabilities.service_tier.supports_fast',
  'capabilities.supports_fast',
  'capabilities.supportsFast',
  'capabilities.fast',
];

const MODEL_SERVICE_TIER_VALUE_PATHS = [
  'service_tier',
  'serviceTier',
  'capabilities.serviceTier',
  'capabilities.service_tier',
];

function readPath(value, path) {
  let current = value;
  for (const segment of path.split('.')) {
    if (!current || typeof current !== 'object') return undefined;
    current = current[segment];
  }
  return current;
}

function firstDefinedPath(value, paths) {
  for (const path of paths) {
    const candidate = readPath(value, path);
    if (candidate !== undefined && candidate !== null) return candidate;
  }
  return undefined;
}

function normalizeBoolean(value) {
  if (value === true || value === false) return value;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === 'yes' || normalized === '1') return true;
  if (normalized === 'false' || normalized === 'no' || normalized === '0') return false;
  return null;
}

function normalizeCapabilityList(value, { serviceTiers = false } = {}) {
  const values = Array.isArray(value)
    ? value
    : (typeof value === 'string' ? value.split(/[\s,]+/) : []);
  const normalized = [];
  for (const item of values) {
    const raw = typeof item === 'string'
      ? item
      : (item && typeof item === 'object'
        ? (!serviceTiers && (item.reasoningEffort || item.reasoning_effort)) || item.id || item.name || item.value : '');
    const candidate = String(raw || '').trim().toLowerCase();
    if (!candidate || candidate.length > 64 || normalized.includes(candidate)) continue;
    if (serviceTiers && !['standard', 'fast'].includes(candidate)) continue;
    normalized.push(candidate);
  }
  return normalized;
}

function publicModelCapabilities(capabilities) {
  if (!capabilities || typeof capabilities !== 'object') return null;
  const effort = capabilities.effort && typeof capabilities.effort === 'object'
    ? capabilities.effort
    : null;
  const serviceTier = capabilities.serviceTier && typeof capabilities.serviceTier === 'object'
    ? capabilities.serviceTier
    : null;
  if (!effort && !serviceTier) return null;
  return {
    ...(effort ? {
      effort: {
        supported: effort.supported === true ? true : effort.supported === false ? false : null,
        levels: Array.isArray(effort.levels) ? [...effort.levels] : [],
        ...(effort.default ? { default: effort.default } : {}),
        source: String(effort.source || 'unknown'),
      },
    } : {}),
    ...(serviceTier ? {
      serviceTier: {
        supportsFast: serviceTier.supportsFast === true ? true : serviceTier.supportsFast === false ? false : null,
        values: Array.isArray(serviceTier.values) ? [...serviceTier.values] : ['standard'],
        source: String(serviceTier.source || 'unknown'),
      },
    } : {}),
  };
}

// OpenAI and Anthropic do not standardize effort or service-tier fields in
// their model-list responses.  Gateways commonly expose one of the aliases
// below, so normalize them without claiming support when none is present.
export function parseModelCapabilities(entry, { source = 'upstream' } = {}) {
  const model = entry && typeof entry === 'object' ? entry : {};
  const effortLevels = normalizeCapabilityList(firstDefinedPath(model, MODEL_EFFORT_LEVEL_PATHS));
  const effortSupport = normalizeBoolean(firstDefinedPath(model, MODEL_EFFORT_SUPPORT_PATHS));
  const defaultEffortRaw = firstDefinedPath(model, MODEL_EFFORT_DEFAULT_PATHS);
  const defaultEffort = typeof defaultEffortRaw === 'string'
    ? defaultEffortRaw.trim().toLowerCase()
    : '';
  const effort = {
    supported: effortLevels.length > 0 ? true : effortSupport,
    levels: effortLevels,
    ...(effortLevels.includes(defaultEffort) ? { default: defaultEffort } : {}),
    source,
  };

  const serviceTierValues = normalizeCapabilityList(
    firstDefinedPath(model, MODEL_SERVICE_TIER_PATHS),
    { serviceTiers: true },
  );
  const directServiceTier = firstDefinedPath(model, MODEL_SERVICE_TIER_VALUE_PATHS);
  const directServiceTierName = typeof directServiceTier === 'string'
    ? directServiceTier.trim().toLowerCase()
    : '';
  if (directServiceTierName === 'fast' && !serviceTierValues.includes('fast')) serviceTierValues.push('fast');
  if (directServiceTierName === 'standard' && !serviceTierValues.includes('standard')) serviceTierValues.push('standard');
  const fastSupport = normalizeBoolean(firstDefinedPath(model, MODEL_FAST_SUPPORT_PATHS));
  const serviceTier = {
    supportsFast: serviceTierValues.length > 0 ? serviceTierValues.includes('fast') : fastSupport,
    values: [...new Set(['standard', ...serviceTierValues])],
    source,
  };
  if (serviceTier.supportsFast === true && !serviceTier.values.includes('fast')) serviceTier.values.push('fast');
  return { effort, serviceTier };
}

function reasoningFromCapabilities(capabilities) {
  const effort = capabilities?.effort;
  // Built-in choices can be offered even when a gateway did not declare support.
  const selectable = effort?.supported === true || (effort?.source === 'builtin' && effort.supported !== false);
  if (selectable && Array.isArray(effort.levels) && effort.levels.length > 0) {
    const defaultEffort = effort.levels.includes(effort.default)
      ? effort.default
      : (effort.levels.includes('medium') ? 'medium' : effort.levels[0]);
    return {
      kind: 'enum',
      label: 'Thinking',
      levels: [...effort.levels],
      default: defaultEffort,
    };
  }
  if (effort?.supported === false) return { kind: 'none', label: 'Thinking' };
  return null;
}

function cloneReasoning(reasoning, fallbackLabel = 'Thinking') {
  if (!reasoning || typeof reasoning !== 'object') return null;
  const kind = String(reasoning.kind || '').trim().toLowerCase();
  const label = String(reasoning.label || fallbackLabel).trim() || fallbackLabel;
  if (kind === 'enum') {
    const levels = [...new Set(
      (Array.isArray(reasoning.levels) ? reasoning.levels : [])
        .map((level) => String(level || '').trim())
        .filter(Boolean),
    )];
    if (levels.length === 0) return null;
    const defaultValue = String(
      reasoning.default
      || reasoning.defaultReasoning
      || reasoning.defaultEffort
      || levels[0],
    ).trim();
    return {
      kind,
      label,
      levels,
      default: levels.includes(defaultValue) ? defaultValue : levels[0],
    };
  }
  if (kind === 'toggle' || kind === 'none') {
    return { kind, label };
  }
  return null;
}

function buildModelReasoning(model, fallbackReasoning = null) {
  const fallbackLabel = String(fallbackReasoning?.label || 'Thinking').trim() || 'Thinking';
  // Prefer explicit reasoning object on the model.
  if (model?.reasoning && typeof model.reasoning === 'object') {
    return cloneReasoning(model.reasoning, fallbackLabel);
  }
  // Fall back to flat fields: supportedReasoningLevels + reasoningKind.
  const levels = Array.isArray(model?.supportedReasoningLevels)
    ? model.supportedReasoningLevels
    : Array.isArray(model?.effortLevels) ? model.effortLevels : [];
  const kind = String(model?.reasoningKind || '').trim().toLowerCase();
  if (levels.length > 0) {
    return cloneReasoning({
      kind: 'enum',
      label: fallbackLabel,
      levels,
      default: model.defaultReasoning || levels[0],
    }, fallbackLabel);
  }
  if (kind === 'toggle') {
    return cloneReasoning({ kind: 'toggle', label: fallbackLabel }, fallbackLabel);
  }
  if (kind === 'none') {
    return cloneReasoning({ kind: 'none', label: fallbackLabel }, fallbackLabel);
  }
  return cloneReasoning(fallbackReasoning, fallbackLabel);
}

function buildResponseModel(model, fallbackReasoning = null) {
  const reasoning = buildModelReasoning(model, fallbackReasoning);
  const capabilities = publicModelCapabilities(model?.capabilities);
  return {
    id: model.id,
    label: model.label,
    ...(Number.isFinite(model?.contextWindow) && model.contextWindow > 0
      ? { contextWindow: Math.floor(model.contextWindow) }
      : {}),
    ...(Array.isArray(model?.serviceTiers) && model.serviceTiers.includes('fast')
      ? { serviceTiers: [...model.serviceTiers] }
      : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(reasoning ? { reasoning } : {}),
    ...(reasoning?.kind === 'enum'
      ? {
        defaultEffort: reasoning.default,
        effortLevels: [...reasoning.levels],
      }
      : {}),
  };
}

// A generation fences late callbacks even when an account is recreated with
// the same display id. Disk keys additionally bind the registry revisions.
const catalogGenerations = new Map();
const generation = tool => catalogGenerations.get(tool) || 0;
function discoveryQueue(limit) {
  const waiting = [];
  let running = 0;
  return async task => {
    if (running >= limit) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try { return await task(); }
    finally {
      if (waiting.length) waiting.shift()();
      else running--;
    }
  };
}
const scheduleDiscovery = { agy: discoveryQueue(2), claude: discoveryQueue(2), codex: discoveryQueue(2) };

function accountBinding(configDir, profile, auth, credential) {
  return createHash('sha256').update(JSON.stringify([
    resolve(configDir), profile.agentType, profile.id, profile.revision, auth.id,
    auth.authType, auth.revision, auth.accountMetadata?.credentialInstanceId, credential,
  ])).digest('hex');
}

async function bindingStillCurrent(registry, secretStore, configDir, profile, key) {
  const active = await registry.getProviderProfile(profile.id);
  if (!active || active.enabled === false || active.revision !== profile.revision) return false;
  const auth = await registry.getAuthProfile(active.authProfileId);
  if (!auth) return false;
  const secret = await secretStore.resolveSecret(auth.storageRef);
  const credential = active.agentType === 'agy' ? secret?.tokens?.tokenFile : secret?.token;
  return Boolean(secret?.ok && credential && key === accountBinding(configDir, active, auth, credential));
}

// The lock covers publication only. A slow CLI must never block account edits.
// A slot stores only one validated account revision, including across restarts.
async function publishCatalog(configDir, key, tool, providerId, entry, startedAt, isCurrent) {
  const slot = catalogSlot(tool, providerId);
  const directory = join(configDir, 'model-catalog-cache');
  const lock = await acquireNativeOAuthLock(join(directory, slot + '.publish.lock'), { waitMs: 2000 });
  try {
    const previous = await readPersistentCatalog(configDir, key, Date.now(), tool, slot);
    if (previous?.at > startedAt) return previous;
    if (!entry) {
      if (previous && await isCurrent()) await removeProviderCatalog(configDir, tool, providerId);
      return null;
    }
    await writePersistentCatalog(configDir, key, entry, tool, isCurrent, slot);
    return entry;
  } finally { await lock.release(); }
}

async function readCliCatalog({ tool, configDir, profile, auth, credential, registry, secretStore,
  fast, force, discover, epoch }) {
  const cache = tool === 'agy' ? agyModelsCache : claudeSetupModelsCache;
  const jobs = tool === 'agy' ? agyModelRefreshes : claudeSetupModelRefreshes;
  const key = accountBinding(configDir, profile, auth, credential);
  let publishKey = key;
  let task;
  const current = async () => generation(tool) === epoch
    && await bindingStillCurrent(registry, secretStore, configDir, profile, publishKey).catch(() => false)
    && generation(tool) === epoch && !invalidatedJobs.has(task);
  const now = Date.now();
  let cached = cacheGet(cache, key);
  if (!cached) {
    const persisted = await readPersistentCatalog(configDir, key, now, tool, catalogSlot(tool, profile.id));
    cached = cacheGet(cache, key) || (persisted && { ...persisted, fromDisk: true });
  }
  if (!await current()) return null;
  cached = cacheGet(cache, key) || cached;
  if (cached?.at && now - cached.at > CATALOG_MAX_AGE_MS) cached = null;
  if (!force && (cached?.failedAt ? now - cached.failedAt < CLI_FAILURE_COOLDOWN_MS
    : cached?.at && !cached.fromDisk && now - cached.at < PROVIDER_MODEL_LIST_TTL_MS)) return cached;
  task = jobs.get(key);
  if (!task) {
    task = scheduleDiscovery[tool](async () => {
      if (!await current()) return null;
      const startedAt = Date.now();
      let errorCode = 'MODEL_LIST_UNAVAILABLE';
      const models = await discover(current, async (token, synced) => {
        // Only our own successful, same-instance rotation can change the
        // publication key. A competing login must never inherit this result.
        if (synced?.status !== 'synced') throw new Error('AgY credential conflict');
        const next = await registry.getAuthProfile(auth.id);
        const metadata = next?.accountMetadata;
        if (!metadata?.credentialInstanceId || metadata.credentialInstanceId !== auth.accountMetadata?.credentialInstanceId
            || metadata.credentialVersion !== synced.credentialVersion || next.storageRef !== auth.storageRef) return;
        publishKey = accountBinding(configDir, profile, next, token);
        cached = null;
      }).catch(error => {
        if (error?.code === 'AGY_ACCOUNT_BUSY') errorCode = error.code;
        else if (error?.code === 'auth_failed' || /invalid_grant|unauthenticated|unauthorized|login required|authentication failed|not logged in|invalid (?:api key|token)|token (?:expired|revoked)|\b401\b/i.test(error?.message || '')) errorCode = 'auth_failed';
        return null;
      });
      if (!await current()) return null;
      let entry;
      if (models?.length) {
        entry = { at: Date.now(), models };
        entry = await publishCatalog(configDir, publishKey, tool, profile.id, entry, startedAt, current).catch(() => entry);
      } else {
        if (errorCode === 'auth_failed') {
          cached = null;
          await publishCatalog(configDir, publishKey, tool, profile.id, null, startedAt, current).catch(() => {});
        }
        entry = { ...cached, errorCode, failedAt: Date.now() };
      }
      if (!await current() || jobs.get(key) !== task) return null;
      return cacheSet(cache, publishKey, entry, profile.id);
    }).catch(() => null).finally(() => {
      if (jobs.get(key) === task) jobs.delete(key);
    });
    catalogOwners.set(task, profile.id);
    jobs.set(key, task);
  }
  return fast && !force ? { ...cached, refreshing: true } : task;
}

function cliCatalogState(profile, entry) {
  return { providerProfileId: profile.id, fetchedAt: entry?.at || 0,
    refreshing: Boolean(entry?.refreshing), failedAt: entry?.failedAt || 0,
    visibleCount: entry?.models?.length || 0,
    errorCode: entry?.refreshing ? '' : entry?.errorCode || (entry?.failedAt ? 'MODEL_LIST_UNAVAILABLE' : '') };
}

async function getNativeClaudeModels(providerProfile = '', { allowNetwork = true, force = false } = {}) {
  const epoch = generation('claude');
  const officialCatalogStates = [];
  const { createNativeProviderRegistry, createSecretStore } = await import('../lib/provider-runtime/index.mjs');
  const registry = createNativeProviderRegistry({ configDir: CONFIG_DIR });
  const secretStore = createSecretStore({ configDir: CONFIG_DIR });
  const profiles = (await registry.listProviderProfiles().catch(() => []))
    .filter((profile) => !providerProfile || profile.id === providerProfile);
  const levels = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  const models = [];
  for (const profile of profiles) {
    if (profile.agentType !== 'claude' || profile.enabled === false) continue;
    const authProfile = await registry.getAuthProfile(profile.authProfileId).catch(() => null);
    // Legacy rotating Claude OAuth profiles remain readable for migration, but
    // must not advertise runnable models after the mode was removed.
    if (!authProfile) {
      officialCatalogStates.push(cliCatalogState(profile, { errorCode: 'auth_failed' }));
      continue;
    }
    if (authProfile.authType === 'oauth') continue;
    const policy = profile.modelPolicy && typeof profile.modelPolicy === 'object'
      ? profile.modelPolicy
      : {};
    const aliasTargets = {
      sonnet: policy.sonnet || policy.defaultModel || '',
      opus: policy.opus || policy.defaultModel || '',
      haiku: policy.haiku || policy.defaultModel || '',
    };
    const configuredModels = Array.isArray(policy.models) ? policy.models : [];
    const configuredById = new Map(
      configuredModels
        .filter((entry) => entry && typeof entry === 'object' && String(entry.id || '').trim())
        .map((entry) => [String(entry.id).trim(), entry]),
    );
    // Prefer the provider's live `/v1/models` catalog: one Claude relay
    // config exposes every Claude-Code-usable model it serves, not just the
    // three tier aliases.  api-key rows only (OAuth official has no
    // list endpoint on this shape).
    let discovered = null;
    let setupCatalog = null;
    if (authProfile?.authType === 'api-key') {
      const resolvedSecret = await secretStore.resolveSecret(authProfile.storageRef).catch(() => null);
      const apiKey = resolvedSecret?.ok && resolvedSecret.authType === 'api-key'
        ? resolvedSecret.apiKey
        : '';
      if (apiKey && profile.baseUrl) {
        setupCatalog = await fetchProviderModelList({
          id: profile.id, bindingRevision: [profile.revision, authProfile.revision],
          meta: { apiFormat: 'anthropic' },
          settingsConfig: {
            config: `base_url = "${profile.baseUrl}"\n`,
            auth: { OPENAI_API_KEY: apiKey },
          },
        }, { allowNetwork, force });
      } else if (!apiKey) setupCatalog = { errorCode: 'auth_failed' };
    } else if (authProfile?.authType === 'oauth-token') {
      const secret = await secretStore.resolveSecret(authProfile.storageRef).catch(() => null);
      if (secret?.ok && secret.authType === 'oauth-token' && secret.token) {
        setupCatalog = await readCliCatalog({
          tool: 'claude', profile, auth: authProfile, credential: secret.token, registry, secretStore,
          configDir: CONFIG_DIR, fast: !allowNetwork, force, epoch,
          discover: () => discoverClaudeSetupTokenModels({ token: secret.token }),
        });
        if (!setupCatalog) continue;
      } else setupCatalog = { errorCode: 'auth_failed' };
    }
    if (setupCatalog) {
      officialCatalogStates.push(cliCatalogState(profile, setupCatalog));
      if (setupCatalog.errorCode === 'auth_failed') continue;
      discovered = setupCatalog.models || null;
    }
    const seen = new Set();
    // Claude Code recognizes a `[1m]` suffix on --model to opt into the 1M
    // context variant.  The suffix survives the whole chain: it contains no
    // '@' so parseScopedCodexModel/resolveClaudeRuntimeModelAlias keep the id
    // whole and only strip the provider scope.  Raw tier aliases
    // (sonnet/opus/haiku) must never get it — the suffix would break their
    // env-key lookup in resolveClaudeRuntimeModelAlias.
    const pushModel = (id, label, contextWindow = null, modelEntry = null) => {
      if (seen.has(id)) return;
      seen.add(id);
      const window = contextWindow || lookupModelContextWindowTokens(id);
      const supportsLongContext = window !== null && window >= 1_000_000;
      const configured = configuredById.get(id) || configuredById.get(`${id}[1m]`);
      let capabilities = modelEntry && Array.isArray(discovered) && discovered.length > 0
        ? parseModelCapabilities(modelEntry, { source: 'upstream' })
        : parseModelCapabilities(configured || {}, { source: 'configured' });
      // Use Harness defaults when the provider does not publish effort levels.
      if (!(authProfile?.authType === 'oauth-token' && modelEntry)
          && capabilities.effort.supported !== false && capabilities.effort.levels.length === 0) {
        capabilities = { ...capabilities, effort: {
          supported: true, levels: [...levels], default: 'medium', source: 'builtin',
        } };
      }
      const reasoning = reasoningFromCapabilities(capabilities);
      models.push({
        id: `${id}${supportsLongContext && authProfile?.authType !== 'oauth-token' ? '[1m]' : ''}@${profile.id}`,
        label: modelEntry?.resolvedModel && modelEntry.resolvedModel !== id
          ? `${label || id} (${modelEntry.resolvedModel})` : (label || id),
        catalogSource: Array.isArray(discovered) && discovered.length > 0
          ? (setupCatalog && (setupCatalog.fromDisk || setupCatalog.refreshing || setupCatalog.failedAt || Date.now() - setupCatalog.at >= PROVIDER_MODEL_LIST_TTL_MS)
            ? 'stale-cache' : 'discovered') : 'configured',
        ...(window !== null ? { contextWindow: window } : {}),
        capabilities: publicModelCapabilities({ effort: capabilities.effort }),
        ...(reasoning ? {
          reasoning,
          ...(reasoning.kind === 'enum' ? {
            defaultEffort: reasoning.default,
            effortLevels: [...reasoning.levels],
          } : {}),
        } : {}),
      });
    };
    if (Array.isArray(discovered) && discovered.length > 0) {
      for (const entry of discovered) pushModel(entry.id, entry.label, entry.contextWindow, entry);
      continue;
    }
    for (const tier of ['sonnet', 'opus', 'haiku']) {
      const target = String(aliasTargets[tier] || '').trim();
      if (!target || seen.has(target)) continue;
      pushModel(target, target, null, configuredById.get(target));
    }
    if (authProfile?.authType === 'oauth-token') {
      for (const entry of configuredById.values()) {
        pushModel(String(entry.id).trim(), entry.label || entry.id, null, entry);
      }
    }
    // A provider without any model env (OAuth official rows import bare) still
    // needs selectable tiers; expose the raw aliases so the CLI resolves them.
    if (authProfile?.authType === 'oauth-token' || (seen.size === 0 && authProfile?.authType !== 'api-key')) {
      for (const tier of ['sonnet', 'opus', 'haiku']) pushModel(tier, tier);
    }
  }
  if (generation('claude') !== epoch) return { models: [], defaultModel: null };
  const discoveredLevels = [...new Set(models.flatMap((model) => model.effortLevels || []))];
  const reasoning = discoveredLevels.length > 0
    ? {
      kind: 'enum',
      label: 'Thinking',
      levels: discoveredLevels,
      default: discoveredLevels.includes('medium') ? 'medium' : discoveredLevels[0],
    }
    : { kind: 'none', label: 'Thinking' };
  return {
    models, officialCatalogStates,
    effortLevels: discoveredLevels.length > 0 ? discoveredLevels : null,
    defaultModel: null,
    reasoning,
  };
}

// Third-party Harnesses use a native ProviderProfile as their source of
// credentials, but must expose a separate catalog because the same profile
// can be selected by more than one Harness.  Keep this projection read-only:
// the secret is used only for the existing in-memory /models probe and is
// never returned to the caller.
async function getBridgedHarnessModels(harnessId, providerProfile = '', { allowNetwork = true, force = false } = {}) {
  const { createNativeProviderRegistry, createSecretStore } = await import('../lib/provider-runtime/index.mjs');
  const registry = createNativeProviderRegistry({ configDir: CONFIG_DIR });
  const secretStore = createSecretStore({ configDir: CONFIG_DIR });
  const profiles = (await registry.listProviderProfiles().catch(() => []))
    .filter((profile) => !providerProfile || profile.id === providerProfile);
  const models = [];
  const seen = new Set();
  const officialCatalogStates = [];
  const supportedProtocols = new Set(getHarnessProviderProtocols(harnessId));

  for (const profile of profiles) {
    if (!profile?.id || profile.enabled === false || !supportedProtocols.has(String(profile.protocol || '').trim().toLowerCase())) continue;
    if (harnessId === 'copilot' && String(profile.protocol || '').trim().toLowerCase() === 'github-copilot'
        && profile.agentType !== 'copilot') continue;
    const auth = await registry.getAuthProfile(profile.authProfileId).catch(() => null);
    if (auth?.authType !== 'api-key') continue;
    const secret = await secretStore.resolveSecret(auth.storageRef).catch(() => null);
    if (!secret?.ok || secret.authType !== 'api-key' || !secret.apiKey) continue;

    const configured = Array.isArray(profile.modelPolicy?.models)
      ? profile.modelPolicy.models
        .map((entry) => typeof entry === 'string' ? { id: entry } : entry)
        .filter((entry) => entry && typeof entry.id === 'string' && entry.id.trim())
      : [];
    const defaultModel = String(profile.modelPolicy?.defaultModel || '').trim();
    const apiFormat = String(profile.protocol || '').toLowerCase() === 'anthropic-messages'
      ? 'anthropic'
      : 'openai';
    const row = {
      id: profile.id, bindingRevision: [profile.revision, auth.revision],
      name: profile.displayName || profile.id,
      meta: { apiFormat },
      settingsConfig: {
        config: `base_url = ${JSON.stringify(profile.baseUrl || '')}\n`,
        auth: { OPENAI_API_KEY: secret.apiKey },
      },
    };
    // A GitHub Copilot PAT authenticates the Copilot service, not an OpenAI
    // compatible /models endpoint. Only use the explicit model policy for
    // this protocol; probing it would be both misleading and unauthorized.
    const catalog = harnessId === 'copilot' && String(profile.protocol || '').trim().toLowerCase() === 'github-copilot'
      ? null
      : await fetchProviderModelList(row, { allowNetwork, force });
    if (catalog) officialCatalogStates.push(cliCatalogState(profile, catalog));
    if (catalog?.errorCode === 'auth_failed') continue;
    const discovered = catalog?.models;
    const entries = discovered?.length ? discovered : (configured.length
      ? configured
      : (defaultModel ? [{ id: defaultModel }] : []));
    for (const entry of entries) {
      const id = String(entry?.id || '').trim();
      if (!id) continue;
      const scopedId = `${id}@${profile.id}`;
      if (seen.has(scopedId)) continue;
      seen.add(scopedId);
      models.push(buildResponseModel({
        ...entry,
        id: scopedId,
        label: `${String(entry.label || id).trim()} · ${profile.displayName || profile.id}`,
      }));
    }
  }

  const effortLevels = [...new Set(models.flatMap((model) => model.effortLevels || []))];
  return {
    models, officialCatalogStates,
    effortLevels: effortLevels.length ? effortLevels : null,
    defaultModel: models[0]?.id || null,
    reasoning: effortLevels.length
      ? { kind: 'enum', label: 'Thinking', levels: effortLevels, default: effortLevels[0] }
      : { kind: 'none', label: 'Thinking' },
  };
}

export async function getModelsForTool(toolId, options = {}) {
  if (!workbenchToolAllowed(toolId)) return filterWorkbenchModels({ models: [], defaultModel: null }, toolId);
  const revision = viewRevision;
  const result = await getUnrestrictedModelsForTool(toolId, options);
  return filterWorkbenchModels(revision === viewRevision ? result : { models: [], defaultModel: null }, toolId);
}

async function getUnrestrictedModelsForTool(toolId, { providerProfile = '', fast = false, force = false, picker = false } = {}) {
  const normalizedToolId = String(toolId || '').trim();
  const selectedProviderProfile = String(providerProfile || '').trim();
  const harnessId = TOOL_HARNESS_ALIASES[normalizedToolId] || normalizedToolId;
  // Discovery needs only local installation state. Looking up the full
  // Harness definition also contacts the policy service and probes versions.
  if (internalHarnessId(harnessId) && !await resolveInternalHarnessCommandPath(harnessId)) {
    return {
      models: [],
      effortLevels: null,
      defaultModel: null,
      reasoning: { kind: 'none', label: 'Thinking' },
    };
  }
  if (toolId === 'claude' || toolId === 'claude-bidi') {
    return getNativeClaudeModels(selectedProviderProfile, { allowNetwork: !fast || force, force });
  }
  if (toolId === 'codex' || toolId === 'codex-cli') {
    return getCodexModels(selectedProviderProfile, { allowNetwork: !fast || force, force, picker });
  }
  if (toolId === 'agy') {
    return getAgyModels(selectedProviderProfile, { fast, force });
  }

  if (BRIDGED_HARNESS_IDS.has(String(toolId || '').trim())) {
    const harness = String(toolId).trim();
    const result = await getBridgedHarnessModels(harness, selectedProviderProfile, { allowNetwork: !fast || force, force });
    return harness === 'openhands'
      ? { ...result, serviceRequired: true, serviceRuntimeFamily: 'openhands-agent-server' }
      : result;
  }

  const tool = await getToolDefinitionAsync(toolId);
  if (tool?.runtimeFamily) {
    const toolReasoning = cloneReasoning(tool.reasoning || { kind: 'none', label: 'Thinking' })
      || { kind: 'none', label: 'Thinking' };
    const models = (tool.models || []).map((model) => buildResponseModel(model, toolReasoning));
    const defaultReasoning = models[0]?.reasoning || toolReasoning;

    return {
      models,
      effortLevels: defaultReasoning.kind === 'enum' ? defaultReasoning.levels || [] : null,
      defaultModel: models[0]?.id || null,
      reasoning: defaultReasoning,
    };
  }

  return {
    models: [],
    effortLevels: null,
    defaultModel: null,
    reasoning: { kind: 'none', label: 'Thinking' },
  };
}

// Provider-scoped catalog projection for run-admission validation and the
// refreshed /api/models metadata. Reuses getModelsForTool's cached entries —
// the same normalization path that feeds the UI — and groups them per
// providerProfileId with catalogVersion/fetchedAt/status metadata. Read-only:
// this never triggers an upstream discovery on the request path.
const toolCatalogCache = new Map(); // `${toolId}` -> { at, catalogs: Map<providerProfileId, catalog> }
const TOOL_CATALOG_CACHE_TTL_MS = 60_000;

export function invalidateToolModelCatalogCache(toolId = '', providerId = '') {
  viewRevision++;
  const evict = (cache, jobs) => {
    for (const [key, value] of cache) {
      if (!providerId || catalogOwners.get(value) === providerId) cache.delete(key);
    }
    for (const [key, job] of jobs) {
      if (providerId && catalogOwners.get(job) !== providerId) continue;
      invalidatedJobs.add(job);
      jobs.delete(key);
    }
  };
  const id = String(toolId || '').trim();
  const tool = TOOL_HARNESS_ALIASES[id] || id;
  for (const [name, cache, jobs] of [
    ['agy', agyModelsCache, agyModelRefreshes],
    ['claude', claudeSetupModelsCache, claudeSetupModelRefreshes],
    ['codex', officialCodexModelListCache, officialCodexModelListRefreshes],
  ]) {
    if (tool && tool !== name) continue;
    if (!providerId) catalogGenerations.set(name, generation(name) + 1);
    evict(cache, jobs);
  }
  if (tool !== 'agy') evict(providerModelListCache, providerModelListRefreshes);
  for (const key of toolCatalogCache.keys()) {
    const name = key.split('\u0000')[0];
    if (!tool || (TOOL_HARNESS_ALIASES[name] || name) === tool) toolCatalogCache.delete(key);
  }
}

function buildAgyResponse(models, { refreshing = false } = {}) {
  const reasoning = {
    kind: 'enum',
    label: 'Thinking',
    levels: [...AGY_EFFORT_LEVELS],
    default: 'medium',
  };
  return {
    models: models.map((model) => ({
      ...buildResponseModel(model, reasoning),
      ...(model?.catalogSource ? { catalogSource: model.catalogSource } : {}),
    })),
    effortLevels: [...AGY_EFFORT_LEVELS],
    defaultModel: models[0]?.id || null,
    reasoning,
    ...(refreshing ? { refreshing: true } : {}),
  };
}

export async function getAgyModels(selectedProviderProfile = '', {
  fast = false,
  force = false,
  configDir = CONFIG_DIR,
  discoverAgyModelsImpl = discoverAgyModels,
  prepareRunHomeImpl = null,
} = {}) {
  const epoch = generation('agy');
  const { createNativeProviderRegistry, createSecretStore, createCredentialMutationLedger } =
    await import('../lib/provider-runtime/index.mjs');
  const { prepareNativeRunProviderHome } = await import('../lib/provider-runtime/run-provider-prepare.mjs');
  const { agyTokenFingerprint, reconcileAgyRunCredential } = await import('../lib/provider-runtime/agy-credential-sync.mjs');
  const prepareHome = prepareRunHomeImpl || prepareNativeRunProviderHome;
  const registry = createNativeProviderRegistry({ configDir });
  const secretStore = createSecretStore({ configDir });
  const profiles = (await registry.listProviderProfiles().catch(() => []))
    .filter(p => p.agentType === 'agy' && p.enabled !== false && (!selectedProviderProfile || p.id === selectedProviderProfile));
  const catalogHomesRoot = join(configDir, 'provider-runtime-homes', 'catalog');
  const results = await mapWithConcurrency(profiles, 2, async profile => {
    const auth = await registry.getAuthProfile(profile.authProfileId).catch(() => null);
    const secret = auth && await secretStore.resolveSecret(auth.storageRef).catch(() => null);
    const credential = secret?.tokens?.tokenFile;
    if (!secret?.ok || !credential) return { models: [], state: cliCatalogState(profile, { errorCode: 'auth_failed' }) };
    const entry = await readCliCatalog({
      tool: 'agy', configDir, profile, auth, credential, registry, secretStore, fast, force, epoch,
      discover: async (current, onRenewed) => {
        const runId = 'catalog-' + profile.id + '-' + randomUUID().slice(0, 8);
        const lock = await acquireAgyAccountLock({ configDir, providerId: profile.id, runId });
        if (!lock.ok) throw Object.assign(new Error('AgY account lock unavailable'), {
          code: lock.reason === 'agy-account-busy' ? 'AGY_ACCOUNT_BUSY' : 'MODEL_LIST_UNAVAILABLE',
        });
        try {
          if (!await current()) return null;
          const prepared = await prepareHome(runId, {
            tool: 'agy', runtimeFamily: 'agy-json',
            options: { runtimeFamily: 'agy-json', providerProfile: profile.id },
          }, { configDir, providerHomesRoot: catalogHomesRoot, externalOAuthOwnership: false });
          if (!prepared?.ok || !prepared.agyHomeDir) return null;
          try {
            if (!await current()) return null;
            return await discoverAgyModelsImpl({ agyHomeDir: prepared.agyHomeDir, providerProfile: profile.id });
          } finally {
            try {
              const sourceFingerprint = agyTokenFingerprint(credential);
              const token = await readFile(join(prepared.agyHomeDir, AGY_AUTH_RELATIVE_PATH), 'utf8').catch(() => '');
              if (token.trim() && agyTokenFingerprint(token) !== sourceFingerprint && await current()) {
                await writeFile(join(prepared.agyHomeDir, '.ragent-oauth-state.json'),
                  JSON.stringify({ sourceFingerprint, agyAuthRevision: auth.revision, storageRef: auth.storageRef }), { mode: 0o600 });
                const synced = await reconcileAgyRunCredential({
                  run: { id: runId, tool: 'agy', runtimeFamily: 'agy-json',
                    providerProfile: profile.id, agyProviderProfileId: profile.id },
                  configDir, providerHomesRoot: catalogHomesRoot, runHomeDir: prepared.agyHomeDir,
                  registry, secretStore, credentialLedger: createCredentialMutationLedger({ configDir }),
                });
                await onRenewed(token, synced);
              }
            } finally {
              await rm(prepared.homeDir || prepared.agyHomeDir, { recursive: true, force: true }).catch(() => {});
            }
          }
        } finally { await lock.release(); }
      },
    });
    if (!entry) return null;
    const stale = entry.fromDisk || entry.refreshing || entry.failedAt;
    return {
      state: cliCatalogState(profile, entry),
      models: (entry.models || []).map(model => ({
        ...model, id: model.id + '@' + profile.id,
        label: (model.label || model.id) + ' · ' + (profile.displayName || profile.id),
        catalogSource: stale ? 'stale-cache' : 'upstream',
      })),
    };
  });
  if (epoch !== generation('agy')) return buildAgyResponse([]);
  const states = results.filter(Boolean).map(result => result.state);
  return {
    ...buildAgyResponse(results.flatMap(result => result?.models || []), { refreshing: states.some(s => s.refreshing) }),
    officialCatalogStates: states,
  };
}

export async function getToolModelCatalogs(toolId, providerProfile = '', { fast = false, force = false, snapshot = null, getModelsImpl = getModelsForTool } = {}) {
  const tool = String(toolId || '').trim();
  if (!tool) return [];
  const selectedProviderProfile = String(providerProfile || '').trim();
  const cacheKey = `${tool}\u0000${selectedProviderProfile}`;
  const now = Date.now();
  // Native catalogs have account-bound caches. A second projection cache
  // would bypass binding checks and pin a cold or stale response.
  const family = TOOL_HARNESS_ALIASES[tool] || tool;
  const epoch = generation(family);
  let entry = snapshot || force ? null : cacheGet(toolCatalogCache, cacheKey);
  if (!entry || now - entry.at >= TOOL_CATALOG_CACHE_TTL_MS) {
    const result = snapshot ?? await getModelsImpl(tool, { providerProfile: selectedProviderProfile, fast, force });
    const catalogs = new Map();
    const providerGroups = new Map();
    const providerOrigins = new Map();
    for (const model of Array.isArray(result?.models) ? result.models : []) {
      const { model: bareModel, providerId } = parseScopedCodexModel(model?.id || '');
      const groupKey = providerId || '';
      if (!providerGroups.has(groupKey)) providerGroups.set(groupKey, []);
      if (!providerOrigins.has(groupKey)) providerOrigins.set(groupKey, []);
      providerOrigins.get(groupKey).push(model?.catalogSource);
      providerGroups.get(groupKey).push({
        model: bareModel,
        label: model?.label || bareModel,
        source: model?.catalogSource === 'stale-cache' ? 'stale-cache' : sourceFromModelOrigins([model?.catalogSource]),
        capabilities: model?.capabilities || null,
        ...(Number.isFinite(model?.contextWindow) ? { contextWindow: model.contextWindow } : {}),
      });
    }
    const officialStates = new Map((result?.officialCatalogStates || []).map((state) => [state.providerProfileId, state]));
    for (const [providerId] of officialStates) {
      if (!providerGroups.has(providerId)) providerGroups.set(providerId, []);
    }
    for (const [groupKey, entries] of providerGroups) {
      const official = officialStates.get(groupKey);
      const discoveryError = official?.errorCode || (!official?.fetchedAt && official && !official.refreshing ? 'MODEL_LIST_UNAVAILABLE' : '');
      const stale = Boolean(official?.fetchedAt && (official.refreshing || official.failedAt || now - official.fetchedAt >= PROVIDER_MODEL_LIST_TTL_MS))
        || providerOrigins.get(groupKey)?.includes('stale-cache')
        || (['claude', 'claude-bidi'].includes(tool) && providerOrigins.get(groupKey)?.every((origin) => origin === 'configured'));
      const projected = normalizeModelCatalog({
        providerProfileId: groupKey,
        entries,
        ...(discoveryError ? { error: { code: discoveryError, message: 'Provider model discovery failed' } } : {}),
        // The backing getModelsForTool caches (AgY TTL, official Codex,
        // providerModelListCache) already carry freshness semantics; this
        // projection is 'discovered' when it came from provider enumeration
        // and static for tool-definition fallbacks.
        source: stale ? 'stale-cache' : sourceFromModelOrigins(providerOrigins.get(groupKey)),
        fetchedAt: official ? (official.fetchedAt ? new Date(official.fetchedAt).toISOString() : '') : new Date(now).toISOString(),
        expiresAt: official ? (official.fetchedAt ? official.fetchedAt + PROVIDER_MODEL_LIST_TTL_MS : '') : now + TOOL_CATALOG_CACHE_TTL_MS,
        nowMs: now,
      });
      if (official) {
        projected.refreshing = Boolean(official.refreshing);
        projected.checkedAt = official.failedAt || official.fetchedAt
          ? new Date(official.failedAt || official.fetchedAt).toISOString() : null;
        if (official.refreshing) {
          projected.retryAfterMs = 1000;
          if (!entries.length) projected.status = 'unavailable';
        }
        if (!entries.length && official.visibleCount && !discoveryError && !official.refreshing) {
          projected.error = { code: 'MODEL_LIST_FILTERED' };
          projected.status = 'unavailable';
        }
      }
      catalogs.set(groupKey, projected);
    }
    entry = { at: now, catalogs };
    // Only a purely static, unscoped Claude projection may use this
    // cache. No account state or in-flight catalog can be pinned here.
    const staticClaude = family === 'claude' && catalogs.size === 1 && catalogs.has('')
      && !officialStates.size && providerOrigins.get('')?.every(source => source === 'configured');
    if (!snapshot && !fast && !officialStates.size && epoch === generation(family)
        && !BRIDGED_HARNESS_IDS.has(family) && (staticClaude || !['codex', 'claude', 'agy'].includes(family))) {
      cacheSet(toolCatalogCache, cacheKey, entry);
    }
  }
  return [...entry.catalogs.values()];
}

export async function getToolModelCatalog(toolId, providerProfileId = '', { fast = false, force = false } = {}) {
  const wanted = String(providerProfileId || '').trim();
  const catalogs = await getToolModelCatalogs(toolId, wanted, { fast, force });
  if (wanted) return catalogs.find((catalog) => catalog.providerProfileId === wanted) || null;
  // No provider specified: a single-provider tool yields its catalog; a
  // multi-provider tool has no unambiguous catalog and the gate is skipped.
  if (catalogs.length === 1) return catalogs[0];
  return null;
}

// Model slugs retired upstream: opencode.ai's (zen) model list endpoint still
// advertises them (supported_in_api=true) even though the responses endpoint
// rejects them with 401 "Model X is not supported".  Filter them out of zen
// rows only — the official ChatGPT backend and the custom upstream both
// support these models, so a global filter would hide valid models the user
// explicitly wants to see (2026-08-09: 全量合并展示所有凭据的模型).
const RETIRED_CODEX_MODEL_SLUGS = new Set(['gpt-5.4', 'gpt-5.4-mini', 'gpt-5.5']);

// —— 2026-08-09 全量合并：/api/models 展示所有 codex 凭据的模型 ——
// 需求（用户定界）：API 服务展示全部 provider 的模型（官方=标邮箱后缀），
// 会话按所选模型自动注入对应 Native provider 凭据；不读取或修改任何
// 全局 provider/current 配置。
// id 契约：`${model}@${providerId}`——同 model id 存在于多个 provider 时
// 保证唯一；spawn 侧（runner-sidecar）用 parseScopedCodexModel 拆出
// providerId 后按行镜像 managed home，真实 model id 再发给 codex。

// Known capability hints for custom providers which omit effort metadata.
// These entries are never used as an official account's model catalog.
const OFFICIAL_CODEX_MODEL_CATALOG = [
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', effortLevels: [...CODEX_GPT_6_ASTRA_EFFORT_LEVELS, 'persistent'] },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', effortLevels: CODEX_GPT_6_ASTRA_EFFORT_LEVELS },
  { id: 'gpt-6-astra', label: 'GPT-6 Astra', effortLevels: CODEX_GPT_6_ASTRA_EFFORT_LEVELS },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6-Sol', effortLevels: CODEX_GPT_56_SOL_EFFORT_LEVELS },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6-Terra', effortLevels: CODEX_GPT_56_EFFORT_LEVELS },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', effortLevels: CODEX_GPT_56_EFFORT_LEVELS },
  { id: 'gpt-5.5', label: 'GPT-5.5' },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4-Mini' },
  { id: 'gpt-5.4', label: 'GPT-5.4' },
];

// 上游 /v1/models 探测：TTL 缓存 + 失败冷却（zen 端点响应极慢，不能让每次
// /api/models 请求都卡在超时上）
const PROVIDER_MODEL_LIST_TTL_MS = 120_000;
const PROVIDER_MODEL_LIST_FETCH_TIMEOUT_MS = 8_000;
const OFFICIAL_CODEX_DISCOVERY_TIMEOUT_MS = 20_000;
const PROVIDER_MODEL_LIST_FAIL_COOLDOWN_MS = CLI_FAILURE_COOLDOWN_MS;
const providerModelListCache = new Map();
const providerModelListRefreshes = new Map();
const officialCodexModelListCache = new Map();
const officialCodexModelListRefreshes = new Map();

function parseTomlStringValue(toml, key) {
  const match = String(toml || '').match(new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, 'm'));
  return match ? match[1].trim() : '';
}

function providerApiFormat(provider) {
  return String(provider?.meta?.apiFormat || '').trim().toLowerCase();
}

function isOfficialRow(provider) {
  // 官方 OAuth 行：auth_mode=chatgpt（key 行一律带 apiFormat）
  return provider?.settingsConfig?.auth?.auth_mode === 'chatgpt';
}

function providerBaseUrl(provider) {
  const settingsConfig = provider?.settingsConfig || {};
  const envBase = settingsConfig.env?.ANTHROPIC_BASE_URL;
  if (typeof envBase === 'string' && envBase.trim()) return envBase.trim();
  const toml = typeof settingsConfig.config === 'string' ? settingsConfig.config : '';
  return parseTomlStringValue(toml, 'base_url');
}

function providerModelFromConfig(provider) {
  const settingsConfig = provider?.settingsConfig || {};
  const envModel = settingsConfig.env?.ANTHROPIC_MODEL;
  if (typeof envModel === 'string' && envModel.trim()) return envModel.trim();
  const toml = typeof settingsConfig.config === 'string' ? settingsConfig.config : '';
  return parseTomlStringValue(toml, 'model');
}

function isZenProvider(provider) {
  return String(providerBaseUrl(provider) || '').toLowerCase().includes('opencode.ai');
}

// 模型行展示后缀：官方=账号邮箱（用户需求），key 行=按上游端点归类
function providerDisplayTag(provider) {
  if (isOfficialRow(provider)) return provider.name || provider.id;
  const url = String(providerBaseUrl(provider) || '').toLowerCase();
  if (url.includes('api.deepseek.com')) return 'DeepSeek';
  if (url.includes('opencode.ai/zen/v1')) return 'Zen Free';
  if (url.includes('opencode.ai/zen/go')) return 'Zen';
  if (/^https?:\/\/[\d.:]+/i.test(url)) return 'Custom';
  return provider.name || provider.id;
}

// 缓存 display_name 可能残留旧「 · 邮箱」后缀；服务端统一按行重新标注，
// 去掉尾部「 · …」避免双后缀（官方模型名本身不含「 · 」）
function stripTrailingProviderSuffix(label) {
  return String(label || '').replace(/\s*·\s*[^·]+$/, '').trim();
}

// /models 响应里机会性解析上下文窗口：字段名不统一（Anthropic=
// max_input_tokens，new-api 系网关=context_length / max_model_len /
// max_input_tokens），且标准 OpenAI 响应根本没有这些字段。  解析不到 →
// null，由静态兜底表（lookupModelContextWindowTokens）补。
const MODEL_LIST_CONTEXT_WINDOW_FIELDS = ['max_input_tokens', 'context_length', 'max_model_len'];

export function parseModelContextWindow(entry) {
  for (const field of MODEL_LIST_CONTEXT_WINDOW_FIELDS) {
    const raw = entry?.[field];
    const value = Number(raw);
    if (Number.isFinite(value) && value > 0) return Math.floor(value);
  }
  return null;
}

function modelCapabilityExtension(data, model) {
  const modelId = String(model?.id || '').trim();
  if (!modelId || !data || typeof data !== 'object') return {};
  const maps = [
    data.model_capabilities,
    data.modelCapabilities,
    data.capabilities,
    data.capabilities?.models,
    data.capabilities?.by_model,
    data.capabilities?.byModel,
  ];
  for (const map of maps) {
    if (map && typeof map === 'object' && map[modelId] && typeof map[modelId] === 'object') {
      return map[modelId];
    }
  }
  return {};
}

// key 行模型目录：GET {base_url}/models（Bearer key），TTL 缓存；失败 →
// null（调用方回退到该行 config model）
async function fetchProviderModelList(provider, { allowNetwork = true, force = false } = {}) {
  const apiFormat = providerApiFormat(provider);
  if (!apiFormat || isOfficialRow(provider)) return null;
  const baseUrl = providerBaseUrl(provider);
  const apiKey = provider?.settingsConfig?.auth?.OPENAI_API_KEY
    || provider?.settingsConfig?.auth?.api_key;
  if (!apiKey) return { errorCode: 'auth_failed' };
  if (!baseUrl) return null;
  // Two accounts sharing an endpoint can have different entitlements.
  const cacheKey = createHash('sha256').update(JSON.stringify([
    provider.id, provider.bindingRevision, apiFormat, baseUrl, apiKey,
  ])).digest('hex');
  const now = Date.now();
  let cached = cacheGet(providerModelListCache, cacheKey);
  if (cached?.at && now - cached.at > CATALOG_MAX_AGE_MS) {
    cached = { ...cached, at: 0, models: null };
  }
  // A manual refresh must also respect an explicit upstream rate limit.
  if (cached?.retryAt > now || (!force && (cached?.failedAt
    ? now - cached.failedAt < PROVIDER_MODEL_LIST_FAIL_COOLDOWN_MS
    : cached?.at && now - cached.at < PROVIDER_MODEL_LIST_TTL_MS))) return cached;
  let job = providerModelListRefreshes.get(cacheKey);
  if (!job) {
    job = queryProviderModels(apiFormat, baseUrl, apiKey).then(result => {
      if (providerModelListRefreshes.get(cacheKey) !== job) return null;
      const entry = result?.models ? { at: Date.now(), models: result.models } : {
        ...(result?.errorCode === 'auth_failed' ? {} : cached),
        failedAt: Date.now(), errorCode: result?.errorCode || 'MODEL_LIST_UNAVAILABLE',
        retryAt: result?.retryAt || 0,
      };
      return cacheSet(providerModelListCache, cacheKey, entry, provider.id);
    }).finally(() => {
      if (providerModelListRefreshes.get(cacheKey) === job) providerModelListRefreshes.delete(cacheKey);
    });
    catalogOwners.set(job, provider.id);
    providerModelListRefreshes.set(cacheKey, job);
  }
  return allowNetwork || force ? job : { ...cached, refreshing: true };
}

async function queryProviderModels(apiFormat, baseUrl, apiKey) {
  // OpenAI-convention endpoints serve `GET {base}/models`; anthropic-messages
  // gateways (z.ai, bigmodel, deepseek/anthropic) serve `GET {base}/v1/models`
  // and return 404 on the bare `/models` path.
  const normalizedBaseUrl = baseUrl.replace(/\/+$/, '');
  const listPath = apiFormat === 'anthropic' && !/\/v1$/i.test(normalizedBaseUrl)
    ? '/v1/models'
    : '/models';
  const url = `${normalizedBaseUrl}${listPath}`;
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(PROVIDER_MODEL_LIST_FETCH_TIMEOUT_MS),
    });
    if (res.status === 401) return { errorCode: 'auth_failed' };
    if (res.status === 429 || (res.status === 503 && res.headers?.get?.('retry-after'))) {
      const retry = res.headers?.get?.('retry-after') || '';
      const retryAt = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
      return { errorCode: 'MODEL_LIST_RATE_LIMITED', retryAt: Number.isFinite(retryAt) ? retryAt : 0 };
    }
    if (!res.ok) return null;
    const data = await res.json();
    const rawModels = Array.isArray(data?.data)
      ? data.data
      : (Array.isArray(data?.models) ? data.models : []);
    const list = rawModels
      .filter((m) => m && typeof m === 'object' && typeof m.id === 'string' && m.id.trim())
      .map((m) => {
        const capabilityExtension = modelCapabilityExtension(data, m);
        const mergedMetadata = { ...m, ...capabilityExtension };
        return {
          id: m.id.trim(),
          label: String(m.display_name || m.name || '').trim() || m.id.trim(),
          // Anthropic's /v1/models reports `max_input_tokens` (the context
          // window); new-api-style OpenAI gateways sometimes extend the bare
          // /models response with `context_length` / `max_model_len`.  None of
          // them are guaranteed, so parse opportunistically and let the static
          // fallback table decide downstream.
          contextWindow: parseModelContextWindow(mergedMetadata),
          capabilities: parseModelCapabilities(mergedMetadata, { source: 'upstream' }),
        };
      });
    if (list.length === 0) throw new Error('empty-list');
    return { models: list };
  } catch {
    return null;
  }
}

async function discoverOfficialCodexCatalog(provider, { existingBrokerOnly = false } = {}) {
  const providerId = String(provider?.id || '').trim();
  if (!providerId) throw new Error('Official Codex provider id is missing');
  const { prepareNativeRunProviderHome } = await import('../lib/provider-runtime/run-provider-prepare.mjs');
  let prepared;
  try {
    prepared = await prepareNativeRunProviderHome(`catalog-${providerId}`, {
      tool: 'codex',
      runtimeFamily: 'codex-app-server-json',
      options: {
        runtimeFamily: 'codex-app-server-json',
        providerProfile: providerId,
        model: providerModelFromConfig(provider),
      },
    }, {
      configDir: CONFIG_DIR,
      // Use the exact same provider-scoped root as ordinary Runs. Creating a
      // second catalog-only home would create a second OAuth refresh writer.
      providerHomesRoot: dirname(CODEX_MANAGED_HOME_DIR),
      externalOAuthOwnership: false,
      holdNativeOAuthLock: false,
      allowModelLessCodexOAuthCatalog: true,
    });
  } catch (cause) {
    throw Object.assign(new Error('Official Codex provider preparation failed', { cause }), { discoveryStage: 'PREPARE' });
  }
  if (!prepared?.ok || !prepared.codexHomeDir) {
    throw Object.assign(new Error('Official Codex provider home is unavailable'), { discoveryStage: 'PREPARE_RETURN', code: prepared?.reason });
  }
  if (!prepared.oauthAccountId || provider.catalogAccountKey !== codexAccountKey(provider, prepared.oauthAccountId)) {
    throw Object.assign(new Error('Codex account changed'), { code: 'CODEX_ACCOUNT_UNVERIFIED' });
  }
  const { listCodexAppServerModels } = await import('./codex-app-server-client.mjs');
  let models;
  try {
    models = await listCodexAppServerModels({
      codexHomeDir: prepared.codexHomeDir,
      expectedAccountId: prepared.oauthAccountId || '',
      timeoutMs: OFFICIAL_CODEX_DISCOVERY_TIMEOUT_MS,
      existingBrokerOnly,
    });
  } catch (cause) {
    throw Object.assign(new Error('Official Codex model request failed', { cause }), { discoveryStage: 'REQUEST' });
  }
  if (!Array.isArray(models) || models.length === 0) {
    throw new Error('Official Codex model/list returned no picker-visible models');
  }
  return models.map((model) => ({
    ...model,
    effortLevels: Array.isArray(model.effortLevels) ? [...model.effortLevels] : [],
    defaultEffort: model.defaultEffort || '',
    catalogSource: 'upstream',
  }));
}

function refreshOfficialCodexCatalog(provider, cacheKey, staleEntry = null, { background = false } = {}) {
  if (officialCodexModelListRefreshes.has(cacheKey)) {
    return officialCodexModelListRefreshes.get(cacheKey);
  }
  const staleModels = Array.isArray(staleEntry?.models) ? staleEntry.models : null;
  // Preserve first-use discovery when no account catalog is available. Once
  // an authenticated catalog exists, lifecycle-managed Linux can retain it
  // while waiting for a Run-owned broker instead of starting another broker in
  // the control-plane cgroup just to refresh the model picker.
  const existingBrokerOnly = background && process.platform === 'linux'
    && !!process.env.RAGENT_RUNNER_LIFECYCLE_SOCKET && !!staleModels?.length;
  const epoch = generation('codex');
  const startedAt = Date.now();
  const current = async () => {
    if (epoch !== generation('codex')) return false;
    const [active] = await listProviderRowsForModelCatalog(provider.id);
    return epoch === generation('codex') && !invalidatedJobs.has(promise) && active?.catalogAccountKey === cacheKey;
  };
  const promise = scheduleDiscovery.codex(async () => {
    if (!await current()) return null;
    return discoverOfficialCodexCatalog(provider, { existingBrokerOnly });
  })
    .then(async (models) => {
      if (!models || !await current()) return null;
      let entry = { at: Date.now(), models };
      entry = await publishCatalog(CONFIG_DIR, cacheKey, 'codex', provider.id, entry, startedAt, current).catch(() => entry);
      if (!await current()) return null;
      cacheSet(officialCodexModelListCache, cacheKey, entry, provider.id);
      return entry.models;
    })
    .catch(async (error) => {
      if (!await current().catch(() => false)) return null;
      const errorCode = classifyOfficialCodexDiscoveryFailure(error);
      console.warn(`[models] Official Codex discovery failed (${errorCode})`);
      const failedAt = Date.now();
      if (/auth_failed|ACCOUNT|CREDENTIAL|BINDING|PROVIDER_DISABLED|ACCESS_DENIED|IDENTITY|RUNNER_FILE_ACCESS/.test(errorCode)) {
        await publishCatalog(CONFIG_DIR, cacheKey, 'codex', provider.id, null, startedAt, current).catch(() => {});
        if (!await current() || officialCodexModelListRefreshes.get(cacheKey) !== promise) return null;
        cacheSet(officialCodexModelListCache, cacheKey, { failedAt, errorCode }, provider.id);
        return null;
      }
      cacheSet(officialCodexModelListCache, cacheKey, {
        errorCode,
        ...(Array.isArray(staleModels) ? { models: staleModels } : {}),
        ...(Array.isArray(staleModels) ? { at: staleEntry?.at || 0 } : {}),
        failedAt,
      }, provider.id);
      return Array.isArray(staleModels) ? staleModels : null;
    })
    .finally(() => {
      if (officialCodexModelListRefreshes.get(cacheKey) === promise) officialCodexModelListRefreshes.delete(cacheKey);
    });
  catalogOwners.set(promise, provider.id);
  officialCodexModelListRefreshes.set(cacheKey, promise);
  promise.catch(() => {});
  return promise;
}

// Each official account has an isolated, broker-owned Codex home. A normal
// refresh asks that account's app-server for its real picker catalog; fast
// reads serve the cached/stable result immediately and refresh in background.
async function readOfficialCodexCatalog(provider, { allowNetwork = true, force = false, picker = false } = {}) {
  const cacheKey = String(provider?.catalogAccountKey || '').trim();
  if (!cacheKey) return [];
  const now = Date.now();
  let cached = cacheGet(officialCodexModelListCache, cacheKey);
  if (!cached) {
    const epoch = generation('codex');
    const persisted = await readPersistentCatalog(CONFIG_DIR, cacheKey, now, 'codex', catalogSlot('codex', provider.id));
    if (epoch !== generation('codex')) return [];
    // A concurrent live refresh may already have installed a newer entry.
    cached = cacheGet(officialCodexModelListCache, cacheKey) || persisted;
    if (cached) cacheSet(officialCodexModelListCache, cacheKey, cached, provider.id);
  }
  if (cached?.at && now - cached.at > CATALOG_MAX_AGE_MS) {
    officialCodexModelListCache.delete(cacheKey);
    cached = null;
  }
  const staleModels = Array.isArray(cached?.models) ? cached.models : null;
  if (!force) {
    if (!cached?.failedAt && cached?.at && now - cached.at < PROVIDER_MODEL_LIST_TTL_MS && staleModels) {
      return staleModels;
    }
    if (cached?.failedAt && now - cached.failedAt < PROVIDER_MODEL_LIST_FAIL_COOLDOWN_MS) {
      return staleModels || [];
    }
    if (!allowNetwork) {
      void refreshOfficialCodexCatalog(provider, cacheKey, cached, { background: true });
      return staleModels || [];
    }
  }
  if (picker) {
    const job = refreshOfficialCodexCatalog(provider, cacheKey, cached, { background: !force && !!staleModels?.length });
    if (staleModels?.length) return staleModels;
    let timer;
    try {
      return await Promise.race([job, new Promise(resolve => {
        timer = setTimeout(() => resolve([]), 1000);
      })]) || [];
    } finally {
      clearTimeout(timer);
    }
  }
  return await refreshOfficialCodexCatalog(provider, cacheKey, cached) || [];
}

// 拆 `model@providerId`：providerId 只接受已知 id 形态（字母数字 . _ -），
// 防 model id 本身含 @ 时误拆；无后缀 → { model, providerId: '' }（沿用
// current provider 语义，与历史会话兼容）
export function parseScopedCodexModel(model) {
  const raw = typeof model === 'string' ? model.trim() : '';
  if (!raw) return { model: '', providerId: '' };
  const at = raw.lastIndexOf('@');
  if (at <= 0 || at === raw.length - 1) return { model: raw, providerId: '' };
  const providerId = raw.slice(at + 1);
  if (!/^[A-Za-z0-9._-]+$/.test(providerId)) return { model: raw, providerId: '' };
  return { model: raw.slice(0, at), providerId };
}

// Native registry rows are normalized to the internal catalog shape.
function codexAccountKey(row, accountId) {
  return createHash('sha256').update(JSON.stringify([row.id, accountId, row.bindingRevision])).digest('hex');
}

async function listProviderRowsForModelCatalog(selected = '') {
  const { createNativeProviderRegistry, createSecretStore, nativeOAuthAccountId } = await import('../lib/provider-runtime/index.mjs');
  const registry = createNativeProviderRegistry({ configDir: CONFIG_DIR });
  const secretStore = createSecretStore({ configDir: CONFIG_DIR });
  const profiles = await registry.listProviderProfiles().catch(() => []);
  const rows = [];
  for (const profile of profiles) {
    if (profile.agentType !== 'codex' || profile.enabled === false || (selected && profile.id !== selected)) continue;
    const authProfile = await registry.getAuthProfile(profile.authProfileId).catch(() => null);
    if (!authProfile) continue;
    const resolvedSecret = await secretStore.resolveSecret(authProfile.storageRef).catch(() => null);
    const apiKey = resolvedSecret?.ok && resolvedSecret.authType === 'api-key'
      ? resolvedSecret.apiKey
      : '';
    const authShape = authProfile.authType === 'oauth'
      ? { auth_mode: 'chatgpt' }
      : { OPENAI_API_KEY: apiKey };
    const bindingRevision = [profile.revision, authProfile.revision, authProfile.createdAt,
      ...(apiKey ? [createHash('sha256').update(apiKey).digest('hex')] : [])];
    rows.push({
      id: profile.id,
      bindingRevision,
      // Bind the cache to both provider and verified account identity, so a
      // relogin or replacement account cannot inherit another account's list.
      catalogAccountKey: authProfile.authType === 'oauth' && resolvedSecret?.ok
        && nativeOAuthAccountId(resolvedSecret.tokens)
        ? codexAccountKey({ id: profile.id, bindingRevision }, nativeOAuthAccountId(resolvedSecret.tokens)) : '',
      name: profile.displayName,
      isCurrent: 0,
      settingsConfig: {
        config: `model = "${profile.modelPolicy?.defaultModel || ''}"\nbase_url = "${profile.baseUrl}"\n`,
        auth: authShape,
        models: Array.isArray(profile.modelPolicy?.models) ? profile.modelPolicy.models : [],
      },
      meta: {
        apiFormat: profile.protocol === 'openai-chat'
          ? 'openai_chat'
          : profile.protocol === 'openai-responses'
            ? 'openai'
            : '',
      },
    });
  }
  return rows;
}

async function getCodexModels(providerProfile = '', { allowNetwork = true, force = false, picker = false } = {}) {
  const epoch = generation('codex');
  const rows = await listProviderRowsForModelCatalog(providerProfile);
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      models: [],
      effortLevels: CODEX_DEFAULT_EFFORT_LEVELS,
      defaultModel: null,
      reasoning: {
        kind: 'enum',
        label: 'Thinking',
        levels: CODEX_DEFAULT_EFFORT_LEVELS,
        default: 'medium',
      },
    };
  }
  const relayStates = [];
  const merged = [];
  const providerRows = rows.filter(row => !isOfficialRow(row));
  const officialRows = rows.filter((row) => isOfficialRow(row));
  const officialCatalogs = await mapWithConcurrency(officialRows, 2, async (row) => ({
    row,
    catalog: await readOfficialCodexCatalog(row, { allowNetwork, force, picker }),
  }));
  const officialCatalogByProvider = new Map(
    officialCatalogs.map(({ row, catalog }) => [row.id, catalog]),
  );
  const providerModels = await mapWithConcurrency(providerRows, 4, async (row) => {
    const relay = await fetchProviderModelList(row, { allowNetwork, force });
    if (relay) relayStates.push(cliCatalogState(row, relay));
    if (relay?.errorCode === 'auth_failed') return [];
    const list = relay?.models;
    const configuredModels = Array.isArray(row.settingsConfig?.models)
      ? row.settingsConfig.models
      : [];
    const entries = (list && list.length > 0)
      ? list
      : (configuredModels.length > 0
        ? configuredModels
        : [{ id: providerModelFromConfig(row), label: '' }]);
    return entries
      .filter((entry) => isCodexTextModel(entry?.id))
      .filter((entry) => !(isZenProvider(row) && RETIRED_CODEX_MODEL_SLUGS.has(entry.id)))
      .map((entry) => {
        let capabilities = entry.capabilities || parseModelCapabilities(entry, {
          source: list && list.length > 0 ? 'upstream' : 'configured',
        });
        if (capabilities.effort.supported !== false && capabilities.effort.levels.length === 0) {
          const known = OFFICIAL_CODEX_MODEL_CATALOG.find((model) => model.id === entry.id);
          const levels = known?.effortLevels || CODEX_DEFAULT_EFFORT_LEVELS;
          capabilities = { ...capabilities, effort: {
            supported: known ? true : capabilities.effort.supported,
            levels: [...levels], default: 'medium', source: 'builtin',
          } };
        }
        return buildCodexModelRecord({
          id: `${entry.id}@${row.id}`,
          label: `${entry.label || entry.id} · ${providerDisplayTag(row)}`,
          serviceTiers: ['standard'],
          contextWindow: entry.contextWindow,
          catalogSource: list?.length ? (relay.refreshing || relay.failedAt ? 'stale-cache' : 'upstream') : 'configured',
          capabilities,
        });
      });
  });

  if (epoch !== generation('codex')) return { models: [], defaultModel: null };
  const activeRows = await listProviderRowsForModelCatalog(providerProfile);
  if (generation('codex') !== epoch || rows.length !== activeRows.length || rows.some((row, i) =>
    row.id !== activeRows[i].id || row.catalogAccountKey !== activeRows[i].catalogAccountKey
    || JSON.stringify(row.bindingRevision) !== JSON.stringify(activeRows[i].bindingRevision))) {
    return { models: [], defaultModel: null };
  }
  for (const row of officialRows) {
    // A cold background job can finish while the other rows are loading.
    const latest = cacheGet(officialCodexModelListCache, row.catalogAccountKey);
    const officialCatalog = latest ? latest.models || [] : officialCatalogByProvider.get(row.id) || [];
    officialCatalogByProvider.set(row.id, officialCatalog);
    for (const entry of officialCatalog) {
      merged.push(buildCodexModelRecord({
        id: `${entry.id}@${row.id}`,
        label: `${stripTrailingProviderSuffix(entry.label)} · ${providerDisplayTag(row)}`,
        effortLevels: entry.effortLevels,
        defaultEffort: entry.defaultEffort,
        catalogSource: entry.catalogSource,
        serviceTiers: CODEX_SERVICE_TIER_OPTIONS,
        capabilities: parseModelCapabilities({
          ...entry,
          serviceTiers: CODEX_SERVICE_TIER_OPTIONS,
          supportsFast: true,
        }, { source: entry.catalogSource === 'upstream' ? 'upstream' : 'builtin' }),
      }));
    }
  }
  for (const records of providerModels) merged.push(...(Array.isArray(records) ? records : []));

  // Persistent is a model-specific Codex mode, not a tool-wide fallback.
  const effortLevels = [...new Set(merged.flatMap((m) => m.effortLevels || []))].filter((level) => level !== 'persistent');
  const result = {
    models: merged,
    officialCatalogStates: relayStates.concat(officialRows.map((row) => {
      const entry = cacheGet(officialCodexModelListCache, row.catalogAccountKey);
      return { providerProfileId: row.id, fetchedAt: entry?.at || 0,
        visibleCount: officialCatalogByProvider.get(row.id)?.length || 0,
        refreshing: officialCodexModelListRefreshes.has(row.catalogAccountKey),
        failedAt: entry?.failedAt || 0,
        errorCode: officialCodexModelListRefreshes.has(row.catalogAccountKey) ? '' : !row.catalogAccountKey ? 'CODEX_ACCOUNT_UNVERIFIED' : entry?.errorCode || '' };
    })),
    effortLevels: effortLevels.length > 0 ? effortLevels : null,
    defaultModel: null,
    reasoning: effortLevels.length > 0
      ? {
        kind: 'enum',
        label: 'Thinking',
        levels: effortLevels,
        default: effortLevels.includes(merged[0]?.defaultEffort) ? merged[0].defaultEffort : effortLevels[0],
      }
      : { kind: 'none', label: 'Thinking' },
  };
  return result;
}

function normalizeUniquePaths(paths) {
  const seen = new Set();
  const normalized = [];
  for (const value of paths) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (!trimmed) continue;
    const path = resolve(trimmed);
    if (seen.has(path)) continue;
    seen.add(path);
    normalized.push(path);
  }
  return normalized;
}

function codexHomeCandidates(explicitHomeDir = '') {
  const requestedHome = typeof explicitHomeDir === 'string' ? explicitHomeDir.trim() : '';
  if (requestedHome) return normalizeUniquePaths([requestedHome]);
  return normalizeUniquePaths([
    process.env.CODEX_HOME,
    CODEX_MANAGED_HOME_DIR,
    join(homedir(), '.codex'),
  ]);
}

export async function readPreferredCodexModelFromConfig(options = {}) {
  for (const homeDir of codexHomeCandidates(options.homeDir)) {
    try {
      const raw = await readFile(join(homeDir, 'config.toml'), 'utf8');
      const match = raw.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
      const model = typeof match?.[1] === 'string' ? match[1].trim() : '';
      if (model) return model;
    } catch {
    }
  }
  return '';
}

function buildCodexModelRecord({
  id,
  label,
  effortLevels = null,
  defaultEffort = '',
  serviceTiers = ['standard'],
  capabilities = null,
  contextWindow = null,
  catalogSource = '',
}) {
  const modelCapabilities = capabilities || parseModelCapabilities({
    ...(Array.isArray(effortLevels) ? { effortLevels } : {}),
    ...(defaultEffort ? { defaultEffort } : {}),
    ...(Array.isArray(serviceTiers) ? { serviceTiers } : {}),
  }, { source: 'configured' });
  const reasoning = reasoningFromCapabilities(modelCapabilities);
  const tiers = modelCapabilities.serviceTier.supportsFast === true
    ? [...new Set(['standard', ...modelCapabilities.serviceTier.values, 'fast'])]
    : ['standard'];
  const model = {
    id,
    label,
    ...(catalogSource ? { catalogSource } : {}),
    ...(Number.isFinite(contextWindow) && contextWindow > 0
      ? { contextWindow: Math.floor(contextWindow) }
      : {}),
    capabilities: publicModelCapabilities(modelCapabilities),
    ...(tiers.includes('fast') ? { serviceTiers: tiers } : {}),
    ...(reasoning ? {
      reasoning,
      ...(reasoning.kind === 'enum' ? {
        defaultEffort: reasoning.default,
        effortLevels: [...reasoning.levels],
      } : {}),
    } : {}),
  };
  return model;
}
