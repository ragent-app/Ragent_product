// Provider quota/balance projection.
//
// This module deliberately uses fixed, server-owned adapters.  A provider
// profile may select an adapter, but it can never upload or execute a quota
// script.  Credentials are resolved only for the outbound request and are
// never included in a snapshot, error, or log.

import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { createNativeProviderRegistry } from './registry.mjs';
import { createSecretStore } from './secret-store.mjs';
import { acquireNativeOAuthLock } from './oauth-lock.mjs';
import { acquireAgyAccountLock } from './agy-account-lock.mjs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';

import { buildPlatformSpawnSpec } from '../executable-resolution.mjs';
import {
  PROVIDER_QUOTA_ADAPTERS,
  PROVIDER_QUOTA_MODES,
  normalizeQuotaPolicy,
} from './registry.mjs';
import {
  AGY_AUTH_RELATIVE_PATH,
  buildAgyRuntimeEnv,
  buildAgyRuntimeLaunchSpec,
} from '../agy-runtime.mjs';
import {
  spawnManagedProviderProcess,
  terminateProviderProcessTree,
} from '../windows-managed-spawn.mjs';
import { resolveRunnerProxyEnvironment } from '../network-proxy.mjs';
import { createCredentialMutationLedger } from './credential-mutation.mjs';
import { agyTokenFingerprint, reconcileAgyRunCredential } from './agy-credential-sync.mjs';

export const PROVIDER_QUOTA_SCHEMA_VERSION = 1;
const QUOTA_STORE_FILE = 'quota-snapshots.json';
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_AGY_QUOTA_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_AGY_QUOTA_STDERR_BYTES = 8 * 1024;
const AGY_AUTH_FAILURE_PATTERN = /\b401\b|unauthenticated|unauthorized|invalid_grant|login required|not logged in|token expired|expired.*token|re-?authenticate/i;
// `agy` (Antigravity CLI) owns its OAuth credential at
// ~/.gemini/antigravity-cli/antigravity-oauth-token.  The quota adapter runs
// against a short-lived private HOME materialized from the selected
// ProviderProfile's SecretStore entry; it never uses the legacy agy-control
// directory or the terminal user's HOME.
const AGY_QUOTA_TIMEOUT_MS = 30_000;

function trim(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function numberValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function clampPercent(value) {
  const number = numberValue(value);
  if (number === null) return null;
  return Math.max(0, Math.min(100, number));
}

function percentValue(value, { fraction = false } = {}) {
  const number = numberValue(value);
  if (number === null) return null;
  return clampPercent(fraction ? number * 100 : number);
}

function isoFromTimestamp(value) {
  if (typeof value === 'string' && value.trim() && numberValue(value) === null) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const number = numberValue(value);
  if (number === null || number <= 0) return null;
  const millis = number < 1_000_000_000_000 ? number * 1000 : number;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function windowIdFromDuration(seconds, fallback = '') {
  const value = numberValue(seconds);
  if (value === 18_000) return 'five_hour';
  if (value === 604_800) return 'weekly';
  if (value === 2_592_000) return 'monthly';
  if (value && value > 0) {
    const days = value / 86_400;
    if (Number.isInteger(days) && days >= 1) return `${days}_day`;
    const hours = value / 3_600;
    if (Number.isInteger(hours) && hours >= 1) return `${hours}_hour`;
  }
  return fallback || 'unknown';
}

function canonicalWindowId(value, fallback = '') {
  const normalized = trim(value).toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) return fallback || 'unknown';
  if (['session', '5h', 'fivehour', 'five_hour', 'rolling_5h', 'interval'].includes(normalized)) {
    return 'five_hour';
  }
  if (['week', 'weekly', '7d', 'seven_day', 'weekly_limit'].includes(normalized)) return 'weekly';
  if (['month', 'monthly', '30d', 'thirty_day'].includes(normalized)) return 'monthly';
  if (normalized === 'seven_day_opus') return 'weekly_opus';
  if (normalized === 'seven_day_sonnet') return 'weekly_sonnet';
  return normalized;
}

function buildWindow({
  id,
  label,
  group,
  usedPercent,
  remainingPercent,
  resetsAt,
  total,
  used,
  remaining,
  unit,
} = {}) {
  let usedPct = percentValue(usedPercent);
  let remainingPct = percentValue(remainingPercent);
  if (usedPct === null && remainingPct !== null) usedPct = 100 - remainingPct;
  if (remainingPct === null && usedPct !== null) remainingPct = 100 - usedPct;
  if (usedPct === null && remainingPct === null && !(numberValue(remaining) !== null && remaining >= 0)) return null;
  return {
    id: canonicalWindowId(id),
    usedPercent: usedPct,
    remainingPercent: remainingPct,
    ...(trim(label) ? { label: trim(label) } : {}),
    ...(trim(group) ? { group: trim(group) } : {}),
    ...(isoFromTimestamp(resetsAt) ? { resetsAt: isoFromTimestamp(resetsAt) } : {}),
    ...(numberValue(total) !== null ? { total: numberValue(total) } : {}),
    ...(numberValue(used) !== null ? { used: numberValue(used) } : {}),
    ...(numberValue(remaining) !== null ? { remaining: numberValue(remaining) } : {}),
    ...(trim(unit) ? { unit: trim(unit) } : {}),
  };
}

function appendWindow(windows, window) {
  if (!window) return;
  const existing = windows.find((entry) => entry.id === window.id);
  if (!existing) {
    windows.push(window);
    return;
  }
  // If an upstream returns the same bucket twice, keep the most informative
  // representation while avoiding duplicate Android cards.
  Object.assign(existing, Object.fromEntries(
    Object.entries(window).filter(([, value]) => value !== null && value !== undefined && value !== ''),
  ));
}

function createSnapshot({
  providerId,
  mode,
  adapter,
  status = 'ok',
  checkedAt,
  fetchedAt = checkedAt,
  planName = null,
  windows = [],
  balance = null,
  balances = null,
  extraUsage = null,
  error = null,
} = {}) {
  return {
    schemaVersion: PROVIDER_QUOTA_SCHEMA_VERSION,
    providerId: trim(providerId),
    mode: mode || null,
    adapter: adapter || null,
    status,
    checkedAt: checkedAt || null,
    fetchedAt: fetchedAt || null,
    ...(planName ? { planName } : {}),
    windows: Array.isArray(windows) ? windows : [],
    ...(balance && typeof balance === 'object' ? { balance } : {}),
    ...(Array.isArray(balances) && balances.length > 1 ? { balances } : {}),
    ...(extraUsage ? { extraUsage } : {}),
    ...(error ? { error } : {}),
  };
}

function errorSnapshot({ providerId, mode, adapter, status = 'error', checkedAt, code, message }) {
  return createSnapshot({
    providerId,
    mode,
    adapter,
    status,
    checkedAt,
    fetchedAt: null,
    error: { code, message },
  });
}

function inferAdapterFromBaseUrl(baseUrl) {
  const value = trim(baseUrl).toLowerCase();
  if (value.includes('api.kimi.com/coding')) return 'kimi';
  if (value.includes('bigmodel.cn') || value.includes('api.z.ai')) return 'zhipu';
  if (value.includes('api.minimaxi.com') || value.includes('api.minimax.io')) return 'minimax';
  if (value.includes('zenmux')) return 'zenmux';
  if (value.includes('api.deepseek.com')) return 'deepseek';
  if (value.includes('api.stepfun.ai') || value.includes('api.stepfun.com')) return 'stepfun';
  if (value.includes('api.siliconflow.cn') || value.includes('api.siliconflow.com')) return 'siliconflow';
  if (value.includes('openrouter.ai')) return 'openrouter';
  if (value.includes('api.novita.ai')) return 'novita';
  return '';
}

export function inferProviderQuotaPolicy(provider = {}) {
  const adapter = inferAdapterFromBaseUrl(provider.baseUrl);
  if (!adapter) return null;
  const codingPlanAdapters = new Set(['kimi', 'zhipu', 'minimax', 'zenmux']);
  return {
    mode: codingPlanAdapters.has(adapter) ? 'coding_plan' : 'payg_balance',
    adapter,
  };
}

function normalizePolicy(provider = {}) {
  const explicit = normalizeQuotaPolicy(provider.quotaPolicy);
  if (explicit?.mode && PROVIDER_QUOTA_MODES.has(explicit.mode)) {
    return {
      mode: explicit.mode,
      adapter: explicit.adapter || inferAdapterFromBaseUrl(provider.baseUrl),
    };
  }
  return inferProviderQuotaPolicy(provider);
}

async function requestJson(url, { headers = {}, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') return { ok: false, kind: 'network', message: 'fetch is unavailable' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...headers },
      signal: controller.signal,
    });
    const status = Number(response?.status || 0);
    if (!response || !Number.isInteger(status)) {
      return { ok: false, kind: 'network', message: 'invalid quota response' };
    }
    if (status === 429) {
      const raw = response.headers?.get?.('retry-after');
      const seconds = numberValue(raw);
      const until = seconds !== null ? Date.now() + seconds * 1000 : Date.parse(raw);
      return { ok: false, kind: 'rate_limited', retryAfter: isoFromTimestamp(until) || new Date(Date.now() + 60000).toISOString() };
    }
    let body;
    try {
      body = typeof response.json === 'function'
        ? await response.json()
        : JSON.parse(await response.text());
    } catch {
      return { ok: false, kind: 'invalid_response', status, message: 'quota response is not valid JSON' };
    }
    if (status === 401 || status === 403) {
      return { ok: false, kind: 'auth_failed', status, message: 'provider authentication was rejected' };
    }
    if (status < 200 || status >= 300) {
      return { ok: false, kind: 'http_error', status, message: `provider quota request failed (HTTP ${status})` };
    }
    return { ok: true, body };
  } catch (error) {
    return {
      ok: false,
      kind: error?.name === 'AbortError' ? 'timeout' : 'network',
      message: error?.name === 'AbortError' ? 'provider quota request timed out' : 'provider quota request was unavailable',
    };
  } finally {
    clearTimeout(timer);
  }
}

function requestFailure({ providerId, mode, adapter, checkedAt }, result) {
  const snapshot = errorSnapshot({
    providerId,
    mode,
    adapter,
    checkedAt,
    status: ['unsupported', 'not_configured'].includes(result.kind) ? result.kind : 'error',
    code: result.kind,
    message: result.message,
  });
  if (result.retryAfter) snapshot.retryAfter = result.retryAfter;
  return snapshot;
}

function authHeaders(adapter, apiKey) {
  return {
    Authorization: adapter === 'zhipu' ? apiKey : `Bearer ${apiKey}`,
  };
}

function parseCodexUsage(body, context) {
  const rateLimit = body?.rateLimits || {};
  const windows = [];
  const groups = new Map(Object.entries(body?.rateLimitsByLimitId || {}).filter(([, value]) => value && typeof value === 'object'));
  const primary = trim(rateLimit.limitId) || 'codex';
  if (!groups.has(primary)) groups.set(primary, rateLimit);
  for (const [id, entry] of groups) {
    for (const slot of ['primary', 'secondary']) {
      const value = entry[slot];
      const used = numberValue(value?.usedPercent);
      if (used === null || used < 0 || used > 100) continue;
      const minutes = numberValue(value.windowDurationMins);
      const duration = windowIdFromDuration(minutes * 60, minutes ? `${minutes}_min` : slot);
      appendWindow(windows, buildWindow({
        id: `${id}_${slot}`, group: trim(entry.limitName) || id, label: duration,
        usedPercent: used, resetsAt: value.resetsAt,
      }));
    }
  }
  const credits = (body?.credits && typeof body.credits === 'object' ? body.credits : null)
    || (rateLimit?.credits && typeof rateLimit.credits === 'object' ? rateLimit.credits : null);
  const extraUsage = credits ? {
    hasCredits: typeof credits.has_credits === 'boolean' ? credits.has_credits : credits.hasCredits,
    ...(typeof credits.unlimited === 'boolean' ? { unlimited: credits.unlimited } : {}),
    ...(numberValue(credits.balance) !== null ? { balance: numberValue(credits.balance) } : {}),
  } : null;
  if (!windows.length && !extraUsage) return errorSnapshot({ ...context, code: 'invalid_response' });
  return createSnapshot({
    ...context,
    status: 'ok',
    planName: trim(body?.plan_type || body?.planType || rateLimit?.plan_type || rateLimit?.planType),
    windows,
    extraUsage,
  });
}

// Only consume the typed events emitted by an existing authenticated run.
// Historical output and unbound subprocesses must not populate account state.
export async function recordRuntimeQuota(configDir, snapshot, payload, timestamp) {
  if (!snapshot?.providerProfileId || !snapshot.credentialFingerprint ||
      !Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > 120000) return;
  const providerId = snapshot.providerProfileId;
  const context = { providerId, mode: 'official_subscription', adapter: snapshot.agentType,
    checkedAt: new Date(timestamp).toISOString() };
  let current;
  if (snapshot.agentType === 'codex' && payload?.method === 'account/rateLimits/updated') {
    current = parseCodexUsage(payload.params, context);
    if (current.status !== 'ok') return;
    current.source = 'codex-app-server';
  } else if (snapshot.agentType === 'claude' && payload?.type === 'rate_limit_event') {
    const info = payload.rate_limit_info;
    const fraction = numberValue(info?.utilization);
    if (!['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'].includes(info?.rateLimitType)
        || fraction === null || fraction < 0 || fraction > 1) return;
    current = createSnapshot({ ...context, windows: [buildWindow({
      id: info.rateLimitType, usedPercent: fraction * 100, resetsAt: info.resetsAt,
    })] });
    current.source = 'claude-code';
    current.canRefresh = false;
  } else return;
  const registry = createNativeProviderRegistry({ configDir });
  const provider = await registry.getProviderProfile(providerId);
  if (!provider || provider.agentType !== snapshot.agentType || provider.revision !== snapshot.providerRevision
      || provider.authProfileId !== snapshot.authProfileId) return;
  const auth = await registry.getAuthProfile(provider.authProfileId);
  if (!auth || auth.revision !== snapshot.authRevision ||
      auth.authType !== (provider.agentType === 'claude' ? 'oauth-token' : 'oauth')) return;
  const store = createProviderQuotaStore({ configDir });
  const key = await store.binding(providerId, provider, auth);
  if (!key) return;
  const secret = await createSecretStore({ configDir }).describeSecret(auth.storageRef);
  if (!secret.ok || secret.fingerprint !== snapshot.credentialFingerprint) return;
  await store.put(providerId, current, key, { partial: true });
}

function parseKimiUsage(body, context) {
  const windows = [];
  for (const item of Array.isArray(body?.limits) ? body.limits : []) {
    const detail = item?.detail;
    if (!detail || typeof detail !== 'object') continue;
    const total = numberValue(detail.limit);
    const remaining = numberValue(detail.remaining);
    const used = total !== null && remaining !== null ? Math.max(0, total - remaining) : null;
    const usedPercent = total && used !== null ? (used / total) * 100 : null;
    appendWindow(windows, buildWindow({
      id: 'five_hour',
      usedPercent,
      resetsAt: detail.resetTime,
      total,
      used,
      remaining,
      unit: 'tokens',
    }));
  }
  const usage = body?.usage;
  if (usage && typeof usage === 'object') {
    const total = numberValue(usage.limit);
    const remaining = numberValue(usage.remaining);
    const used = total !== null && remaining !== null ? Math.max(0, total - remaining) : null;
    appendWindow(windows, buildWindow({
      id: 'weekly',
      usedPercent: total && used !== null ? (used / total) * 100 : null,
      resetsAt: usage.resetTime,
      total,
      used,
      remaining,
      unit: 'tokens',
    }));
  }
  return createSnapshot({ ...context, status: 'ok', windows });
}

function parseZhipuUsage(body, context) {
  const windows = [];
  const fallback = [];
  const limits = Array.isArray(body?.data?.limits) ? body.data.limits : [];
  for (const item of limits) {
    const type = trim(item?.type).toLowerCase();
    if (!['tokens_limit', 'credit_limit'].includes(type)) continue;
    const entry = {
      usedPercent: numberValue(item?.percentage),
      resetsAt: item?.nextResetTime,
    };
    const unit = numberValue(item?.unit);
    if (unit === 3) appendWindow(windows, buildWindow({ id: 'five_hour', ...entry }));
    else if (unit === 6) appendWindow(windows, buildWindow({ id: 'weekly', ...entry }));
    else fallback.push(entry);
  }
  for (const entry of fallback) {
    if (!windows.some((window) => window.id === 'five_hour')) appendWindow(windows, buildWindow({ id: 'five_hour', ...entry }));
    else if (!windows.some((window) => window.id === 'weekly')) appendWindow(windows, buildWindow({ id: 'weekly', ...entry }));
  }
  return createSnapshot({
    ...context,
    status: body?.success === false ? 'error' : 'ok',
    planName: trim(body?.data?.level),
    windows,
    ...(body?.success === false ? { error: { code: 'provider_error', message: 'provider returned a quota error' } } : {}),
  });
}

function parseMinimaxUsage(body, context) {
  const windows = [];
  const item = Array.isArray(body?.model_remains)
    ? body.model_remains.find((entry) => entry?.model_name === 'general')
    : null;
  if (item) {
    appendWindow(windows, buildWindow({
      id: 'five_hour',
      remainingPercent: item.current_interval_remaining_percent,
      resetsAt: item.end_time,
    }));
    if (numberValue(item.current_weekly_status) === 1) {
      appendWindow(windows, buildWindow({
        id: 'weekly',
        remainingPercent: item.current_weekly_remaining_percent,
        resetsAt: item.weekly_end_time,
      }));
    }
  }
  return createSnapshot({ ...context, status: 'ok', windows });
}

function parseZenmuxUsage(body, context) {
  const windows = [];
  const data = body?.data || {};
  for (const [id, key] of [['five_hour', 'quota_5_hour'], ['weekly', 'quota_7_day']]) {
    const value = data?.[key];
    if (!value || typeof value !== 'object') continue;
    appendWindow(windows, buildWindow({
      id,
      usedPercent: percentValue(value.usage_percentage, { fraction: true }),
      resetsAt: value.resets_at,
      used: value.used_value_usd,
      total: value.max_value_usd,
      unit: 'USD',
    }));
  }
  return createSnapshot({
    ...context,
    status: body?.success === false ? 'error' : 'ok',
    planName: trim(data?.plan?.tier),
    windows,
    ...(body?.success === false ? { error: { code: 'provider_error', message: 'provider returned a quota error' } } : {}),
  });
}

function parseBalance(body, context, { adapter }) {
  let balances = [];
  if (adapter === 'deepseek') {
    balances = (Array.isArray(body?.balance_infos) ? body.balance_infos : []).map((item) => ({
      remaining: numberValue(item?.total_balance),
      currency: trim(item?.currency) || 'CNY',
    })).filter((item) => item.remaining !== null);
  } else if (adapter === 'stepfun') {
    const remaining = numberValue(body?.balance);
    if (remaining !== null) balances = [{ remaining, currency: 'CNY' }];
  } else if (adapter === 'siliconflow') {
    const data = body?.data || {};
    const remaining = numberValue(data?.totalBalance);
    if (remaining !== null) balances = [{ remaining, currency: 'CNY' }];
  } else if (adapter === 'openrouter') {
    const data = body?.data || body || {};
    const total = numberValue(data?.total_credits);
    const used = numberValue(data?.total_usage);
    if (total !== null || used !== null) balances = [{
      remaining: Math.max(0, (total || 0) - (used || 0)),
      ...(total !== null ? { total } : {}),
      ...(used !== null ? { used } : {}),
      currency: 'USD',
    }];
  } else if (adapter === 'novita') {
    const available = numberValue(body?.availableBalance);
    if (available !== null) balances = [{ remaining: available / 10_000, currency: 'USD' }];
  }
  const normalized = balances.map((entry) => ({
    remaining: entry.remaining,
    ...(entry.total !== undefined ? { total: entry.total } : {}),
    ...(entry.used !== undefined ? { used: entry.used } : {}),
    currency: entry.currency,
    unit: entry.currency,
  }));
  return createSnapshot({
    ...context,
    status: 'ok',
    balance: normalized[0] || null,
    balances: normalized,
  });
}

function agyWindowId(groupName, window) {
  const group = trim(groupName).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const bucketWindow = canonicalWindowId(window);
  if (!group) return bucketWindow;
  return `${group}_${bucketWindow}`;
}

function parseAgyUsage(body, context) {
  const data = body?.command?.data ?? body?.data ?? body;
  const groups = Array.isArray(data?.groups) ? data.groups : [];
  if (groups.length === 0) {
    return errorSnapshot({
      ...context,
      status: 'error',
      code: 'invalid_response',
      message: 'agy quota response contained no groups',
    });
  }
  const windows = [];
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue;
    const groupName = trim(group.name);
    for (const bucket of Array.isArray(group.buckets) ? group.buckets : []) {
      if (!bucket || typeof bucket !== 'object') continue;
      const remainingFraction = numberValue(bucket.remaining_fraction ?? bucket.remainingFraction);
      const count = numberValue(bucket.remaining_count ?? bucket.remainingCount);
      if (remainingFraction !== null && (remainingFraction < 0 || remainingFraction > 1)) continue;
      appendWindow(windows, buildWindow({
        id: agyWindowId(groupName, bucket.window),
        label: trim(bucket.name) || trim(bucket.window),
        group: groupName,
        usedPercent: remainingFraction === null ? null : 100 - remainingFraction * 100,
        remaining: count !== null && count >= 0 ? count : null,
        total: bucket.total_count ?? bucket.totalCount,
        resetsAt: bucket.reset_time ?? bucket.resetTime,
      }));
    }
  }
  if (windows.length === 0) {
    return errorSnapshot({
      ...context,
      status: 'error',
      code: 'invalid_response',
      message: 'agy quota response contained no usable buckets',
    });
  }
  return createSnapshot({ ...context, status: 'ok', windows });
}

function defaultAgySpawn(file, args, options = {}) {
  return spawnManagedProviderProcess({
    file,
    args,
    cwd: options.cwd,
    env: options.env,
    shell: options.shell,
    windowsVerbatimArguments: options.windowsVerbatimArguments,
  }, {
    detached: options.detached === true,
    stdio: options.stdio,
  });
}

async function resolveAgyCommand() {
  const { getHarnessDefinition } = await import('../harness-registry.mjs');
  const harness = await getHarnessDefinition('agy');
  if (!harness?.installed) return null;
  return { path: harness.path, version: harness.detectedVersion };
}

async function runAgyQuotaCommand({
  spawnImpl = defaultAgySpawn,
  resolveCommand = resolveAgyCommand,
  resolveProxyEnvironment = resolveRunnerProxyEnvironment,
  timeoutMs = AGY_QUOTA_TIMEOUT_MS,
  agyHomeDir = '',
} = {}) {
  const resolved = await Promise.resolve(resolveCommand()).catch(() => null);
  const command = typeof resolved === 'string' ? resolved : resolved?.path;
  if (!command) {
    return { ok: false, kind: 'not_configured', message: 'agy CLI is not installed' };
  }
  const [major, minor, patch] = String(resolved?.version || '').split('.').map(Number);
  if (major === 1 && (minor < 5 || (minor === 5 && patch < 22))) {
    return { ok: false, kind: 'unsupported', message: 'agy usage requires 1.5.22 or newer' };
  }
  const args = ['usage', '--json'];
  const proxyEnv = await Promise.resolve(resolveProxyEnvironment()).catch(() => ({}));
  const mergedEnv = {
    ...process.env,
    ...(proxyEnv && typeof proxyEnv === 'object' ? proxyEnv : {}),
  };
  const spec = spawnImpl === defaultAgySpawn
    ? buildAgyRuntimeLaunchSpec({
      command,
      args,
      env: await buildAgyRuntimeEnv(mergedEnv, { homeDir: agyHomeDir, control: false }),
    })
    : buildPlatformSpawnSpec(command, args, {
      env: {
        ...mergedEnv,
        ...(agyHomeDir ? { RAGENT_AGY_HOME_DIR: agyHomeDir } : {}),
      },
    });
  const childLaunch = spawnImpl(spec.file, spec.args, {
    env: spec.env,
    shell: spec.shell,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // The Windows Job Object contract resolves asynchronously, while the
  // injected POSIX/test spawns return a ChildProcess synchronously. Preserve
  // synchronous listener registration so a short-lived child cannot emit
  // `close` before the quota observer is attached.
  const child = childLaunch && typeof childLaunch.then === 'function'
    ? await childLaunch
    : childLaunch;
  let stdout = '';
  let outputTruncated = false;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  const chunks = [];
  const stderrChunks = [];
  child.stdout?.on('data', chunk => {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    stdoutBytes += data.length;
    if (stdoutBytes > MAX_AGY_QUOTA_OUTPUT_BYTES) outputTruncated = true;
    else chunks.push(data);
  });
  child.stderr?.on?.('data', chunk => {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    if (stderrBytes >= MAX_AGY_QUOTA_STDERR_BYTES) return;
    const remaining = MAX_AGY_QUOTA_STDERR_BYTES - stderrBytes;
    const slice = data.length > remaining ? data.subarray(0, remaining) : data;
    stderrBytes += slice.length;
    stderrChunks.push(slice);
  });
  child.stdin?.on?.('error', () => {});
  let timedOut = false;
  const { code, signal } = await new Promise((resolve) => {
    let settled = false;
    let killTimer = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      terminateProviderProcessTree(child, 'SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode == null && child.signalCode == null) {
          terminateProviderProcessTree(child, 'SIGKILL');
        }
        // A broken child facade may not emit close after kill. The quota
        // projection is best-effort, so bound this wait and return a timeout
        // instead of pinning the control-plane request forever.
        finish({ code: null, signal: 'SIGKILL' });
      }, 2_000);
      killTimer.unref?.();
    }, timeoutMs);
    timer.unref?.();
    child.on('error', (error) => finish({ code: null, signal: '', error }));
    child.on('close', (exitCode, exitSignal) => finish({ code: exitCode, signal: exitSignal }));
  });
  stdout = Buffer.concat(chunks).toString('utf8');
  const stderr = Buffer.concat(stderrChunks).toString('utf8');
  if (code !== 0) {
    if (timedOut || signal === 'SIGKILL') {
      return {
        ok: false,
        kind: 'timeout',
        message: 'agy quota command timed out',
      };
    }
    if (AGY_AUTH_FAILURE_PATTERN.test(`${stderr}\n${stdout}`)) {
      return {
        ok: false,
        kind: 'auth_failed',
        message: 'agy authentication expired or invalid',
      };
    }
    return {
      ok: false,
      kind: 'process_error',
      message: 'agy quota command failed',
    };
  }
  if (outputTruncated) return { ok: false, kind: 'invalid_response' };
  const jsonStart = stdout.indexOf('{');
  if (jsonStart < 0) {
    return { ok: false, kind: 'invalid_response', message: 'agy quota output contained no JSON object' };
  }
  try {
    return { ok: true, body: JSON.parse(stdout.slice(jsonStart)) };
  } catch {
    return { ok: false, kind: 'invalid_response', message: 'agy quota output is not valid JSON' };
  }
}

async function createAgyQuotaHome(secret) {
  const tokenFile = trim(secret?.tokens?.tokenFile);
  if (!tokenFile) return null;
  const homeDir = await mkdtemp(join(tmpdir(), 'ragent-agy-quota-'));
  const cleanup = () => rm(homeDir, { recursive: true, force: true }).catch(() => {});
  try {
    const authFile = join(homeDir, AGY_AUTH_RELATIVE_PATH);
    await mkdir(dirname(authFile), { recursive: true, mode: 0o700 });
    await chmod(homeDir, 0o700);
    await chmod(dirname(authFile), 0o700);
    await writeFile(authFile, tokenFile, { mode: 0o600 });
    return { homeDir, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function readCodexRateLimitsViaAppServer({ provider, secret, context, configDir, readCodexRateLimitsImpl }) {
  if (typeof readCodexRateLimitsImpl === 'function') {
    return await readCodexRateLimitsImpl({ provider, secret, context, configDir });
  }
  if (!configDir || !provider?.id) return null;
  const [{ prepareNativeRunProviderHome }, { readCodexAppServerRateLimits }, { CODEX_MANAGED_HOME_DIR }] = await Promise.all([
    import('./run-provider-prepare.mjs'),
    import('../../chat/codex-app-server-client.mjs'),
    import('../config.mjs'),
  ]);
  const prepared = await prepareNativeRunProviderHome(`quota-${provider.id}`, {
    tool: 'codex',
    runtimeFamily: 'codex-app-server-json',
    options: {
      runtimeFamily: 'codex-app-server-json',
      providerProfile: provider.id,
      model: trim(provider?.modelPolicy?.defaultModel),
    },
  }, {
    configDir,
    providerHomesRoot: dirname(CODEX_MANAGED_HOME_DIR),
    externalOAuthOwnership: false,
    holdNativeOAuthLock: false,
    allowModelLessCodexOAuthCatalog: true,
  });
  if (!prepared?.ok || !prepared.codexHomeDir || !prepared.oauthAccountId ||
      (context.accountId && context.accountId !== prepared.oauthAccountId)) return null;
  return readCodexAppServerRateLimits({
    codexHomeDir: prepared.codexHomeDir,
    expectedAccountId: prepared.oauthAccountId || '',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    existingBrokerOnly: process.platform === 'linux' && Boolean(process.env.RAGENT_RUNNER_LIFECYCLE_SOCKET),
  });
}

async function queryOfficial({
  provider,
  authProfile,
  secretStore,
  secret,
  context,
  fetchImpl,
  spawnImpl,
  resolveCommand,
  resolveProxyEnvironment = resolveRunnerProxyEnvironment,
  configDir = '',
  onCredentialReconciled = null,
  readCodexRateLimitsImpl = null,
}) {
  if (provider.agentType === 'agy') {
    const quotaHome = await createAgyQuotaHome(secret);
    if (!quotaHome) {
      return errorSnapshot({
        ...context,
        status: 'not_configured',
        code: 'access_token_missing',
        message: 'AgY credential is unavailable',
      });
    }
    try {
      const result = await runAgyQuotaCommand({
        spawnImpl,
        resolveCommand,
        resolveProxyEnvironment,
        agyHomeDir: quotaHome.homeDir,
      });
      if (configDir && authProfile && secretStore && provider?.id) {
        const originalTokenFile = secret?.tokens?.tokenFile || '';
        const currentTokenFile = await readFile(join(quotaHome.homeDir, AGY_AUTH_RELATIVE_PATH), 'utf8').catch(() => '');
        const sourceFingerprint = originalTokenFile ? agyTokenFingerprint(originalTokenFile) : '';
        if (sourceFingerprint && trim(currentTokenFile) && agyTokenFingerprint(currentTokenFile) !== sourceFingerprint) {
          await writeFile(
            join(quotaHome.homeDir, '.ragent-oauth-state.json'),
            JSON.stringify({ sourceFingerprint, agyAuthRevision: authProfile.revision, storageRef: authProfile.storageRef }),
            { mode: 0o600 },
          ).catch(() => {});
          const reconciled = await reconcileAgyRunCredential({
            run: {
              id: `quota-${provider.id}`,
              tool: 'agy',
              runtimeFamily: 'agy-json',
              providerProfile: provider.id,
              agyProviderProfileId: provider.id,
            },
            configDir,
            providerHomesRoot: tmpdir(),
            runHomeDir: quotaHome.homeDir,
            registry: createNativeProviderRegistry({ configDir }),
            secretStore,
            credentialLedger: createCredentialMutationLedger({ configDir }),
          }).catch(() => null);
          if (reconciled?.status !== 'synced') return errorSnapshot({ ...context, code: 'credential_conflict', status: 'error' });
          if (typeof onCredentialReconciled === 'function') onCredentialReconciled(reconciled);
        }
      }
      return result.ok ? parseAgyUsage(result.body, context) : requestFailure(context, result);
    } finally {
      await quotaHome.cleanup();
    }
  }
  if (provider.agentType === 'codex') {
    try {
      const body = await readCodexRateLimitsViaAppServer({ provider, secret, context, configDir, readCodexRateLimitsImpl });
      if (body) return parseCodexUsage(body, context);
      return errorSnapshot({ ...context, code: 'account_unverified', status: 'not_configured' });
    } catch (error) {
      const brokerFailure = {
        BROKER_NOT_RUNNING: 'broker_not_running',
        CODEX_BROKER_IDENTITY_UNVERIFIED: 'broker_identity_unverified',
        CODEX_BROKER_BINDING_MISMATCH: 'broker_binding_mismatch',
        CODEX_BROKER_PROXY_WAIT: 'broker_proxy_wait',
      };
      const code = Object.hasOwn(brokerFailure, error?.code) ? brokerFailure[error.code]
        : error?.code === -32601 ? 'unsupported_method' : 'rpc_error';
      return errorSnapshot({ ...context, code,
        status: error?.code === -32601 ? 'unsupported' : 'error' });
    }
  }
  return errorSnapshot({ ...context, status: 'unsupported',
    code: provider.agentType === 'claude' ? 'claude_usage_only' : 'official_adapter_unsupported' });
}

async function queryApi({ provider, secret, mode, adapter, context, fetchImpl }) {
  const apiKey = trim(secret?.apiKey);
  if (!apiKey) return errorSnapshot({ ...context, status: 'not_configured', code: 'api_key_missing', message: 'provider API key is unavailable' });
  let url = trim(provider.baseUrl);
  let headers = authHeaders(adapter, apiKey);
  if (mode === 'coding_plan') {
    if (adapter === 'kimi') url = 'https://api.kimi.com/coding/v1/usages';
    else if (adapter === 'zhipu') url = trim(provider.baseUrl).toLowerCase().includes('bigmodel.cn')
      ? 'https://open.bigmodel.cn/api/monitor/usage/quota/limit'
      : 'https://api.z.ai/api/monitor/usage/quota/limit';
    else if (adapter === 'minimax') url = trim(provider.baseUrl).toLowerCase().includes('api.minimax.io')
      ? 'https://api.minimax.io/v1/api/openplatform/coding_plan/remains'
      : 'https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains';
    else if (adapter === 'zenmux') url = trim(provider.baseUrl);
    else return errorSnapshot({ ...context, status: 'unsupported', code: 'coding_plan_adapter_unsupported', message: 'coding plan adapter is unavailable for this provider' });
  } else if (mode === 'payg_balance') {
    if (adapter === 'deepseek') url = 'https://api.deepseek.com/user/balance';
    else if (adapter === 'stepfun') url = 'https://api.stepfun.com/v1/accounts';
    else if (adapter === 'siliconflow') {
      url = trim(provider.baseUrl).toLowerCase().includes('siliconflow.com')
        ? 'https://api.siliconflow.com/v1/user/info'
        : 'https://api.siliconflow.cn/v1/user/info';
    } else if (adapter === 'openrouter') url = 'https://openrouter.ai/api/v1/credits';
    else if (adapter === 'novita') url = 'https://api.novita.ai/v3/user/balance';
    else return errorSnapshot({ ...context, status: 'unsupported', code: 'payg_adapter_unsupported', message: 'pay-as-you-go balance adapter is unavailable for this provider' });
  } else {
    return errorSnapshot({ ...context, status: 'unsupported', code: 'quota_mode_unsupported', message: 'quota mode is not supported for API-key providers' });
  }
  const result = await requestJson(url, { fetchImpl, headers });
  if (!result.ok) return requestFailure(context, result);
  if (mode === 'coding_plan') {
    const parser = { kimi: parseKimiUsage, zhipu: parseZhipuUsage, minimax: parseMinimaxUsage, zenmux: parseZenmuxUsage }[adapter];
    return parser ? parser(result.body, context) : errorSnapshot({ ...context, status: 'unsupported', code: 'coding_plan_adapter_unsupported', message: 'coding plan adapter is unavailable for this provider' });
  }
  return parseBalance(result.body, context, { adapter });
}

export async function queryProviderQuota({
  provider,
  authProfile,
  secretStore,
  fetchImpl = globalThis.fetch,
  spawnImpl,
  resolveCommand,
  resolveProxyEnvironment = resolveRunnerProxyEnvironment,
  configDir = '',
  onCredentialReconciled = null,
  readCodexRateLimitsImpl = null,
  verifyAgyBinding = null,
  now = () => new Date().toISOString(),
} = {}) {
  const checkedAt = now();
  const policy = normalizePolicy(provider);
  const claudeOAuthRemoved = provider?.agentType === 'claude' && authProfile?.authType === 'oauth';
  const context = {
    providerId: provider?.id,
    mode: claudeOAuthRemoved || ['oauth', 'oauth-token'].includes(authProfile?.authType)
      ? 'official_subscription'
      : policy?.mode || null,
    adapter: claudeOAuthRemoved || ['oauth', 'oauth-token'].includes(authProfile?.authType)
      ? provider?.agentType || null
      : policy?.adapter || null,
    accountId: trim(authProfile?.accountMetadata?.accountId),
    checkedAt,
  };
  if (claudeOAuthRemoved) {
    return errorSnapshot({
      ...context,
      status: 'not_configured',
      code: 'claude_oauth_removed',
      message: 'Claude normal OAuth was removed; migrate this provider to claude setup-token.',
    });
  }
  if (!provider || !authProfile) {
    return errorSnapshot({ ...context, status: 'not_configured', code: 'provider_not_configured', message: 'provider or auth profile is unavailable' });
  }
  if (!PROVIDER_QUOTA_ADAPTERS.has(context.adapter)) {
    return errorSnapshot({ ...context, status: 'unsupported', code: 'quota_adapter_unsupported', message: 'no fixed quota adapter is available for this provider' });
  }
  let accountLock = null;
  if (provider.agentType === 'agy' && configDir) {
    accountLock = await acquireAgyAccountLock({ configDir, providerId: provider.id, runId: `quota-${randomUUID()}` });
    if (!accountLock.ok) return errorSnapshot({ ...context, status: 'error', code: accountLock.reason === 'agy-account-busy' ? 'account_busy' : 'account_lock_failed' });
  }
  try {
    // A queued refresh can outlive the login that scheduled it. Recheck
    // after acquiring the account lock, before copying tokens into a HOME.
    if (accountLock && verifyAgyBinding && !await verifyAgyBinding()) {
      return errorSnapshot({ ...context, status: 'error', code: 'credential_conflict' });
    }
    const secret = await secretStore?.resolveSecret(authProfile.storageRef);
    if (!secret?.ok) {
      return errorSnapshot({ ...context, status: 'not_configured', code: 'credential_unavailable', message: 'provider credential is unavailable' });
    }
    if (provider.agentType === 'agy' && authProfile.authType !== 'oauth') {
      return errorSnapshot({ ...context, status: 'unsupported', code: 'agy_auth_unsupported' });
    }
    if (provider.agentType === 'agy') {
      return await queryOfficial({ provider, authProfile, secretStore, secret, context, fetchImpl, spawnImpl, resolveCommand, resolveProxyEnvironment, configDir, onCredentialReconciled, readCodexRateLimitsImpl });
    }
    if (['oauth', 'oauth-token'].includes(authProfile.authType)) {
      return await queryOfficial({ provider, authProfile, secretStore, secret, context, fetchImpl, spawnImpl, resolveCommand, resolveProxyEnvironment, configDir, onCredentialReconciled, readCodexRateLimitsImpl });
    }
    if (authProfile.authType === 'api-key') {
      if (!policy?.mode) {
        return errorSnapshot({ ...context, status: 'not_configured', code: 'quota_policy_missing', message: 'API provider quota policy is not configured' });
      }
      return queryApi({ provider, secret, mode: policy.mode, adapter: policy.adapter, context, fetchImpl });
    }
    return errorSnapshot({ ...context, status: 'unsupported', code: 'auth_type_unsupported', message: 'provider auth type has no quota adapter' });
  } finally {
    await accountLock?.release();
  }
}

export function createProviderQuotaStore({
  configDir,
  readFileImpl = readFile,
  writeFileImpl = writeFile,
  mkdirImpl = mkdir,
  renameImpl = rename,
} = {}) {
  const storeDir = join(configDir, 'native-provider-runtime');
  const storeFile = join(storeDir, QUOTA_STORE_FILE);
  const registry = createNativeProviderRegistry({ configDir });
  const secrets = createSecretStore({ configDir });

  async function binding(id, expectedProvider, expectedAuth, expectedReconciliation) {
    const provider = await registry.getProviderProfile(id);
    if (!provider || provider.enabled === false || (expectedProvider && provider.revision !== expectedProvider.revision)) return null;
    const auth = await registry.getAuthProfile(provider.authProfileId);
    if (!auth || (expectedAuth && auth.revision !== expectedAuth.revision)) return null;
    const secret = await secrets.describeSecret(auth.storageRef);
    if (!secret?.ok || !secret.fingerprint || secret.authType !== auth.authType) return null;
    if (expectedReconciliation) {
      if (auth.id !== expectedReconciliation.authProfileId
        || auth.accountMetadata?.credentialInstanceId !== expectedReconciliation.credentialInstanceId
        || auth.accountMetadata?.credentialVersion !== expectedReconciliation.credentialVersion) return null;
      const resolved = await secrets.resolveSecret(auth.storageRef);
      if (!resolved?.ok || agyTokenFingerprint(resolved.tokens?.tokenFile) !== expectedReconciliation.fingerprint) return null;
    }
    let subject = secret.fingerprint;
    if (provider.agentType === 'codex' && auth.authType === 'oauth') {
      const { nativeOAuthAccountId } = await import('./run-provider-prepare.mjs');
      subject = nativeOAuthAccountId((await secrets.resolveSecret(auth.storageRef))?.tokens);
      if (!subject || (auth.accountMetadata?.accountId && subject !== auth.accountMetadata.accountId)) return null;
    }
    return createHash('sha256').update(JSON.stringify([id, provider.revision, auth.revision, auth.createdAt, subject])).digest('hex');
  }

  async function readStore() {
    try {
      const parsed = JSON.parse(await readFileImpl(storeFile, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
      if (error?.code === 'ENOENT') return {};
      throw error;
    }
  }

  async function writeStore(payload) {
    await mkdirImpl(storeDir, { recursive: true, mode: 0o700 });
    const temp = `${storeFile}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFileImpl(temp, JSON.stringify(payload, null, 2) + '\n', { mode: 0o600 });
      await renameImpl(temp, storeFile);
    } finally {
      await rm(temp, { force: true }).catch(() => {});
    }
  }

  async function get(providerId, expected = null) {
    const id = trim(providerId);
    const entry = id && (await readStore())[id];
    if (!entry?.binding || (expected && entry.binding !== expected) || entry.binding !== await binding(id)) return null;
    const snapshot = entry.snapshot;
    if (snapshot?.status === 'ok' && snapshot.windows?.some(w => Date.parse(w.resetsAt) <= Date.now())) {
      return { ...snapshot, status: 'stale' };
    }
    return snapshot || null;
  }

  async function put(providerId, snapshot, expected, { partial = false } = {}) {
    if (!expected || !snapshot) return false;
    await mkdirImpl(storeDir, { recursive: true, mode: 0o700 });
    const lock = await acquireNativeOAuthLock(`${storeFile}.lock`, { waitMs: 5000, pollMs: 20 });
    try {
      const store = await readStore();
      if (await binding(providerId) !== expected) return false;
      const previous = store[providerId];
      if (previous?.binding === expected && Date.parse(previous.snapshot?.checkedAt) > Date.parse(snapshot.checkedAt)) return false;
      if (partial && previous?.binding === expected) {
        const prior = previous.snapshot;
        const windows = new Map((prior?.windows || []).map(w => [w.id, w]));
        for (const window of snapshot.windows) windows.set(window.id, window);
        snapshot = {
          ...(prior?.planName ? { planName: prior.planName } : {}),
          ...(prior?.extraUsage ? { extraUsage: prior.extraUsage } : {}),
          ...snapshot, windows: [...windows.values()],
        };
      }
      await writeStore({ ...store, [providerId]: { binding: expected, snapshot } });
      return true;
    } finally {
      await lock.release();
    }
  }
  return { get, put, binding };
}

function hasUsableQuotaData(snapshot) {
  return Array.isArray(snapshot?.windows) && snapshot.windows.length > 0 || !!snapshot?.balance || !!snapshot?.extraUsage;
}

export async function refreshProviderQuota({ quotaStore, ...options } = {}) {
  const providerId = trim(options.provider?.id);
  const binding = await quotaStore?.binding(providerId, options.provider, options.authProfile);
  if (quotaStore && (!binding || (options.expectedBinding && options.expectedBinding !== binding))) return null;
  let credentialReconciled = null;
  const current = await queryProviderQuota({
    ...options,
    verifyAgyBinding: quotaStore && (async () =>
      await quotaStore.binding(providerId, options.provider, options.authProfile) === binding),
    onCredentialReconciled: (info) => {
      credentialReconciled = info;
      if (typeof options.onCredentialReconciled === 'function') options.onCredentialReconciled(info);
    },
  }).catch(() => errorSnapshot({
    providerId, adapter: options.provider?.agentType, checkedAt: new Date().toISOString(),
    mode: options.authProfile?.authType === 'api-key' ? options.provider?.quotaPolicy?.mode : 'official_subscription',
    code: 'quota_error',
  }));
  // An opportunistic login refresh must not replace a useful snapshot or
  // start an error cooldown just because a Run acquired the account first.
  if (options.prewarm && ['account_busy', 'account_lock_failed'].includes(current.error?.code)) return null;
  if (current.error) current.error = { code: current.error.code };
  if (current.error?.code === 'credential_conflict') return current;
  const previous = await quotaStore?.get(providerId, binding);
  let snapshot = current;
  if (previous && current.status === 'error' && !['auth_failed', 'credential_conflict', 'broker_identity_unverified', 'broker_binding_mismatch'].includes(current.error?.code) && hasUsableQuotaData(previous)) {
    snapshot = {
      ...current,
      status: 'stale',
      fetchedAt: previous.fetchedAt || null,
      windows: previous.windows || [],
      ...(previous.balance ? { balance: previous.balance } : {}),
      ...(previous.balances ? { balances: previous.balances } : {}),
      ...(previous.extraUsage ? { extraUsage: previous.extraUsage } : {}),
      ...(previous.planName ? { planName: previous.planName } : {}),
    };
  }
  snapshot.source = current.mode !== 'official_subscription' ? 'api'
    : current.adapter === 'codex' ? 'codex-app-server' : current.adapter === 'agy' ? 'agy-cli' : 'claude-code';
  const effectiveBinding = credentialReconciled && quotaStore
    ? await quotaStore.binding(providerId, options.provider, undefined, credentialReconciled)
    : binding;
  if (quotaStore && (!effectiveBinding || !(await quotaStore.put(providerId, snapshot, effectiveBinding)))) {
    return effectiveBinding ? quotaStore.get(providerId, effectiveBinding) : null;
  }
  return snapshot;
}
