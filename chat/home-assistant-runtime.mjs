import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_DIR } from '../lib/config.mjs';
import { createNativeProviderRegistry } from '../lib/provider-runtime/registry.mjs';
import { assertWorkbenchExecution } from '../lib/workbench-execution-policy.mjs';
import { getModelsForTool } from './models.mjs';
import { error } from './responsibility-store.mjs';
import { runDetachedAssistantPrompt } from './session-detached-assistant.mjs';

const invalid = () => error('Invalid assistant runtime selection', 400, 'ASSISTANT_RUNTIME_INVALID');
const unavailable = () => error('The selected assistant runtime is unavailable', 409, 'ASSISTANT_RUNTIME_UNAVAILABLE');

// An explicit null switches back to local rules. Only persist canonical public
// catalog identifiers. Credentials, executable names and paths are host-owned.
export async function resolveHomeRuntime(selection) {
  if (selection === null) return null;
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) throw invalid();
  const { providerProfile, model = '', effort = '' } = selection;
  const tool = selection.tool === 'claude-bidi' ? 'claude' : selection.tool;
  if (!['claude', 'codex'].includes(tool) || typeof providerProfile !== 'string'
      || !/^[a-z0-9_.-]{1,160}$/i.test(providerProfile)
      || typeof model !== 'string' || model.length > 512
      || typeof effort !== 'string' || effort.length > 40) throw invalid();

  const registry = createNativeProviderRegistry({ configDir: CONFIG_DIR });
  const profile = await registry.getProviderProfile(providerProfile).catch(() => null);
  if (!profile || profile.enabled === false || profile.agentType !== tool) throw unavailable();
  const auth = await registry.getAuthProfile(profile.authProfileId).catch(() => null);
  if (!auth || auth.enabled === false) throw unavailable();
  assertWorkbenchExecution({ agentType: tool, providerProfileId: providerProfile, authType: auth.authType });

  const catalog = await getModelsForTool(tool, { providerProfile }).catch(() => null);
  const suffix = '@' + providerProfile;
  const entries = catalog?.models?.filter(entry => entry.id?.endsWith(suffix)) || [];
  const requested = model || profile.modelPolicy?.defaultModel || catalog?.defaultModel;
  const match = requested && entries.find(row => row.id === requested || row.id === requested + suffix);
  const selected = match || (!model && entries[0]);
  if (!selected || !/^[a-z0-9][a-z0-9_.:/+@\[\]-]*$/i.test(selected.id)) throw unavailable();
  const levels = selected.effortLevels?.length ? selected.effortLevels :
    selected.capabilities?.effort?.levels?.length ? selected.capabilities.effort.levels : selected.reasoning?.levels || [];
  if (effort && (!/^[a-z0-9_-]+$/i.test(effort) || !levels.includes(effort))) throw invalid();
  assertWorkbenchExecution({ agentType: tool, providerProfileId: providerProfile, authType: auth.authType, model: selected.id });
  return { tool, providerProfile, model: selected.id, effort };
}

export async function answerHomeQuestion({ session, runtime, historyTurns, utterance, language }) {
  // Never send another provider's conversation, a Factory snapshot, local
  // file paths, approval payloads or internal diagnostics to the chosen model.
  const instructions = 'You are Ragent, a conversational assistant. Answer the latest question in the user’s language. '
    + 'Use only the supplied conversation. You have no tools, file access or ability to perform actions. '
    + 'Do not claim to have inspected or changed anything. For tasks requiring execution, direct the user to start a chat.';
  let conversationScope = '';
  const prompt = (scope) => {
    conversationScope = scope;
    const history = [];
    for (const turn of historyTurns.slice(-6).reverse()) {
      const meta = turn.diagnostics?.reasonerMeta;
      if (!scope || meta?.conversationScope !== scope || meta.providerProfile !== runtime.providerProfile
          || meta.tool !== runtime.tool || turn.safetyDecision !== 'read_only_allowed') break;
      history.unshift({ user: turn.transcript.slice(0, 2000), assistant: turn.responseText.slice(0, 2000) });
    }
    return instructions + '\n' + JSON.stringify({ history, language, question: utterance });
  };
  let folder;
  try {
    folder = await mkdtemp(join(tmpdir(), 'ragent-assistant-'));
    const response = await runDetachedAssistantPrompt({ id: session.id, folder, ...runtime }, prompt, {
      isolatedConversation: true,
      developerInstructions: instructions,
      permissionMode: runtime.tool === 'codex' ? 'never-read-only' : 'dontAsk',
      allowedTools: [], dangerouslySkipPermissions: false, maxTurns: 1, rejectOnEmpty: true,
      resolveProviderBinding: true, timeoutMs: 90_000,
      usageTracking: { operation: 'home_assistant' },
    });
    if (!response?.trim()) throw unavailable();
    return { text: response.trim(), conversationScope };
  } catch (cause) {
    if (['CODEX_CONTROL_BROKER_REQUIRED', 'CODEX_CONTROL_ACCOUNT_UNVERIFIED',
      'ASSISTANT_RUNTIME_UNAVAILABLE'].includes(cause?.code)) throw unavailable();
    console.warn('[home-assistant] %s failed during %s', runtime.tool,
      conversationScope ? 'inference' : 'provider preparation');
    throw error('The assistant could not complete this request', 503, 'ASSISTANT_INFERENCE_FAILED');
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 2 }).catch(() => {});
  }
}
