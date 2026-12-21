import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CONFIG_DIR } from '../lib/config.mjs';
import { error } from './responsibility-store.mjs';

const locks = new Map();

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizePrincipal(principalId) {
  return trimText(principalId) || 'owner';
}

function normalizeDeviceScope(deviceId) {
  return trimText(deviceId) || 'local';
}

function getMemoryFilePath(principalId, deviceId, configDir = CONFIG_DIR) {
  const principal = normalizePrincipal(principalId);
  const scope = normalizeDeviceScope(deviceId);
  const hash = createHash('sha256').update(`${principal}:${scope}`).digest('hex').slice(0, 16);
  return join(configDir, 'assistant-memory', `${hash}.json`);
}

function defaultStore(principalId, deviceId) {
  return {
    schemaVersion: 1,
    principalId: normalizePrincipal(principalId),
    deviceScope: normalizeDeviceScope(deviceId),
    preferences: {},
    historySummaries: {},
    providerBindings: {},
    updatedAt: null,
  };
}

async function withFileLock(filePath, fn) {
  const prior = locks.get(filePath) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  locks.set(filePath, prior.then(() => current));
  await prior;
  try {
    return await fn();
  } finally {
    release();
    if (locks.get(filePath) === current) {
      locks.delete(filePath);
    }
  }
}

async function readStore(filePath, principalId, deviceId) {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        ...defaultStore(principalId, deviceId),
        ...parsed,
        preferences: parsed.preferences && typeof parsed.preferences === 'object' ? parsed.preferences : {},
        historySummaries: parsed.historySummaries && typeof parsed.historySummaries === 'object' ? parsed.historySummaries : {},
        providerBindings: parsed.providerBindings && typeof parsed.providerBindings === 'object' ? parsed.providerBindings : {},
      };
    }
  } catch {}
  return defaultStore(principalId, deviceId);
}

async function writeStore(filePath, store) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
}

export function computeProviderBindingKey({
  principalId,
  deviceId = 'local',
  tool = '',
  providerProfile = '',
} = {}) {
  return createHash('sha256')
    .update(JSON.stringify([
      normalizePrincipal(principalId),
      normalizeDeviceScope(deviceId),
      trimText(tool),
      trimText(providerProfile),
    ]))
    .digest('hex');
}

export async function getAssistantMemory({
  principalId,
  deviceId = 'local',
  configDir = CONFIG_DIR,
} = {}) {
  const filePath = getMemoryFilePath(principalId, deviceId, configDir);
  return await withFileLock(filePath, async () => {
    const store = await readStore(filePath, principalId, deviceId);
    return {
      schemaVersion: 1,
      deviceScope: store.deviceScope,
      preferences: { ...store.preferences },
      historySummaries: { ...store.historySummaries },
      updatedAt: store.updatedAt || null,
    };
  });
}

export async function setAssistantPreference({
  principalId,
  deviceId = 'local',
  key,
  value,
  optIn = true,
  configDir = CONFIG_DIR,
} = {}) {
  if (optIn !== true) {
    throw error('Explicit optIn=true is required to store assistant preference memory', 400, 'ASSISTANT_MEMORY_OPT_IN_REQUIRED');
  }
  const cleanKey = trimText(key);
  if (!cleanKey || cleanKey.length > 64) {
    throw error('Preference key must be 1..64 characters', 400, 'ASSISTANT_MEMORY_KEY_INVALID');
  }
  const filePath = getMemoryFilePath(principalId, deviceId, configDir);
  return await withFileLock(filePath, async () => {
    const store = await readStore(filePath, principalId, deviceId);
    const now = new Date().toISOString();
    store.preferences[cleanKey] = {
      value: value === undefined ? '' : value,
      updatedAt: now,
      optIn: true,
    };
    store.updatedAt = now;
    await writeStore(filePath, store);
    return {
      schemaVersion: 1,
      deviceScope: store.deviceScope,
      key: cleanKey,
      preference: store.preferences[cleanKey],
      preferences: { ...store.preferences },
      updatedAt: store.updatedAt,
    };
  });
}

export async function recordHistorySummary({
  principalId,
  deviceId = 'local',
  sourceKey,
  summary,
  configDir = CONFIG_DIR,
} = {}) {
  const cleanSourceKey = trimText(sourceKey);
  if (!cleanSourceKey || cleanSourceKey.length > 160) {
    throw error('History summary sourceKey must be 1..160 characters', 400, 'ASSISTANT_MEMORY_SOURCE_KEY_INVALID');
  }
  const cleanSummary = trimText(summary);
  if (!cleanSummary) {
    throw error('History summary text is required', 400, 'ASSISTANT_MEMORY_SUMMARY_EMPTY');
  }
  const filePath = getMemoryFilePath(principalId, deviceId, configDir);
  return await withFileLock(filePath, async () => {
    const store = await readStore(filePath, principalId, deviceId);
    const now = new Date().toISOString();
    store.historySummaries[cleanSourceKey] = {
      summary: cleanSummary,
      updatedAt: now,
    };
    store.updatedAt = now;
    await writeStore(filePath, store);
    return {
      schemaVersion: 1,
      deviceScope: store.deviceScope,
      sourceKey: cleanSourceKey,
      entry: store.historySummaries[cleanSourceKey],
      historySummaries: { ...store.historySummaries },
      updatedAt: store.updatedAt,
    };
  });
}

export async function clearAssistantMemory({
  principalId,
  deviceId = 'local',
  key = '',
  clearSummaries = true,
  configDir = CONFIG_DIR,
} = {}) {
  const cleanKey = trimText(key);
  const filePath = getMemoryFilePath(principalId, deviceId, configDir);
  return await withFileLock(filePath, async () => {
    const store = await readStore(filePath, principalId, deviceId);
    const now = new Date().toISOString();
    if (cleanKey) {
      delete store.preferences[cleanKey];
    } else {
      store.preferences = {};
      if (clearSummaries === true) {
        store.historySummaries = {};
      }
    }
    store.updatedAt = now;
    await writeStore(filePath, store);
    return {
      schemaVersion: 1,
      deviceScope: store.deviceScope,
      clearedKey: cleanKey || null,
      clearedSummaries: !cleanKey && clearSummaries === true,
      preferences: { ...store.preferences },
      historySummaries: { ...store.historySummaries },
      updatedAt: store.updatedAt,
    };
  });
}

export async function recordProviderBinding({
  principalId,
  deviceId = 'local',
  sessionId,
  bindingKey,
  tool = '',
  providerProfile = '',
  configDir = CONFIG_DIR,
} = {}) {
  const cleanSessionId = trimText(sessionId);
  const cleanBindingKey = trimText(bindingKey);
  if (!cleanSessionId || !cleanBindingKey) {
    throw error('sessionId and bindingKey are required', 400, 'ASSISTANT_PROVIDER_BINDING_INVALID');
  }
  const filePath = getMemoryFilePath(principalId, deviceId, configDir);
  return await withFileLock(filePath, async () => {
    const store = await readStore(filePath, principalId, deviceId);
    const now = new Date().toISOString();
    const prev = store.providerBindings[cleanSessionId] || null;
    const previousBindingKey = prev?.bindingKey || null;
    const changed = Boolean(prev && prev.bindingKey !== cleanBindingKey);
    const contextEpoch = prev
      ? (changed ? Number(prev.contextEpoch || 1) + 1 : Number(prev.contextEpoch || 1))
      : 1;
    const lastResetAt = changed ? now : (prev?.lastResetAt || null);

    store.providerBindings[cleanSessionId] = {
      bindingKey: cleanBindingKey,
      tool: trimText(tool),
      providerProfile: trimText(providerProfile),
      contextEpoch,
      updatedAt: now,
      lastResetAt,
    };
    store.updatedAt = now;
    await writeStore(filePath, store);
    return {
      changed,
      previousBindingKey,
      bindingKey: cleanBindingKey,
      contextEpoch,
      lastResetAt,
    };
  });
}
