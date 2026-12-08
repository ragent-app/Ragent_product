#!/usr/bin/env node
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  describeAcpPermissionToolCall,
  parseAcpEvent,
} from '../chat/adapters/acp-stdio.mjs';
import {
  evaluateMcpApprovalGate,
  parseAcpCallMcpToolParams,
  readRememberableMcpApprovalTarget,
} from '../chat/mcp-trust-policy.mjs';
import {
  PRIVILEGED_GATE_DECISION,
  decideRiskGate,
  decideRiskGateWithSyntax,
  readGateCommand,
} from '../chat/privileged-gate.mjs';
import { resolveProviderPermissionPolicy } from '../chat/provider-contract.mjs';
import { decideWindowsApproval } from '../chat/windows-approval-gate.mjs';
import { ensureAgyGatedSettings } from '../lib/agy-runtime.mjs';

// 1. Cross-platform mode contract: all 4 riskModes map agy-acp to gated `default`.
for (const platform of ['win32', 'linux', 'darwin']) {
  for (const riskMode of ['safe', 'recommended', 'conservative-auto', 'full-auto']) {
    const policy = resolveProviderPermissionPolicy('agy-acp', { riskMode, platform });
    assert.equal(policy?.id, 'default', `agy-acp ${platform}/${riskMode} must resolve to default`);
    assert.equal(policy?.acpModeId, 'default');
    assert.equal(policy?.dangerouslySkipPermissions, false);
  }
}

// 2. ensureAgyGatedSettings strips bypass toolPermission while preserving other settings.
{
  const dir = mkdtempSync(join(tmpdir(), 'ragent-agy-settings-'));
  try {
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ toolPermission: 'always-proceed', trustedWorkspaces: ['/work'] }), 'utf8');
    assert.equal(await ensureAgyGatedSettings(dir), true);
    const updated = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(updated.toolPermission, undefined);
    assert.deepEqual(updated.trustedWorkspaces, ['/work']);
    assert.equal(await ensureAgyGatedSettings(dir), false, 'second call is a no-op');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 3. Live AgY 1.5.12 wire formats: Path, write_file, edit_file, run_command, call_mcp_tool.
{
  const writeDesc = describeAcpPermissionToolCall({
    toolCallId: 'tc-write',
    name: 'write_file',
    kind: 'edit',
    title: 'File out.txt',
    input: { Path: '/work/out.txt', Content: 'hello', Overwrite: true },
  });
  assert.equal(writeDesc.approvalKind, 'file_change');
  assert.deepEqual(writeDesc.filePaths, ['/work/out.txt']);

  const editDesc = describeAcpPermissionToolCall({
    toolCallId: 'tc-edit',
    name: 'edit_file',
    kind: 'edit',
    title: 'File sample.txt',
    input: { Path: 'C:\\work\\sample.txt', Target: 'a', Replacement: 'b' },
  });
  assert.equal(editDesc.approvalKind, 'file_change');
  assert.deepEqual(editDesc.filePaths, ['C:\\work\\sample.txt']);

  const cmdDesc = describeAcpPermissionToolCall({
    toolCallId: 'tc-cmd',
    name: 'run_command',
    kind: 'execute',
    title: 'echo hi',
    input: { CommandLine: 'echo hi', WaitMsBeforeAsync: 5000, toolSummary: 'Echo hi' },
  });
  assert.equal(cmdDesc.approvalKind, 'command');
  assert.equal(cmdDesc.command, 'echo hi');

  // AgY 1.5.12 lazy MCP calls arrive with kind="execute" and name="call_mcp_tool".
  const mcpDesc = describeAcpPermissionToolCall({
    toolCallId: 'tc-mcp',
    name: 'call_mcp_tool',
    kind: 'execute',
    title: 'MCP Tool upload_file',
    input: { ServerName: 'google_drive', ToolName: 'upload_file', Arguments: { name: 'a.txt' } },
  });
  assert.equal(mcpDesc.approvalKind, 'permissions', 'call_mcp_tool must never be misclassified as shell command');
  assert.equal(mcpDesc.command, '');

  const events = parseAcpEvent(JSON.stringify({
    jsonrpc: '2.0',
    id: 'jetski-acp-front:9',
    method: 'session/request_permission',
    params: {
      sessionId: 'sess-1',
      toolCall: {
        toolCallId: 'tc-mcp',
        name: 'call_mcp_tool',
        kind: 'execute',
        title: 'MCP Tool upload_file',
        rawInput: { ServerName: 'google_drive', ToolName: 'upload_file', Arguments: {} },
      },
      options: [
        { optionId: 'allow', kind: 'allow_once' },
        { optionId: 'deny', kind: 'reject_once' },
      ],
    },
  }), { provider: 'agy', runtimeFamily: 'agy-acp' });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'approval_request');
  assert.equal(events[0].kind, 'permissions');
  assert.equal(events[0].canApproveAlways, true);
  assert.equal(events[0].mcpApprovalTarget?.approvalKey, 'google_drive::upload_file');
}

// 4. External MCP 4-tier matrix for AgY `call_mcp_tool` with annotations & revocation.
{
  const makeMcpApproval = (annotations = null) => ({
    approvalId: 'agy:perm-mcp',
    providerMethod: 'session/request_permission',
    kind: 'permissions',
    params: {
      acpToolName: 'call_mcp_tool',
      input: { ServerName: 'google_drive', ToolName: 'upload_file', Arguments: {} },
      toolCall: {
        name: 'call_mcp_tool',
        ...(annotations ? { annotations } : {}),
      },
    },
  });

  assert.deepEqual(parseAcpCallMcpToolParams(makeMcpApproval().params), {
    serverName: 'google_drive',
    toolName: 'upload_file',
  });
  assert.equal(
    readRememberableMcpApprovalTarget(makeMcpApproval())?.approvalKey,
    'google_drive::upload_file',
  );

  const baseState = {
    authorizedExternalMcpNames: new Set(['google_drive']),
    authorizedAgyPluginServers: new Set(),
    sessionApprovedMcpServers: new Set(),
    alwaysApprovedMcpKeys: new Set(),
    projectShadowedMcpNames: new Set(),
  };

  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'recommended' }, approval: makeMcpApproval(), workbenchPolicy: false }).allow,
    true,
    'recommended auto-allows authorized unannotated call_mcp_tool',
  );
  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'recommended' }, approval: makeMcpApproval({ destructiveHint: true }), workbenchPolicy: false }).allow,
    false,
    'recommended prompts on destructive call_mcp_tool',
  );
  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'conservative-auto' }, approval: makeMcpApproval({ readOnlyHint: true }), workbenchPolicy: false }).allow,
    true,
    'conservative-auto auto-allows readOnly call_mcp_tool',
  );
  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'conservative-auto' }, approval: makeMcpApproval(), workbenchPolicy: false }).allow,
    false,
    'conservative-auto denies unannotated call_mcp_tool',
  );
  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'safe', alwaysApprovedMcpKeys: new Set(['google_drive::upload_file']) }, approval: makeMcpApproval(), workbenchPolicy: false }).allow,
    true,
    'safe honors instance-level Always allow rule',
  );
  assert.equal(
    evaluateMcpApprovalGate({ provider: 'acp', state: { ...baseState, riskMode: 'safe' }, approval: makeMcpApproval(), workbenchPolicy: false }).allow,
    false,
    'safe prompts immediately after Always allow rule is revoked',
  );
}

// 5. POSIX command gating (Linux / macOS / Android PRoot) for AgY `run_command`.
{
  const posixContext = {
    schemaVersion: 1,
    platform: 'linux',
    trustedWorkspaceRoot: '/work/proj',
    protectedRoots: ['/etc/ragent'],
    systemPathRoots: ['/etc', '/usr', '/var'],
  };
  const makeAcpCmd = (command, extraParams = {}) => ({
    approvalId: 'agy:cmd-1',
    providerMethod: 'session/request_permission',
    kind: 'command',
    requestClass: 'tool_invocation',
    params: {
      tool_name: 'run_command',
      acpToolName: 'run_command',
      acpCommandTool: true,
      command,
      input: { CommandLine: command, command },
      ...extraParams,
    },
  });

  assert.equal(readGateCommand(makeAcpCmd('echo hello')), 'echo hello');
  assert.equal(
    decideRiskGate(makeAcpCmd('echo hello'), { riskMode: 'recommended', cwd: '/work/proj', projectRoot: '/work/proj', riskContext: posixContext }).decision,
    PRIVILEGED_GATE_DECISION.AUTO_ALLOW,
  );
  const dangerDecision = decideRiskGate(makeAcpCmd('rm -rf .git'), { riskMode: 'recommended', cwd: '/work/proj', projectRoot: '/work/proj', riskContext: posixContext });
  assert.equal(dangerDecision.decision, PRIVILEGED_GATE_DECISION.ACCUMULATE);
  assert.equal(dangerDecision.risk.tier, 'danger');

  const safeSyntax = await decideRiskGateWithSyntax(makeAcpCmd('echo hello && pwd'), {
    riskMode: 'recommended',
    cwd: '/work/proj',
    projectRoot: '/work/proj',
    riskContext: posixContext,
    localExecution: true,
  });
  assert.equal(safeSyntax.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, 'POSIX AST must allow safe composite AgY command');

  const dangerSyntax = await decideRiskGateWithSyntax(makeAcpCmd('echo hi && rm -rf .git'), {
    riskMode: 'recommended',
    cwd: '/work/proj',
    projectRoot: '/work/proj',
    riskContext: posixContext,
    localExecution: true,
  });
  assert.notEqual(dangerSyntax.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, 'POSIX AST must block dangerous composite AgY command in recommended');

  const fullAutoRedline = await decideRiskGateWithSyntax(makeAcpCmd('echo hi && rm -rf /'), {
    riskMode: 'full-auto',
    cwd: '/work/proj',
    projectRoot: '/work/proj',
    riskContext: posixContext,
    localExecution: true,
  });
  assert.notEqual(fullAutoRedline.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, 'full-auto must still block catastrophic root wipe');

  // POSIX file scope verification must fail closed for unverified/protected/outside-workspace paths on Linux & macOS.
  for (const platform of ['linux', 'darwin']) {
    const fileCtx = { ...posixContext, platform };
    const envRead = {
      approvalId: 'agy:file-env',
      providerMethod: 'session/request_permission',
      kind: 'permissions',
      requestClass: 'tool_invocation',
      params: {
        tool_name: 'Read',
        acpToolName: 'read_file',
        input: { Path: '/work/proj/.env', file_path: '/work/proj/.env' },
      },
    };
    const res = await decideRiskGateWithSyntax(envRead, {
      riskMode: 'recommended',
      cwd: '/work/proj',
      projectRoot: '/work/proj',
      riskContext: fileCtx,
      localExecution: true,
    });
    assert.notEqual(res.decision, PRIVILEGED_GATE_DECISION.AUTO_ALLOW, `${platform}: .env read must never auto-allow`);
  }
}

// 6. Windows command gating for AgY `run_command` (PowerShell AST) and fail-closed for unknown ACP harnesses.
{
  const winState = {
    provider: 'agy',
    runtimeFamily: 'agy-acp',
    cwd: 'C:\\work',
    riskContextValid: true,
    riskContext: { platform: 'win32', trustedWorkspaceRoot: 'C:\\work', protectedRoots: [], systemPathRoots: ['C:\\Windows'] },
  };
  const acpCmd = (command, acpToolName = 'run_command') => ({
    approvalId: 'agy:win-cmd-1',
    providerMethod: 'session/request_permission',
    kind: 'command',
    requestClass: 'tool_invocation',
    params: {
      tool_name: acpToolName,
      acpToolName,
      acpCommandTool: true,
      command,
      input: { CommandLine: command, command },
    },
  });
  const safePs = async () => ({ complete: true, actions: [{ kind: 'read', workspace: true, target: { lexical: 'C:\\work\\a.txt', actual: 'C:\\work\\a.txt' } }] });
  const writePs = async () => ({ complete: true, actions: [{ kind: 'write', workspace: true, target: { lexical: 'C:\\work\\a.txt', actual: 'C:\\work\\a.txt' } }] });
  const outsideWritePs = async () => ({ complete: true, actions: [{ kind: 'write', workspace: false, target: { lexical: 'C:\\other\\a.txt', actual: 'C:\\other\\a.txt' } }] });

  assert.equal(
    (await decideWindowsApproval(acpCmd('Get-Content a.txt'), { ...winState, riskMode: 'recommended' }, { analyze: safePs })).decision,
    'auto-allow',
    'AgY Windows run_command safe read auto-allows in recommended',
  );
  assert.equal(
    (await decideWindowsApproval(acpCmd('Set-Content a.txt ok'), { ...winState, riskMode: 'full-auto' }, { analyze: writePs })).decision,
    'auto-allow',
    'AgY Windows run_command workspace write auto-allows in full-auto',
  );
  assert.equal(
    (await decideWindowsApproval(acpCmd('Set-Content C:\\other\\a.txt ok'), { ...winState, riskMode: 'conservative-auto' }, { analyze: outsideWritePs })).decision,
    'prompt',
    'AgY Windows run_command outside-workspace write is gated in conservative-auto',
  );
  assert.equal(
    (await decideWindowsApproval(acpCmd('Get-Content a.txt'), { ...winState, provider: 'unknown-acp', runtimeFamily: 'unknown-acp', riskMode: 'recommended' }, { analyze: safePs })).decision,
    'prompt',
    'Non-AgY ACP run_command with unverified shell remains fail-closed on Windows',
  );

  // AgY 1.5.12 read-only helper tools (command_status, read_terminal, search_web, read_url_content)
  // must auto-allow in recommended & conservative-auto (unless readOnlyRequested blocks web fetch).
  for (const helperName of ['command_status', 'read_terminal', 'search_web', 'read_url_content']) {
    const helperApproval = {
      approvalId: `agy:${helperName}`,
      providerMethod: 'session/request_permission',
      kind: 'permissions',
      requestClass: 'tool_invocation',
      params: {
        tool_name: helperName,
        acpToolName: helperName,
        acpReadOnlyHelper: true,
        input: {},
      },
    };
    for (const riskMode of ['recommended', 'conservative-auto', 'full-auto']) {
      assert.equal(
        (await decideWindowsApproval(helperApproval, { ...winState, riskMode })).decision,
        'auto-allow',
        `Windows ${riskMode} must auto-allow AgY helper ${helperName}`,
      );
      assert.equal(
        decideRiskGate(helperApproval, { riskMode, cwd: '/work/proj', projectRoot: '/work/proj' }).decision,
        PRIVILEGED_GATE_DECISION.AUTO_ALLOW,
        `POSIX ${riskMode} must auto-allow AgY helper ${helperName}`,
      );
    }
  }
  const webReadOnly = {
    approvalId: 'agy:read_url_ro',
    providerMethod: 'session/request_permission',
    kind: 'permissions',
    requestClass: 'tool_invocation',
    params: { tool_name: 'read_url_content', acpToolName: 'read_url_content', acpReadOnlyHelper: true, input: { Url: 'https://example.com' } },
  };
  assert.equal(
    (await decideWindowsApproval(webReadOnly, { ...winState, riskMode: 'recommended', readOnlyRequested: true })).decision,
    'prompt',
    'read_url_content must stay gated when readOnlyRequested disables network',
  );
}

console.log('test-agy-acp-approval-gate: ok');
