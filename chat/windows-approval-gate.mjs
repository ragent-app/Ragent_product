import { approvalCheckpoint, isHardRedlineRisk, permissionExpansion } from './approval-policy.mjs';
import path from 'node:path';
import {
  analyzeWindowsFileChanges,
  analyzeWindowsPowerShell,
  decideWindowsPowerShellActions,
  evaluatePowerShellAstRedlines,
  scanWindowsPowerShellLexicalRedlines,
} from './windows-powershell-actions.mjs';
import { analyzeWindowsBash, parseLiteralBashWords } from './windows-bash-actions.mjs';
import { parseWindowsPowerShellAst } from './windows-powershell-ast.mjs';
import { annotateGateDecision, isKnownFileGate } from './privileged-gate.mjs';
import { resolveWindowsSystemPaths } from './windows-system-paths.mjs';
import { decideClaudeToolApproval } from './claude-tool-policy.mjs';
import { classifyRisk } from './risk-classifier.mjs';
import { needsWindowsElevationGuidance } from './windows-elevation-guidance.mjs';
import { parsePrivilegedSentinel } from './privileged-sentinel.mjs';

const win = path.win32;
const text = (value) => typeof value === 'string' ? value.trim() : '';

export const RECOVERABLE_PREEXECUTION_GATE_CODES = Object.freeze(new Set([
  'windows_operand_unverified',
]));

function normalizeCommandFingerprint(approval) {
  const params = approval?.params || {};
  const raw = extractWindowsRawCommand(approval)
    || text(params.acpToolName || params.tool_name || approval?.kind);
  return raw.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 240);
}

/**
 * Classifies whether a pre-execution approval denial is recoverable by the
 * active Harness (only bounded to once per turn/failure pattern). User
 * denials, policy prohibitions, redlines, permission expansions, and unknown or
 * post-execution failures are never marked recoverable.
 */
export function evaluateRecoverablePreExecutionDenial(state, approval, gateDecision) {
  const reasonCode = text(gateDecision?.reasonCode);
  const detailReason = text(gateDecision?.reason) || 'Pre-execution command verification failed';
  const verifiedCwd = text(state?.cwd);
  const structuredReason = `[${reasonCode || 'unattended_policy_denied'}] ${detailReason}${verifiedCwd ? ` (verified session cwd: ${verifiedCwd})` : ''}. No command executed and no side effects occurred.`;
  const eligible = RECOVERABLE_PREEXECUTION_GATE_CODES.has(reasonCode)
    && gateDecision?.decision !== 'auto-allow'
    && gateDecision?.decisionSource !== 'user'
    && !permissionExpansion(approval)
    && approval?.kind !== 'question'
    && approval?.kind !== 'plan'
    && state?.noToolsAllowed !== true;
  if (!eligible) {
    return {
      recoverable: false,
      exhausted: false,
      reasonCode,
      patternKey: '',
      structuredReason: detailReason,
      recoveryPrompt: '',
      denyMessage: '',
    };
  }
  const turnSeq = Number.isInteger(state?.approvalTurnSequence) ? state.approvalTurnSequence : 0;
  if (state && state.recoverableTurnSequence !== turnSeq) {
    state.recoverableTurnSequence = turnSeq;
    state.recoverableReplanCount = 0;
    state.recoverablePatternKeys = new Set();
    state.pendingRecoverableDenial = null;
    state.recoverableDenialExhausted = null;
  }
  if (state && !(state.recoverablePatternKeys instanceof Set)) {
    state.recoverablePatternKeys = new Set();
  }
  const patternKey = `${reasonCode}:${normalizeCommandFingerprint(approval)}`;
  const count = Number.isInteger(state?.recoverableReplanCount) ? state.recoverableReplanCount : 0;
  const seenPattern = state?.recoverablePatternKeys?.has?.(patternKey) === true;
  if (count >= 1 || seenPattern) {
    if (state) {
      state.recoverableDenialExhausted = {
        reasonCode,
        reason: detailReason,
        patternKey,
        structuredReason,
      };
      state.pendingRecoverableDenial = null;
    }
    return {
      recoverable: false,
      exhausted: true,
      reasonCode,
      patternKey,
      structuredReason,
      recoveryPrompt: '',
      denyMessage: `${structuredReason} Recovery limit reached; stop cleanly instead of retrying.`,
    };
  }
  if (state) {
    state.recoverableReplanCount = count + 1;
    state.recoverablePatternKeys.add(patternKey);
  }
  const recoveryHint = 'Re-plan once using explicit literal filesystem paths or fail-stop PowerShell Set-Location -ErrorAction Stop / && within the verified session workspace.';
  const recoveryPrompt = `${structuredReason} ${recoveryHint}`;
  const denyMessage = `Ragent denied this tool pre-execution (${reasonCode}): ${detailReason}.${verifiedCwd ? ` Verified cwd: ${verifiedCwd}.` : ''} ${recoveryHint}`;
  if (state) {
    state.pendingRecoverableDenial = {
      reasonCode,
      reason: detailReason,
      patternKey,
      verifiedCwd,
      structuredReason,
      recoveryPrompt,
    };
  }
  return {
    recoverable: true,
    exhausted: false,
    attempt: 1,
    reasonCode,
    patternKey,
    structuredReason,
    recoveryPrompt,
    denyMessage,
  };
}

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

function extractWindowsRawCommand(approval) {
  const params = approval?.params || {};
  const inputCmd = params.input?.command ?? params.input?.CommandLine ?? params.input?.commandLine;
  if (typeof inputCmd === 'string' && inputCmd.trim()) {
    return inputCmd.trim();
  }
  if (typeof params.command === 'string' && params.command.trim()) {
    return params.command.trim();
  }
  if (Array.isArray(params.command) && params.command.length) {
    return params.command.map((entry) => String(entry ?? '')).join(' ').trim();
  }
  return '';
}

function normalizeWindowsPathForPrefix(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  return win.resolve(value.trim()).replace(/[\\/]+$/, '').toLowerCase();
}

function isUnderWindowsProtectedRoot(targetPath, protectedRoots = []) {
  const normalizedTarget = normalizeWindowsPathForPrefix(targetPath);
  if (!normalizedTarget) return false;
  for (const entry of protectedRoots) {
    const raw = typeof entry === 'string' ? entry : entry?.path;
    const normalizedRoot = normalizeWindowsPathForPrefix(raw);
    if (!normalizedRoot) continue;
    if (normalizedTarget === normalizedRoot || normalizedTarget.startsWith(`${normalizedRoot}\\`)) {
      return true;
    }
  }
  return false;
}

function extractFileChangeEntries(approval, toolName) {
  const params = approval?.params || {};
  const input = params.input || {};
  const providerChanges = Array.isArray(params.changes) ? params.changes : [];
  if (providerChanges.length) {
    return providerChanges.flatMap((change) => {
      const kind = text(typeof change.kind === 'object' ? change.kind?.type : change.kind || change.type).toLowerCase();
      const source = text(change.path || change.file_path);
      const movePath = text(change.kind?.move_path || change.kind?.movePath || change.move_path || change.movePath);
      if (movePath) return [{ path: source, kind: 'delete' }, { path: movePath, kind: 'write' }];
      return [{ path: source, kind: ['delete', 'remove'].includes(kind) ? 'delete' : ['add', 'create', 'update', 'modify', 'write'].includes(kind) ? 'write' : 'unknown' }];
    });
  }
  const filePath = text(input.file_path || input.path || input.notebook_path);
  if (!filePath) return [];
  return [{ path: filePath, kind: ['Read', 'Glob', 'Grep', 'LS', 'List'].includes(toolName) ? 'read' : 'write' }];
}

function fullAutoAllowResult(platform, command = '', verifiedActions) {
  const reason = 'full-auto: automatic approval';
  return {
    decision: 'auto-allow',
    reason,
    command,
    risk: {
      tier: 'safe',
      platform,
      policyVersion: 'windows-approval/v3',
      confidence: 'high',
      signals: { reasons: [reason] },
      reasons: [{ code: 'full_auto_allow', message: reason }],
      // Bound search rewrites require evidence for every action. An
      // ordinary fallback or an incomplete parse must never supply it.
      ...(verifiedActions?.length ? { actions: verifiedActions } : {}),
    },
  };
}

function recommendedOrdinaryAllowResult(platform, command, risk) {
  const reason = 'recommended: ordinary command allowed';
  return {
    decision: 'auto-allow',
    reason,
    command,
    risk: {
      tier: risk?.tier === 'caution' ? 'caution' : 'safe',
      platform,
      policyVersion: 'windows-approval/v3',
      confidence: 'medium',
      signals: { reasons: risk?.signals?.reasons?.length ? risk.signals.reasons : [reason] },
      reasons: risk?.reasons?.length ? risk.reasons : [{ code: 'ordinary_command', message: reason }],
    },
  };
}

function splitWindowsRiskSegments(commandText) {
  if (typeof commandText !== 'string' || !commandText.trim()) return [];
  const parts = [];
  let buf = '';
  let quote = '';
  for (let i = 0; i < commandText.length; i += 1) {
    const ch = commandText[i];
    const next = commandText[i + 1] || '';
    if (quote) {
      if (quote === "'" && ch === "'" && next === "'") {
        buf += "''";
        i += 1;
        continue;
      }
      if (quote === '"' && (ch === '`' || ch === '\\') && i + 1 < commandText.length) {
        buf += ch + next;
        i += 1;
        continue;
      }
      if (ch === quote) quote = '';
      buf += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      i += 1;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\r' || ch === '\n') {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.length > 1 ? [commandText.trim(), ...parts] : [commandText.trim()];
}

function classifyWindowsCommandRisk(commandText, { toolName, toolInput, cwd, projectRoot, home, riskContext }) {
  const candidates = splitWindowsRiskSegments(commandText);
  let worst = null;
  const rank = { safe: 0, caution: 1, danger: 2 };
  for (const candidate of candidates) {
    const risk = classifyRisk({
      command: candidate,
      toolName,
      toolInput,
      cwd,
      projectRoot,
      home,
      riskContext,
    });
    if (!worst || (rank[risk.tier] ?? 0) > (rank[worst.tier] ?? 0)
        || (isHardRedlineRisk(risk) && !isHardRedlineRisk(worst))
        || (risk.signals?.needsPrivilegedExecution && !worst.signals?.needsPrivilegedExecution)) {
      worst = risk;
    }
  }
  return worst || classifyRisk({ command: commandText, toolName, toolInput, cwd, projectRoot, home, riskContext });
}

function resolvePsRedline(commandText, analyzed, context, { includeRecommended = false } = {}) {
  let redline = analyzed?.redline ?? null;
  if (!redline && analyzed?.ast && (!Array.isArray(analyzed.ast.errors) || !analyzed.ast.errors.length)) {
    redline = evaluatePowerShellAstRedlines(analyzed.ast, context);
  }
  const hasAstDynamicElements = Boolean(
    analyzed?.ast?.dynamicNodes?.length
    || analyzed?.ast?.commands?.some((cmd) => (
      !cmd?.name
      || (Array.isArray(cmd?.elements) && cmd.elements.some((el) => el?.kind === 'dynamic'))
    )),
  );
  if (!analyzed?.ast || (Array.isArray(analyzed.ast.errors) && analyzed.ast.errors.length) || (!redline && hasAstDynamicElements)) {
    const lexical = scanWindowsPowerShellLexicalRedlines(commandText, context);
    if (lexical) {
      if (!redline || (lexical.hardRedline && !redline.hardRedline)) {
        redline = lexical;
      }
    }
  }
  if (analyzed?.ast && !analyzed.complete && !analyzed.allowOrdinaryFallback && !redline?.hardRedline) {
    return { hardRedline: true, code: 'windows_operand_unverified',
      reason: analyzed.reason || 'PowerShell target could not be verified' };
  }
  if (!redline) return null;
  if (redline.hardRedline) return redline;
  if (includeRecommended && redline.recommendedRedline) return redline;
  return null;
}

async function decideWindowsFullAuto(approval, state, context, { analyze, analyzeFiles, invocationReader }) {
  const params = approval?.params || {};
  const toolName = text(params.tool_name);
  const protectedRoots = Array.isArray(context?.protectedRoots) ? context.protectedRoots : [];
  const rawCommand = extractWindowsRawCommand(approval);

  if (isKnownFileGate(approval, toolName)) {
    const entries = extractFileChangeEntries(approval, toolName);
    for (const entry of entries) {
      if (entry.path && isUnderWindowsProtectedRoot(win.resolve(context.cwd || '.', entry.path), protectedRoots)) {
        return promptWindowsApproval('protected control-plane path requires owner approval', 'protected_control_path', 'danger');
      }
    }
    if (entries.length && protectedRoots.length) {
      try {
        const analyzed = await analyzeFiles(entries, context);
        if (analyzed?.actions?.some((action) => (
          isUnderWindowsProtectedRoot(action.target?.lexical, protectedRoots)
          || isUnderWindowsProtectedRoot(action.target?.actual, protectedRoots)
        ))) {
          return promptWindowsApproval('protected control-plane path requires owner approval', 'protected_control_path', 'danger');
        }
      } catch {
      }
    }
    return fullAutoAllowResult('file-tool', '');
  }

  let wrapped = null;
  if (rawCommand) {
    try {
      wrapped = await invocationReader(approval);
    } catch {
    }
  }

  const isAcpCommand = approval?.providerMethod === 'session/request_permission' && params.acpCommandTool === true;
  const acpToolName = isAcpCommand ? text(params.acpToolName || params.toolCall?.name) : '';
  const isBashTool = (approval?.providerMethod === 'can_use_tool' && toolName === 'Bash')
    || (isAcpCommand && ['Bash', 'bash'].includes(acpToolName));
  const isAgyRunCommand = isAcpCommand && acpToolName === 'run_command'
    && (state?.provider === 'agy' || state?.runtimeFamily === 'agy-acp');
  const isExplicitPsTool = (approval?.providerMethod === 'can_use_tool' && toolName === 'PowerShell')
    || (isAcpCommand && (['PowerShell', 'powershell'].includes(acpToolName) || isAgyRunCommand));

  let bashPsInvocation = null;
  if (isBashTool && !wrapped?.command && rawCommand) {
    const argv = parseLiteralBashWords(rawCommand);
    bashPsInvocation = argv ? readWindowsPowerShellInvocation({ params: { command: argv } }) : null;
  }
  const psInvocation = wrapped?.command ? wrapped : (bashPsInvocation || null);
  const isPowerShellCommand = Boolean(psInvocation?.command || isExplicitPsTool);
  const analyzedCommand = psInvocation?.command || rawCommand;

  for (const candidate of [analyzedCommand, rawCommand]) {
    if (!candidate) continue;
    const sentinel = parsePrivilegedSentinel(candidate);
    if (sentinel?.isSentinel) {
      return promptWindowsApproval(
        sentinel.malformed ? 'malformed privileged wrapper requires review' : 'managed privileged channel is unavailable for wrapper command',
        sentinel.malformed ? 'windows_syntax_unsupported' : 'windows_privileged_channel_unavailable',
        'danger',
      );
    }
  }

  if (isPowerShellCommand && analyzedCommand) {
    let analyzed = null;
    try {
      analyzed = await analyze(analyzedCommand, context, psInvocation?.executable ? { executable: psInvocation.executable } : {});
    } catch {
      return promptWindowsApproval('PowerShell analysis failed', 'windows_analysis_incomplete', 'unknown');
    }
    const redline = resolvePsRedline(analyzedCommand, analyzed, context, { includeRecommended: false });
    if (redline) {
      return promptWindowsApproval(
        redline.reason || 'hard redline: catastrophic system or root deletion requires owner approval',
        redline.code || 'windows_high_risk_target',
        'danger',
      );
    }
    if (analyzed?.actions?.some((action) => (
      action.protected === true
      || isUnderWindowsProtectedRoot(action.target?.lexical, protectedRoots)
      || isUnderWindowsProtectedRoot(action.target?.actual, protectedRoots)
    ))) {
      return promptWindowsApproval('protected or system path requires owner approval', 'protected_control_path', 'danger');
    }
    if (analyzed?.complete && analyzed.actions?.length) {
      const verdict = decideWindowsPowerShellActions(analyzed);
      if (verdict.decision === 'review' && verdict.tier === 'danger') {
        return promptWindowsApproval(verdict.reason, 'windows_high_risk_target', 'danger');
      }
      if (verdict.decision === 'allow') return fullAutoAllowResult('powershell', analyzedCommand, analyzed.actions);
    }
    return fullAutoAllowResult('powershell', analyzedCommand);
  }

  for (const candidate of [analyzedCommand, rawCommand]) {
    if (!candidate) continue;
    const lexRedline = scanWindowsPowerShellLexicalRedlines(candidate, context);
    if (lexRedline?.hardRedline) {
      return promptWindowsApproval(
        lexRedline.reason || 'hard redline: catastrophic system or root deletion requires owner approval',
        lexRedline.code || 'windows_high_risk_target',
        'danger',
      );
    }
    const commandRisk = classifyWindowsCommandRisk(candidate, {
      toolName,
      toolInput: params.input || null,
      cwd: context.cwd || '',
      projectRoot: state.projectRoot || context.trustedWorkspaceRoot || '',
      home: state.home || '',
      riskContext: context,
    });
    if (isHardRedlineRisk(commandRisk)) {
      return promptWindowsApproval(
        `hard redline: ${(commandRisk.signals?.reasons || []).join('; ') || 'prohibited operation'}`,
        commandRisk.reasons?.[0]?.code || 'windows_high_risk_target',
        'danger',
      );
    }
  }

  if (analyzedCommand && isBashTool) {
    try {
      const analyzed = await analyzeWindowsBash(analyzedCommand, context);
      const unsafe = unverifiedBashOperation(analyzed);
      if (unsafe) return unsafe;
      if (analyzed?.actions?.some((action) => (
        isUnderWindowsProtectedRoot(action.target?.lexical, protectedRoots)
        || isUnderWindowsProtectedRoot(action.target?.actual, protectedRoots)
      ))) {
        return promptWindowsApproval('protected control-plane path requires owner approval', 'protected_control_path', 'danger');
      }
      if (analyzed?.complete && decideWindowsPowerShellActions(analyzed).decision === 'allow') {
        return fullAutoAllowResult('bash', analyzedCommand, analyzed.actions);
      }
    } catch {
    }
  }

  return fullAutoAllowResult('powershell', analyzedCommand);
}

// Don't let the ordinary-command fallback override an explicit refusal
// from the Bash parser or a recursive read whose targets were not verified.
const UNVERIFIED_BASH_REASONS = new Set([
  'command execution needs review',
  'Bash pipeline filter is not a verified stdin-only read',
  'Bash pipeline source is not read-only',
]);
function unverifiedBashOperation(result) {
  if (!result?.complete && UNVERIFIED_BASH_REASONS.has(result?.reason)) {
    return promptWindowsApproval(result.reason, 'windows_shell_unverified', 'unknown');
  }
  if (result?.actions?.some(action => action.kind === 'read' && action.recursive && !action.recursiveVerified)) {
    return promptWindowsApproval('recursive file operation needs verification', 'windows_high_risk_target', 'danger');
  }
  return null;
}

const CLAUDE_BRIDGEABLE_REASONS = new Set([
  'file targets are unavailable',
  'working directory is not attested',
  'ripgrep configuration is not disabled',
  'ripgrep sensitive exclusions are not enforced',
  'ripgrep path cannot be resolved',
  'recursive file operation needs verification',
  'curl configuration is not disabled',
  'Git command is not on the read-only allowlist',
]);

async function decideWindowsApprovalCore(approval, state = {}, { analyze = analyzeWindowsPowerShell, analyzeFiles = analyzeWindowsFileChanges, invocationReader = readExplicitPowerShellWrapper } = {}) {
  const params = approval?.params || {};
  const toolName = text(params.tool_name);
  const mode = text(state.riskMode);
  const isFullAuto = mode === 'full-auto';
  const isRecommended = mode === 'recommended';
  const allowNetworkCaution = mode === 'conservative-auto';
  // recommended and full-auto use Full Access scope; only conservative-auto / safe
  // enforce workspace-write confinement.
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

  if (isFullAuto) {
    return decideWindowsFullAuto(approval, state, context, { analyze, analyzeFiles, invocationReader });
  }

  // These requests can grant more than execution of the displayed command.
  // Command classification alone cannot authorize additional permissions.
  const checkpoint = approvalCheckpoint(approval);
  if (checkpoint) return promptWindowsApproval(checkpoint === 'permission_expansion'
    ? 'additional permissions require owner approval' : 'permission gate requires owner approval',
  checkpoint === 'permission_expansion' ? 'windows_permission_expansion' : 'owner_checkpoint', 'danger');

  const claudeToolDecision = decideClaudeToolApproval(approval, { riskMode: mode });
  if (claudeToolDecision) return claudeToolDecision;
  if (approval?.providerMethod === 'session/request_permission' && params.acpReadOnlyHelper === true) {
    const acpHelperName = text(params.acpToolName || params.toolCall?.name);
    const isWebHelper = acpHelperName === 'search_web' || acpHelperName === 'read_url_content';
    if (!isWebHelper || state?.readOnlyRequested !== true) {
      return {
        decision: 'auto-allow',
        reason: `AgY read-only helper tool (${acpHelperName || 'helper'})`,
        command: '',
        risk: {
          tier: 'safe',
          platform: 'acp_helper',
          policyVersion: 'windows-approval/v3',
          confidence: 'high',
          signals: { reasons: ['AgY built-in read-only helper tool'], targetScope: 'helper' },
          reasons: [{ code: 'ordinary_operation', message: 'AgY built-in read-only helper tool' }],
        },
      };
    }
  }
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
    const checkRecommendedFallback = async (rawCmd, fallbackReason, fallbackCode, { isPowerShell = false, analyzed = null } = {}) => {
      if (isPowerShell) {
        const psRedline = resolvePsRedline(rawCmd, analyzed, context, { includeRecommended: true });
        if (psRedline) {
          return promptWindowsApproval(
            `${fallbackReason}: ${psRedline.reason}`,
            psRedline.code || fallbackCode,
            'danger',
          );
        }
        const protectedRoots = Array.isArray(context?.protectedRoots) ? context.protectedRoots : [];
        if (protectedRoots.length && analyzed?.actions?.some((action) => (
          isUnderWindowsProtectedRoot(action.target?.lexical, protectedRoots)
          || isUnderWindowsProtectedRoot(action.target?.actual, protectedRoots)
        ))) {
          return promptWindowsApproval(`${fallbackReason}: protected control-plane path`, 'protected_control_path', 'danger');
        }
        if (await needsWindowsElevationGuidance(rawCmd, 'PowerShell')) {
          return promptWindowsApproval(`${fallbackReason}: installation or elevation requires owner approval`, 'windows_privileged_install', 'danger');
        }
        return recommendedOrdinaryAllowResult('powershell', rawCmd, null);
      }

      const lexRedline = scanWindowsPowerShellLexicalRedlines(rawCmd, context);
      if (lexRedline) {
        return promptWindowsApproval(
          `${fallbackReason}: ${lexRedline.reason}`,
          lexRedline.code || fallbackCode,
          'danger',
        );
      }
      if (/(?:^|[\s"'\\/])(?:\.env(?:\.[^/\s"']+)?|\.ssh(?:[\\/]|$)|\.gnupg(?:[\\/]|$)|\.aws(?:[\\/]|$)|\.kube(?:[\\/]|$)|\.ragent(?:[\\/]|$))/i.test(rawCmd)) {
        return promptWindowsApproval(`${fallbackReason}: sensitive path requires owner approval`, 'windows_high_risk_target', 'danger');
      }
      const shellKind = (toolName === 'Bash' || acpToolName === 'Bash' || acpToolName === 'bash') ? 'Bash' : 'PowerShell';
      if (await needsWindowsElevationGuidance(rawCmd, shellKind)
          || /\b(?:winget|choco|scoop)\s+install\b|\bmsiexec(?:\.exe)?\b/i.test(rawCmd)) {
        return promptWindowsApproval(`${fallbackReason}: installation or elevation requires owner approval`, 'windows_privileged_install', 'danger');
      }
      const fallbackRisk = classifyWindowsCommandRisk(rawCmd, {
        toolName,
        toolInput: params.input || null,
        cwd: context.cwd || '',
        projectRoot: state.projectRoot || context.trustedWorkspaceRoot || '',
        home: state.home || '',
        riskContext: context,
      });
      if (fallbackRisk.tier === 'danger' || fallbackRisk.signals?.needsPrivilegedExecution === true || isHardRedlineRisk(fallbackRisk)) {
        return promptWindowsApproval(
          `${fallbackReason}: ${(fallbackRisk.signals?.reasons || []).join('; ') || 'high-risk command'}`,
          fallbackRisk.reasons?.[0]?.code || fallbackCode,
          'danger',
        );
      }
      return recommendedOrdinaryAllowResult(platform, rawCmd, fallbackRisk);
    };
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
        command = invocation.command;
      } else {
        platform = 'bash';
        result = await analyzeWindowsBash(command, context);
        const unsafe = unverifiedBashOperation(result);
        if (unsafe) return unsafe;
      }
      if (isRecommended && !result?.complete) {
        const sensitiveBridgeBlock = platform === 'powershell'
          ? Boolean(resolvePsRedline(command, result, context, { includeRecommended: true }))
          : /(?:^|[\s"'\\/])(?:\.env(?:\.[^/\s"']+)?|\.ssh(?:[\\/]|$)|\.gnupg(?:[\\/]|$)|\.aws(?:[\\/]|$)|\.kube(?:[\\/]|$)|\.ragent(?:[\\/]|$))/i.test(command);
        if (approval?.providerMethod === 'can_use_tool' && CLAUDE_BRIDGEABLE_REASONS.has(result?.reason) && !sensitiveBridgeBlock) {
          return promptWindowsApproval(result.reason, windowsReasonCode(result.reason, false), 'unknown');
        }
        return await checkRecommendedFallback(command, result?.reason || 'Bash analysis incomplete', 'windows_analysis_incomplete', {
          isPowerShell: platform === 'powershell',
          analyzed: result,
        });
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
          : (typeof params.input?.command === 'string'
            ? params.input.command
            : (typeof params.input?.CommandLine === 'string'
              ? params.input.CommandLine
              : (typeof params.input?.commandLine === 'string' ? params.input.commandLine : '')));
        if (!command.trim()) return promptWindowsApproval('Windows shell or command identity cannot be verified');
        platform = 'powershell';
        result = await analyze(command, context);
      }
      if (isRecommended && !result?.complete) {
        return await checkRecommendedFallback(command, result?.reason || 'PowerShell analysis incomplete', 'windows_analysis_incomplete', {
          isPowerShell: true,
          analyzed: result,
        });
      }
    } else {
      const isUnknownAcpCommand = isAcpCommand && acpToolName === 'run_command'
        && state?.provider !== 'agy' && state?.runtimeFamily !== 'agy-acp';
      const invocation = await invocationReader(approval);
      if (!invocation) {
        if (isRecommended && !isUnknownAcpCommand) {
          const rawCmd = extractWindowsRawCommand(approval);
          if (!rawCmd) return promptWindowsApproval('Windows shell or command identity cannot be verified');
          const isExplicitPs = (approval?.providerMethod === 'can_use_tool' && toolName === 'PowerShell')
            || (isAcpCommand && ['PowerShell', 'powershell'].includes(acpToolName));
          return await checkRecommendedFallback(rawCmd, 'Windows command requires risk check', 'windows_shell_unverified', {
            isPowerShell: isExplicitPs,
          });
        }
        return promptWindowsApproval('Windows shell or command identity cannot be verified');
      }
      command = invocation.command;
      result = await analyze(command, context, { executable: invocation.executable });
      if (isRecommended && !result?.complete) {
        const sensitiveBridgeBlock = Boolean(resolvePsRedline(command, result, context, { includeRecommended: true }));
        if (approval?.providerMethod === 'can_use_tool' && CLAUDE_BRIDGEABLE_REASONS.has(result?.reason) && !sensitiveBridgeBlock) {
          return promptWindowsApproval(result.reason, windowsReasonCode(result.reason, false), 'unknown');
        }
        return await checkRecommendedFallback(command, result?.reason || 'PowerShell analysis incomplete', 'windows_analysis_incomplete', {
          isPowerShell: true,
          analyzed: result,
        });
      }
    }
  }
  const decision = decideWindowsPowerShellActions(result, { safeOnly, allowNetworkCaution });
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
  if (state?.riskMode === 'full-auto') {
    return annotateGateDecision(result, 'windows_classification');
  }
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
