import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CONFIG_DIR } from '../lib/config.mjs';
import { error } from './responsibility-store.mjs';
import {
  cancelActiveRun,
  createSession,
  getSession,
  listSessions,
  sendMessage,
} from './session-manager.mjs';

const VALID_ACTIONS = new Set(['create', 'append', 'stop']);
const LEDGER_LIMIT = 200;
const ledgerLocks = new Map();

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function getPrincipalId(actor, authSession) {
  return trimText(actor?.assistantPrincipalId || actor?.principalId || authSession?.principalId) || 'owner';
}

function getLedgerPath(principalId, configDir = CONFIG_DIR) {
  const hash = createHash('sha256').update(trimText(principalId) || 'owner').digest('hex').slice(0, 16);
  return join(configDir, 'assistant-coordination', `${hash}.json`);
}

async function withLedgerLock(filePath, fn) {
  const prior = ledgerLocks.get(filePath) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  ledgerLocks.set(filePath, prior.then(() => current));
  await prior;
  try {
    return await fn();
  } finally {
    release();
    if (ledgerLocks.get(filePath) === current) {
      ledgerLocks.delete(filePath);
    }
  }
}

async function readLedger(filePath) {
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.entries)) {
      return parsed.entries;
    }
  } catch {}
  return [];
}

async function writeLedger(filePath, entries) {
  await mkdir(dirname(filePath), { recursive: true });
  const bounded = entries.slice(-LEDGER_LIMIT);
  await writeFile(filePath, `${JSON.stringify({ schemaVersion: 1, entries: bounded }, null, 2)}\n`, 'utf8');
}

function summarizeSession(session) {
  return {
    id: session.id,
    name: session.name || session.title || '',
    tool: session.tool || '',
    status: session.activeRunId ? 'running' : 'idle',
    activeRunId: session.activeRunId || null,
    updatedAt: session.updatedAt || null,
  };
}

export function assertCoordinatorOwner(actor, authSession = null) {
  if (!actor || actor.role !== 'owner' || authSession?.workspaceAccess) {
    throw error('Owner access without workspace restriction is required for session coordination', 403, 'ASSISTANT_COORDINATION_FORBIDDEN');
  }
}

export async function queryAssistantOverview({
  actor,
  authSession = null,
  limit = 10,
} = {}, deps = {}) {
  assertCoordinatorOwner(actor, authSession);
  const listFn = deps.listSessions || listSessions;
  const maxRows = Math.max(1, Math.min(50, Number(limit) || 10));
  const rawSessions = (await listFn()) || [];
  const visible = rawSessions
    .filter((s) => s && s.sessionKind !== 'assistant_home' && s.archived !== true)
    .slice(0, maxRows)
    .map(summarizeSession);
  return {
    schemaVersion: 1,
    sessionCount: visible.length,
    sessions: visible,
  };
}

export async function resolveTargetSession({
  targetSessionId = '',
  targetQuery = '',
  actor,
  authSession = null,
} = {}, deps = {}) {
  assertCoordinatorOwner(actor, authSession);
  const getFn = deps.getSession || getSession;
  const listFn = deps.listSessions || listSessions;
  const cleanId = trimText(targetSessionId);
  const cleanQuery = trimText(targetQuery).toLowerCase();

  if (cleanId) {
    const found = await getFn(cleanId).catch(() => null);
    if (!found || found.archived === true) {
      return { status: 'not_found', candidates: [] };
    }
    if (found.sessionKind === 'assistant_home') {
      return { status: 'forbidden', code: 'ASSISTANT_SELF_TARGET_FORBIDDEN', candidates: [] };
    }
    return { status: 'resolved', session: found };
  }

  if (cleanQuery) {
    const rows = (await listFn()) || [];
    const matches = rows.filter((s) => {
      if (!s || s.sessionKind === 'assistant_home' || s.archived === true) return false;
      const name = String(s.name || s.title || '').toLowerCase();
      const id = String(s.id || '').toLowerCase();
      return name.includes(cleanQuery) || id.includes(cleanQuery);
    });
    if (matches.length === 0) return { status: 'not_found', candidates: [] };
    if (matches.length === 1) return { status: 'resolved', session: matches[0] };
    return { status: 'ambiguous', candidates: matches.map(summarizeSession) };
  }

  return { status: 'not_found', candidates: [] };
}

export async function coordinateSessionAction({
  action,
  targetSessionId = '',
  targetQuery = '',
  message = '',
  name = '',
  folder = '',
  tool = 'codex',
  idempotencyKey = '',
  actor,
  authSession = null,
} = {}, deps = {}) {
  assertCoordinatorOwner(actor, authSession);
  const cleanAction = trimText(action).toLowerCase();
  if (!VALID_ACTIONS.has(cleanAction)) {
    throw error(`Unsupported coordination action: ${action}`, 400, 'INVALID_COORDINATION_ACTION');
  }

  const principalId = getPrincipalId(actor, authSession);
  const cleanKey = trimText(idempotencyKey);
  const configDir = deps.configDir || CONFIG_DIR;
  const ledgerPath = getLedgerPath(principalId, configDir);
  const ledgerCompositeKey = cleanKey ? `${cleanAction}:${cleanKey}` : '';

  const runAction = async () => {
    if (ledgerCompositeKey) {
      const entries = await readLedger(ledgerPath);
      const existing = entries.find((e) => e?.key === ledgerCompositeKey);
      if (existing?.result) {
        return { ...existing.result, replayed: true };
      }
    }

    let result;
    if (cleanAction === 'create') {
      const targetFolder = trimText(folder) || trimText(deps.defaultFolder) || trimText(process.env.RAGENT_WORK_ROOT_DIR);
      if (!targetFolder) {
        throw error('Workspace folder is required to create a session', 400, 'COORDINATOR_FOLDER_REQUIRED');
      }
      const createFn = deps.createSession || createSession;
      const session = await createFn(targetFolder, trimText(tool) || 'codex', trimText(name) || 'New Session');
      result = {
        status: 'created',
        sessionId: session.id,
        session: summarizeSession(session),
        replayed: false,
      };
    } else {
      const cleanMessage = trimText(message);
      if (cleanAction === 'append' && !cleanMessage) {
        throw error('Message is required for append action', 400, 'COORDINATOR_MESSAGE_REQUIRED');
      }
      const resolved = await resolveTargetSession({ targetSessionId, targetQuery, actor, authSession }, deps);
      if (resolved.status === 'forbidden') {
        throw error('Assistant cannot target its own assistant_home session', 409, 'ASSISTANT_SELF_TARGET_FORBIDDEN');
      }
      if (resolved.status === 'not_found') {
        throw error('Target session not found', 404, 'TARGET_SESSION_NOT_FOUND');
      }
      if (resolved.status === 'ambiguous') {
        return {
          status: 'clarification_required',
          candidates: resolved.candidates,
          mutated: false,
        };
      }

      if (cleanAction === 'append') {
        const sendFn = deps.sendMessage || sendMessage;
        const dispatch = await sendFn(resolved.session.id, cleanMessage, [], {
          source: 'assistant_coordinator',
          ...(cleanKey ? { requestId: cleanKey } : {}),
        });
        result = {
          status: 'appended',
          sessionId: resolved.session.id,
          runId: dispatch?.run?.id || null,
          replayed: false,
        };
      } else {
        const cancelFn = deps.cancelActiveRun || cancelActiveRun;
        const cancelRes = await cancelFn(resolved.session.id, { reconcile: true });
        result = {
          status: 'stopped',
          sessionId: resolved.session.id,
          cancelled: Boolean(cancelRes),
          replayed: false,
        };
      }
    }

    if (ledgerCompositeKey) {
      const entries = await readLedger(ledgerPath);
      entries.push({ key: ledgerCompositeKey, recordedAt: new Date().toISOString(), result });
      await writeLedger(ledgerPath, entries);
    }
    return result;
  };

  if (ledgerCompositeKey) {
    return await withLedgerLock(ledgerPath, runAction);
  }
  return await runAction();
}
