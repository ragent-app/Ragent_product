// Instance-level persistent MCP/plugin tool approval rules ("Always allow").
//
// Ragent is the single source of truth for cross-session "always allow" MCP
// tool rules across Codex, Claude Code, and AgY ACP. Upstream Codex requests
// receive only `_meta.persist = "session"` so revoking a rule here takes effect
// immediately on all harnesses without leaving stale entries in Codex's
// `config.toml`.

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { MCP_APPROVAL_RULES_FILE } from './config.mjs';
import { isReservedRagentMcpName } from './agy-mcp-manager.mjs';

const SCHEMA_VERSION = 1;
const MAX_RULES = 200;

let pendingWrite = Promise.resolve();

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeEntry(value, maxLen = 256) {
  const normalized = trimString(value);
  if (!normalized || normalized.length > maxLen || /[\0\r\n]/.test(normalized)) return '';
  return normalized;
}

export function buildMcpToolApprovalKey({
  serverName = '',
  connectorId = '',
  toolName = '',
} = {}) {
  const safeServer = normalizeEntry(serverName);
  if (!safeServer || isReservedRagentMcpName(safeServer)) return '';
  const safeTool = normalizeEntry(toolName);
  const safeConnector = normalizeEntry(connectorId);
  // `codex_apps` aggregates many unrelated connectors (Drive, Gmail, Calendar...).
  // Never allow a blanket server-level key for `codex_apps`.
  if (safeServer === 'codex_apps') {
    if (!safeTool) return '';
    return safeConnector ? `${safeServer}::${safeConnector}::${safeTool}` : `${safeServer}::${safeTool}`;
  }
  if (safeTool) {
    return safeConnector ? `${safeServer}::${safeConnector}::${safeTool}` : `${safeServer}::${safeTool}`;
  }
  return safeServer;
}

export function normalizeMcpApprovalRule(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const serverName = normalizeEntry(raw.serverName);
  if (!serverName || isReservedRagentMcpName(serverName)) return null;
  const connectorId = normalizeEntry(raw.connectorId);
  const connectorName = normalizeEntry(raw.connectorName, 160);
  const toolName = normalizeEntry(raw.toolName);
  const toolTitle = normalizeEntry(raw.toolTitle, 160);
  const provider = normalizeEntry(raw.provider, 40).toLowerCase();
  const approvalKey = buildMcpToolApprovalKey({ serverName, connectorId, toolName });
  if (!approvalKey) return null;
  const displayLabel = normalizeEntry(raw.displayLabel, 240)
    || (connectorName && (toolTitle || toolName)
      ? `${connectorName} · ${toolTitle || toolName}`
      : (toolName ? `${serverName} / ${toolName}` : serverName));
  const now = new Date().toISOString();
  return {
    id: normalizeEntry(raw.id, 80) || `mcpr_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    approvalKey,
    provider,
    serverName,
    ...(connectorId ? { connectorId } : {}),
    ...(connectorName ? { connectorName } : {}),
    ...(toolName ? { toolName } : {}),
    ...(toolTitle ? { toolTitle } : {}),
    displayLabel,
    createdAt: normalizeEntry(raw.createdAt, 64) || now,
    updatedAt: normalizeEntry(raw.updatedAt, 64) || now,
  };
}

function normalizeRulesDocument(raw = {}) {
  const list = Array.isArray(raw?.rules) ? raw.rules : [];
  const byKey = new Map();
  for (const item of list) {
    const normalized = normalizeMcpApprovalRule(item);
    if (!normalized) continue;
    byKey.set(normalized.approvalKey, normalized);
    if (byKey.size >= MAX_RULES) break;
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    rules: [...byKey.values()],
  };
}

export async function loadMcpApprovalRules(filePath) {
  const targetPath = filePath || MCP_APPROVAL_RULES_FILE;
  try {
    const parsed = JSON.parse(await readFile(targetPath, 'utf8'));
    return normalizeRulesDocument(parsed).rules;
  } catch {
    return [];
  }
}

async function writeRulesAtomically(rules, filePath) {
  const targetPath = filePath || MCP_APPROVAL_RULES_FILE;
  const doc = normalizeRulesDocument({ schemaVersion: SCHEMA_VERSION, rules });
  await mkdir(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  await writeFile(tempPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  await rename(tempPath, targetPath);
  return doc.rules;
}

export async function addMcpApprovalRule(input = {}, filePath) {
  const candidate = normalizeMcpApprovalRule(input);
  if (!candidate) return null;
  let savedRule = candidate;
  let nextRules = [];
  pendingWrite = pendingWrite.catch(() => {}).then(async () => {
    const current = await loadMcpApprovalRules(filePath);
    const existingIndex = current.findIndex((entry) => entry.approvalKey === candidate.approvalKey);
    const now = new Date().toISOString();
    if (existingIndex >= 0) {
      savedRule = {
        ...current[existingIndex],
        ...candidate,
        id: current[existingIndex].id,
        createdAt: current[existingIndex].createdAt,
        updatedAt: now,
      };
      const updated = [...current];
      updated[existingIndex] = savedRule;
      nextRules = await writeRulesAtomically(updated, filePath);
    } else {
      const appended = [...current, { ...candidate, createdAt: now, updatedAt: now }].slice(-MAX_RULES);
      nextRules = await writeRulesAtomically(appended, filePath);
      savedRule = nextRules.find((entry) => entry.approvalKey === candidate.approvalKey) || candidate;
    }
  });
  await pendingWrite;
  return { rule: savedRule, rules: nextRules };
}

export async function removeMcpApprovalRule(idOrKey, filePath) {
  const needle = normalizeEntry(idOrKey, 300);
  if (!needle) return { removed: false, rules: await loadMcpApprovalRules(filePath) };
  let removed = false;
  let nextRules = [];
  pendingWrite = pendingWrite.catch(() => {}).then(async () => {
    const current = await loadMcpApprovalRules(filePath);
    const filtered = current.filter((entry) => entry.id !== needle && entry.approvalKey !== needle);
    removed = filtered.length !== current.length;
    nextRules = removed ? await writeRulesAtomically(filtered, filePath) : current;
  });
  await pendingWrite;
  return { removed, rules: nextRules };
}

export function matchesMcpApprovalRuleKey(storedKeys, target = {}) {
  const keys = storedKeys instanceof Set
    ? storedKeys
    : new Set(
      (Array.isArray(storedKeys) ? storedKeys : [])
        .map((entry) => (typeof entry === 'string' ? entry : entry?.approvalKey))
        .filter(Boolean),
    );
  if (keys.size === 0) return false;
  const serverName = normalizeEntry(target.serverName);
  if (!serverName || isReservedRagentMcpName(serverName)) return false;
  const connectorId = normalizeEntry(target.connectorId);
  const toolName = normalizeEntry(target.toolName);
  const exactKey = buildMcpToolApprovalKey({ serverName, connectorId, toolName });
  if (exactKey && keys.has(exactKey)) return true;
  if (toolName) {
    const serverToolKey = buildMcpToolApprovalKey({ serverName, toolName });
    if (serverToolKey && keys.has(serverToolKey)) return true;
  }
  // Legacy bare serverName entries remain valid for non-codex_apps servers only.
  if (serverName !== 'codex_apps' && keys.has(serverName)) return true;
  return false;
}
