import { approvalCheckpoint } from './approval-policy.mjs';
import path from 'node:path';
import { analyzeWindowsFileChanges, analyzeWindowsPowerShell, decideWindowsPowerShellActions } from './windows-powershell-actions.mjs';
import { analyzeWindowsBash, parseLiteralBashWords } from './windows-bash-actions.mjs';
import { parseWindowsPowerShellAst } from './windows-powershell-ast.mjs';
import { annotateGateDecision, isKnownFileGate } from './privileged-gate.mjs';
import { resolveWindowsSystemPaths } from './windows-system-paths.mjs';
import { decideClaudeToolApproval } from './claude-tool-policy.mjs';

const win = path.win32;
const text = (value) => typeof value === 'string' ? value.trim() : '';

function windowsReasonCode(reason, complete = false) {
  const value = String(reason || '').toLowerCase();
  if (/additional permissions|network approval|permission grant/.test(value)) return 'windows_permission_expansion';
  if (/working directory|path context|cwd/.test(value)) return 'windows_context_unverified';
  if (/shell or command identity/.test(value)) return 'windows_shell_unverified';
  if (/configuration is not disabled|sensitive exclusions are not enforced/.test(value)) return 'windows_configuration_unverified';
  if (/file change|file targets|file target/.test(value) && /unavailable|incomplete|unknown|cannot be/.test(value)) return 'windows_file_context_incomplete';
  if (/parser unavailable|syntax error/.test(value)) return 'windows_parser_error';
  if (/protected or sensitive|recursive deletion|wildcard delete/.test(value)) return 'windows_high_risk_target';
  if (!complete && /dynamic|unsupported|unrecognized|expansion|not yet supported|not a verified|not read-only|not on the read-only/.test(value)) return 'windows_syntax_unsupported';
  return complete ? 'windows_operation' : 'windows_analysis_incomplete';
}

function promptWindowsApproval(reason, code = windowsReasonCode(reason), tier = 'unknown') {
  return { decision: 'prompt', reason, risk: { tier, platform: 'windows', policyVersion: 'windows-approval/v3',
    confidence: 'unknown', signals: { reasons: [reason] }, reasons: [{ code, message: reason }] } };
}

// Codex app-server serializes its executable argv using shlex_join. Decode
// that representation as data, not as PowerShell (or as a shell to execute).
// Shell operators outside quotes are not produced by shlex_join and fail
// closed. Backslashes in single-quoted Windows paths remain literal.
export function decodeCodexShlexArgv(input) {
  if (typeof input !== 'string' || !input || input.length > 128 * 1024) return null;
  const argv = []; let word = ''; let started = false; let quote = '';
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (quote === "'") {
      if (c === "'") quote = ''; else word += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') { quote = ''; continue; }
      if (c === '\\' && i + 1 < input.length && /[\\"$`]/.test(input[i + 1])) { word += input[++i]; continue; }
      word += c; continue;
    }
    if (/\s/.test(c)) { if (started) { argv.push(word); word = ''; started = false; } continue; }
    if (c === "'" || c === '"') { quote = c; started = true; continue; }
    if (c === '\\') { if (++i >= input.length) return null; word += input[i]; started = true; continue; }
    if (/[;&|<>`$(){}]/.test(c)) return null;
    word += c; started = true;
  }
  if (quote) return null;
  if (started) argv.push(word);
  return argv.length ? argv : null;
}

/** Resolve only an explicitly identified PowerShell invocation; never guess Bash is PowerShell. */
export function readWindowsPowerShellInvocation(approval, { systemRoot = resolveWindowsSystemPaths()?.root || '', programFiles = process.env.ProgramW6432 || process.env.ProgramFiles || '' } = {}) {
  const params = approval?.params || {};
  const shellKind = text(params.shellKind || params.shell_kind || params.shell).toLowerCase();
  const command = params.command;
  const legacy = win.isAbsolute(systemRoot) ? win.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '';
  const modern = win.isAbsolute(programFiles) ? win.join(programFiles, 'PowerShell', '7', 'pwsh.exe') : '';
  if (Array.isArray(command) && command.length >= 3 && command.every((x) => typeof x === 'string')) {
    const name = win.basename(command[0]).toLowerCase();
    if (!['powershell', 'powershell.exe', 'pwsh', 'pwsh.exe'].includes(name)) return null;
    const executable = name.startsWith('pwsh') ? modern : legacy;
    if (!executable || !win.isAbsolute(command[0]) || win.resolve(command[0]).toLowerCase() !== win.resolve(executable).toLowerCase()) return null;
    const commandFlag = command.findIndex((x, i) => i > 0 && /^-(?:command|c)$/i.test(x));
    if (commandFlag < 1 || commandFlag !== command.length - 2) return null;
    const flags = command.slice(1, commandFlag);
    const profileDisabled = flags.some((x) => /^-noprofile$/i.test(x));
    const codexAppServerRequest = approval?.providerMethod === 'item/commandExecution/requestApproval';
    // Codex App Server's Windows command event binds the absolute PowerShell
    // executable and literal -Command payload, but current versions omit
    // -NoProfile. Keep the request analyzable when that one flag is absent;
    // arbitrary executables, shell options, encoded commands, and trailing
    // arguments remain rejected. Claude's direct wrapper still requires the
    // explicit no-profile boundary.
    if ((!profileDisabled && !codexAppServerRequest)
        || flags.some((x) => !/^-(?:noprofile|nologo|noninteractive)$/i.test(x))) return null;
    return { command: command[commandFlag + 1], executable, profileDisabled };
  }
  if (typeof command !== 'string' || !['powershell', 'powershell-5.1', 'pwsh'].includes(shellKind)) return null;
  // A shell name supplied with a raw command does not prove the actual binary
  // or startup options. A future run-bound identity attestation can admit it.
  return null;
}

async function readExplicitPowerShellWrapper(approval, options = {}) {
  // Claude's native PowerShell tool identifies the shell and script, but its
  // request does not attest the shell's current directory.
  if (approval?.providerMethod === 'can_use_tool' && approval?.params?.tool_name === 'PowerShell') {
    const script = approval?.params?.input?.command;
    return typeof script === 'string' && script.trim() ? { command: script } : null;
  }
  const direct = readWindowsPowerShellInvocation(approval, options);
  if (direct) return direct;
  const raw = approval?.params?.command;
  if (typeof raw !== 'string' || raw.length > 128 * 1024) return null;
  if (approval?.providerMethod === 'item/commandExecution/requestApproval') {
    const argv = decodeCodexShlexArgv(raw);
    if (!argv) return null;
    const decoded = readWindowsPowerShellInvocation({ ...approval, params: { ...approval.params, command: argv } }, options);
    if (!decoded) return null;
    const utf8Prefix = 'try { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8 } catch {}\n';
    if (decoded.command.startsWith(utf8Prefix)) decoded.command = decoded.command.slice(utf8Prefix.length);
    return decoded;
  }
  let outer;
  try { outer = await parseWindowsPowerShellAst(raw); } catch { return null; }
  if (outer.errors.length || outer.dynamicNodes.length || outer.commands.length !== 1) return null;
  const item = outer.commands[0];
  if (item.redirections || !['Unknown', 'Ampersand'].includes(item.invocation)) return null;
  const argv = [];
  for (const element of item.elements) {
    if (element.kind === 'literal') argv.push(String(element.value));
    else if (element.kind === 'parameter') {
      argv.push(`-${element.name}`);
      if (element.argumentType) {
        if (!['StringConstantExpressionAst', 'ConstantExpressionAst'].includes(element.argumentType)) return null;
        argv.push(String(element.value));
      }
    } else return null;
  }
  return readWindowsPowerShellInvocation({ ...approval, params: { ...approval.params, command: argv } }, options);
}

async function decideWindowsApprovalCore(approval, state = {}, { analyze = analyzeWindowsPowerShell, analyzeFiles = analyzeWindowsFileChanges, invocationReader = readExplicitPowerShellWrapper } = {}) {
  const params = approval?.params || {};
  const toolName = text(params.tool_name);
  const mode = text(state.riskMode);
  // recommended and full-auto share one auto-allow threshold. The sidecar
  // alone changes the disposition of requests this gate does not allow.
  const safeOnly = mode === 'safe' || mode === 'conservative-auto';
  const riskContext = state.riskContext || {};
  const requestCwd = text(params.cwd);
  if (requestCwd && !win.isAbsolute(requestCwd)) return promptWindowsApproval('command working directory is not absolute');
  const context = {
    ...riskContext,
    cwd: requestCwd || state.cwd,
    trustedWorkspaceRoot: riskContext.trustedWorkspaceRoot || '',
    requireAbsolutePaths: approval?.providerMethod === 'can_use_tool',
  };
  // These requests can grant more than execution of the displayed command.
  // Command classification alone cannot authorize additional permissions.
  const checkpoint = approvalCheckpoint(approval);
  if (checkpoint) return promptWindowsApproval(checkpoint === 'permission_expansion'
    ? 'additional permissions require owner approval' : 'permission gate requires owner approval',
  checkpoint === 'permission_expansion' ? 'windows_permission_expansion' : 'owner_checkpoint', 'danger');

  const claudeToolDecision = decideClaudeToolApproval(approval, { riskMode: mode });
  if (claudeToolDecision) return claudeToolDecision;
  if (state.riskContextValid === false) return promptWindowsApproval('run path context is unavailable');
  let result; let command = ''; let platform = 'powershell';
  if (isKnownFileGate(approval, toolName)) {
    if (text(params.grantRoot)) return promptWindowsApproval('a continuing file permission grant requires owner approval', 'windows_permission_expansion', 'danger');
    const input = params.input || {};
    const activeItem = text(params.itemId) && state.activeItems instanceof Map ? state.activeItems.get(text(params.itemId)) : null;
    if (approval?.providerMethod === 'item/fileChange/requestApproval'
        && (!activeItem || activeItem.type !== 'fileChange')) {
      return promptWindowsApproval('matching active file change is unavailable');
    }
    const providerChanges = Array.isArray(activeItem?.changes) ? activeItem.changes : params.changes;
    const rawChanges = Array.isArray(providerChanges) ? providerChanges
      : providerChanges && typeof providerChanges === 'object'
        ? Object.entries(providerChanges).map(([file, change]) => ({ ...(change || {}), path: file })) : [];
    const filePath = text(input.file_path || input.path || input.notebook_path);
    const entries = rawChanges.length ? rawChanges.flatMap((change) => {
      const kind = text(typeof change.kind === 'object' ? change.kind?.type : change.kind || change.type).toLowerCase();
      const source = text(change.path || change.file_path);
      const movePath = text(change.kind?.move_path || change.kind?.movePath || change.move_path || change.movePath);
      if (movePath) return [{ path: source, kind: 'delete' }, { path: movePath, kind: 'write' }];
      return [{ path: source, kind: ['delete', 'remove'].includes(kind) ? 'delete' : ['add', 'create', 'update', 'modify', 'write'].includes(kind) ? 'write' : 'unknown' }];
    })
      : filePath ? [{ path: filePath, kind: ['Read', 'Glob', 'Grep', 'LS', 'List'].includes(toolName) ? 'read' : 'write' }]
        : [];
    if (entries.length > 10000 || entries.some((entry) => !entry.path || entry.kind === 'unknown')) return promptWindowsApproval('file change details are incomplete or too large');
    result = await analyzeFiles(entries, context);
  } else {
    if (approval?.kind !== 'command') return promptWindowsApproval('non-command request requires owner decision', 'windows_unrecognized_request');
    const isAcpCommand = approval?.providerMethod === 'session/request_permission' && params.acpCommandTool === true;
    const acpToolName = isAcpCommand ? text(params.acpToolName || params.toolCall?.name) : '';
    if ((approval?.providerMethod === 'can_use_tool' && toolName === 'Bash')
        || (isAcpCommand && ['Bash', 'bash'].includes(acpToolName))) {
      command = typeof params.input?.command === 'string'
        ? params.input.command
        : (typeof params.command === 'string' ? params.command : '');
      // Claude/ACP on Windows may expose a Bash tool. When it explicitly invokes
      // the trusted system PowerShell, parse the quoted inner script using
      // the native PowerShell AST. Bare shell names and MSYS drive mappings
      // do not attest which executable Bash will actually run.
      const argv = parseLiteralBashWords(command);
      const invocation = argv ? readWindowsPowerShellInvocation({ params: { command: argv } }) : null;
      if (invocation) {
        platform = 'powershell';
        result = await analyze(invocation.command, context, { executable: invocation.executable });
      } else {
        platform = 'bash';
        result = await analyzeWindowsBash(command, context);
      }
    } else if (isAcpCommand && (['PowerShell', 'powershell'].includes(acpToolName)
        || (acpToolName === 'run_command' && (state?.provider === 'agy' || state?.runtimeFamily === 'agy-acp')))) {
      // AgY 1.5.12 on Windows executes `run_command` in a fresh PowerShell
      // session rooted at the session cwd (or explicit request cwd).
      const wrapped = await invocationReader(approval);
      if (wrapped) {
        command = wrapped.command;
        result = await analyze(command, context, { executable: wrapped.executable });
      } else {
        command = typeof params.command === 'string'
          ? params.command
          : (typeof params.input?.command === 'string' ? params.input.command : '');
        if (!command.trim()) return promptWindowsApproval('Windows shell or command identity cannot be verified');
        platform = 'powershell';
        result = await analyze(command, context);
      }
    } else {
      const invocation = await invocationReader(approval);
      if (!invocation) return promptWindowsApproval('Windows shell or command identity cannot be verified');
      command = invocation.command;
      result = await analyze(command, context, { executable: invocation.executable });
    }
  }
  const decision = decideWindowsPowerShellActions(result, { safeOnly });
  const tier = result.complete ? (decision.tier || (decision.decision === 'allow' ? 'safe' : 'danger')) : 'unknown';
  return {
    decision: decision.decision === 'allow' ? 'auto-allow' : 'prompt',
    reason: decision.reason,
    command,
    risk: { tier, platform, policyVersion: 'windows-approval/v3',
      confidence: result.complete ? 'high' : 'unknown',
      signals: { reasons: [decision.reason], targetScope: decision.action?.workspace ? 'trusted-workspace' : 'outside-workspace' },
      reasons: [{ code: windowsReasonCode(decision.reason, result.complete), message: decision.reason }],
      actions: result.actions },
  };
}

export async function decideWindowsApproval(approval, state = {}, options = {}) {
  const result = await decideWindowsApprovalCore(approval, state, options);
  const code = result?.risk?.reasons?.[0]?.code;
  // Unsupported semantics may be reviewed with additional trusted context;
  // failed path, shell identity, permission or protection checks stay gated.
  const unknownTool = code === 'windows_unrecognized_request' && approval?.providerMethod === 'can_use_tool'
    && approval?.requestClass === 'tool_invocation';
  if (result?.decision === 'prompt' && (code === 'windows_syntax_unsupported' || unknownTool)) {
    return annotateGateDecision({ ...result, decisionClass: 'review_needed', reasonCode: code }, 'windows_classification');
  }
  return annotateGateDecision(result, 'windows_classification');
}
