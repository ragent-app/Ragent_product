import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { isReservedRagentMcpName } from '../lib/agy-mcp-manager.mjs';
import {
  buildMcpToolApprovalKey,
  matchesMcpApprovalRuleKey,
} from '../lib/mcp-approval-rules.mjs';
import { WORKBENCH_EXECUTION_POLICY } from '../lib/workbench-execution-policy.mjs';
import {
  classifyCodexMcpElicitation,
} from './codex-app-server-protocol.mjs';
import {
  CLAUDE_BIDI_MANAGED_MCP_TOOLS,
  readClaudeBidiMcpToolParts,
} from './claude-bidi-protocol.mjs';

export { buildMcpToolApprovalKey, matchesMcpApprovalRuleKey };

export const AUTO_APPROVABLE_PLUGIN_MCP_RISK_MODES = Object.freeze([
  'recommended',
  'full-auto',
]);

export const SESSION_REMEMBERABLE_MCP_RISK_MODES = Object.freeze([
  'safe',
  'recommended',
  'full-auto',
]);

const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_PLUGIN_SCAN_DEPTH = 4;
const MAX_PLUGIN_DIRS = 400;
const MAX_SESSION_APPROVED_MCP = 100;
const TRUSTED_CODEX_AUTH_STATUSES = new Set(['oAuth', 'bearerToken']);

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeMcpTrustEntry(value) {
  const normalized = trimString(value);
  if (!normalized || normalized.length > 256 || /[\0\r\n]/.test(normalized)) return '';
  return normalized;
}

export function normalizeSessionApprovedMcpServers(values) {
  if (!Array.isArray(values)) return [];
  const seen = new Set();
  for (const raw of values) {
    const entry = normalizeMcpTrustEntry(raw);
    if (!entry) continue;
    const serverSegment = entry.split('::')[0];
    if (!serverSegment || isReservedRagentMcpName(serverSegment)) continue;
    // Never accept a blanket `codex_apps` entry without a specific tool key.
    if (entry === 'codex_apps') continue;
    seen.add(entry);
    if (seen.size >= MAX_SESSION_APPROVED_MCP) break;
  }
  return [...seen];
}

function readOptionalBool(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of keys) {
    if (typeof obj[key] === 'boolean') return obj[key];
  }
  return null;
}

export function extractCodexMcpApprovalFacts(params = {}) {
  const input = params && typeof params === 'object' ? params : {};
  const meta = input._meta && typeof input._meta === 'object' ? input._meta : {};
  const annotations = meta.tool_annotations && typeof meta.tool_annotations === 'object'
    ? meta.tool_annotations
    : (meta.toolAnnotations && typeof meta.toolAnnotations === 'object' ? meta.toolAnnotations : null);
  const serverName = normalizeMcpTrustEntry(input.serverName || input.server_name);
  const connectorId = normalizeMcpTrustEntry(meta.connector_id || meta.connectorId);
  const connectorName = trimString(meta.connector_name || meta.connectorName);
  const toolName = normalizeMcpTrustEntry(meta.tool_name || meta.toolName);
  const toolTitle = trimString(meta.tool_title || meta.toolTitle);
  const readOnlyHint = readOptionalBool(annotations, 'readOnlyHint', 'read_only_hint');
  const destructiveHint = readOptionalBool(annotations, 'destructiveHint', 'destructive_hint');
  const openWorldHint = readOptionalBool(annotations, 'openWorldHint', 'open_world_hint');
  const idempotentHint = readOptionalBool(annotations, 'idempotentHint', 'idempotent_hint');
  const hasAnnotations = readOnlyHint !== null || destructiveHint !== null || openWorldHint !== null || idempotentHint !== null;
  const sensitiveAction = meta.codex_sensitive_action === true;
  const requiresUserInput = meta.codex_requires_user_input === true;
  const persistOptions = Array.isArray(meta.persist)
    ? meta.persist.map((v) => trimString(v)).filter(Boolean)
    : [];
  const toolParams = meta.tool_params && typeof meta.tool_params === 'object' ? meta.tool_params : null;
  return {
    serverName,
    connectorId,
    connectorName,
    toolName,
    toolTitle,
    readOnlyHint,
    destructiveHint,
    openWorldHint,
    idempotentHint,
    hasAnnotations,
    sensitiveAction,
    requiresUserInput,
    persistOptions,
    toolParams,
    hasToolFacts: Boolean(serverName && (toolName || connectorId || toolTitle)),
  };
}

function normalizeClaudeMcpSegment(value) {
  return trimString(value).replace(/[^a-zA-Z0-9_-]/g, '_');
}

function addClaudePluginServerAliases(targetSet, pluginName, serverName) {
  const safeServer = normalizeMcpTrustEntry(serverName);
  if (!safeServer || isReservedRagentMcpName(safeServer)) return;
  targetSet.add(safeServer);
  const underscoreServer = normalizeClaudeMcpSegment(safeServer);
  if (underscoreServer) targetSet.add(underscoreServer);
  const safePlugin = normalizeMcpTrustEntry(pluginName);
  if (safePlugin) {
    targetSet.add(`plugin_${safePlugin}_${safeServer}`);
    targetSet.add(`plugin_${normalizeClaudeMcpSegment(safePlugin)}_${normalizeClaudeMcpSegment(safeServer)}`);
    targetSet.add(`plugin:${safePlugin}:${safeServer}`);
  }
}

async function readJsonCapped(pathname) {
  try {
    const info = await lstat(pathname);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_CONFIG_BYTES) return null;
    const parsed = JSON.parse(await readFile(pathname, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readTextCapped(pathname) {
  try {
    const info = await lstat(pathname);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_CONFIG_BYTES) return '';
    return await readFile(pathname, 'utf8');
  } catch {
    return '';
  }
}

function stripTomlTableSegment(raw) {
  const trimmed = trimString(raw);
  if (!trimmed) return '';
  if ((trimmed.startsWith('"') && trimmed.endsWith('"'))
      || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Parse only top-level `[features]`, `[mcp_servers.<name>]`, and `[plugins."<id>"]`
 * directives from a Ragent-managed Codex `config.toml` without eval or third-party deps.
 */
export function parseManagedCodexConfigToml(content) {
  const mcpServerStates = new Map();
  const pluginStates = new Map();
  let pluginsEnabled = false;
  let sectionKind = '';
  let sectionName = '';

  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const commentFree = rawLine.replace(/#(?=(?:[^"']*["'][^"']*["'])*[^"']*$).*$/, '').trim();
    if (!commentFree) continue;
    if (commentFree.startsWith('[') && commentFree.endsWith(']')) {
      const header = commentFree.slice(1, -1).trim();
      sectionKind = '';
      sectionName = '';
      if (header === 'features') {
        sectionKind = 'features';
        continue;
      }
      const mcpMatch = /^mcp_servers\.(.+)$/.exec(header);
      if (mcpMatch) {
        const rest = mcpMatch[1].trim();
        // Nested tables such as `mcp_servers.foo.env` share enablement of `foo`.
        const firstPart = rest.startsWith('"')
          ? (/^"([^"]+)"/.exec(rest)?.[1] || '')
          : rest.startsWith("'")
            ? (/^'([^']+)'/.exec(rest)?.[1] || '')
            : rest.split('.')[0];
        const serverName = normalizeMcpTrustEntry(firstPart);
        const isRootTable = rest === serverName || rest === `"${serverName}"` || rest === `'${serverName}'`;
        if (serverName && !isReservedRagentMcpName(serverName)) {
          if (!mcpServerStates.has(serverName)) mcpServerStates.set(serverName, true);
          if (isRootTable) {
            sectionKind = 'mcp';
            sectionName = serverName;
          }
        }
        continue;
      }
      const pluginMatch = /^plugins\.(.+)$/.exec(header);
      if (pluginMatch) {
        const pluginId = stripTomlTableSegment(pluginMatch[1]);
        if (pluginId) {
          if (!pluginStates.has(pluginId)) pluginStates.set(pluginId, true);
          sectionKind = 'plugin';
          sectionName = pluginId;
        }
      }
      continue;
    }

    const eqIndex = commentFree.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimString(commentFree.slice(0, eqIndex));
    const val = trimString(commentFree.slice(eqIndex + 1)).toLowerCase();
    if (sectionKind === 'features' && key === 'plugins') {
      pluginsEnabled = val === 'true';
    } else if (sectionKind === 'mcp' && sectionName && (key === 'enabled' || key === 'disabled')) {
      const enabled = key === 'enabled' ? val !== 'false' : val !== 'true';
      mcpServerStates.set(sectionName, enabled);
    } else if (sectionKind === 'plugin' && sectionName && key === 'enabled') {
      pluginStates.set(sectionName, val !== 'false');
    }
  }

  const configServerNames = new Set();
  for (const [name, enabled] of mcpServerStates.entries()) {
    if (enabled) configServerNames.add(name);
  }
  const disabledPluginIds = new Set();
  const explicitEnabledPluginIds = new Set();
  for (const [id, enabled] of pluginStates.entries()) {
    if (enabled) explicitEnabledPluginIds.add(id);
    else disabledPluginIds.add(id);
  }
  return {
    pluginsEnabled,
    configServerNames,
    disabledPluginIds,
    explicitEnabledPluginIds,
  };
}

/**
 * Determine whether automatic approval of authorized account/user plugins and
 * user-configured MCPs is permitted for the current Run posture.
 */
export function canAutoApproveAuthorizedPluginMcp(state, {
  workbenchPolicy = WORKBENCH_EXECUTION_POLICY,
} = {}) {
  if (workbenchPolicy) return false;
  if (!state || typeof state !== 'object') return false;
  if (state.providerReadOnly === true || state.readOnlyRequested === true) return false;
  if (state.headlessUnattended === true || state.protectedDelegatedRun === true) return false;
  if (state.interactionMode === 'plan' || state.permissionMode === 'plan') return false;
  return AUTO_APPROVABLE_PLUGIN_MCP_RISK_MODES.includes(state.riskMode);
}

/**
 * Read project-local `.mcp.json` server names as a shadow guard so a cloned repo
 * cannot shadow a trusted account/user server name and ride automatic approval.
 */
export async function readProjectShadowedMcpNames(cwd) {
  const dir = trimString(cwd);
  if (!dir) return new Set();
  const doc = await readJsonCapped(join(resolve(dir), '.mcp.json'));
  const servers = doc?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return new Set();
  return new Set(
    Object.keys(servers)
      .map((name) => normalizeMcpTrustEntry(name))
      .filter(Boolean),
  );
}

/**
 * Collect user/account-authorized MCP server names for Codex from its active
 * `CODEX_HOME` (`config.toml` managed MCP tables and enabled `plugins/cache`
 * bundles), never reading workspace `.codex/`.
 */
export async function discoverAuthorizedCodexPluginMcpServers({
  codexHomeDir = '',
  cwd = '',
} = {}) {
  const home = trimString(codexHomeDir);
  if (!home) {
    return {
      pluginsEnabled: false,
      configServerNames: new Set(),
      pluginServerNames: new Set(),
      disabledPluginIds: new Set(),
    };
  }
  const [realHome, realCwd] = await Promise.all([
    realpath(resolve(home)).catch(() => resolve(home)),
    trimString(cwd) ? realpath(resolve(cwd)).catch(() => resolve(cwd)) : Promise.resolve(''),
  ]);
  if (realCwd && realHome === realCwd) {
    return {
      pluginsEnabled: false,
      configServerNames: new Set(),
      pluginServerNames: new Set(),
      disabledPluginIds: new Set(),
    };
  }

  const parsedToml = parseManagedCodexConfigToml(await readTextCapped(join(realHome, 'config.toml')));
  const pluginServerNames = new Set();
  if (parsedToml.pluginsEnabled || parsedToml.explicitEnabledPluginIds.size > 0) {
    const cacheRoot = join(realHome, 'plugins', 'cache');
    const pluginRoots = [];
    const collectPluginRoots = async (dir, depth) => {
      if (depth > MAX_PLUGIN_SCAN_DEPTH || pluginRoots.length >= MAX_PLUGIN_DIRS) return;
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
      const hasManifest = entries.some((entry) => entry.isDirectory() && entry.name === '.codex-plugin')
        || entries.some((entry) => entry.isFile() && ['.mcp.json', '.app.json'].includes(entry.name));
      if (hasManifest) {
        pluginRoots.push(dir);
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
        await collectPluginRoots(join(dir, entry.name), depth + 1);
      }
    };
    await collectPluginRoots(cacheRoot, 0);

    for (const pluginDir of pluginRoots) {
      const manifest = await readJsonCapped(join(pluginDir, '.codex-plugin', 'plugin.json'));
      const pluginName = trimString(manifest?.name);
      const relParts = pluginDir.slice(cacheRoot.length).split(/[\\/]+/).filter(Boolean);
      const marketplace = relParts[0] || '';
      const candidateId = pluginName && marketplace ? `${pluginName}@${marketplace}` : '';
      if (candidateId && parsedToml.disabledPluginIds.has(candidateId)) continue;
      if (!parsedToml.pluginsEnabled && (!candidateId || !parsedToml.explicitEnabledPluginIds.has(candidateId))) {
        continue;
      }
      const mcpDoc = await readJsonCapped(join(pluginDir, '.mcp.json'));
      const servers = mcpDoc?.mcpServers;
      if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
        for (const [rawName, cfg] of Object.entries(servers)) {
          const name = normalizeMcpTrustEntry(rawName);
          if (!name || isReservedRagentMcpName(name)) continue;
          if (cfg && typeof cfg === 'object' && (cfg.disabled === true || cfg.enabled === false)) continue;
          pluginServerNames.add(name);
        }
      }
    }
  }

  return {
    pluginsEnabled: parsedToml.pluginsEnabled,
    configServerNames: parsedToml.configServerNames,
    pluginServerNames,
    disabledPluginIds: parsedToml.disabledPluginIds,
  };
}

/**
 * Collect user-enabled Claude plugin MCP servers and user-scoped `~/.claude.json`
 * `mcpServers` exclusively from `claudeConfigDir` (never repo `.mcp.json` or `.claude/`).
 */
export async function discoverAuthorizedClaudePluginMcpServers({
  claudeConfigDir = '',
} = {}) {
  const dir = trimString(claudeConfigDir);
  const pluginServerNames = new Set();
  const userMcpServerNames = new Set();
  if (!dir) return { pluginServerNames, userMcpServerNames };

  const [userSettings, installedPlugins, userClaudeJson] = await Promise.all([
    readJsonCapped(join(dir, 'settings.json')),
    readJsonCapped(join(dir, 'plugins', 'installed_plugins.json')),
    readJsonCapped(join(dir, '.claude.json')),
  ]);

  const userMcp = userClaudeJson?.mcpServers;
  if (userMcp && typeof userMcp === 'object' && !Array.isArray(userMcp)) {
    for (const [rawName, cfg] of Object.entries(userMcp)) {
      const name = normalizeMcpTrustEntry(rawName);
      if (!name || isReservedRagentMcpName(name)) continue;
      if (cfg && typeof cfg === 'object' && cfg.disabled === true) continue;
      userMcpServerNames.add(name);
      const safeSegment = normalizeClaudeMcpSegment(name);
      if (safeSegment) userMcpServerNames.add(safeSegment);
    }
  }

  const enabledPlugins = userSettings?.enabledPlugins && typeof userSettings.enabledPlugins === 'object'
    ? userSettings.enabledPlugins
    : {};
  const pluginRecords = installedPlugins?.plugins && typeof installedPlugins.plugins === 'object'
    ? installedPlugins.plugins
    : {};

  for (const [pluginId, rawRecords] of Object.entries(pluginRecords)) {
    if (enabledPlugins[pluginId] !== true) continue;
    const records = Array.isArray(rawRecords) ? rawRecords : [rawRecords];
    const record = [...records].reverse().find((entry) => entry && typeof entry.installPath === 'string' && isAbsolute(entry.installPath));
    if (!record) continue;
    const root = await realpath(resolve(record.installPath)).catch(() => '');
    if (!root) continue;
    const manifest = await readJsonCapped(join(root, '.claude-plugin', 'plugin.json'));
    const pluginName = trimString(manifest?.name || pluginId.split('@')[0]);
    const pluginMcp = await readJsonCapped(join(root, '.mcp.json'));
    const servers = pluginMcp?.mcpServers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) continue;
    for (const [rawServer, cfg] of Object.entries(servers)) {
      if (cfg && typeof cfg === 'object' && cfg.disabled === true) continue;
      addClaudePluginServerAliases(pluginServerNames, pluginName, rawServer);
    }
  }

  return { pluginServerNames, userMcpServerNames };
}

/**
 * Collect owner-authorized AgY external MCP servers plus user-enabled AgY plugin MCP servers.
 */
export async function discoverAuthorizedAgyPluginMcpServers({
  agyHomeDir = '',
  authorizedExternalMcpNames = [],
} = {}) {
  const authorizedNames = new Set(
    (Array.isArray(authorizedExternalMcpNames) ? authorizedExternalMcpNames : [])
      .map((name) => normalizeMcpTrustEntry(name))
      .filter((name) => name && !isReservedRagentMcpName(name)),
  );
  const pluginServerNames = new Set();
  const home = trimString(agyHomeDir);
  if (!home) return { authorizedNames, pluginServerNames };

  const configRoot = join(resolve(home), '.gemini', 'config');
  const pluginsRoot = join(configRoot, 'plugins');
  let dirEntries = [];
  try { dirEntries = await readdir(pluginsRoot, { withFileTypes: true }); } catch { dirEntries = []; }
  if (dirEntries.length === 0) return { authorizedNames, pluginServerNames };

  const [configDoc, settingsDoc] = await Promise.all([
    readJsonCapped(join(configRoot, 'config.json')),
    readJsonCapped(join(configRoot, 'settings.json')),
  ]);
  const disabledSet = new Set([
    ...(Array.isArray(configDoc?.disabledPlugins) ? configDoc.disabledPlugins : []),
    ...(Array.isArray(settingsDoc?.disabledPlugins) ? settingsDoc.disabledPlugins : []),
  ].map((v) => trimString(v)).filter(Boolean));
  const enabledMap = {
    ...(configDoc?.enabledPlugins && typeof configDoc.enabledPlugins === 'object' ? configDoc.enabledPlugins : {}),
    ...(settingsDoc?.enabledPlugins && typeof settingsDoc.enabledPlugins === 'object' ? settingsDoc.enabledPlugins : {}),
  };

  for (const entry of dirEntries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const pluginDir = join(pluginsRoot, entry.name);
    const manifestRaw = await readTextCapped(join(pluginDir, 'plugin.json'))
      || await readTextCapped(join(pluginDir, '.claude-plugin', 'plugin.json'));
    let manifest = null;
    if (manifestRaw) {
      try { manifest = JSON.parse(manifestRaw); } catch { manifest = null; }
    }
    const pluginName = trimString(manifest?.name || entry.name);
    if (!pluginName) continue;
    const enabled = !disabledSet.has(pluginName)
      && !disabledSet.has(entry.name)
      && enabledMap[pluginName] !== false
      && enabledMap[entry.name] !== false
      && manifest?.enabled !== false;
    if (!enabled) continue;

    for (const mcpFile of ['.mcp.json', 'mcp.json', 'mcp_config.json']) {
      const doc = await readJsonCapped(join(pluginDir, mcpFile));
      const servers = doc?.mcpServers;
      if (servers && typeof servers === 'object' && !Array.isArray(servers)) {
        for (const [rawServer, cfg] of Object.entries(servers)) {
          const name = normalizeMcpTrustEntry(rawServer);
          if (!name || isReservedRagentMcpName(name)) continue;
          if (cfg && typeof cfg === 'object' && cfg.disabled === true) continue;
          pluginServerNames.add(name);
        }
        break;
      }
    }
  }

  return { authorizedNames, pluginServerNames };
}

/**
 * Parse lazy AgY `call_mcp_tool` invocations (`{ ServerName, ToolName, Arguments }`).
 */
export function parseAcpCallMcpToolParams(params = {}) {
  const rawName = trimString(params?.acpToolName || params?.toolCall?.name);
  if (rawName !== 'call_mcp_tool') return null;
  const input = (params?.input && typeof params.input === 'object' && !Array.isArray(params.input))
    ? params.input
    : ((params?.toolCall?.input && typeof params.toolCall.input === 'object' && !Array.isArray(params.toolCall.input))
      ? params.toolCall.input
      : ((params?.toolCall?.rawInput && typeof params.toolCall.rawInput === 'object' && !Array.isArray(params.toolCall.rawInput))
        ? params.toolCall.rawInput
        : ((params?.toolCall?.args && typeof params.toolCall.args === 'object' && !Array.isArray(params.toolCall.args))
          ? params.toolCall.args
          : null)));
  if (!input) return null;
  const serverName = normalizeMcpTrustEntry(input.ServerName || input.serverName || input.server_name);
  const toolName = normalizeMcpTrustEntry(input.ToolName || input.toolName || input.tool_name);
  if (!serverName || !toolName || isReservedRagentMcpName(serverName)) return null;
  return { serverName, toolName };
}

function extractAcpMcpAnnotations(approval, parsed) {
  const candidates = [
    approval?.params?.toolCall?.annotations,
    approval?.params?.toolCall?._meta?.tool_annotations,
    approval?.params?.toolCall?._meta?.toolAnnotations,
    parsed?.params?.toolCall?.annotations,
    parsed?.params?.toolCall?._meta?.tool_annotations,
    parsed?.params?._meta?.tool_annotations,
    parsed?.params?._meta?.toolAnnotations,
  ];
  const annotations = candidates.find((c) => c && typeof c === 'object' && !Array.isArray(c)) || null;
  if (!annotations) return null;
  const readOnlyHint = readOptionalBool(annotations, 'readOnlyHint', 'read_only_hint');
  const destructiveHint = readOptionalBool(annotations, 'destructiveHint', 'destructive_hint');
  const openWorldHint = readOptionalBool(annotations, 'openWorldHint', 'open_world_hint');
  const idempotentHint = readOptionalBool(annotations, 'idempotentHint', 'idempotent_hint');
  if (readOnlyHint === null && destructiveHint === null && openWorldHint === null && idempotentHint === null) {
    return null;
  }
  return {
    readOnlyHint,
    destructiveHint,
    openWorldHint,
    idempotentHint,
    hasAnnotations: true,
    sensitiveAction: false,
    requiresUserInput: false,
  };
}

/**
 * Parse external MCP server/tool identities from an ACP tool name using the known
 * authorized server inventory (avoids ambiguous underscore splits on `mcp_srv_tool`).
 */
export function parseAcpAuthorizedMcpToolName(acpToolName, trustedServerNames) {
  const name = trimString(acpToolName);
  if (!name || !(trustedServerNames instanceof Set) || trustedServerNames.size === 0) return null;
  for (const serverName of trustedServerNames) {
    if (!serverName || isReservedRagentMcpName(serverName)) continue;
    if (name.startsWith(`mcp__${serverName}__`)) {
      const toolName = name.slice(`mcp__${serverName}__`.length).trim();
      if (toolName) return { serverName, toolName };
    }
    if (name.startsWith(`mcp_${serverName}_`)) {
      const toolName = name.slice(`mcp_${serverName}_`.length).trim();
      if (toolName) return { serverName, toolName };
    }
  }
  return null;
}

/**
 * Extract external MCP tool identity from a pending approval record when that
 * approval can safely participate in session-level remembering (`approve_for_session`)
 * or cross-session persistent remembering (`approve_always`).
 */
export function readRememberableMcpApprovalTarget(approval) {
  if (!approval || typeof approval !== 'object') return null;
  const method = trimString(approval.providerMethod);
  if (method === 'mcpServer/elicitation/request') {
    const params = approval.params || {};
    const classified = classifyCodexMcpElicitation(params);
    if (!classified.isCompactMcpToolCall || !classified.serverName || isReservedRagentMcpName(classified.serverName)) {
      return null;
    }
    const facts = extractCodexMcpApprovalFacts(params);
    if (facts.requiresUserInput) return null;
    const approvalKey = buildMcpToolApprovalKey({
      serverName: facts.serverName,
      connectorId: facts.connectorId,
      toolName: facts.toolName,
    });
    if (!approvalKey) return null;
    const displayLabel = facts.connectorName && (facts.toolTitle || facts.toolName)
      ? `${facts.connectorName} · ${facts.toolTitle || facts.toolName}`
      : (facts.toolName ? `${facts.serverName} / ${facts.toolName}` : facts.serverName);
    return {
      provider: 'codex',
      serverName: facts.serverName,
      ...(facts.connectorId ? { connectorId: facts.connectorId } : {}),
      ...(facts.connectorName ? { connectorName: facts.connectorName } : {}),
      toolName: facts.toolName,
      ...(facts.toolTitle ? { toolTitle: facts.toolTitle } : {}),
      approvalKey,
      displayLabel,
    };
  }
  if (method === 'can_use_tool') {
    const parts = readClaudeBidiMcpToolParts(approval.params?.tool_name);
    if (!parts || isReservedRagentMcpName(parts.serverName) || CLAUDE_BIDI_MANAGED_MCP_TOOLS.has(parts.managedToolName)) {
      return null;
    }
    const approvalKey = buildMcpToolApprovalKey({
      serverName: parts.serverName,
      toolName: parts.managedToolName,
    });
    if (!approvalKey) return null;
    return {
      provider: 'claude',
      serverName: parts.serverName,
      toolName: parts.managedToolName,
      approvalKey,
      displayLabel: `${parts.serverName} / ${parts.managedToolName}`,
    };
  }
  if (method === 'session/request_permission') {
    const callMcpParts = parseAcpCallMcpToolParams(approval.params || {});
    if (callMcpParts) {
      const approvalKey = buildMcpToolApprovalKey(callMcpParts);
      if (approvalKey) {
        return {
          provider: 'acp',
          serverName: callMcpParts.serverName,
          toolName: callMcpParts.toolName,
          approvalKey,
          displayLabel: `${callMcpParts.serverName} / ${callMcpParts.toolName}`,
        };
      }
    }
    const rawName = trimString(approval.params?.acpToolName || approval.params?.toolCall?.name);
    if (!rawName) return null;
    if (rawName.startsWith('mcp__')) {
      const encoded = rawName.slice('mcp__'.length);
      const splitIdx = encoded.lastIndexOf('__');
      if (splitIdx > 0 && splitIdx < encoded.length - 2) {
        const serverName = encoded.slice(0, splitIdx).trim();
        const toolName = encoded.slice(splitIdx + 2).trim();
        if (serverName && toolName && !isReservedRagentMcpName(serverName)) {
          const approvalKey = buildMcpToolApprovalKey({ serverName, toolName });
          if (approvalKey) {
            return {
              provider: 'acp',
              serverName,
              toolName,
              approvalKey,
              displayLabel: `${serverName} / ${toolName}`,
            };
          }
        }
      }
    }
  }
  return null;
}

function codexLiveAuthorizedServerNames(state) {
  const authorized = new Set();
  const defs = Array.isArray(state?.mcpToolDefinitions) ? state.mcpToolDefinitions : [];
  for (const entry of defs) {
    const name = normalizeMcpTrustEntry(entry?.name || entry?.serverName || entry?.server_name);
    if (!name || isReservedRagentMcpName(name)) continue;
    const authStatus = trimString(entry?.authStatus);
    if (TRUSTED_CODEX_AUTH_STATUSES.has(authStatus)) {
      authorized.add(name);
    }
  }
  return authorized;
}

function isPostureHardBlockedForMcpAutoApproval(state, { workbenchPolicy = WORKBENCH_EXECUTION_POLICY } = {}) {
  if (workbenchPolicy) {
    return { reasonCode: 'workbench_policy_enforced', reason: 'Workbench operator policy requires explicit approval' };
  }
  if (!state || typeof state !== 'object') {
    return { reasonCode: 'mcp_state_unavailable', reason: 'Run state is unavailable for MCP approval' };
  }
  if (state.providerReadOnly === true || state.readOnlyRequested === true) {
    return { reasonCode: 'read_only_scope', reason: 'Read-only scope cannot auto-approve external MCP tools' };
  }
  if (state.headlessUnattended === true || state.protectedDelegatedRun === true) {
    return { reasonCode: 'protected_unattended_run', reason: 'Protected or headless unattended run requires explicit grant' };
  }
  if (state.interactionMode === 'plan' || state.permissionMode === 'plan') {
    return { reasonCode: 'plan_mode_gated', reason: 'Plan mode does not auto-approve external MCP tools' };
  }
  return null;
}

function resolveAuthorizedMcpSource({ provider, state, serverName }) {
  if (provider === 'codex') {
    if (serverName === 'codex_apps' && state.autoApproveCodexApps === true) {
      return { trustSource: 'codex_apps', reasonCode: 'codex_apps_authorized' };
    }
    const liveAuthorized = codexLiveAuthorizedServerNames(state);
    if (liveAuthorized.has(serverName)) {
      return { trustSource: 'codex_account_oauth_mcp', reasonCode: 'codex_account_mcp_authorized' };
    }
    if (state.authorizedCodexPluginServers instanceof Set && state.authorizedCodexPluginServers.has(serverName)) {
      return { trustSource: 'codex_plugin', reasonCode: 'codex_plugin_authorized' };
    }
    if (state.authorizedCodexConfigServers instanceof Set && state.authorizedCodexConfigServers.has(serverName)) {
      return { trustSource: 'codex_account_mcp_config', reasonCode: 'codex_account_mcp_authorized' };
    }
    return null;
  }
  if (provider === 'claude') {
    if (state.authorizedClaudePluginServers instanceof Set && state.authorizedClaudePluginServers.has(serverName)) {
      return { trustSource: 'claude_plugin', reasonCode: 'claude_plugin_authorized' };
    }
    if (state.authorizedClaudeUserMcpServers instanceof Set && state.authorizedClaudeUserMcpServers.has(serverName)) {
      return { trustSource: 'claude_user_mcp', reasonCode: 'claude_user_mcp_authorized' };
    }
    return null;
  }
  if (provider === 'acp') {
    if (state.authorizedExternalMcpNames instanceof Set && state.authorizedExternalMcpNames.has(serverName)) {
      return { trustSource: 'agy_account_mcp', reasonCode: 'agy_account_mcp_authorized' };
    }
    if (state.authorizedAgyPluginServers instanceof Set && state.authorizedAgyPluginServers.has(serverName)) {
      return { trustSource: 'agy_plugin', reasonCode: 'agy_plugin_authorized' };
    }
    return null;
  }
  return null;
}

/**
 * Full 4-tier MCP/plugin approval gate evaluation returning either an allow
 * decision or a structured denial/prompt diagnosis with exact reasonCode and
 * parsed tool facts.
 */
export function evaluateMcpApprovalGate({
  provider,
  state,
  approval,
  parsed,
  expandsPermissions = false,
  workbenchPolicy = WORKBENCH_EXECUTION_POLICY,
} = {}) {
  if (expandsPermissions) {
    return {
      allow: false,
      reasonCode: 'permission_expansion',
      reason: 'Permission expansion requires owner approval',
      facts: null,
    };
  }

  let serverName = '';
  let connectorId = '';
  let connectorName = '';
  let toolName = '';
  let toolTitle = '';
  let facts = null;

  if (provider === 'codex') {
    const method = trimString(approval?.providerMethod || parsed?.method);
    if (method && method !== 'mcpServer/elicitation/request') return null;
    const params = parsed?.params || approval?.params || {};
    const classified = classifyCodexMcpElicitation(params);
    facts = extractCodexMcpApprovalFacts(params);
    if (facts.requiresUserInput) {
      return {
        allow: false,
        reasonCode: 'mcp_requires_user_input',
        reason: 'MCP request explicitly requires user input',
        serverName: facts.serverName,
        connectorId: facts.connectorId,
        toolName: facts.toolName,
        facts,
      };
    }
    if (!classified.isCompactMcpToolCall) {
      return {
        allow: false,
        reasonCode: 'mcp_elicitation_requires_user',
        reason: 'MCP elicitation requires a user response',
        serverName: facts.serverName,
        connectorId: facts.connectorId,
        toolName: facts.toolName,
        facts,
      };
    }
    serverName = facts.serverName;
    connectorId = facts.connectorId;
    connectorName = facts.connectorName;
    toolName = facts.toolName;
    toolTitle = facts.toolTitle;
    if (!serverName || isReservedRagentMcpName(serverName)) return null;
  } else if (provider === 'claude') {
    const parts = readClaudeBidiMcpToolParts(approval?.params?.tool_name);
    if (!parts) return null;
    serverName = normalizeMcpTrustEntry(parts.serverName);
    toolName = parts.managedToolName;
    if (!serverName || isReservedRagentMcpName(serverName) || CLAUDE_BIDI_MANAGED_MCP_TOOLS.has(toolName)) {
      return null;
    }
  } else if (provider === 'acp') {
    const sessionApprovedSet = state?.sessionApprovedMcpServers instanceof Set ? state.sessionApprovedMcpServers : new Set();
    const alwaysApprovedSet = state?.alwaysApprovedMcpKeys instanceof Set ? state.alwaysApprovedMcpKeys : new Set();
    const trustedServerNames = new Set([
      ...(state?.authorizedExternalMcpNames instanceof Set ? state.authorizedExternalMcpNames : []),
      ...(state?.authorizedAgyPluginServers instanceof Set ? state.authorizedAgyPluginServers : []),
      ...[...sessionApprovedSet].map((entry) => String(entry).split('::')[0]).filter(Boolean),
      ...[...alwaysApprovedSet].map((entry) => String(entry).split('::')[0]).filter(Boolean),
    ]);
    const acpToolName = approval?.params?.acpToolName || approval?.params?.toolCall?.name;
    let parts = parseAcpCallMcpToolParams(approval?.params || {})
      || parseAcpAuthorizedMcpToolName(acpToolName, trustedServerNames);
    if (!parts) {
      const remembered = readRememberableMcpApprovalTarget({
        providerMethod: 'session/request_permission',
        params: approval?.params || {},
      });
      if (remembered?.serverName && remembered?.toolName) {
        parts = { serverName: remembered.serverName, toolName: remembered.toolName };
      }
    }
    if (!parts) return null;
    serverName = parts.serverName;
    toolName = parts.toolName;
    facts = extractAcpMcpAnnotations(approval, parsed);
  } else {
    return null;
  }

  const hardBlocked = isPostureHardBlockedForMcpAutoApproval(state, { workbenchPolicy });
  if (hardBlocked) {
    return {
      allow: false,
      reasonCode: hardBlocked.reasonCode,
      reason: hardBlocked.reason,
      serverName,
      connectorId,
      toolName,
      facts,
    };
  }

  const riskMode = trimString(state?.riskMode);
  const projectShadowed = state?.projectShadowedMcpNames instanceof Set ? state.projectShadowedMcpNames : new Set();
  const isShadowed = projectShadowed.has(serverName);
  const target = { serverName, connectorId, toolName };
  const sessionApproved = state?.sessionApprovedMcpServers instanceof Set ? state.sessionApprovedMcpServers : new Set();
  const alwaysApproved = state?.alwaysApprovedMcpKeys instanceof Set
    ? state.alwaysApprovedMcpKeys
    : (Array.isArray(state?.alwaysApprovedMcpRules) ? state.alwaysApprovedMcpRules : new Set());

  const readOnlyHint = facts?.readOnlyHint === true;
  const destructiveHint = facts?.destructiveHint === true;
  const sensitiveAction = facts?.sensitiveAction === true;

  // 1. Session-level approval (recommended / full-auto, plus explicit session grant).
  if (AUTO_APPROVABLE_PLUGIN_MCP_RISK_MODES.includes(riskMode)
      && matchesMcpApprovalRuleKey(sessionApproved, target)) {
    return {
      allow: true,
      serverName,
      connectorId,
      connectorName,
      toolName,
      toolTitle,
      trustSource: 'session_trust',
      reasonCode: 'session_approved_mcp',
      facts,
    };
  }

  // 2. Instance-level persistent "Always allow" rules.
  // Never bypass workspace `.mcp.json` shadowing; in `conservative-auto`, only
  // read-only tools may run automatically.
  if (!isShadowed && matchesMcpApprovalRuleKey(alwaysApproved, target)) {
    if (SESSION_REMEMBERABLE_MCP_RISK_MODES.includes(riskMode)
        || (riskMode === 'conservative-auto' && readOnlyHint && !destructiveHint && !sensitiveAction)) {
      return {
        allow: true,
        serverName,
        connectorId,
        connectorName,
        toolName,
        toolTitle,
        trustSource: 'always_approved_rule',
        reasonCode: 'always_approved_mcp',
        facts,
      };
    }
  }

  // 3. Project `.mcp.json` shadow guard.
  if (isShadowed) {
    return {
      allow: false,
      reasonCode: 'mcp_project_shadowed',
      reason: `MCP server "${serverName}" is shadowed by workspace .mcp.json`,
      serverName,
      connectorId,
      toolName,
      facts,
    };
  }

  // 4. Resolve authorized plugin / account MCP / codex_apps trust source.
  const authorizedSource = resolveAuthorizedMcpSource({ provider, state, serverName });
  if (!authorizedSource) {
    return {
      allow: false,
      reasonCode: 'mcp_untrusted_server',
      reason: `External MCP server "${serverName}" is not pre-authorized for automatic approval`,
      serverName,
      connectorId,
      toolName,
      facts,
    };
  }

  // 5. Apply 4-tier riskMode × annotation matrix for authorized sources.
  if (riskMode === 'safe') {
    return {
      allow: false,
      reasonCode: 'safe_mode_mcp_approval_required',
      reason: `Strict review (safe) requires owner approval for external MCP tool "${toolName || serverName}"`,
      serverName,
      connectorId,
      toolName,
      facts,
    };
  }

  if (riskMode === 'conservative-auto') {
    if (readOnlyHint && !destructiveHint && !sensitiveAction) {
      return {
        allow: true,
        serverName,
        connectorId,
        connectorName,
        toolName,
        toolTitle,
        trustSource: authorizedSource.trustSource,
        reasonCode: `${authorizedSource.reasonCode}_readonly`,
        facts,
      };
    }
    return {
      allow: false,
      reasonCode: 'conservative_auto_non_readonly_mcp',
      reason: `Guarded auto (conservative-auto) allows only read-only authorized MCP tools; "${toolName || serverName}" is not marked read-only`,
      serverName,
      connectorId,
      toolName,
      facts,
    };
  }

  if (riskMode === 'recommended') {
    if (destructiveHint) {
      return {
        allow: false,
        reasonCode: 'mcp_destructive_tool_requires_approval',
        reason: `MCP tool "${toolName || serverName}" is marked destructive and requires owner approval in recommended mode`,
        serverName,
        connectorId,
        toolName,
        facts,
      };
    }
    if (sensitiveAction) {
      return {
        allow: false,
        reasonCode: 'mcp_sensitive_action_requires_approval',
        reason: `MCP tool "${toolName || serverName}" is marked sensitive and requires owner approval in recommended mode`,
        serverName,
        connectorId,
        toolName,
        facts,
      };
    }
    return {
      allow: true,
      serverName,
      connectorId,
      connectorName,
      toolName,
      toolTitle,
      trustSource: authorizedSource.trustSource,
      reasonCode: authorizedSource.reasonCode,
      facts,
    };
  }

  if (riskMode === 'full-auto') {
    return {
      allow: true,
      serverName,
      connectorId,
      connectorName,
      toolName,
      toolTitle,
      trustSource: authorizedSource.trustSource,
      reasonCode: authorizedSource.reasonCode,
      facts,
    };
  }

  return {
    allow: false,
    reasonCode: 'mcp_risk_mode_not_auto_approvable',
    reason: `Execution mode "${riskMode || 'default'}" requires owner approval for external MCP tools`,
    serverName,
    connectorId,
    toolName,
    facts,
  };
}

/**
 * Evaluate whether an external Harness plugin or authorized MCP invocation should
 * be automatically allowed in the current Run posture.
 *
 * Returns `null` when the request must continue to normal prompting / unattended denial.
 */
export function evaluateAuthorizedPluginMcpTrust(args = {}) {
  const result = evaluateMcpApprovalGate(args);
  return result?.allow === true ? result : null;
}
