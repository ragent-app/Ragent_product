import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'readline';
import { join } from 'node:path';
import { CODEX_CONTROL_HOME_DIR, CONFIG_DIR } from '../lib/config.mjs';
import { getToolDefinitionAsync } from '../lib/tools.mjs';
import { buildToolProcessEnv } from '../lib/user-shell-env.mjs';
import {
  acpResponseError,
  acpSessionIdFromResponse,
  buildAcpCloseSessionInput,
  buildAcpPromptInput,
  buildAcpSessionInput,
  buildAcpStartInput,
  buildAcpUnattendedPermissionDenial,
  isAcpInitializeAccepted,
} from './adapters/acp-stdio.mjs';
import { createToolInvocation, resolveCommandSpawnSpec } from './process-runner.mjs';
import { spawnManagedProviderProcess, terminateProviderProcessTree } from '../lib/windows-managed-spawn.mjs';
import { applyManagedRuntimeEnv } from './runtime-policy.mjs';
import { isolatedHarnessEnvironment } from './claude-model-discovery.mjs';
import { buildClaudeBidiUserMessage, readClaudeBidiSessionId, serializeClaudeBidiMessage } from './claude-bidi-protocol.mjs';
import { prepareControlSideNativeProvider } from './control-side-provider.mjs';
import { runCodexControlPrompt, runIsolatedCodexProcessPrompt } from './codex-control-prompt.mjs';
import { createAssistantControlBlockStream } from './assistant-control-blocks.mjs';
import { normalizeDeliveryState } from './timeline-projection-core.mjs';
import { resolveRunnableSessionFolder } from './session-folder.mjs';
import { appendUsageLedgerRecord, buildDetachedUsageLedgerRecord } from './usage-ledger.mjs';
import { createNativeProviderRegistry } from '../lib/provider-runtime/registry.mjs';
import { createSecretStore } from '../lib/provider-runtime/secret-store.mjs';
import {
  prepareNativeRunProviderHome,
} from '../lib/provider-runtime/run-provider-prepare.mjs';
import {
  acquireNativeOAuthLock,
  nativeOAuthLockPath,
} from '../lib/provider-runtime/oauth-lock.mjs';
import { reconcileAgyRunCredential } from '../lib/provider-runtime/agy-credential-sync.mjs';

const DEFAULT_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
const DETACHED_ASSISTANT_STDERR_PREVIEW_CHARS = 4_000;
const DETACHED_ASSISTANT_OUTPUT_MAX_CHARS = 1_048_576;
const CODEX_APP_SERVER_RUNTIME_FAMILY = 'codex-app-server-json';
const CODEX_ONE_SHOT_RUNTIME_FAMILY = 'codex-json';

// Only home Q&A has a live reader. A partial block is never evidence of a
// successful answer. The provider's completed snapshot replaces its deltas,
// including when the provider revises the text in that snapshot.
function createHomeAnswer(onResponseText, onTimeline) {
  const answers = new Map();
  const users = new Map();
  const ordered = [];
  const live = typeof onResponseText === 'function' || typeof onTimeline === 'function';
  let previous = [], lastText = '', chars = 0, lastPublishedAt = 0;
  function start(key) {
    if (answers.has(key)) return answers.get(key);
    const block = { role: 'assistant', id: `answer-${answers.size}`, text: '', complete: false };
    answers.set(key, block);
    ordered.push(block);
    return block;
  }
  function notify(callback, value) {
    // A disappearing reader must not interrupt the request or the usage ledger.
    try { Promise.resolve(callback?.(value)).catch(() => {}); } catch {}
  }
  function publish(final = false) {
    if (!final && !live) return;
    const timeline = [];
    // Carry suppression across blocks, even across user messages. Never
    // expose a partial control marker while its remaining bytes are pending.
    const filter = createAssistantControlBlockStream();
    for (const block of ordered) {
      const { role, id } = block;
      if (role === 'user') {
        timeline.push({ role, id, text: block.text });
      } else if ((!final || block.complete) && block.text) {
        const text = filter.push(block.text).trim();
        if (text) timeline.push({ role, id, text });
      }
    }
    if (!final && previous.length === timeline.length && timeline.every((row, i) =>
      row.id === previous[i].id && row.role === previous[i].role && row.text === previous[i].text)) return;
    previous = timeline;
    lastPublishedAt = Date.now();
    const visible = timeline.filter(row => row.role === 'assistant').map(row => row.text).join('\n');
    if (visible !== lastText) notify(onResponseText, visible);
    lastText = visible;
    notify(onTimeline, timeline);
    return visible;
  }
  function update(key, text, complete) {
    const block = start(key);
    if (!complete && block.complete) return;
    chars += text.length - (complete ? block.text.length : 0);
    if (chars > DETACHED_ASSISTANT_OUTPUT_MAX_CHARS) throw new Error('Assistant response exceeds the output limit');
    block.text = complete ? text : block.text + text;
    block.complete = complete;
    // Long responses can contain thousands of native deltas. Coalesce
    // bursts, but always flush snapshots, accepted input and the final list.
    if (complete || chars < 2_048 || Date.now() - lastPublishedAt >= 40) publish();
  }
  return {
    start,
    user(id, text, terminal = false) {
      if (users.has(id)) return users.get(id);
      const block = { role: 'user', id, text, deliveryState: normalizeDeliveryState('accepted') };
      users.set(id, block);
      ordered.push(block);
      if (!terminal) publish();
      return block;
    },
    // Terminal native items can recover a userMessage omitted from the
    // live stream. Keep missing native entries in their existing slots.
    reconcile(nativeOrder) {
      const entries = new Set(nativeOrder);
      const next = entries.values();
      for (let i = 0; i < ordered.length; ++i) {
        if (entries.has(ordered[i])) ordered[i] = next.next().value;
      }
    },
    delta(id, text) {
      if (live && typeof text === 'string' && text) update(id, text, false);
    },
    snapshot(id, text) {
      update(id, text, true);
    },
    finalText() {
      return publish(true);
    },
  };
}

// This is still a single disposable, tool-free Claude process. Use the native
// user-message stream only; the ordinary session interrupt path is unrelated.
function openClaudeHomeInput(proc, prompt, bindSteer, homeAnswer, initialMedia) {
  const pending = new Map();
  const initial = randomUUID();
  const replayed = new Set();
  const generations = new Set();
  let echoesInput = false;
  function consume(uuid) {
    const entry = pending.get(uuid);
    if (!entry) return;
    replayed.delete(uuid);
    pending.delete(uuid);
    homeAnswer.user(entry.id, entry.text);
    entry.done(true);
  }
  function boundary() {
    // Older CLIs only replay the submitted input. Never split an existing
    // generation on such a replay. Newer CLIs identify the inputs they used.
    if (!echoesInput) for (const uuid of replayed) consume(uuid);
  }
  let sessionId = '';
  let accepting = true;
  function writeUser(text, uuid, media) {
    const content = media?.length ? [
      { type: 'text', text },
      ...media.map(({ type, data }) => ({
        type: type === 'application/pdf' ? 'document' : 'image',
        source: { type: 'base64', media_type: type, data },
      })),
    ] : undefined;
    const frame = buildClaudeBidiUserMessage({ text, content, sessionId });
    // 'next' allows the current generation to finish. 'now' can interrupt it.
    proc.stdin.write(serializeClaudeBidiMessage({
      ...frame, uuid, parent_tool_use_id: null, client_composed: true, priority: 'next',
    }));
  }
  async function steer(text, id, media) {
    if (!accepting || !proc.stdin.writable || proc.stdin.destroyed || typeof text !== 'string' || !text.trim()
        || typeof id !== 'string' || !id.trim()) return false;
    const uuid = randomUUID();
    return new Promise(done => {
      pending.set(uuid, { done, id, text });
      try { writeUser(text, uuid, media); }
      catch {
        pending.delete(uuid);
        done(false);
      }
    });
  }
  function endInput() {
    if (!accepting) return;
    accepting = false;
    if (sessionId) bindSteer(null);
    if (proc.stdin.writable && !proc.stdin.destroyed) proc.stdin.end();
  }
  function close() {
    endInput();
    for (const entry of pending.values()) entry.done(false);
    pending.clear();
  }
  proc.stdin.on('error', close);
  writeUser(prompt, initial, initialMedia);
  return {
    close, boundary,
    observe(frame) {
      if (!frame || frame.ragent_intermediate || frame.parent_tool_use_id || frame.agent_id) return;
      const sid = readClaudeBidiSessionId(frame);
      if (sessionId && sid && sid !== sessionId) return;
      if (accepting && !sessionId && sid && ((frame.type === 'system' && frame.subtype === 'init')
          || frame.type === 'stream_event')) {
        sessionId = sid;
        bindSteer(steer);
      }
      // Native reply frames name the messages this generation is answering.
      // A merged turn can answer several UUIDs, even before its first token.
      // Observe them before parsing the frame's assistant text.
      if (['stream_event', 'assistant', 'result'].includes(frame.type) && !frame.is_error) {
        const ids = Array.isArray(frame.user_message_uuids) ? frame.user_message_uuids : [frame.user_message_uuid];
        for (const uuid of ids) {
          if (uuid === initial || pending.has(uuid)) echoesInput = true;
          consume(uuid);
        }
      }
      const stream = frame.type === 'stream_event' ? frame.event : null;
      const generation = stream?.type === 'message_start' ? stream.message?.id
        : frame.type === 'assistant' ? frame.message?.id : null;
      if (generation && !generations.has(generation)) {
        if (generations.size) boundary();
        generations.add(generation);
      }
      if (frame.type === 'result') boundary();
      if (frame.type === 'user' && frame.isReplay === true && sid && sid === sessionId
          && frame.message?.role === 'user' && !frame.isSynthetic && pending.has(frame.uuid)) {
        replayed.add(frame.uuid);
      }
      // Stop accepting new input at the terminal boundary. EOF lets Claude
      // drain already written messages, including their replay acks and any
      // follow-up answers, before the process closes.
      if (frame.type === 'result') endInput();
    },
  };
}

async function resolveDetachedPromptRuntimeFamily(toolId) {
  const normalizedToolId = typeof toolId === 'string' ? toolId.trim() : '';
  let runtimeFamily = '';
  try {
    const tool = normalizedToolId ? await getToolDefinitionAsync(normalizedToolId) : null;
    runtimeFamily = typeof tool?.runtimeFamily === 'string' ? tool.runtimeFamily.trim() : '';
  } catch {}
  if (!runtimeFamily && normalizedToolId === 'codex') {
    runtimeFamily = CODEX_APP_SERVER_RUNTIME_FAMILY;
  }
  return runtimeFamily === CODEX_APP_SERVER_RUNTIME_FAMILY
    ? CODEX_ONE_SHOT_RUNTIME_FAMILY
    : '';
}

function appendDetachedPromptUsage(sessionMeta, usageEvent, usageTracking = {}, state = 'completed') {
  if (!usageTracking || !usageEvent) return false;
  try {
    const record = buildDetachedUsageLedgerRecord({
      session: sessionMeta,
      usageEvent,
      tracking: {
        ...usageTracking,
        state,
      },
    });
    if (!record) return false;
    return appendUsageLedgerRecord(record);
  } catch (error) {
    console.error(`[usage-ledger] Failed to append detached prompt usage for ${sessionMeta?.id?.slice?.(0, 8) || 'unknown'}: ${error.message}`);
    return false;
  }
}

export async function runDetachedAssistantPrompt(sessionMeta, prompt, options = {}) {
  const {
    folder,
    tool,
    model,
    effort,
    thinking,
  } = sessionMeta;

  if (!tool) {
    throw new Error('Detached assistant prompt requires an explicit tool');
  }

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS;

  const isolatedConversation = options.isolatedConversation === true;
  const noToolsAllowed = Array.isArray(options.allowedTools) && options.allowedTools.length === 0;
  if (isolatedConversation && (!['codex', 'claude'].includes(tool) || !noToolsAllowed ||
      options.dangerouslySkipPermissions !== false || !sessionMeta.providerProfile)) {
    throw new Error('Assistant isolation requires a selected read-only runtime');
  }
  const runtimeFamilyOverride = isolatedConversation
    ? (tool === 'codex' ? CODEX_APP_SERVER_RUNTIME_FAMILY : 'claude-stream-json')
    : await resolveDetachedPromptRuntimeFamily(tool);
  const controlProvider = await prepareControlSideNativeProvider({
    tool,
    runtimeFamily: runtimeFamilyOverride,
    model: options.model ?? model,
    providerProfile: options.providerProfile || sessionMeta.providerProfile || '',
    claudeModelContract: options.claudeModelContract || sessionMeta.claudeModelContract || null,
    resolveProviderBinding: options.resolveProviderBinding === true,
  });
  let providerProcess = null;
  let claudeInput = null;
  const resolvedModel = (options.model ?? model) || controlProvider?.model || '';
  try {
  const resolvedFolder = resolveRunnableSessionFolder(folder);
  if (isolatedConversation && (resolvedFolder.repaired || controlProvider?.providerId !== sessionMeta.providerProfile
      || (tool === 'claude' && !controlProvider.claudeIsolatedHome)
      || (tool === 'codex' && !(controlProvider.codexBroker && controlProvider.codexAccountId) && !controlProvider.codexIsolatedKey))) {
    throw new Error('The assistant runtime could not be isolated');
  }
  if (isolatedConversation && typeof prompt === 'function') prompt = prompt(controlProvider.conversationScope);
  const homeAnswer = isolatedConversation && options.usageTracking?.operation === 'home_assistant'
    ? createHomeAnswer(options.onResponseText, options.onTimeline) : null;
  const bindSteer = homeAnswer && typeof options.bindSteer === 'function' ? options.bindSteer : null;
  const homeMedia = homeAnswer ? options.homeMedia : undefined;
  const claudeStreamInput = tool === 'claude' && (bindSteer || homeMedia?.length);
  if (controlProvider?.codexBroker) {
    const result = await runCodexControlPrompt({
      codexHomeDir: controlProvider.codexHomeDir,
      providerProfile: controlProvider.providerId,
      expectedAccountId: controlProvider.codexAccountId,
      prompt: `${options.systemPrefix || ''}${prompt}`,
      cwd: resolvedFolder.cwd,
      isolatedConversation,
      homeAnswer,
      bindSteer,
      homeMedia,
      model: controlProvider.model || resolvedModel.split('@')[0],
      effort: options.effort ?? effort,
      developerInstructions: options.developerInstructions || '',
      timeoutMs,
    });
    if (result.usage && options.usageTracking) {
      appendDetachedPromptUsage(sessionMeta, result.usage, {
        tool, model: resolvedModel, effort: options.effort ?? effort, ...options.usageTracking,
      });
    }
    return result.text;
  }
  const invocation = await createToolInvocation(tool, prompt, {
    dangerouslySkipPermissions: !noToolsAllowed && options.dangerouslySkipPermissions !== false,
    model: resolvedModel,
    permissionMode: options.permissionMode,
    interactionMode: options.interactionMode,
    maxTurns: options.maxTurns,
    allowedTools: options.allowedTools,
    effort: options.effort ?? effort,
    thinking: options.thinking ?? thinking,
    systemPrefix: Object.prototype.hasOwnProperty.call(options, 'systemPrefix')
      ? options.systemPrefix
      : '',
    developerInstructions: options.developerInstructions,
    ...(runtimeFamilyOverride ? { runtimeFamily: runtimeFamilyOverride } : {}),
    ...(controlProvider?.claudeHomeDir ? { claudeHomeDir: controlProvider.claudeHomeDir } : {}),
    ...(controlProvider?.codexHomeDir ? { codexHomeDir: controlProvider.codexHomeDir } : {}),
  });
  if (isolatedConversation && tool === 'claude') {
    const toolsIndex = invocation.args.indexOf('--tools');
    if (toolsIndex < 0 || invocation.args[toolsIndex + 1] !== '' || invocation.permissionMode !== 'dontAsk') {
      throw new Error('Claude assistant tool isolation is unavailable');
    }
    invocation.args.push('--safe-mode', '--no-session-persistence', '--strict-mcp-config',
      '--mcp-config', '{"mcpServers":{}}', '--setting-sources', '', '--settings', '{"enabledPlugins":{}}');
    if (claudeStreamInput) invocation.args.push('--input-format', 'stream-json', '--replay-user-messages', '--disable-slash-commands');
  }
  if (resolvedFolder.repaired) {
    console.log(
      `[detached-assistant] Repaired session cwd for ${sessionMeta?.id?.slice?.(0, 8) || 'unknown'}: ${resolvedFolder.requestedCwd} -> ${resolvedFolder.cwd} (${resolvedFolder.reason})`,
    );
  }
  const env = isolatedConversation
    ? isolatedHarnessEnvironment(tool === 'claude' ? controlProvider.claudeHomeDir : controlProvider.codexHomeDir)
    : buildToolProcessEnv(invocation.envOverrides || {});
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  // 与主链路同款 managed runtime env（CLAUDE_CONFIG_DIR/HOME/ANTHROPIC_*、
  // CODEX_HOME/auth）：detached 派生调用同样需要登录态与上游形态，
  // 否则 claude 直连形态报 Not logged in（实测），codex 亦无 managed home。
  const isAgy = invocation.isAgyFamily === true;
  const agyProviderProfile = isAgy
    ? (options.providerProfile || sessionMeta.agyProviderProfileId || sessionMeta.providerProfile || '')
    : '';
  const agyRunId = isAgy
    ? `run_detached_${randomBytes(12).toString('hex')}`
    : '';
  const agyProviderHomesRoot = join(CONFIG_DIR, 'provider-runtime-homes', 'detached');
  const agyManifest = isAgy
    ? {
      tool: 'agy',
      options: {
        runtimeFamily: invocation.runtimeFamily,
        model: options.model ?? model,
        ...(agyProviderProfile ? { providerProfile: agyProviderProfile } : {}),
      },
    }
    : null;
  const agyPreparation = isAgy
    ? await prepareNativeRunProviderHome(agyRunId, agyManifest, {
      configDir: CONFIG_DIR,
      providerHomesRoot: agyProviderHomesRoot,
      externalOAuthOwnership: false,
    })
    : null;
  if (isAgy && (!agyPreparation?.ok || !agyPreparation.agyHomeDir)) {
    throw new Error(`Native AgY provider preparation failed: ${agyPreparation?.error || agyPreparation?.reason || 'unknown error'}`);
  }
  // This one-request API-key home already contains the verified provider's
  // config and auth. Never let personal/inherit mode or a default auth-file
  // import redirect it to the service user's credentials.
  const managedEnv = isolatedConversation && tool === 'codex'
    ? { CODEX_HOME: controlProvider.codexHomeDir }
    : await applyManagedRuntimeEnv(tool, env, {
    ...(controlProvider?.codexHomeDir ? { codexHomeDir: controlProvider.codexHomeDir } : {}),
    ...(isAgy ? { runtimeFamily: invocation.runtimeFamily, agyHomeDir: agyPreparation.agyHomeDir } : {}),
    ...(controlProvider?.claudeHomeDir ? {
      runtimeFamily: invocation.runtimeFamily,
      claudeHomeDir: controlProvider.claudeHomeDir,
      claudeHomeBridgeDir: controlProvider.claudeHomeBridgeDir,
    } : {}),
  });
  Object.assign(env, managedEnv);
  if (isolatedConversation && (tool === 'codex'
    ? !invocation.isCodexAppServerFamily || env.CODEX_HOME !== controlProvider.codexHomeDir
    : env.CLAUDE_CONFIG_DIR !== controlProvider.claudeHomeDir || env.HOME !== controlProvider.claudeHomeDir)) {
    throw new Error('The assistant provider home could not be isolated');
  }
  const resolvedCmd = await resolveCommandSpawnSpec(invocation.command, invocation.args, {
    cwd: resolvedFolder.cwd,
    env,
  });

  // OAuth bindings returned above already use the single broker. Static
  // Codex credentials keep a per-operation home and the existing CLI path.
  const isCodexRuntime = invocation.isCodexFamily === true;
  const codexHomeDir = isCodexRuntime
    ? (typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.trim()
      ? env.CODEX_HOME.trim()
      : CODEX_CONTROL_HOME_DIR)
    : '';
  let nativeOAuthLock = null;
  if (codexHomeDir) {
    nativeOAuthLock = await acquireNativeOAuthLock(nativeOAuthLockPath(codexHomeDir));
  }

  let proc;
  try {
    // Managed provider spawn: POSIX keeps the detached process group (so the
    // timeout can signal the whole tree), win32 gets a Job Object with
    // whole-tree termination.
    proc = await spawnManagedProviderProcess(resolvedCmd, {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    providerProcess = proc;
  } catch (error) {
    await nativeOAuthLock?.release?.().catch(() => {});
    throw error;
  }

  if (isolatedConversation && tool === 'codex') {
    try {
      const result = await runIsolatedCodexProcessPrompt(proc, {
        prompt, cwd: resolvedFolder.cwd, model: controlProvider.model || resolvedModel.split('@')[0],
        effort: options.effort ?? effort, developerInstructions: options.developerInstructions, timeoutMs, homeAnswer, bindSteer, homeMedia,
      });
      if (result.usage && options.usageTracking) {
        appendDetachedPromptUsage(sessionMeta, result.usage, {
          tool, model: resolvedModel, effort: options.effort ?? effort, ...options.usageTracking,
        });
      }
      return result.text;
    } finally {
      if (proc.exitCode === null && proc.signalCode === null) terminateProviderProcessTree(proc, 'SIGKILL');
      await nativeOAuthLock?.release?.().catch(() => {});
    }
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    let lockReleased = false;
    const releaseNativeOAuthLock = async () => {
      if (!nativeOAuthLock || lockReleased) return;
      lockReleased = true;
      try {
        await nativeOAuthLock.release();
      } catch (error) {
        console.error(`[detached-assistant] Failed to release Codex OAuth lock: ${error.message}`);
      }
    };
    const isAcpTransport = invocation.acp === true || invocation.adapter?.capabilities?.transport === 'json-rpc-stdio';
    const acpState = isAcpTransport
      ? { initialized: false, sessionId: '', promptSent: false, closeSent: false }
      : null;
    if (isAcpTransport) {
      proc.stdin.write(buildAcpStartInput());
    } else if (claudeStreamInput) {
      claudeInput = openClaudeHomeInput(proc, invocation.input, bindSteer || (() => {}), homeAnswer, homeMedia);
    } else {
      proc.stdin.end(typeof invocation.input === 'string' ? invocation.input : '');
    }

    // stderr is piped so the caller can keep the provider isolated, but it
    // must still be drained. Leaving this pipe unread lets a noisy harness
    // fill the kernel buffer and block stdout forever, which looks like a
    // hung planner/labeler even though the provider is still running.
    let stderrPreview = '';
    proc.stderr?.on('data', (chunk) => {
      const text = String(chunk || '');
      if (!text) return;
      stderrPreview = `${stderrPreview}${text}`.slice(-DETACHED_ASSISTANT_STDERR_PREVIEW_CHARS);
    });

    const terminateAfterFailure = () => {
      terminateProviderProcessTree(proc, 'SIGTERM');
      const killTimer = setTimeout(() => {
        terminateProviderProcessTree(proc, 'SIGKILL');
      }, 5000);
      killTimer.unref?.();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateAfterFailure();
      reject(new Error(`Detached assistant prompt timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    timer.unref?.();

    const rl = createInterface({ input: proc.stdout });
    const textParts = [];
    let outputChars = 0;
    let latestUsageEvent = null;
    let acpErrorMessage = '';

    rl.on('line', (line) => {
      if (settled) return;
      try {
        if (acpState) {
          let payload = null;
          try { payload = JSON.parse(String(line || '').trim()); } catch {}
          if (payload) {
            if (payload.method === 'session/request_permission') {
              const denial = buildAcpUnattendedPermissionDenial(payload, acpState.sessionId);
              if (denial?.line && proc.stdin?.writable) {
                try { proc.stdin.write(denial.line); } catch {}
              }
              return;
            }
            if (!acpState.initialized && isAcpInitializeAccepted(payload)) {
              acpState.initialized = true;
              proc.stdin.write(buildAcpSessionInput({
                cwd: resolvedFolder.cwd,
                mcpServers: [],
                allowedTools: options.allowedTools,
              }));
            } else if (acpState.initialized && !acpState.sessionId) {
              const sid = acpSessionIdFromResponse(payload);
              if (sid) {
                acpState.sessionId = sid;
                acpState.promptSent = true;
                proc.stdin.write(buildAcpPromptInput(sid, prompt, 'ragent-prompt'));
              } else if (payload.error && !acpState.closeSent) {
                acpErrorMessage = acpResponseError(payload) || acpErrorMessage;
                acpState.closeSent = true;
                try { proc.stdin.end(); } catch {}
              }
            } else if (acpState.promptSent && !acpState.closeSent && (payload.id === 'ragent-prompt' || payload.error)) {
              if (payload.error) {
                acpErrorMessage = acpResponseError(payload) || acpErrorMessage;
              }
              acpState.closeSent = true;
              const closeLine = acpState.sessionId ? buildAcpCloseSessionInput(acpState.sessionId) : '';
              if (closeLine) {
                try { proc.stdin.write(closeLine); } catch {}
              }
              try { proc.stdin.end(); } catch {}
            }
          }
        }
        let parsedPayload = null;
        try { parsedPayload = JSON.parse(String(line || '').trim()); } catch { parsedPayload = null; }
        if (homeAnswer && (parsedPayload?.agent_id || parsedPayload?.ragent_intermediate
            || parsedPayload?.parent_tool_use_id)) return;
        claudeInput?.observe(parsedPayload);
        if (acpState && !acpState.promptSent && parsedPayload?.method === 'session/update') {
          return;
        }
        const events = invocation.adapter.parseLine(line);
        for (const evt of events || []) {
          let blockId;
          if (homeAnswer && evt.role === 'assistant') {
            // Claude's adapter emits separate thinking, tool and text events.
            // Accept only top-level native text frames, never a result/error
            // payload or a child agent's stream.
            if (!parsedPayload || parsedPayload.error || parsedPayload.isApiErrorMessage
                || parsedPayload.is_error || evt.messagePhase === 'commentary') continue;
            blockId = JSON.stringify([evt.providerMessageId || '', evt.providerContentBlockIndex ?? evt.blockIndex ?? 0]);
            if (evt.type === 'text_delta' && parsedPayload.type === 'stream_event') {
              // Without a stream identity a relay may revise the same block
              // under a different ID. Wait for its authoritative snapshot.
              if (evt.providerMessageId) homeAnswer.delta(blockId, evt.text);
              continue;
            }
            if (parsedPayload.type !== 'assistant' || evt.providerSnapshotKind !== 'finalized-assistant') continue;
          }
          if (evt.type === 'message' && evt.role === 'assistant') {
            const content = typeof evt.content === 'string' ? evt.content : '';
            outputChars += content.length;
            if (outputChars > DETACHED_ASSISTANT_OUTPUT_MAX_CHARS) {
              settled = true;
              clearTimeout(timer);
              terminateAfterFailure();
              reject(new Error(`Detached assistant provider output exceeded ${DETACHED_ASSISTANT_OUTPUT_MAX_CHARS} characters`));
              return;
            }
            if (homeAnswer) homeAnswer.snapshot(blockId, content);
            else textParts.push(content);
          } else if (evt.type === 'usage') {
            latestUsageEvent = evt;
          }
        }
      } catch (error) {
        const detail = error?.message || String(error);
        settled = true;
        clearTimeout(timer);
        terminateAfterFailure();
        reject(new Error(`Detached assistant provider output could not be parsed: ${detail}`));
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      void releaseNativeOAuthLock().finally(() => reject(err));
    });

    // Drain the last Claude snapshot before finalizing the home answer.
    proc.on(homeAnswer ? 'close' : 'exit', (code) => {
      void (async () => {
        clearTimeout(timer);
        // A timeout rejects the caller before the provider necessarily exits;
        // release only from the exit path so another Codex process cannot
        // refresh the same auth.json while the terminated tree is unwinding.
        await releaseNativeOAuthLock();
        if (settled) return;
        settled = true;
        if (isAgy) {
          await reconcileAgyRunCredential({
            run: {
              id: agyRunId,
              tool: 'agy',
              runtimeFamily: invocation.runtimeFamily,
              agyProviderProfileId: agyPreparation.providerId,
            },
            manifest: agyManifest,
            configDir: CONFIG_DIR,
            providerHomesRoot: agyProviderHomesRoot,
            registry: createNativeProviderRegistry({ configDir: CONFIG_DIR }),
            secretStore: createSecretStore({ configDir: CONFIG_DIR }),
          });
        }
        if (latestUsageEvent && options.usageTracking) {
          appendDetachedPromptUsage(sessionMeta, latestUsageEvent, {
            tool: options.tool ?? tool,
            model: options.model ?? model,
            effort: options.effort ?? effort,
            ...options.usageTracking,
          }, code === 0 ? 'completed' : 'failed');
        }
        const flushedEvents = typeof invocation.adapter?.flush === 'function' ? invocation.adapter.flush() : [];
        for (const evt of flushedEvents || []) {
          if (evt?.type === 'message' && evt.role === 'assistant' && typeof evt.content === 'string') {
            textParts.push(evt.content);
          } else if (evt?.type === 'usage') {
            latestUsageEvent = evt;
          }
        }
        claudeInput?.boundary();
        const raw = homeAnswer ? homeAnswer.finalText() : textParts.join('\n').trim();
        if (!raw && (code !== 0 || acpErrorMessage || options.rejectOnEmpty === true)) {
          const stderr = stderrPreview.trim();
          const reason = acpErrorMessage || (stderr ? stderr.slice(-500) : '') || `${tool} exited with code ${code}`;
          reject(new Error(reason));
          return;
        }
        resolve(raw);
      })().catch(reject);
    });
  });
  } finally {
    claudeInput?.close();
    // A timeout rejects before whole-tree termination completes. Keep the
    // isolated home until the provider has actually exited.
    if (providerProcess && providerProcess.exitCode === null && providerProcess.signalCode === null) {
      providerProcess.once('close', () => { void controlProvider?.cleanup?.(); });
    } else {
      await controlProvider?.cleanup?.();
    }
  }
}
