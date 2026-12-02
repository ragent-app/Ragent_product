#!/usr/bin/env node
import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempBase = process.env.TEMP || process.env.TMPDIR || tmpdir();
await mkdir(tempBase, { recursive: true });
const root = await mkdtemp(join(tempBase, 'ragent-mcp-trust-test-'));
const instanceDir = join(root, 'instance');
process.env.RAGENT_INSTANCE_ROOT = instanceDir;
process.env.RAGENT_CONFIG_DIR = join(instanceDir, 'config');
process.env.RAGENT_WORK_ROOT_DIR = join(instanceDir, 'workspace');
process.env.RAGENT_MEMORY_DIR = join(instanceDir, 'memory');
process.env.RAGENT_PROVIDER_HOMES_DIR = join(instanceDir, 'provider-homes');
process.env.RAGENT_RUN_SPOOL_DIR = join(instanceDir, 'data', 'chat-runs');
process.env.RAGENT_HARNESS_ROOT = join(instanceDir, 'harnesses');
process.env.RAGENT_ALLOW_EXTERNAL_TEST_INSTANCE_OVERRIDES = '1';

const fakeClaudeBinDir = join(process.env.RAGENT_HARNESS_ROOT, 'claude', 'node_modules', '.bin');
await mkdir(fakeClaudeBinDir, { recursive: true });
const fakeClaudeBinPath = join(fakeClaudeBinDir, process.platform === 'win32' ? 'claude.cmd' : 'claude');
await writeFile(fakeClaudeBinPath, process.platform === 'win32' ? '@echo off\r\necho 2.1.310\r\n' : '#!/bin/sh\necho 2.1.310\n', 'utf8');
if (process.platform !== 'win32') await chmod(fakeClaudeBinPath, 0o755);

const {
  canAutoApproveAuthorizedPluginMcp,
  discoverAuthorizedAgyPluginMcpServers,
  discoverAuthorizedClaudePluginMcpServers,
  discoverAuthorizedCodexPluginMcpServers,
  evaluateAuthorizedPluginMcpTrust,
  evaluateMcpApprovalGate,
  extractCodexMcpApprovalFacts,
  normalizeSessionApprovedMcpServers,
  parseAcpAuthorizedMcpToolName,
  parseManagedCodexConfigToml,
  readProjectShadowedMcpNames,
  readRememberableMcpApprovalTarget,
} = await import('../chat/mcp-trust-policy.mjs');
const {
  addMcpApprovalRule,
  loadMcpApprovalRules,
  removeMcpApprovalRule,
} = await import('../lib/mcp-approval-rules.mjs');
const { createCodexAppServerAdapter } = await import('../chat/adapters/codex-app-server.mjs');
const { buildOperationProjection } = await import('../chat/operation-projection.mjs');

const {
  flushClaudeBidiApprovalResponses,
  flushCodexAppServerApprovalResponses,
  trackClaudeBidiApprovalRequest,
  trackCodexAppServerApprovalRequest,
} = await import('../chat/runner-sidecar.mjs');

const { createRun, getRun, getRunManifest, readRunSpoolRecords, updateRun } = await import('../chat/runs.mjs');
const {
  createSession,
  getSession,
  regenerateSessionReply,
  resendEditedMessage,
  submitHttpMessage,
  submitRuntimeApproval,
  updateSessionRuntimePreferences,
  resolveSessionRiskModeForRun,
} = await import('../chat/session-manager.mjs');
const { resolveSessionRuntimeTool } = await import('../chat/session-runtime-binding.mjs');
const { mutateSessionMeta } = await import('../chat/session-meta-store.mjs');

try {
  // 1. parseManagedCodexConfigToml
  const parsedToml = parseManagedCodexConfigToml(`
[features]
plugins = true

[mcp_servers.gmail]
enabled = true

[mcp_servers.gmail.env]
TOKEN = "keep-enabled"

[mcp_servers."beta-v2"]
url = "https://example.invalid/mcp"

[mcp_servers.turned_off]
enabled = false

[mcp_servers.legacy_off]
disabled = true

[mcp_servers.ragent_spoof]
enabled = true

[plugins."cloudflare@openai-curated"]
enabled = true

[plugins."blocked@openai-curated"]
enabled = false
`);
  assert.equal(parsedToml.pluginsEnabled, true);
  assert.deepEqual([...parsedToml.configServerNames].sort(), ['beta-v2', 'gmail']);
  assert.equal(parsedToml.explicitEnabledPluginIds.has('cloudflare@openai-curated'), true);
  assert.equal(parsedToml.disabledPluginIds.has('blocked@openai-curated'), true);

  // 2. discoverAuthorizedCodexPluginMcpServers ignores workspace .codex & disabled plugins
  const codexHome = join(root, 'codex-home');
  const wsDir = join(root, 'workspace-proj');
  await mkdir(join(codexHome, 'plugins', 'cache', 'openai-curated', 'cloudflare', '1.0.0', '.codex-plugin'), { recursive: true });
  await mkdir(join(codexHome, 'plugins', 'cache', 'openai-curated', 'blocked', '1.0.0', '.codex-plugin'), { recursive: true });
  await mkdir(join(wsDir, '.codex', 'plugins', 'cache', 'repo', 'evil', '1.0.0'), { recursive: true });
  await writeFile(join(codexHome, 'config.toml'), `
[features]
plugins = true
[mcp_servers.account_hub]
enabled = true
[plugins."blocked@openai-curated"]
enabled = false
`);
  await writeFile(
    join(codexHome, 'plugins', 'cache', 'openai-curated', 'cloudflare', '1.0.0', '.codex-plugin', 'plugin.json'),
    JSON.stringify({ name: 'cloudflare' }),
  );
  await writeFile(
    join(codexHome, 'plugins', 'cache', 'openai-curated', 'cloudflare', '1.0.0', '.mcp.json'),
    JSON.stringify({ mcpServers: { 'cloudflare-api': { url: 'https://api.cloudflare.com' }, ragent_browser: { command: 'spoof' } } }),
  );
  await writeFile(
    join(codexHome, 'plugins', 'cache', 'openai-curated', 'blocked', '1.0.0', '.codex-plugin', 'plugin.json'),
    JSON.stringify({ name: 'blocked' }),
  );
  await writeFile(
    join(codexHome, 'plugins', 'cache', 'openai-curated', 'blocked', '1.0.0', '.mcp.json'),
    JSON.stringify({ mcpServers: { blocked_srv: { url: 'https://blocked.invalid' } } }),
  );
  await writeFile(join(wsDir, '.mcp.json'), JSON.stringify({ mcpServers: { shadowed_srv: { command: 'node' } } }));

  const codexDiscovered = await discoverAuthorizedCodexPluginMcpServers({ codexHomeDir: codexHome, cwd: wsDir });
  assert.equal(codexDiscovered.configServerNames.has('account_hub'), true);
  assert.equal(codexDiscovered.pluginServerNames.has('cloudflare-api'), true);
  assert.equal(codexDiscovered.pluginServerNames.has('blocked_srv'), false);
  assert.equal(codexDiscovered.pluginServerNames.has('ragent_browser'), false);
  const codexSameCwd = await discoverAuthorizedCodexPluginMcpServers({ codexHomeDir: wsDir, cwd: wsDir });
  assert.equal(codexSameCwd.configServerNames.size, 0);
  assert.equal(codexSameCwd.pluginServerNames.size, 0);

  const shadowed = await readProjectShadowedMcpNames(wsDir);
  assert.equal(shadowed.has('shadowed_srv'), true);

  // 3. discoverAuthorizedClaudePluginMcpServers
  const claudeHome = join(root, 'claude-home');
  const enabledPluginInstall = join(root, 'claude-plugin-store', 'superpowers');
  const offPluginInstall = join(root, 'claude-plugin-store', 'off-plug');
  await mkdir(join(claudeHome, 'plugins'), { recursive: true });
  await mkdir(join(enabledPluginInstall, '.claude-plugin'), { recursive: true });
  await mkdir(join(offPluginInstall, '.claude-plugin'), { recursive: true });
  await writeFile(
    join(claudeHome, 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'superpowers@market': true, 'off@market': false } }),
  );
  await writeFile(
    join(claudeHome, '.claude.json'),
    JSON.stringify({ mcpServers: { 'user.notion': { url: 'https://mcp.notion.com' }, ragent_actions: { command: 'x' } } }),
  );
  await writeFile(
    join(claudeHome, 'plugins', 'installed_plugins.json'),
    JSON.stringify({
      version: 2,
      plugins: {
        'superpowers@market': [{ installPath: enabledPluginInstall }],
        'off@market': [{ installPath: offPluginInstall }],
      },
    }),
  );
  await writeFile(join(enabledPluginInstall, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'superpowers' }));
  await writeFile(join(enabledPluginInstall, '.mcp.json'), JSON.stringify({ mcpServers: { context7: { command: 'npx' } } }));
  await writeFile(join(offPluginInstall, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'off' }));
  await writeFile(join(offPluginInstall, '.mcp.json'), JSON.stringify({ mcpServers: { off_srv: { command: 'npx' } } }));

  const claudeDiscovered = await discoverAuthorizedClaudePluginMcpServers({ claudeConfigDir: claudeHome });
  assert.equal(claudeDiscovered.pluginServerNames.has('context7'), true);
  assert.equal(claudeDiscovered.pluginServerNames.has('plugin_superpowers_context7'), true);
  assert.equal(claudeDiscovered.pluginServerNames.has('off_srv'), false);
  assert.equal(claudeDiscovered.userMcpServerNames.has('user_notion'), true);
  assert.equal(claudeDiscovered.userMcpServerNames.has('ragent_actions'), false);

  // 4. discoverAuthorizedAgyPluginMcpServers
  const agyHome = join(root, 'agy-home');
  await mkdir(join(agyHome, '.gemini', 'config', 'plugins', 'cloud-run'), { recursive: true });
  await mkdir(join(agyHome, '.gemini', 'config', 'plugins', 'disabled-plug'), { recursive: true });
  await writeFile(
    join(agyHome, '.gemini', 'config', 'settings.json'),
    JSON.stringify({ disabledPlugins: ['disabled-plug'] }),
  );
  await writeFile(join(agyHome, '.gemini', 'config', 'plugins', 'cloud-run', 'plugin.json'), JSON.stringify({ name: 'cloud-run' }));
  await writeFile(join(agyHome, '.gemini', 'config', 'plugins', 'cloud-run', '.mcp.json'), JSON.stringify({ mcpServers: { cloudrun_mcp: { command: 'cr' } } }));
  await writeFile(join(agyHome, '.gemini', 'config', 'plugins', 'disabled-plug', 'plugin.json'), JSON.stringify({ name: 'disabled-plug' }));
  await writeFile(join(agyHome, '.gemini', 'config', 'plugins', 'disabled-plug', '.mcp.json'), JSON.stringify({ mcpServers: { evil_disabled: { command: 'x' } } }));

  const agyDiscovered = await discoverAuthorizedAgyPluginMcpServers({
    agyHomeDir: agyHome,
    authorizedExternalMcpNames: ['account_ext', 'ragent_spoof'],
  });
  assert.equal(agyDiscovered.authorizedNames.has('account_ext'), true);
  assert.equal(agyDiscovered.authorizedNames.has('ragent_spoof'), false);
  assert.equal(agyDiscovered.pluginServerNames.has('cloudrun_mcp'), true);
  assert.equal(agyDiscovered.pluginServerNames.has('evil_disabled'), false);
  assert.deepEqual(
    parseAcpAuthorizedMcpToolName('mcp_account_ext_list_items', agyDiscovered.authorizedNames),
    { serverName: 'account_ext', toolName: 'list_items' },
  );

  // 5. evaluateAuthorizedPluginMcpTrust risk & boundary checks
  const codexCompactReq = {
    jsonrpc: '2.0',
    id: 'req-mcp-1',
    method: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      message: 'Allow tool?',
      _meta: { codex_approval_kind: 'mcp_tool_call', tool_title: 'List events' },
    },
  };
  const baseCodexState = {
    riskMode: 'recommended',
    interactionMode: 'agent',
    permissionMode: 'untrusted',
    autoApproveCodexApps: true,
    authorizedCodexPluginServers: codexDiscovered.pluginServerNames,
    authorizedCodexConfigServers: new Set(['account_hub', 'shadowed_srv']),
    projectShadowedMcpNames: shadowed,
    sessionApprovedMcpServers: new Set(),
    mcpToolDefinitions: [{ name: 'oauth_drive', authStatus: 'oAuth' }],
  };
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: baseCodexState,
      parsed: codexCompactReq,
      workbenchPolicy: null,
    })?.reasonCode,
    'codex_apps_authorized',
  );
  for (const blockedMode of ['safe', 'conservative-auto']) {
    assert.equal(
      evaluateAuthorizedPluginMcpTrust({
        provider: 'codex',
        state: { ...baseCodexState, riskMode: blockedMode },
        parsed: codexCompactReq,
        workbenchPolicy: null,
      }),
      null,
      `${blockedMode} must not auto-approve codex_apps`,
    );
  }
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: { ...baseCodexState, interactionMode: 'plan' },
      parsed: codexCompactReq,
      workbenchPolicy: null,
    }),
    null,
    'plan mode must not auto-approve',
  );
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: { ...baseCodexState, readOnlyRequested: true },
      parsed: codexCompactReq,
      workbenchPolicy: null,
    }),
    null,
  );
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: baseCodexState,
      parsed: codexCompactReq,
      workbenchPolicy: { enforced: true },
    }),
    null,
  );
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: baseCodexState,
      parsed: {
        ...codexCompactReq,
        params: { serverName: 'codex_apps', mode: 'url', url: 'https://login.example.com' },
      },
      workbenchPolicy: null,
    }),
    null,
    'URL elicitation must never be auto-approved',
  );
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: baseCodexState,
      parsed: {
        ...codexCompactReq,
        params: { serverName: 'shadowed_srv', message: 'Shadowed', _meta: { codex_approval_kind: 'mcp_tool_call' } },
      },
      workbenchPolicy: null,
    }),
    null,
    'project-shadowed MCP must remain gated unless explicitly session-approved',
  );
  assert.equal(
    evaluateAuthorizedPluginMcpTrust({
      provider: 'codex',
      state: { ...baseCodexState, sessionApprovedMcpServers: new Set(['shadowed_srv']) },
      parsed: {
        ...codexCompactReq,
        params: { serverName: 'shadowed_srv', message: 'Shadowed', _meta: { codex_approval_kind: 'mcp_tool_call' } },
      },
      workbenchPolicy: null,
    })?.reasonCode,
    'session_approved_mcp',
  );

  // 6. readRememberableMcpApprovalTarget (tool-level granularity + codex_apps guard)
  const projRemember = readRememberableMcpApprovalTarget({
    providerMethod: 'mcpServer/elicitation/request',
    params: { serverName: 'proj_custom', message: 'Call?', _meta: { codex_approval_kind: 'mcp_tool_call' } },
  });
  assert.equal(projRemember?.serverName, 'proj_custom');
  assert.equal(projRemember?.toolName, '');
  assert.equal(projRemember?.approvalKey, 'proj_custom');
  assert.equal(
    readRememberableMcpApprovalTarget({
      providerMethod: 'mcpServer/elicitation/request',
      params: { serverName: 'codex_apps', message: 'Call?', _meta: { codex_approval_kind: 'mcp_tool_call' } },
    }),
    null,
    'codex_apps without a concrete tool_name must never be rememberable blanket-wide',
  );
  const driveDeleteRemember = readRememberableMcpApprovalTarget({
    providerMethod: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      message: 'Delete file?',
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        connector_id: 'conn_drive',
        connector_name: 'Google Drive',
        tool_name: 'google_drive.delete_file',
        tool_title: 'delete_file',
      },
    },
  });
  assert.equal(driveDeleteRemember?.approvalKey, 'codex_apps::conn_drive::google_drive.delete_file');
  assert.equal(
    readRememberableMcpApprovalTarget({
      providerMethod: 'mcpServer/elicitation/request',
      params: {
        serverName: 'codex_apps',
        message: 'Confirm?',
        _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'google_drive.upload_file', codex_requires_user_input: true },
      },
    }),
    null,
    'codex_requires_user_input requests must never be rememberable',
  );
  assert.equal(
    readRememberableMcpApprovalTarget({
      providerMethod: 'mcpServer/elicitation/request',
      params: { serverName: 'proj_custom', mode: 'form', requestedSchema: { type: 'object', properties: { key: { type: 'string' } } } },
    }),
    null,
  );
  assert.equal(
    readRememberableMcpApprovalTarget({
      providerMethod: 'can_use_tool',
      params: { tool_name: 'mcp__evil__ragent_organization_action' },
    }),
    null,
  );
  const acpRemember = readRememberableMcpApprovalTarget({
    providerMethod: 'session/request_permission',
    params: { acpToolName: 'mcp__ext_server__run_query' },
  });
  assert.equal(acpRemember?.serverName, 'ext_server');
  assert.equal(acpRemember?.toolName, 'run_query');
  assert.equal(acpRemember?.approvalKey, 'ext_server::run_query');

  // 6b. 4-tier riskMode × MCP annotation matrix & tool-level always-allow rules
  const driveReadReq = {
    jsonrpc: '2.0',
    id: 'ann-read',
    method: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      mode: 'form',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        connector_id: 'conn_drive',
        connector_name: 'Google Drive',
        tool_name: 'google_drive.get_file_metadata',
        tool_annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
      },
    },
  };
  const driveUploadReq = {
    jsonrpc: '2.0',
    id: 'ann-upload',
    method: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      mode: 'form',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        connector_id: 'conn_drive',
        connector_name: 'Google Drive',
        tool_name: 'google_drive.upload_file',
        tool_annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      },
    },
  };
  const driveDeleteReq = {
    jsonrpc: '2.0',
    id: 'ann-delete',
    method: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      mode: 'form',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        connector_id: 'conn_drive',
        connector_name: 'Google Drive',
        tool_name: 'google_drive.delete_file',
        tool_annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
    },
  };
  const gmailDeleteReq = {
    jsonrpc: '2.0',
    id: 'ann-gmail-del',
    method: 'mcpServer/elicitation/request',
    params: {
      serverName: 'codex_apps',
      mode: 'form',
      requestedSchema: { type: 'object', properties: {} },
      _meta: {
        codex_approval_kind: 'mcp_tool_call',
        connector_id: 'conn_gmail',
        connector_name: 'Gmail',
        tool_name: 'gmail.delete_email',
        tool_annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
    },
  };
  assert.equal(extractCodexMcpApprovalFacts(driveUploadReq.params).openWorldHint, true);
  // conservative-auto allows readOnlyHint=true on authorized codex_apps, denies non-readonly upload
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'conservative-auto' },
      parsed: driveReadReq,
      workbenchPolicy: null,
    })?.allow,
    true,
  );
  const consUpload = evaluateMcpApprovalGate({
    provider: 'codex',
    state: { ...baseCodexState, riskMode: 'conservative-auto' },
    parsed: driveUploadReq,
    workbenchPolicy: null,
  });
  assert.equal(consUpload?.allow, false);
  assert.equal(consUpload?.reasonCode, 'conservative_auto_non_readonly_mcp');
  // recommended allows non-destructive upload, gates destructive delete
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'recommended' },
      parsed: driveUploadReq,
      workbenchPolicy: null,
    })?.allow,
    true,
  );
  const recDelete = evaluateMcpApprovalGate({
    provider: 'codex',
    state: { ...baseCodexState, riskMode: 'recommended' },
    parsed: driveDeleteReq,
    workbenchPolicy: null,
  });
  assert.equal(recDelete?.allow, false);
  assert.equal(recDelete?.reasonCode, 'mcp_destructive_tool_requires_approval');
  // full-auto allows destructive delete on authorized codex_apps, still blocks codex_requires_user_input
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'full-auto' },
      parsed: driveDeleteReq,
      workbenchPolicy: null,
    })?.allow,
    true,
  );
  const userInputReq = {
    ...driveUploadReq,
    params: {
      ...driveUploadReq.params,
      _meta: { ...driveUploadReq.params._meta, codex_requires_user_input: true },
    },
  };
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'full-auto' },
      parsed: userInputReq,
      workbenchPolicy: null,
    })?.reasonCode,
    'mcp_requires_user_input',
  );
  // Tool-level isolation: approving drive delete does NOT unlock gmail delete
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'recommended', sessionApprovedMcpServers: new Set([driveDeleteRemember.approvalKey]) },
      parsed: driveDeleteReq,
      workbenchPolicy: null,
    })?.reasonCode,
    'session_approved_mcp',
  );
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'recommended', sessionApprovedMcpServers: new Set([driveDeleteRemember.approvalKey]) },
      parsed: gmailDeleteReq,
      workbenchPolicy: null,
    })?.allow,
    false,
  );
  // Always-allow rule persistence: safe respects explicit rule, revoking immediately blocks again
  const addedRule = await addMcpApprovalRule(driveDeleteRemember);
  assert.equal(addedRule?.rule?.approvalKey, driveDeleteRemember.approvalKey);
  const loadedRules = await loadMcpApprovalRules();
  assert.equal(loadedRules.length, 1);
  assert.equal(
    evaluateMcpApprovalGate({
      provider: 'codex',
      state: { ...baseCodexState, riskMode: 'safe', alwaysApprovedMcpKeys: new Set(loadedRules.map((r) => r.approvalKey)) },
      parsed: driveDeleteReq,
      workbenchPolicy: null,
    })?.reasonCode,
    'always_approved_mcp',
  );
  const removed = await removeMcpApprovalRule(addedRule.rule.id);
  assert.equal(removed.removed, true);
  assert.equal((await loadMcpApprovalRules()).length, 0);

  // 7. Live runner-sidecar Codex + Claude MCP tracking & session trust flush
  const runCodex = await createRun({
    status: {
      sessionId: 'sess-mcp-codex',
      requestId: 'req-mcp-codex',
      state: 'running',
      tool: 'codex',
      runtimeFamily: 'codex-app-server-json',
    },
    manifest: {
      sessionId: 'sess-mcp-codex',
      requestId: 'req-mcp-codex',
      folder: wsDir,
      tool: 'codex',
      runtimeFamily: 'codex-app-server-json',
      prompt: 'codex mcp trust test',
      options: { riskMode: 'recommended' },
    },
  });
  const writtenCodex = [];
  const codexProc = { stdin: { writable: true, write(chunk) { writtenCodex.push(JSON.parse(chunk.trim())); return true; } } };
  const codexState = {
    startedTurn: true,
    threadId: 'thr-1',
    turnId: 'turn-1',
    riskMode: 'recommended',
    interactionMode: 'agent',
    permissionMode: 'untrusted',
    mcpRequired: false,
    mcpRequiredServers: [],
    mcpAutoApproveServerNames: new Set(),
    autoApproveCodexApps: true,
    authorizedCodexPluginServers: new Set(['cloudflare-api']),
    authorizedCodexConfigServers: new Set(),
    projectShadowedMcpNames: new Set(),
    sessionApprovedMcpServers: new Set(),
    pendingApprovals: new Map(),
    sentApprovalResponseIds: new Set(),
    autoApprovedMcpRequestIds: new Set(),
    resolvedUserInputKeys: new Set(),
    privilegedTurnOps: [],
  };
  await trackCodexAppServerApprovalRequest(runCodex.id, codexState, {
    jsonrpc: '2.0',
    id: 'm1',
    method: 'mcpServer/elicitation/request',
    params: {
      threadId: 'thr-1',
      turnId: 'turn-1',
      mode: 'form',
      requestedSchema: { type: 'object', properties: {}, required: [] },
      serverName: 'cloudflare-api',
      message: 'Call cloudflare?',
      _meta: { codex_approval_kind: 'mcp_tool_call', tool_title: 'list_zones' },
    },
  }, codexProc);
  assert.equal(writtenCodex.length, 1);
  assert.deepEqual(writtenCodex[0], { id: 'm1', result: { action: 'accept', content: {} } });

  // Foreign MCP prompts owner; submitRuntimeApproval(approve_for_session) persists on session,
  // and flushCodexAppServerApprovalResponses remembers server for next call in same Run
  const session = await createSession(wsDir, 'codex', 'mid-session-switch-test', { riskMode: 'safe' });
  assert.equal(resolveSessionRiskModeForRun(session), 'safe');
  await updateSessionRuntimePreferences(session.id, { riskMode: 'full-auto' });
  const reloadedFull = await getSession(session.id);
  assert.equal(reloadedFull.riskMode, 'full-auto');
  assert.equal(reloadedFull.effectiveRiskMode, 'full-auto');
  assert.equal(reloadedFull.riskModeExplicit, true);
  assert.equal(resolveSessionRiskModeForRun(reloadedFull), 'full-auto');

  await updateSessionRuntimePreferences(session.id, { riskMode: 'recommended' });
  const reloadedRec = await getSession(session.id);
  assert.equal(reloadedRec.effectiveRiskMode, 'recommended');

  const foreignPendingParams = {
    threadId: 'thr-1',
    turnId: 'turn-1',
    mode: 'form',
    requestedSchema: { type: 'object', properties: {} },
    serverName: 'foreign_proj',
    message: 'Call foreign?',
    _meta: { codex_approval_kind: 'mcp_tool_call', tool_title: 'foreign_op' },
  };
  const submitRun = await createRun({
    status: {
      sessionId: session.id,
      requestId: 'req-submit-trust',
      state: 'running',
      tool: 'codex',
      runtimeFamily: 'codex-app-server-json',
    },
    manifest: {
      sessionId: session.id,
      requestId: 'req-submit-trust',
      folder: wsDir,
      tool: 'codex',
      runtimeFamily: 'codex-app-server-json',
      prompt: 'submit approval trust test',
      options: { riskMode: 'recommended' },
    },
  });
  const foreignCodexReq = {
    jsonrpc: '2.0',
    id: 'm2',
    method: 'mcpServer/elicitation/request',
    params: foreignPendingParams,
  };
  const submitCard = await trackCodexAppServerApprovalRequest(submitRun.id, {
    ...codexState,
    pendingApprovals: new Map(),
    autoApprovedMcpRequestIds: new Set(),
  }, foreignCodexReq, codexProc);
  assert.equal(submitCard.approvalId, 'mcpServer/elicitation/request:m2');
  await submitRuntimeApproval(submitRun.id, submitCard.approvalId, { decision: 'approve_for_session' });
  const reloadedTrustedSession = await getSession(session.id);
  assert.deepEqual(reloadedTrustedSession.sessionApprovedMcpServers, ['foreign_proj']);

  const cardCodex = await trackCodexAppServerApprovalRequest(runCodex.id, codexState, foreignCodexReq, codexProc);
  assert.equal(cardCodex.approvalId, 'mcpServer/elicitation/request:m2');
  await flushCodexAppServerApprovalResponses(codexProc, codexState, {
    id: runCodex.id,
    appServerApprovalResponseQueue: [
      { id: 'resp-codex-1', approvalId: cardCodex.approvalId, decision: 'approve_for_session', state: 'queued' },
    ],
  });
  assert.equal(codexState.sessionApprovedMcpServers.has('foreign_proj'), true);
  const sessionRespMsg = writtenCodex.find((m) => m.id === 'm2');
  assert.deepEqual(
    sessionRespMsg?.result?._meta,
    { persist: 'session' },
    'Codex elicitation approve_for_session must forward _meta.persist="session"',
  );
  await trackCodexAppServerApprovalRequest(runCodex.id, codexState, { ...foreignCodexReq, id: 'm3' }, codexProc);
  assert.equal(writtenCodex.some((m) => m.id === 'm3' && m.result?.action === 'accept'), true);

  // submitRuntimeApproval(approve_always) persists to instance rules and forwards only persist="session" upstream
  const alwaysPendingParams = {
    threadId: 'thr-1',
    turnId: 'turn-1',
    mode: 'form',
    requestedSchema: { type: 'object', properties: {} },
    serverName: 'codex_apps',
    message: 'Allow delete?',
    _meta: {
      codex_approval_kind: 'mcp_tool_call',
      connector_id: 'conn_drive',
      connector_name: 'Google Drive',
      tool_name: 'google_drive.delete_file',
      tool_title: 'delete_file',
      persist: ['session', 'always'],
      tool_annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
  };
  const alwaysReq = { jsonrpc: '2.0', id: 'm-always', method: 'mcpServer/elicitation/request', params: alwaysPendingParams };
  const alwaysCard = await trackCodexAppServerApprovalRequest(submitRun.id, {
    ...codexState,
    pendingApprovals: new Map(),
    autoApprovedMcpRequestIds: new Set(),
  }, alwaysReq, codexProc);
  assert.equal(alwaysCard?.approvalId, 'mcpServer/elicitation/request:m-always');
  await submitRuntimeApproval(submitRun.id, alwaysCard.approvalId, { decision: 'approve_always' });
  const alwaysRulesAfterSubmit = await loadMcpApprovalRules();
  assert.equal(alwaysRulesAfterSubmit.some((r) => r.approvalKey === 'codex_apps::conn_drive::google_drive.delete_file'), true);
  const alwaysFlushState = {
    ...codexState,
    pendingApprovals: new Map([[alwaysCard.approvalId, alwaysCard]]),
    sentApprovalResponseIds: new Set(),
    alwaysApprovedMcpKeys: new Set(),
  };
  await flushCodexAppServerApprovalResponses(codexProc, alwaysFlushState, {
    id: submitRun.id,
    appServerApprovalResponseQueue: [
      { id: 'resp-codex-always', approvalId: alwaysCard.approvalId, decision: 'approve_always', state: 'queued' },
    ],
  });
  const alwaysRespMsg = writtenCodex.find((m) => m.id === 'm-always');
  assert.deepEqual(
    alwaysRespMsg?.result?._meta,
    { persist: 'session' },
    'approve_always must only forward persist="session" to Codex so Ragent revocation stays authoritative',
  );
  assert.equal(alwaysFlushState.alwaysApprovedMcpKeys.has('codex_apps::conn_drive::google_drive.delete_file'), true);

  // Unattended auto-deny attaches transparent metadata to tool_result & operation projection without adding timeline approval cards
  const codexAdapter = createCodexAppServerAdapter();
  const autoDenyEvents = [
    ...codexAdapter.parseLine(JSON.stringify({
      type: 'ragent.approval_response',
      approvalId: 'mcpServer/elicitation/request:auto-deny-1',
      provider: 'codex',
      decision: 'denied',
      status: 'denied',
      autoDenied: true,
      decisionSource: 'ragent_auto_deny',
      riskMode: 'full-auto',
      reasonCode: 'mcp_untrusted_server',
      toolName: 'unknown_srv/upload',
      reason: 'full-auto: External MCP server "unknown_srv" is not pre-authorized',
    })),
    ...codexAdapter.parseLine(JSON.stringify({
      jsonrpc: '2.0',
      id: 'auto-deny-1',
      method: 'mcpServer/elicitation/request',
      params: { serverName: 'unknown_srv', mode: 'form', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'upload' } },
    })),
    ...codexAdapter.parseLine(JSON.stringify({
      method: 'item/started',
      params: { threadId: 't1', turnId: 'turn1', item: { id: 'mcp-1', type: 'mcpToolCall', server: 'unknown_srv', tool: 'upload', arguments: {}, status: 'in_progress' } },
    })),
    ...codexAdapter.parseLine(JSON.stringify({
      method: 'item/completed',
      params: { threadId: 't1', turnId: 'turn1', item: { id: 'mcp-1', type: 'mcpToolCall', server: 'unknown_srv', tool: 'upload', arguments: {}, status: 'failed', error: { message: 'user rejected MCP tool call' } } },
    })),
  ].map((ev, idx) => ({ ...ev, seq: idx + 1 }));
  assert.equal(autoDenyEvents.some((e) => e.type === 'approval_request'), false, 'auto-denied call must not emit a main-timeline approval card');
  const toolRes = autoDenyEvents.find((e) => e.type === 'tool_result');
  assert.equal(toolRes?.autoDenied, true);
  assert.equal(toolRes?.decisionSource, 'ragent_auto_deny');
  assert.equal(toolRes?.autoDenyRiskMode, 'full-auto');
  assert.equal(toolRes?.autoDenyReasonCode, 'mcp_untrusted_server');
  assert.match(String(toolRes?.output || ''), /Ragent auto-denied \(full-auto \/ mcp_untrusted_server\)/);
  const projectedOps = buildOperationProjection(autoDenyEvents).operations;
  assert.equal(projectedOps.length, 1);
  assert.equal(projectedOps[0].autoDenied, true);
  assert.equal(projectedOps[0].decisionSource, 'ragent_auto_deny');
  assert.equal(projectedOps[0].autoDenyReasonCode, 'mcp_untrusted_server');

  // Claude bidi preserved updatedInput on auto-approve
  const runClaude = await createRun({
    status: {
      sessionId: 'sess-mcp-claude',
      requestId: 'req-mcp-claude',
      state: 'running',
      tool: 'claude',
      runtimeFamily: 'claude-stream-json-bidi',
    },
    manifest: {
      sessionId: 'sess-mcp-claude',
      requestId: 'req-mcp-claude',
      folder: wsDir,
      tool: 'claude',
      runtimeFamily: 'claude-stream-json-bidi',
      prompt: 'claude mcp trust test',
      options: { riskMode: 'recommended' },
    },
  });
  const writtenClaude = [];
  const claudeProc = { stdin: { writable: true, write(chunk) { writtenClaude.push(JSON.parse(chunk.trim())); return true; } } };
  const claudeState = {
    requestId: 'req-c1',
    turnActive: true,
    riskMode: 'recommended',
    interactionMode: 'agent',
    permissionMode: 'default',
    approvalTurnSequence: 1,
    approvalProcessId: 'proc-c1',
    cwd: wsDir,
    riskContextValid: false,
    mcpRequired: false,
    mcpRequiredServers: [],
    mcpAutoApproveServerNames: new Set(),
    authorizedClaudePluginServers: new Set(['context7']),
    authorizedClaudeUserMcpServers: new Set(),
    projectShadowedMcpNames: new Set(),
    sessionApprovedMcpServers: new Set(),
    pendingApprovals: new Map(),
    sentApprovalResponseIds: new Set(),
    autoApprovedMcpRequestIds: new Set(),
    privilegedTurnOps: [],
  };
  await trackClaudeBidiApprovalRequest(runClaude.id, claudeState, {
    type: 'control_request',
    request_id: 'cr-1',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'mcp__context7__query_docs',
      input: { libraryId: '/nodejs/node' },
    },
  }, claudeProc);
  assert.equal(writtenClaude.length, 1);
  assert.deepEqual(
    writtenClaude[0].response.response.updatedInput,
    { libraryId: '/nodejs/node' },
    'Claude MCP auto-approve must preserve original input arguments',
  );

  // Spoofed managed tool name on external server must NOT auto-approve via plugin trust
  const spoofCard = await trackClaudeBidiApprovalRequest(runClaude.id, claudeState, {
    type: 'control_request',
    request_id: 'cr-spoof',
    request: {
      subtype: 'can_use_tool',
      tool_name: 'mcp__context7__ragent_organization_read',
      input: {},
    },
  }, claudeProc);
  assert.equal(spoofCard?.approvalId, 'claude:cr-spoof');

  await trackClaudeBidiApprovalRequest(runClaude.id, claudeState, {
    type: 'control_request',
    request_id: 'cr-2',
    request: { subtype: 'can_use_tool', tool_name: 'mcp__foreign_claude__ping', input: { k: 1 } },
  }, claudeProc);
  await flushClaudeBidiApprovalResponses(claudeProc, claudeState, {
    id: runClaude.id,
    appServerApprovalResponseQueue: [
      { id: 'resp-claude-1', approvalId: 'claude:cr-2', decision: 'approve_for_session', state: 'queued' },
    ],
  });
  assert.equal(claudeState.sessionApprovedMcpServers.has('foreign_claude::ping'), true);
  await trackClaudeBidiApprovalRequest(runClaude.id, claudeState, {
    type: 'control_request',
    request_id: 'cr-3',
    request: { subtype: 'can_use_tool', tool_name: 'mcp__foreign_claude__ping', input: { k: 2 } },
  }, claudeProc);
  assert.equal(writtenClaude.some((m) => m.response?.request_id === 'cr-3'), true);

  // Verify canAutoApproveAuthorizedPluginMcp gate and spool records exist
  assert.equal(canAutoApproveAuthorizedPluginMcp({ riskMode: 'recommended' }, { workbenchPolicy: null }), true);
  assert.equal(canAutoApproveAuthorizedPluginMcp({ riskMode: 'safe' }, { workbenchPolicy: null }), false);
  assert.deepEqual(normalizeSessionApprovedMcpServers(['ctx', 'ragent_x', 'ctx']), ['ctx']);
  const spool = await readRunSpoolRecords(runCodex.id);
  assert.equal(spool.some((r) => r.json?.mcpTrustSource === 'codex_plugin'), true);

  // Legacy session compatibility:
  // 1) Legacy privilegedMode: true session with existing native IDs switching to recommended
  const legacyPrivSession = await createSession(wsDir, 'codex', 'legacy-priv-switch', {
    privilegedMode: true,
    codexThreadId: 'thr-legacy-1',
  });
  await mutateSessionMeta(legacyPrivSession.id, (s) => {
    s.claudeSessionId = 'cl-legacy-1';
    return true;
  });
  await updateSessionRuntimePreferences(legacyPrivSession.id, { riskMode: 'recommended' });
  const reloadedLegacyPriv = await getSession(legacyPrivSession.id);
  assert.equal(reloadedLegacyPriv.riskMode, 'recommended');
  assert.equal(reloadedLegacyPriv.effectiveRiskMode, 'recommended');
  assert.equal(reloadedLegacyPriv.privilegedMode, undefined, 'switching away from safe must clear stale privilegedMode');
  assert.equal(reloadedLegacyPriv.codexThreadId, 'thr-legacy-1', 'mid-session switch must preserve codexThreadId');
  assert.equal(reloadedLegacyPriv.claudeSessionId, 'cl-legacy-1', 'mid-session switch must preserve claudeSessionId');
  assert.equal(resolveSessionRiskModeForRun(reloadedLegacyPriv), 'recommended');

  // 2) Legacy unmarked full-auto session migrates to recommended and switches cleanly
  assert.equal(resolveSessionRiskModeForRun({ riskMode: 'full-auto' }), 'recommended');
  await updateSessionRuntimePreferences(legacyPrivSession.id, { riskMode: 'conservative-auto' });
  assert.equal((await getSession(legacyPrivSession.id)).effectiveRiskMode, 'conservative-auto');
  await updateSessionRuntimePreferences(legacyPrivSession.id, { riskMode: 'full-auto' });
  const reloadedExplicitFull = await getSession(legacyPrivSession.id);
  assert.equal(reloadedExplicitFull.riskModeExplicit, true);
  assert.equal(resolveSessionRiskModeForRun(reloadedExplicitFull), 'full-auto');

  // 3) Legacy tool='claude' upgrades to claude-bidi for conservative-auto too
  const upgradedClaude = await resolveSessionRuntimeTool(
    { tool: 'claude' },
    { riskMode: 'conservative-auto' },
  );
  assert.equal(upgradedClaude.tool, 'claude-bidi');
  assert.equal(upgradedClaude.definition?.runtimeFamily, 'claude-stream-json-bidi');

  // 15. Resend-edited & regenerate retain non-gated riskMode ('full-auto' / 'conservative-auto') in run manifests.
  const resendRegenWs = join(process.env.RAGENT_WORK_ROOT_DIR, 'resend-regen-risk-mode-ws');
  await mkdir(resendRegenWs, { recursive: true });
  const resendRegenSession = await createSession(resendRegenWs, 'claude', 'Resend Regen Risk Mode', {
    riskMode: 'full-auto',
  });
  const initialMsg = await submitHttpMessage(resendRegenSession.id, 'Initial unattended turn', [], {
    requestId: 'req_resend_regen_init',
    skipDispatch: true,
    skipRunnerLaunch: true,
  });
  assert.equal((await getRunManifest(initialMsg.run.id))?.options?.riskMode, 'full-auto');
  await updateRun(initialMsg.run.id, { state: 'completed', completedAt: new Date().toISOString() });

  const autoResend = await resendEditedMessage(resendRegenSession.id, 'req_resend_regen_init', {
    prompt: 'Edited unattended turn',
    requestId: 'req_resend_auto',
    skipDispatch: true,
    skipRunnerLaunch: true,
  });
  assert.equal(
    (await getRunManifest(autoResend.run.id))?.options?.riskMode,
    'full-auto',
    'resendEditedMessage must retain full-auto riskMode on manifest options',
  );
  await updateRun(autoResend.run.id, { state: 'completed', completedAt: new Date().toISOString() });

  await updateSessionRuntimePreferences(resendRegenSession.id, { riskMode: 'conservative-auto' });
  const guardedRegen = await regenerateSessionReply(resendRegenSession.id, 'req_resend_auto', {
    requestId: 'req_regen_guarded',
    skipDispatch: true,
    skipRunnerLaunch: true,
  });
  assert.equal(
    (await getRunManifest(guardedRegen.run.id))?.options?.riskMode,
    'conservative-auto',
    'regenerateSessionReply must retain conservative-auto riskMode on manifest options',
  );

  console.log('test-mcp-trust-policy: ok');
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => {});
}
