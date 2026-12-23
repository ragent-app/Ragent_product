import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export const CATALOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 1024 * 1024;
const ID = /^[a-f0-9]{64}$/;

// Only persist picker metadata. CLI responses may also contain account data.
function cleanModels(models, kind) {
  if (!Array.isArray(models) || !models.length || models.length > 5000) return null;
  const output = [];
  const seen = new Set();
  for (const model of models) {
    const id = typeof model?.id === 'string' ? model.id.trim() : '';
    if (!id || id.length > 256 || /[\0\r\n]/.test(id) || seen.has(id)) return null;
    seen.add(id);
    const label = typeof model.label === 'string' ? model.label.trim() : '';
    const effortLevels = Array.isArray(model.effortLevels)
      ? model.effortLevels.filter((v) => typeof v === 'string' && /^[a-z0-9_-]{1,32}$/.test(v)).slice(0, 32) : [];
    const defaultEffort = effortLevels.includes(model.defaultEffort) ? model.defaultEffort : '';
    const inputModalities = Array.isArray(model.inputModalities)
      ? model.inputModalities.filter((v) => typeof v === 'string' && /^[a-z0-9_-]{1,32}$/.test(v)).slice(0, 32) : [];
    if (kind === 'agy' || kind === 'claude') {
      const entry = { id, label: label && label.length <= 300 && !/[\0\r\n]/.test(label) ? label : id };
      const levels = values => Array.isArray(values)
        ? values.filter(v => typeof v === 'string' && /^[a-z0-9_-]{1,32}$/i.test(v)).slice(0, 32) : [];
      if (kind === 'agy') {
        const choices = levels(model.reasoning?.levels);
        if (model.reasoning?.kind === 'none') entry.reasoning = { kind: 'none', label: 'Thinking' };
        if (choices.length) entry.reasoning = { kind: 'enum', label: 'Thinking', levels: choices,
          default: choices.includes(model.reasoning.default) ? model.reasoning.default : choices[0] };
      } else {
        if (typeof model.resolvedModel === 'string' && /^[^\s@\0]{1,200}$/.test(model.resolvedModel)) entry.resolvedModel = model.resolvedModel;
        for (const field of ['supportsEffort', 'supportsAdaptiveThinking', 'supportsFastMode', 'supportsAutoMode']) {
          if (typeof model[field] === 'boolean') entry[field] = model[field];
        }
        if (model.supportedEffortLevels) entry.supportedEffortLevels = levels(model.supportedEffortLevels);
        if (model.effortLevels) entry.effortLevels = effortLevels;
        if (levels([model.defaultEffort]).length) entry.defaultEffort = model.defaultEffort;
      }
      output.push(entry);
      continue;
    }
    output.push({ id, label: label && label.length <= 256 && !/[\0\r\n]/.test(label) ? label : id,
      effortLevels, defaultEffort, ...(inputModalities.length ? { inputModalities } : {}),
      ...(typeof model.supportsPersonality === 'boolean' ? { supportsPersonality: model.supportsPersonality } : {}),
      ...(model.isDefault === true ? { isDefault: true } : {}), catalogSource: 'upstream' });
  }
  return output;
}

// One bounded slot per provider. The embedded key must still match the
// exact account and revision, even if a previous file could not be erased.
export function catalogSlot(kind, providerId) {
  return createHash('sha256').update(JSON.stringify([kind, providerId])).digest('hex');
}

export async function removeProviderCatalog(configDir, kind, providerId) {
  const path = cachePath(configDir, catalogSlot(kind, providerId));
  if (path) await unlink(path).catch(() => {});
}

function cachePath(configDir, key) {
  if (typeof configDir !== 'string' || !configDir || !ID.test(key || '')) return '';
  return join(configDir, 'model-catalog-cache', `${key}.json`);
}

/** Only account-bound, previously discovered metadata is persisted. */
export async function readPersistentCatalog(configDir, key, now = Date.now(), kind = 'codex', slot = key) {
  const path = cachePath(configDir, slot);
  if (!path) return null;
  try {
    const file = await open(path, 'r');
    let content;
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > MAX_BYTES) return null;
      content = await file.readFile('utf8');
    } finally { await file.close(); }
    const parsed = JSON.parse(content);
    if (parsed?.version !== 1 || parsed.key !== key || !Number.isSafeInteger(parsed.at)
        || parsed.at > now || now - parsed.at > CATALOG_MAX_AGE_MS) return null;
    if ((parsed.kind || 'codex') !== kind) return null;
    const models = cleanModels(parsed.models, kind);
    return models ? { at: parsed.at, models } : null;
  } catch { return null; }
}

export async function writePersistentCatalog(configDir, key, entry, kind = 'codex', isCurrent = async () => true, slot = key) {
  const path = cachePath(configDir, slot);
  const models = cleanModels(entry?.models, kind);
  if (!path || !ID.test(key) || !Number.isSafeInteger(entry?.at) || !models) return false;
  const directory = join(configDir, 'model-catalog-cache');
  const temp = join(directory, `.${key}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`);
  try {
    const text = JSON.stringify({ version: 1, key, kind, at: entry.at, models });
    if (Buffer.byteLength(text) > MAX_BYTES) return false;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = await open(temp, 'wx', 0o600);
    try { await file.writeFile(text, 'utf8'); } finally { await file.close(); }
    if (!await isCurrent()) return false;
    await rename(temp, path);
    return true;
  } catch { return false; }
  finally { await unlink(temp).catch(() => {}); }
}

export { readPersistentCatalog as readPersistentCodexCatalog, writePersistentCatalog as writePersistentCodexCatalog };
