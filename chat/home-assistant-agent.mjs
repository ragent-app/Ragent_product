import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CONFIG_DIR } from '../lib/config.mjs';
import { computeProviderBindingKey, recordProviderBinding } from './home-assistant-memory.mjs';
import { buildAssistantCapabilitiesManifest, resolveHomeRuntime } from './home-assistant-runtime.mjs';
import { error } from './responsibility-store.mjs';
import { getRun } from './runs.mjs';
import {
  createSession,
  findAssistantHomeSession,
  getSession,
  getSessionTimelineBundle,
  sendMessage,
  updateSessionRuntimePreferences,
} from './session-manager.mjs';

const TERMINAL_RUN_STATES = new Set(['completed', 'finished', 'succeeded', 'success', 'failed', 'error', 'cancelled', 'canceled', 'interrupted']);
const WAITING_RUN_STATES = new Set(['waiting_approval', 'waiting_user', 'awaiting_approval', 'approval_requested']);

export const ASSISTANT_AGENT_INSTRUCTIONS = [
  'You are Ragent, the per-device personal assistant session.',
  'Work inside your personal workspace and only access files, folders, apps, browser tools, MCP servers, and commands permitted by this host.',
  'Use the actual enabled tools and capabilities of this runtime. Never claim you executed a command, searched the live web, browsed a page, or accessed a file unless a real tool call succeeded.',
  'When live web search or browser tooling is unavailable on this runtime, state that limitation clearly instead of presenting model memory as live web results.',
  'Never expose credentials, tokens, private keys, or host internal configuration.',
  'Keep answers concise, direct, and in the user message language unless requested otherwise.',
].join('\n');

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function getAssistantWorkspaceDir(principalId = 'owner') {
  const hash = createHash('sha256').update(String(principalId || 'owner')).digest('hex').slice(0, 16);
  return join(CONFIG_DIR, 'assistant-workspaces', hash);
}

async function ensureWorkspaceDir(principalId) {
  const dir = getAssistantWorkspaceDir(principalId);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function ensureHomeAssistantSession({
  principalId,
  runtime,
  existingSessionId = '',
  language = 'en',
  deviceId = 'local',
} = {}, deps = {}) {
  const pid = trimText(principalId) || 'owner';
  const getSessionFn = deps.getSession || getSession;
  const findHomeSessionFn = deps.findAssistantHomeSession || findAssistantHomeSession;
  const createSessionFn = deps.createSession || createSession;
  const updatePrefsFn = deps.updateSessionRuntimePreferences || updateSessionRuntimePreferences;
  const getRunFn = deps.getRun || getRun;
  const ensureWorkspaceFn = deps.ensureWorkspaceDir || ensureWorkspaceDir;
  const computeBindingFn = deps.computeProviderBindingKey || computeProviderBindingKey;
  const recordBindingFn = deps.recordProviderBinding || recordProviderBinding;
  const bindingKey = computeBindingFn({
    principalId: pid,
    deviceId,
    tool: runtime?.tool,
    providerProfile: runtime?.providerProfile,
  });

  let session = null;
  if (trimText(existingSessionId)) {
    const candidate = await getSessionFn(trimText(existingSessionId)).catch(() => null);
    if (
      candidate
      && candidate.sessionKind === 'assistant_home'
      && candidate.assistantPrincipalId === pid
      && candidate.archived !== true
    ) {
      session = candidate;
    }
  }
  if (!session) {
    session = await findHomeSessionFn(pid);
  }

  if (session) {
    const activeRunId = trimText(session.activeRunId);
    const activeRun = activeRunId ? await getRunFn(activeRunId).catch(() => null) : null;
    const isRunning = Boolean(activeRun && !TERMINAL_RUN_STATES.has(trimText(activeRun.state).toLowerCase()));
    if (isRunning) {
      return {
        ...session,
        runtimeSwitchDeferred: true,
        contextReset: false,
        providerBindingKey: bindingKey,
      };
    }
    const needsUpdate = (
      session.tool !== runtime.tool
      || trimText(session.providerProfile) !== trimText(runtime.providerProfile)
      || trimText(session.model) !== trimText(runtime.model)
      || trimText(session.effort) !== trimText(runtime.effort)
    );
    if (needsUpdate) {
      const updated = await updatePrefsFn(session.id, {
        tool: runtime.tool,
        providerProfile: runtime.providerProfile || '',
        model: runtime.model || '',
        effort: runtime.effort || '',
      }).catch(() => null);
      if (updated) session = updated;
    }
    const binding = await recordBindingFn({
      principalId: pid,
      deviceId,
      sessionId: session.id,
      bindingKey,
      tool: runtime.tool,
      providerProfile: runtime.providerProfile || '',
      ...(deps.configDir ? { configDir: deps.configDir } : {}),
    });
    return {
      ...session,
      providerBindingKey: binding.bindingKey,
      contextEpoch: binding.contextEpoch,
      contextReset: binding.changed === true,
      runtimeSwitchDeferred: false,
    };
  }

  const workspaceDir = await ensureWorkspaceFn(pid);
  const created = await createSessionFn(workspaceDir, runtime.tool, 'Ragent Assistant', {
    sessionKind: 'assistant_home',
    assistantPrincipalId: pid,
    userAddressable: false,
    autoRenamePending: false,
    systemPrompt: ASSISTANT_AGENT_INSTRUCTIONS,
    providerProfile: runtime.providerProfile || '',
    model: runtime.model || '',
    effort: runtime.effort || '',
    projectDetached: true,
    uiLanguage: trimText(language) || 'en',
  });
  const binding = await recordBindingFn({
    principalId: pid,
    deviceId,
    sessionId: created.id,
    bindingKey,
    tool: runtime.tool,
    providerProfile: runtime.providerProfile || '',
    ...(deps.configDir ? { configDir: deps.configDir } : {}),
  });
  return {
    ...created,
    providerBindingKey: binding.bindingKey,
    contextEpoch: binding.contextEpoch,
    contextReset: false,
    runtimeSwitchDeferred: false,
  };
}

function collectPendingApprovals(displayEvents = [], runId = '') {
  const resolved = new Set();
  for (const ev of displayEvents) {
    if (ev?.type === 'approval_response' && trimText(ev.approvalId)) {
      resolved.add(trimText(ev.approvalId));
    }
  }
  const pending = [];
  for (const ev of displayEvents) {
    if (ev?.type !== 'approval_request') continue;
    if (runId && ev.runId && ev.runId !== runId) continue;
    const approvalId = trimText(ev.approvalId);
    const status = trimText(ev.status).toLowerCase();
    if (approvalId && resolved.has(approvalId)) continue;
    if (['approved', 'denied', 'declined', 'cancelled', 'canceled'].includes(status)) continue;
    pending.push({
      approvalId: approvalId || trimText(ev.providerRequestId) || `apr_${pending.length}`,
      runId: trimText(ev.runId) || runId,
      kind: trimText(ev.kind) || 'approval',
      title: trimText(ev.title || ev.operation || 'Approval required'),
      command: trimText(ev.command || ''),
      reason: trimText(ev.reason || ''),
      status: status || 'pending',
    });
  }
  return pending;
}

function extractTurnProjection(displayEvents = [], { runId = '', requestId = '' } = {}) {
  const matching = (Array.isArray(displayEvents) ? displayEvents : []).filter((ev) => {
    if (!ev || (ev.type !== 'message' && !ev.role)) return false;
    if (runId && trimText(ev.runId) === runId) return true;
    if (requestId && trimText(ev.requestId) === requestId) return true;
    return false;
  });
  const assistantTexts = [];
  const attachments = [];
  const timeline = [];
  for (const ev of matching) {
    const role = trimText(ev.role).toLowerCase();
    if (role !== 'user' && role !== 'assistant') continue;
    const text = typeof ev.content === 'string' ? ev.content.trim() : '';
    const files = Array.isArray(ev.attachments) ? ev.attachments : [];
    if (!text && files.length === 0) continue;
    if (role === 'assistant') {
      if (text) assistantTexts.push(text);
      for (const file of files) attachments.push(file);
    }
    timeline.push({
      id: trimText(ev.id || ev.requestId) || `${role}-${timeline.length}`,
      role,
      text,
      attachments: files,
    });
  }
  return {
    responseText: assistantTexts.join('\n\n'),
    attachments,
    timeline,
  };
}

export async function runHomeAssistantAgentTurn({
  voiceSession,
  runtime,
  utterance,
  language = 'en',
  attachmentRefs = [],
  actor = null,
  authSession = null,
  requestId = `req_${randomUUID().slice(0, 12)}`,
  timeoutMs = 75_000,
  onProgress = null,
} = {}, deps = {}) {
  const resolveRuntimeFn = deps.resolveHomeRuntime || resolveHomeRuntime;
  const capabilitiesFn = deps.buildAssistantCapabilitiesManifest || buildAssistantCapabilitiesManifest;
  const sendMessageFn = deps.sendMessage || sendMessage;
  const getRunFn = deps.getRun || getRun;
  const getBundleFn = deps.getSessionTimelineBundle || getSessionTimelineBundle;
  const pollIntervalMs = Number.isFinite(deps.pollIntervalMs) ? Math.max(0, deps.pollIntervalMs) : 150;

  const resolvedRuntime = await resolveRuntimeFn(runtime, { requestId });
  const principalId = trimText(actor?.assistantPrincipalId || actor?.principalId || voiceSession?.ownerPrincipalId) || 'owner';
  const ensureSessionFn = deps.ensureHomeAssistantSession || ensureHomeAssistantSession;
  const agentSession = await ensureSessionFn({
    principalId,
    runtime: resolvedRuntime,
    existingSessionId: trimText(voiceSession?.contextSummary?.agentSessionId),
    language,
    deviceId: trimText(voiceSession?.activeDeviceId) || 'local',
  }, deps);
  const capabilities = await capabilitiesFn({
    mode: 'model',
    runtime: resolvedRuntime,
    authSession,
  });

  if (agentSession.runtimeSwitchDeferred === true) {
    return {
      agentSessionId: agentSession.id,
      runId: trimText(agentSession.activeRunId) || null,
      status: 'running',
      deferredSwitch: true,
      responseText: '',
      timeline: [],
      pendingApprovals: [],
      attachments: [],
      capabilities,
      providerBindingKey: agentSession.providerBindingKey || '',
      contextEpoch: agentSession.contextEpoch || 1,
    };
  }

  const dispatch = await sendMessageFn(agentSession.id, utterance, [], {
    requestId,
    source: 'assistant_home',
    interactionMode: 'agent',
    systemPromptAppend: ASSISTANT_AGENT_INSTRUCTIONS,
    model: resolvedRuntime.model,
    providerProfile: resolvedRuntime.providerProfile,
    effort: resolvedRuntime.effort,
    ...(Array.isArray(attachmentRefs) && attachmentRefs.length > 0 ? { attachmentRefs } : {}),
  });

  const runId = trimText(dispatch?.run?.id);
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  let latestBundle = null;
  let latestRun = dispatch?.run || null;
  let pendingApprovals = [];
  let lastProgressText = '';

  while (true) {
    latestBundle = await getBundleFn(agentSession.id).catch(() => null);
    if (runId) {
      latestRun = await getRunFn(runId).catch(() => latestRun);
    }
    const events = Array.isArray(latestBundle?.displayEvents) ? latestBundle.displayEvents : [];
    pendingApprovals = collectPendingApprovals(events, runId);
    const runState = trimText(latestRun?.state || latestRun?.status).toLowerCase();
    const runActivityState = trimText(latestBundle?.runActivity?.state).toLowerCase();
    const waiting = pendingApprovals.length > 0
      || WAITING_RUN_STATES.has(runState)
      || WAITING_RUN_STATES.has(runActivityState)
      || latestBundle?.runActivity?.actionRequired === true;
    const terminal = TERMINAL_RUN_STATES.has(runState)
      || (runId && latestRun && latestBundle?.sessionRunning === false && latestRun.finalizedAt);

    const projection = extractTurnProjection(events, { runId, requestId });
    if (typeof onProgress === 'function' && projection.responseText && projection.responseText !== lastProgressText) {
      lastProgressText = projection.responseText;
      onProgress(projection.timeline);
    }

    if (waiting) {
      const promptFallback = /^zh/i.test(language)
        ? '操作需要确认后才能继续执行。'
        : 'Confirmation is required before this action can run.';
      return {
        agentSessionId: agentSession.id,
        runId,
        status: 'waiting_approval',
        responseText: projection.responseText || promptFallback,
        timeline: projection.timeline,
        pendingApprovals,
        attachments: projection.attachments,
        capabilities,
        providerBindingKey: agentSession.providerBindingKey || '',
        contextEpoch: agentSession.contextEpoch || 1,
      };
    }

    if (terminal || !runId || pollIntervalMs === 0) {
      if ((runState === 'failed' || runState === 'error') && !projection.responseText) {
        const err = error('The assistant could not complete this request', 503, 'ASSISTANT_INFERENCE_FAILED');
        err.failureStage = 'inference';
        err.reasonCode = 'INFERENCE_FAILED';
        err.retryable = true;
        err.nextAction = 'retry_turn';
        err.requestId = requestId;
        throw err;
      }
      return {
        agentSessionId: agentSession.id,
        runId,
        status: runState || 'completed',
        responseText: projection.responseText,
        timeline: projection.timeline,
        pendingApprovals: [],
        attachments: projection.attachments,
        capabilities,
        providerBindingKey: agentSession.providerBindingKey || '',
        contextEpoch: agentSession.contextEpoch || 1,
      };
    }

    if (Date.now() >= deadline) {
      return {
        agentSessionId: agentSession.id,
        runId,
        status: runState || 'running',
        responseText: projection.responseText,
        timeline: projection.timeline,
        pendingApprovals: [],
        attachments: projection.attachments,
        capabilities,
        providerBindingKey: agentSession.providerBindingKey || '',
        contextEpoch: agentSession.contextEpoch || 1,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
}
