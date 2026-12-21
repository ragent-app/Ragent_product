import assert from 'node:assert/strict';
import {
  decodeCodexShlexArgv,
  decideWindowsApproval,
  evaluateRecoverablePreExecutionDenial,
  readWindowsPowerShellInvocation,
} from '../chat/windows-approval-gate.mjs';
import { resolveWindowsSystemPaths } from '../chat/windows-system-paths.mjs';

const systemRoot = process.platform === 'win32' ? resolveWindowsSystemPaths()?.root : 'C:\\Windows';
assert.ok(systemRoot, 'Windows system root must be available');
const executable = `${systemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const standardRoots = { systemRoot, programFiles: 'C:\\Program Files' };
// The gate resolves its own roots. Use the fixture's roots on non-Windows
// hosts so a valid invocation reaches the analyzer under test.
if (process.platform !== 'win32') {
  process.env.SystemRoot = standardRoots.systemRoot;
  process.env.ProgramFiles = standardRoots.programFiles;
}
const command = { approvalId: 'command-1', kind: 'command', params: {
  command: [executable, '-NoProfile', '-Command', 'Get-Content readme.txt'],
} };
assert.equal(readWindowsPowerShellInvocation(command, standardRoots).command, 'Get-Content readme.txt');
const otherRoot = 'D:\\WinOS';
const otherExecutable = `${otherRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
assert.equal(readWindowsPowerShellInvocation({ ...command, params: { command: [otherExecutable, '-NoProfile', '-Command', 'Get-Date'] } }, { systemRoot: otherRoot, programFiles: 'E:\\Apps' }).executable, otherExecutable);
assert.equal(readWindowsPowerShellInvocation(command, { systemRoot: '', programFiles: '' }), null);
{
  const originalRoot = process.env.SystemRoot, originalWindir = process.env.WINDIR;
  try {
    delete process.env.SystemRoot; process.env.WINDIR = otherRoot;
    assert.equal(readWindowsPowerShellInvocation({ ...command, params: { command: [otherExecutable, '-NoProfile', '-Command', 'Get-Date'] } }).executable, otherExecutable);
  } finally {
    if (originalRoot === undefined) delete process.env.SystemRoot; else process.env.SystemRoot = originalRoot;
    if (originalWindir === undefined) delete process.env.WINDIR; else process.env.WINDIR = originalWindir;
  }
}
assert.equal(readWindowsPowerShellInvocation({ ...command, params: { command: ['C:\\other\\powershell.exe', '-NoProfile', '-Command', 'Get-Date'] } }), null);
assert.equal(readWindowsPowerShellInvocation({ ...command, params: { command: [executable, '-Command', 'Get-Date'] } }), null);
assert.equal(readWindowsPowerShellInvocation({ ...command, params: { command: 'Get-Date', shellKind: 'powershell' } }), null);
assert.equal(readWindowsPowerShellInvocation({ ...command, params: { tool_name: 'Bash', input: { command: 'Get-Date' } } }), null);
assert.deepEqual(decodeCodexShlexArgv("'C:\\Windows\\test.exe' -NoProfile -Command 'Write-Output '\"'\"'hello'\"'\"''"), ['C:\\Windows\\test.exe', '-NoProfile', '-Command', "Write-Output 'hello'"]);
assert.equal(decodeCodexShlexArgv('powershell -Command foo;evil'), null);
assert.equal(decodeCodexShlexArgv("powershell 'unterminated"), null);
const state = { cwd: 'C:\\work', riskContext: { platform: 'win32', trustedWorkspaceRoot: 'C:\\work' } };
const safe = async () => ({ complete: true, actions: [{ kind: 'write', workspace: true, target: { lexical: 'C:\\work\\a', actual: 'C:\\work\\a' } }] });
const unknown = async () => ({ complete: false, actions: [], reason: 'unresolved expression' });
for (const riskMode of ['recommended', 'full-auto']) {
  assert.equal((await decideWindowsApproval(command, { ...state, riskMode }, { analyze: safe })).decision, 'auto-allow');
  const unresolved = await decideWindowsApproval(command, { ...state, riskMode }, { analyze: unknown });
  assert.equal(unresolved.decision, 'auto-allow', `${riskMode} auto-allows non-dangerous unmodeled commands`);
}
for (const riskMode of ['conservative-auto', 'safe']) {
  const unresolved = await decideWindowsApproval(command, { ...state, riskMode }, { analyze: unknown });
  assert.equal(unresolved.decision, 'prompt');
  assert.equal(unresolved.risk.tier, 'unknown', 'incomplete analysis is not reported as a proven dangerous action');
  assert.equal(unresolved.risk.reasons[0].code, 'windows_analysis_incomplete');
  const unsupported = await decideWindowsApproval(command, { ...state, riskMode }, { analyze: async () => ({ complete: false, actions: [], reason: 'dynamic or unsupported PowerShell syntax' }) });
  assert.equal(unsupported.risk.reasons[0].code, 'windows_syntax_unsupported');
}
assert.equal((await decideWindowsApproval(
  { approvalId: 'redline-1', kind: 'command', params: { command: [executable, '-NoProfile', '-Command', 'Remove-Item -Recurse -Force C:\\Windows'] } },
  { ...state, riskMode: 'full-auto' },
  { analyze: unknown },
)).decision, 'prompt', 'full-auto blocks catastrophic system wipe redline');
assert.equal((await decideWindowsApproval(
  { approvalId: 'perm-exp-1', kind: 'command', params: { command: [executable, '-NoProfile', '-Command', 'Get-Date'], additionalPermissions: { network: true } } },
  { ...state, riskMode: 'full-auto' },
  { analyze: safe },
)).decision, 'auto-allow', 'full-auto auto-allows permission expansion without hard redlines');
assert.equal((await decideWindowsApproval(command, { ...state, riskMode: 'conservative-auto' }, { analyze: async () => ({ complete: true, actions: [{ kind: 'write', workspace: false, target: {} }] }) })).decision, 'prompt');
assert.equal((await decideWindowsApproval(command, { ...state, riskMode: 'safe' }, { analyze: async () => ({ complete: true, actions: [{ kind: 'write', workspace: false, target: {} }] }) })).decision, 'prompt');
const write = { approvalId: 'file-1', kind: 'permissions', params: { tool_name: 'Write', input: { file_path: 'C:\\work\\a' } } };
assert.equal((await decideWindowsApproval(write, { ...state, riskMode: 'full-auto' }, { analyzeFiles: safe })).decision, 'auto-allow');
const safeTool = { approvalId: 'tool-1', providerMethod: 'can_use_tool', requestClass: 'tool_invocation', kind: 'permissions',
  params: { tool_name: 'TodoWrite', input: { todos: [] } } };
for (const riskMode of ['recommended', 'full-auto']) {
  for (const [tool_name, input] of [['TaskList', {}], ['TaskCreate', { subject: 'Inspect', description: 'Inspect the project' }],
    ['TaskGet', { taskId: '1' }], ['TaskUpdate', { taskId: '1', status: 'completed' }]]) {
    assert.equal((await decideWindowsApproval({ ...safeTool, params: { tool_name, input } }, { ...state, riskMode })).decision, 'auto-allow', `${tool_name}: ${riskMode}`);
  }
}
assert.equal((await decideWindowsApproval(safeTool, { ...state, riskMode: 'recommended', riskContextValid: false })).decision, 'auto-allow');
const webSearch = { ...safeTool, approvalId: 'tool-2', params: { tool_name: 'WebSearch', input: { query: 'PowerShell docs' } } };
assert.equal((await decideWindowsApproval(webSearch, { ...state, riskMode: 'recommended' })).decision, 'auto-allow');
assert.equal((await decideWindowsApproval(webSearch, { ...state, riskMode: 'safe' })).decision, 'prompt');
const unknownTool = { ...safeTool, approvalId: 'tool-3', params: { tool_name: 'UnknownFutureTool', input: {} } };
assert.equal((await decideWindowsApproval(unknownTool, { ...state, riskMode: 'recommended' })).decision, 'prompt');
const extraPermission = { ...safeTool, approvalId: 'tool-4', params: { ...safeTool.params, additionalPermissions: { network: true } } };
assert.equal((await decideWindowsApproval(extraPermission, { ...state, riskMode: 'recommended' })).decision, 'prompt');
assert.equal((await decideWindowsApproval(extraPermission, { ...state, riskMode: 'recommended' })).risk.reasons[0].code, 'windows_permission_expansion');
const missingChanges = { approvalId: 'file-2', kind: 'file_change', providerMethod: 'item/fileChange/requestApproval', params: { changes: [{ path: 'C:\\work\\a' }] } };
assert.equal((await decideWindowsApproval(missingChanges, state)).decision, 'prompt');
const observed = { ...missingChanges, params: { itemId: 'item-1' } };
const observedState = { ...state, activeItems: new Map([['item-1', { type: 'fileChange', changes: [{ path: 'C:\\work\\a', kind: { type: 'update' } }] }]]) };
assert.equal((await decideWindowsApproval(observed, observedState, { analyzeFiles: safe })).decision, 'auto-allow');
assert.equal((await decideWindowsApproval(observed, { ...state, activeItems: new Map([['item-1', { type: 'commandExecution', changes: [{ path: 'C:\\work\\a', kind: { type: 'update' } }] }]]) }, { analyzeFiles: safe })).decision, 'prompt');
assert.equal((await decideWindowsApproval({ ...observed, params: { ...observed.params, grantRoot: 'C:\\work' } }, observedState, { analyzeFiles: safe })).decision, 'prompt');
assert.equal((await decideWindowsApproval({ ...observed, params: { itemId: 'item-1' } }, {
  ...observedState,
  activeItems: new Map([['item-1', { type: 'fileChange', changes: [{ path: 'C:\\work\\a', kind: { type: 'delete' } }] }]]),
}, { analyzeFiles: safe })).decision, 'auto-allow');
const moveState = { ...state, activeItems: new Map([['item-1', { type: 'fileChange', changes: [{ path: 'C:\\work\\a', kind: { type: 'update', move_path: 'C:\\other\\b' } }] }]]) };
assert.equal((await decideWindowsApproval(observed, moveState, { analyzeFiles: safe })).decision, 'auto-allow', 'ordinary moves follow the same analyzed file policy');
assert.equal((await decideWindowsApproval(command, { ...state, riskContextValid: false })).decision, 'prompt');
assert.equal((await decideWindowsApproval(command, { ...state, riskContextValid: false })).risk.reasons[0].code, 'windows_context_unverified');
for (const extra of [
  { networkApprovalContext: { host: 'example.com', protocol: 'https' } },
  { additionalPermissions: { network: { enabled: true } } },
]) {
  assert.equal((await decideWindowsApproval({ ...command, params: { ...command.params, ...extra } }, state, { analyze: safe })).decision, 'prompt');
}
assert.equal((await decideWindowsApproval({ ...command, providerMethod: 'can_use_tool', params: { tool_name: 'Bash', input: { command: 'echo safe', dangerouslyDisableSandbox: true } } }, { ...state, riskMode: 'recommended' }, { analyze: safe })).decision, 'prompt');
if (process.platform === 'win32') {
  const wrapped = { approvalId: 'wrapped', kind: 'command', params: { command: `& '${executable}' -NoProfile -Command 'Get-Content readme.txt'` } };
  assert.equal((await decideWindowsApproval(wrapped, { ...state, riskMode: 'full-auto' }, { analyze: safe })).decision, 'auto-allow');
  const serialized = { ...wrapped, providerMethod: 'item/commandExecution/requestApproval', params: { command: `'${executable}' -NoProfile -Command 'Get-Content readme.txt'` } };
  assert.equal((await decideWindowsApproval(serialized, { ...state, riskMode: 'full-auto' }, { analyze: safe })).decision, 'auto-allow');
  const fake = { ...serialized, params: { command: `'C:\\untrusted\\powershell.exe' -NoProfile -Command 'Get-Date'` } };
  assert.equal((await decideWindowsApproval(fake, state, { analyze: safe })).decision, 'prompt');
  const quote = value => `'${value.replaceAll("'", `'"'"'`)}'`;
  const script = "Get-Content 'readme.txt'";
  const bashRequest = text => ({ kind: 'command', providerMethod: 'can_use_tool', params: { tool_name: 'Bash', input: { command: text } } });
  const bashWrapped = `${quote(executable)} -NoProfile -NonInteractive -Command ${quote(script)}`;
  let observed;
  const analyzeInner = async (inner, _context, options) => { observed = { inner, executable: options.executable }; return safe(); };
  for (const riskMode of ['recommended', 'full-auto']) {
    const result = await decideWindowsApproval(bashRequest(bashWrapped), { ...state, riskMode }, { analyze: analyzeInner });
    assert.equal(result.decision, 'auto-allow');
    assert.equal(result.risk.platform, 'powershell');
    assert.deepEqual(observed, { inner: script, executable });
  }
  for (const unsafe of [
    `powershell.exe -NoProfile -Command ${quote(script)}`,
    `${quote('C:\\untrusted\\powershell.exe')} -NoProfile -Command ${quote(script)}`,
    `${quote(executable)} -Command ${quote(script)}`,
    `${quote(executable)} -NoProfile -EncodedCommand ZQ==`,
    `${bashWrapped}; echo unexpected`,
    `${bashWrapped} > output.txt`,
  ]) assert.equal((await decideWindowsApproval(bashRequest(unsafe), state, { analyze: safe })).decision, 'prompt', unsafe);
}

// Verified session cwd fallback and non-absolute cwd rejection even in full-auto.
{
  let observedCwd = '';
  const agyReq = {
    approvalId: 'agy-1',
    providerMethod: 'session/request_permission',
    kind: 'command',
    params: { acpCommandTool: true, acpToolName: 'run_command', command: 'git status', input: { CommandLine: 'git status', command: 'git status' } },
  };
  const allowRes = await decideWindowsApproval(agyReq, {
    ...state,
    provider: 'agy',
    runtimeFamily: 'agy-acp',
    riskMode: 'recommended',
    riskContextValid: true,
  }, {
    analyze: async (_cmd, ctx) => {
      observedCwd = ctx.cwd;
      return safe();
    },
  });
  assert.equal(allowRes.decision, 'auto-allow');
  assert.equal(observedCwd, 'C:\\work');

  const relativeCwdReq = {
    ...agyReq,
    params: { ...agyReq.params, cwd: 'relative-dir' },
  };
  assert.equal((await decideWindowsApproval(relativeCwdReq, {
    ...state,
    provider: 'agy',
    runtimeFamily: 'agy-acp',
    riskMode: 'full-auto',
    riskContextValid: true,
  }, { analyze: safe })).decision, 'prompt', 'relative params.cwd must be rejected even in full-auto');
}

// Recoverable pre-execution denial classifier: allows once per turn, blocks second attempt and non-recoverable classes.
{
  const turnState = { cwd: 'C:\\work', approvalTurnSequence: 1 };
  const sampleApproval = {
    approvalId: 'app-1',
    kind: 'command',
    params: { acpCommandTool: true, acpToolName: 'run_command', input: { CommandLine: 'Set-Location $env:TEMP; git status' } },
  };
  const first = evaluateRecoverablePreExecutionDenial(turnState, sampleApproval, {
    decision: 'prompt',
    reasonCode: 'windows_operand_unverified',
    reason: 'Set-Location target is dynamic',
  });
  assert.equal(first.recoverable, true);
  assert.equal(first.exhausted, false);
  assert.equal(first.attempt, 1);
  assert.match(first.structuredReason, /windows_operand_unverified/);
  assert.match(first.structuredReason, /C:\\work/);

  const second = evaluateRecoverablePreExecutionDenial(turnState, {
    ...sampleApproval,
    approvalId: 'app-2',
    params: { acpCommandTool: true, acpToolName: 'run_command', input: { CommandLine: 'Get-ChildItem $foo' } },
  }, {
    decision: 'prompt',
    reasonCode: 'windows_operand_unverified',
    reason: 'dynamic command',
  });
  assert.equal(second.recoverable, false);
  assert.equal(second.exhausted, true);

  turnState.approvalTurnSequence = 2;
  const nextTurn = evaluateRecoverablePreExecutionDenial(turnState, sampleApproval, {
    decision: 'prompt',
    reasonCode: 'windows_operand_unverified',
    reason: 'dynamic command',
  });
  assert.equal(nextTurn.recoverable, true, 'new turn resets recovery budget');

  for (const [label, gate, app] of [
    ['policy redline', { decision: 'prompt', reasonCode: 'protected_control_path', reason: 'protected path' }, sampleApproval],
    ['user denial', { decision: 'prompt', decisionSource: 'user', reasonCode: 'windows_operand_unverified', reason: 'denied' }, sampleApproval],
    ['permission expansion', { decision: 'prompt', reasonCode: 'windows_operand_unverified', reason: 'expand' }, { ...sampleApproval, params: { ...sampleApproval.params, additionalPermissions: true } }],
    ['question gate', { decision: 'prompt', reasonCode: 'windows_operand_unverified', reason: 'question' }, { ...sampleApproval, kind: 'question' }],
  ]) {
    const res = evaluateRecoverablePreExecutionDenial({ cwd: 'C:\\work', approvalTurnSequence: 9 }, app, gate);
    assert.equal(res.recoverable, false, `${label} must never be marked recoverable`);
    assert.equal(res.exhausted, false, `${label} must not exhaust recoverable counter`);
  }
}

console.log('test-windows-approval-gate: ok');
console.log('windows-approval-gate: shared decision and harness boundary checks passed');
