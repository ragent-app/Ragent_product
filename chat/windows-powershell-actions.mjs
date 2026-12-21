import { approvalFact, decideApprovalFacts } from './approval-policy.mjs';
import path from 'node:path';
import { lstat, realpath, readdir } from 'node:fs/promises';
import { expandWindowsPowerShellGlob, parseWindowsPowerShellAst } from './windows-powershell-ast.mjs';
import { isManagedWriterStagingWorkspacePath, systemPathRootsForPlatform } from './risk-policy.mjs';
import { analyzeWindowsLocalGit, analyzeWindowsReadOnlyGit } from './windows-readonly-git.mjs';

const win = path.win32;
export const RIPGREP_SENSITIVE_EXCLUSIONS = Object.freeze([
  '!**/.env', '!**/.env.*', '!**/ntuser.dat*',
  ...['.git', '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.ragent', 'System Volume Information', '$Recycle.Bin']
    .flatMap(name => [`!**/${name}`, `!**/${name}/**`]),
  ...['Credentials', 'Protect'].flatMap(name => [`!**/AppData/Local/Microsoft/${name}/**`, `!**/AppData/Roaming/Microsoft/${name}/**`]),
  '!**/Windows/System32/config/**', '!**/Windows/System32/Microsoft/Protect/**',
]);
export const ripgrepSafePrefix = () => ['--no-config', ...RIPGREP_SENSITIVE_EXCLUSIONS.flatMap(value => ['--iglob', `'${value}'`])].join(' ');
const VERSION_PROGRAMS = new Set(['python', 'python3', 'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'pip', 'pip3', 'git', 'go', 'cargo', 'rustc', 'dotnet', 'java', 'javac', 'gh']);
export function analyzeWindowsVersion(programName, args) {
  const program = String(programName || '').toLowerCase().replace(/\.(?:exe|cmd)$/, '');
  if (!VERSION_PROGRAMS.has(program) || !Array.isArray(args) || args.length !== 1) return null;
  const flag = args[0];
  if (flag !== '--version' && !(flag === '-V' && ['python', 'python3', 'pip', 'pip3'].includes(program))
      && !(flag === '-version' && ['java', 'javac'].includes(program))
      && !(flag === 'version' && program === 'go')) return null;
  return { kind: 'read', program: `${program} version`, target: null };
}
// Recognize a small pure JavaScript expression language, not arbitrary -e
// code. String escapes remain inside a JS string literal; calls, properties
// and statements outside the explicitly listed forms cannot match.
const NODE_LITERAL = String.raw`(?:'(?:[^'\\\r\n]|\\[^\r\n])*'|"(?:[^"\\\r\n]|\\[^\r\n])*"|\d+(?:\.\d+)?|true|false|null)`;
const NODE_VALUE = String.raw`(?:${NODE_LITERAL}|process\.(?:platform|arch|version|versions\.node))`;
const NODE_LOG = String.raw`console\.(?:log|info|warn|error)\s*\(\s*(?:${NODE_VALUE}(?:\s*,\s*${NODE_VALUE})*)?\s*\)`;
const NODE_PURE_SCRIPT = new RegExp(String.raw`^\s*(?:${NODE_LOG}\s*;?|setTimeout\s*\(\s*\(\s*\)\s*=>\s*\{\s*${NODE_LOG}\s*;?\s*\}\s*,\s*\d+\s*\)\s*;?)\s*$`);
const NODE_PURE_EXPRESSION = new RegExp(String.raw`^\s*${NODE_VALUE}\s*;?\s*$`);
export function analyzeWindowsPureNode(programName, args) {
  const program = String(programName || '').toLowerCase();
  if (!['node', 'node.exe'].includes(program) || !Array.isArray(args) || args.length !== 2 || typeof args[1] !== 'string' || args[1].length > 8192) return null;
  const valid = ['-e', '--eval'].includes(args[0]) ? NODE_PURE_SCRIPT.test(args[1])
    : ['-p', '--print'].includes(args[0]) && NODE_PURE_EXPRESSION.test(args[1]);
  return valid ? { kind: 'read', program: 'node literal output', target: null } : null;
}
// Python's -c can execute arbitrary code. Only a literal print or an explicit
// time.sleep followed by literal print is treated as an ordinary operation.
const PY_LITERAL = String.raw`(?:'(?:[^'\\\r\n]|\\[^\r\n])*'|"(?:[^"\\\r\n]|\\[^\r\n])*"|\d+(?:\.\d+)?|True|False|None)`;
const PY_PRINT = String.raw`print\s*\(\s*(?:${PY_LITERAL}(?:\s*,\s*${PY_LITERAL})*)?\s*\)`;
const PY_PURE_SCRIPT = new RegExp(String.raw`^\s*(?:${PY_PRINT}(?:\s*;\s*${PY_PRINT})*|import\s+time\s*;\s*time\.sleep\s*\(\s*\d+(?:\.\d+)?\s*\)(?:\s*;\s*${PY_PRINT})?)\s*;?\s*$`);
export function analyzeWindowsPurePython(programName, args) {
  const program = String(programName || '').toLowerCase();
  if (!['python', 'python.exe', 'python3', 'python3.exe'].includes(program) || !Array.isArray(args) || args.length !== 2 || args[0] !== '-c' ||
      typeof args[1] !== 'string' || args[1].length > 8192 || !PY_PURE_SCRIPT.test(args[1])) return null;
  return { kind: 'read', program: 'python literal output', target: null };
}
const FILE_COMMANDS = new Map([
  ['get-content', 'read'], ['get-item', 'read'], ['get-childitem', 'read'], ['get-filehash', 'read'], ['test-path', 'read'], ['resolve-path', 'read'],
  ['set-content', 'write'], ['add-content', 'write'], ['clear-content', 'write'], ['new-item', 'write'], ['out-file', 'write'], ['remove-item', 'delete'],
  ['mkdir', 'write'],
  ['copy-item', 'copy'], ['move-item', 'move'], ['rename-item', 'rename'],
]);
const BUILTIN_ALIASES = new Map([
  ['cat', 'get-content'], ['gc', 'get-content'], ['type', 'get-content'],
  ['clc', 'clear-content'],
  ['ls', 'get-childitem'], ['dir', 'get-childitem'], ['gci', 'get-childitem'],
  ['cp', 'copy-item'], ['copy', 'copy-item'], ['cpi', 'copy-item'],
  ['mv', 'move-item'], ['move', 'move-item'], ['mi', 'move-item'],
  ['ren', 'rename-item'], ['rni', 'rename-item'],
  ['rm', 'remove-item'], ['del', 'remove-item'], ['ri', 'remove-item'], ['rd', 'remove-item'], ['erase', 'remove-item'],
  ['echo', 'write-output'], ['write', 'write-output'], ['sleep', 'start-sleep'], ['sort', 'sort-object'],
  ['ft', 'format-table'], ['fl', 'format-list'], ['fw', 'format-wide'], ['fc', 'format-custom'],
  ['where', 'where-object'], ['?', 'where-object'],
  ['cd', 'set-location'], ['sl', 'set-location'], ['chdir', 'set-location'],
]);
const FILTERS = new Set(['select-object', 'sort-object', 'format-table', 'format-list', 'format-wide', 'format-custom', 'measure-object', 'out-null', 'out-string', 'write-output', 'get-date', 'get-location', 'get-service', 'get-process', 'get-command']);
const SAFE_FILTER_PARAMS = new Set(['first', 'last', 'skip', 'unique', 'property', 'descending', 'width', 'column', 'line', 'name', 'displayname', 'noenumerate', 'id', 'module', 'commandtype', 'all', 'listimported', 'includeusername', 'autosize', 'erroraction']);
const SAFE_FILTER_SWITCHES = new Set(['unique', 'descending', 'noenumerate', 'all', 'listimported', 'includeusername', 'autosize']);
const WORKSPACE_SCRIPT_TASKS = new Set(['build', 'check', 'format:check', 'format-check', 'lint', 'test', 'test:ci', 'test:unit', 'typecheck', 'type-check']);
const WORKSPACE_SCRIPT_RUNNERS = new Set(['npm', 'npm.cmd', 'npm.exe', 'pnpm', 'pnpm.cmd', 'pnpm.exe', 'yarn', 'yarn.cmd', 'yarn.exe', 'bun', 'bun.exe']);
const DEV_TASKS = new Map([
  ['go', new Set(['build', 'test', 'vet', 'run'])], ['cargo', new Set(['build', 'check', 'test', 'run', 'fmt', 'clippy'])],
  ['dotnet', new Set(['build', 'test', 'restore', 'run', 'format'])], ['gradle', new Set(['build', 'test', 'assemble', 'check'])],
  ['mvn', new Set(['test', 'verify', 'package', 'compile'])], ['npx', new Set(['tsc', 'eslint', 'prettier', 'jest', 'vitest', 'vite', 'webpack'])],
]);
// Shared recognized developer operations; classification still checks command
// arguments and higher-risk signals separately.
export function isRecognizedDeveloperTask(program, args) {
  const name = String(program || '').toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '');
  if (!Array.isArray(args) || !args.every(arg => typeof arg === 'string')) return false;
  if (DEV_TASKS.get(name)?.has((args[0] || '').toLowerCase())) {
    return name !== 'go' || !args.slice(1).some(arg => /^-exec(?:=|$)/i.test(arg));
  }
  if (!WORKSPACE_SCRIPT_RUNNERS.has(name)) return false;
  const action = (args[0] || '').toLowerCase();
  if (args.length === 1 && ['test','install','i','ci'].includes(action)) return true;
  if (['install','i','add'].includes(action) && args.length > 1) {
    return args.slice(1).every(value => /^[a-z0-9@][a-z0-9@/_.~^+\-\[\],=<>!]*$/i.test(value));
  }
  return action === 'run' && /^[a-z0-9][a-z0-9:_-]{0,127}$/i.test(args[1] || '');
}

const GET_COMMAND_TYPES = new Set(['alias', 'function', 'filter', 'cmdlet', 'externalscript', 'application', 'script', 'configuration', 'all']);
const FILE_PARAMS = new Set(['path', 'literalpath', 'destination', 'value', 'itemtype', 'name', 'recurse', 'force', 'raw', 'encoding', 'filter', 'include', 'exclude', 'confirm']);
const TEST_PATH_PARAMS = new Set([...FILE_PARAMS, 'pathtype']);
const SWITCHES = new Set(['recurse', 'force', 'raw', 'confirm']);
const CONTENT_READ_PARAMS = new Set([...FILE_PARAMS, 'totalcount', 'tail', 'readcount', 'delimiter', 'asbytestream']);
const CONTENT_READ_SWITCHES = new Set([...SWITCHES, 'asbytestream']);
const CONTENT_WRITE_PARAMS = new Set([...FILE_PARAMS, 'nonewline', 'asbytestream']);
const CONTENT_WRITE_SWITCHES = new Set([...SWITCHES, 'nonewline', 'asbytestream']);
const CHILD_ITEM_PARAMS = new Set([...FILE_PARAMS, 'file', 'directory', 'hidden', 'readonly', 'system', 'attributes', 'depth']);
const CHILD_ITEM_SWITCHES = new Set([...SWITCHES, 'name', 'file', 'directory', 'hidden', 'readonly', 'system']);
const OUT_FILE_PARAMS = new Set(['filepath', 'literalpath', 'append', 'force', 'noclobber', 'nonewline', 'width', 'encoding', 'inputobject']);
const OUT_FILE_SWITCHES = new Set(['append', 'force', 'noclobber', 'nonewline']);
const MKDIR_PARAMS = new Set(['path', 'force']);
const MKDIR_SWITCHES = new Set(['force']);
const RENAME_PARAMS = new Set(['path', 'literalpath', 'newname', 'force', 'passthru']);
const RENAME_SWITCHES = new Set(['force', 'passthru']);
const SENSITIVE_COMPONENT = /^(?:\.git|\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.ragent|\.env(?:\..*)?|system volume information|\$recycle\.bin)$/i;
// Credential stores are sensitive for every Windows profile, not just the
// account running Ragent. Match the Windows profile structure while leaving
// unrelated AppData paths and ordinary files outside a workspace usable.
const WINDOWS_PROFILE_SENSITIVE = /(?:^|\\)(?:ntuser\.dat(?:\.log\d*)?|appdata\\(?:local|roaming)\\microsoft\\(?:credentials|protect))(?:\\|$)/i;
const WINDOWS_SYSTEM_SENSITIVE = /(?:^|\\)windows\\system32\\(?:config|microsoft\\protect)(?:\\|$)/i;
const lacksAttestedAbsolutePath = (raw, context) => context.requireAbsolutePaths && typeof raw === 'string' && !/^[a-z]:[\\/]/i.test(raw);

function inside(candidate, root) {
  if (!candidate || !root) return false;
  const relative = win.relative(win.resolve(root), win.resolve(candidate));
  return !relative || (!relative.startsWith('..' + win.sep) && relative !== '..' && !win.isAbsolute(relative));
}

function parseArguments(elements, allowed, switches = new Set()) {
  const named = new Map(); const positional = [];
  for (let i = 1; i < elements.length; i += 1) {
    const element = elements[i];
    if (element.kind === 'literal') { positional.push(String(element.value)); continue; }
    if (element.kind !== 'parameter') return null;
    const key = String(element.name || '').toLowerCase();
    if (!allowed.has(key) || named.has(key)) return null;
    if (switches.has(key)) {
      if (key === 'confirm' && element.argumentType === 'StaticConfirmFalse' && element.value === 'false') {
        named.set(key, false); continue;
      }
      if (key === 'confirm') return null;
      if (element.argumentType || element.value != null) return null;
      named.set(key, true); continue;
    }
    if (element.argumentType) {
      if (!['StringConstantExpressionAst', 'ConstantExpressionAst'].includes(element.argumentType)) return null;
      named.set(key, String(element.value ?? '')); continue;
    }
    const value = elements[++i];
    if (!value || value.kind !== 'literal') return null;
    named.set(key, String(value.value));
  }
  return { named, positional };
}

export function staticExternalArguments(elements) {
  const args = [];
  for (const element of elements.slice(1)) {
    if (element.kind === 'literal') { args.push(String(element.value)); continue; }
    if (element.kind !== 'parameter') return null;
    args.push(`-${String(element.name || '')}`);
    if (element.argumentType) {
      if (!['StringConstantExpressionAst', 'ConstantExpressionAst'].includes(element.argumentType)) return null;
      args.push(String(element.value ?? ''));
    }
  }
  return args;
}

// A literal ICMP probe has no file or process mutation. Reject flags that
// require complex route lists and leave dynamic expressions for review.
export function isWindowsPingProbe(program, args) {
  if (!['ping', 'ping.exe'].includes(program) || !Array.isArray(args)) return false;
  let host = '';
  const switches = new Set(['-4', '-6', '-a', '-f', '-t']);
  const numeric = new Set(['-n', '-w', '-l', '-i', '-v', '-r', '-s']);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (switches.has(arg)) continue;
    if (numeric.has(arg)) { if (!/^\d+$/.test(args[++i] || '')) return false; continue; }
    if (arg.startsWith('-') || host || !/^[\p{L}\p{N}._:%-]+$/u.test(arg)) return false;
    host = arg;
  }
  return Boolean(host);
}

export function parseWindowsSelectStringArgs(elements) {
  const args = parseArguments(elements, new Set(['pattern', 'path', 'literalpath', 'encoding', 'simplematch', 'casesensitive', 'quiet', 'notmatch', 'allmatches', 'list', 'raw', 'noemphasis']),
    new Set(['simplematch', 'casesensitive', 'quiet', 'notmatch', 'allmatches', 'list', 'raw', 'noemphasis']));
  if (!args || (args.named.has('path') && args.named.has('literalpath'))) return null;
  const namedPath = args.named.get('literalpath') || args.named.get('path');
  const hasNamedPattern = args.named.has('pattern');
  const expectedPositionals = hasNamedPattern ? 0 : 1;
  if (args.positional.length < expectedPositionals || args.positional.length > expectedPositionals + (namedPath ? 0 : 1)) return null;
  return { ...args, filePath: namedPath || args.positional[expectedPositionals],
    pattern: hasNamedPattern ? args.named.get('pattern') : args.positional[0] };
}

function isWingetListQuery(program, args) {
  if (!['winget', 'winget.exe'].includes(program) || !Array.isArray(args) ||
      String(args[0]).toLowerCase() !== 'list') return false;
  const switches = new Set(['--exact', '-e', '--disable-interactivity']);
  const options = new Set(['--id', '--name', '--moniker', '--source', '-s', '--count', '-n']);
  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i].toLowerCase();
    if (switches.has(arg)) continue;
    if (!options.has(arg) || !args[i + 1] || args[i + 1].startsWith('-')) return false;
    i += 1;
  }
  return true;
}

export function readOnlyRipgrepArgs(rawArgs) {
  const args = [...rawArgs]; let filesOnly = false; let selectsFiles = false; let configDisabled = false; let lastSelector = -1; const patterns = []; const positional = []; const exclusions = new Map();
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') { positional.push(...args.slice(index + 1)); break; }
    if (arg === '--files') { filesOnly = true; continue; }
    if (arg === '--no-config') { configDisabled = true; continue; }
    if (['--hidden', '--no-ignore', '--no-ignore-vcs', '--no-ignore-dot', '--no-ignore-parent', '--no-ignore-global', '--no-ignore-exclude', '-u', '-uu'].includes(arg)) continue;
    if (['-n', '--line-number', '-i', '--ignore-case', '-S', '--smart-case', '-s', '--case-sensitive', '-F', '--fixed-strings', '-l', '--files-with-matches', '-c', '--count', '-w', '--word-regexp', '-o', '--only-matching', '-H', '--with-filename', '-I', '--no-filename', '--no-heading', '--color=never'].includes(arg)) continue;
    if (['-e', '--regexp'].includes(arg)) {
      const pattern = args[++index];
      if (!pattern) return null;
      patterns.push(pattern);
      continue;
    }
    if (arg.startsWith('--regexp=')) { const pattern = arg.slice('--regexp='.length); if (!pattern) return null; patterns.push(pattern); continue; }
    if (['-g', '--glob', '--iglob', '-t', '--type', '-T', '--type-not'].includes(arg)) {
      const value = args[++index];
      if (!value) return null;
      if (arg === '--iglob' && value.startsWith('!')) exclusions.set(value.toLowerCase(), index);
      if (!['-g', '--glob', '--iglob'].includes(arg) || !value.startsWith('!')) { selectsFiles = true; lastSelector = index; }
      continue;
    }
    if (/^--(?:glob|type|type-not)=/.test(arg)) {
      const offset = arg.indexOf('='); const value = arg.slice(offset + 1);
      if (!value) return null;
      if (!arg.startsWith('--glob=') || !value.startsWith('!')) { selectsFiles = true; lastSelector = index; }
      continue;
    }
    if (arg === '--max-count' || arg === '-m') { if (!/^\d+$/.test(args[++index] || '')) return null; continue; }
    if (/^(?:--max-count|-m)=?\d+$/.test(arg)) continue;
    if (/^-(?:[niFsSlcwHoI])+$/.test(arg)) continue;
    if (arg.startsWith('-')) return null;
    positional.push(arg);
  }
  if (filesOnly && patterns.length) return null;
  if (!filesOnly && !patterns.length) {
    if (!positional.length || positional[0].startsWith('-')) return null;
    patterns.push(positional.shift());
  }
  if (positional.some((value) => !value || value === '-')) return null;
  return { filesOnly, selectsFiles, configDisabled, exclusionsEnforced: RIPGREP_SENSITIVE_EXCLUSIONS.every(value => exclusions.has(value.toLowerCase())),
    exclusionsAfterSelectors: RIPGREP_SENSITIVE_EXCLUSIONS.every(value => (exclusions.get(value.toLowerCase()) ?? -1) > lastSelector), paths: positional.length ? positional : ['.'] };
}

export async function analyzeWindowsRipgrep(args, context = {}, {
  fsApi = { lstat, realpath, readdir }, pathResolver = (value) => value,
} = {}) {
  const parsed = Array.isArray(args) && readOnlyRipgrepArgs(args);
  if (!parsed || parsed.paths.length > 64) return { complete: false, actions: [], reason: 'ripgrep options or paths need review' };
  // RIPGREP_CONFIG_PATH may otherwise enable hidden files, symlink following,
  // or a preprocessor even when none of those options appear in this request.
  if (!parsed.configDisabled) return { complete: false, actions: [], reason: 'ripgrep configuration is not disabled' };
  const actions = [];
  for (const rawPath of parsed.paths) {
    const resolvedPath = pathResolver(rawPath);
    if (!resolvedPath) return { complete: false, actions, reason: 'ripgrep path cannot be resolved' };
    const target = await resolveTarget(resolvedPath, context.cwd, fsApi, context);
    if (!target) return { complete: false, actions, reason: 'ripgrep path cannot be resolved' };
    const workspace = inside(target.lexical, context.trustedWorkspaceRoot) && inside(target.actual, context.trustedWorkspaceRoot);
    const protectedDescendant = (context.protectedRoots || []).some((root) => {
      const path = typeof root === 'string' ? root : root?.path;
      return typeof path === 'string' && inside(path, target.actual);
    });
    const action = { kind: 'read', program: 'rg', target, protected: isProtected(target, context,
      { allowProgramDataWorkspaceRead: true, allowOrdinarySystemRead: target.file === true }), workspace, workspaceRoot: Boolean(context.trustedWorkspaceRoot)
        && win.resolve(target.actual).toLowerCase() === win.resolve(context.trustedWorkspaceRoot).toLowerCase(),
      recursive: target.directory === true };
    if (action.recursive && !parsed.exclusionsEnforced) {
      return { complete: false, actions, reason: 'ripgrep sensitive exclusions are not enforced' };
    }
    if (action.recursive && !protectedDescendant && parsed.exclusionsEnforced && (!parsed.selectsFiles || parsed.exclusionsAfterSelectors)) {
      // Default ripgrep traversal skips hidden/ignored paths and does not
      // follow symlinks. Positive glob/type selectors can override that
      // default and include hidden files, so they must inspect the tree.
      action.recursiveVerified = true;
    } else if (action.recursive) {
      action.recursiveVerified = await inspectRecursiveTarget(target, context, fsApi,
        { allowWorkspaceRoot: true, requireWorkspace: false, allowProgramDataWorkspaceRead: true });
    }
    actions.push(action);
  }
  return { complete: true, actions };
}

export async function analyzeWindowsWorkspaceScriptTask(programName, rawArgs, context = {}, {
  fsApi = { lstat, realpath, readdir }, pathResolver = (value) => value,
} = {}) {
  const program = String(programName || '').toLowerCase();
  const args = Array.isArray(rawArgs) && rawArgs.every((arg) => typeof arg === 'string') ? rawArgs : null;
  if (!args || !win.isAbsolute(context.cwd || '')) return null;
  const executable = program.replace(/\.(?:exe|cmd|bat)$/, '');
  if (args.length && DEV_TASKS.get(executable)?.has(args[0].toLowerCase())) {
    if (executable === 'go' && args.slice(1).some(arg => /^-exec(?:=|$)/i.test(arg))) return null;
    return { kind: 'read', program: `${executable} ${args[0]}`, target: null, workspace: inside(context.cwd, context.trustedWorkspaceRoot || ''), caution: true };
  }
  const packageName = value => /^[a-z0-9@][a-z0-9@/_.~^+\-\[\],=<>!]*$/i.test(value);
  const pipArgs = ['pip', 'pip.exe', 'pip3', 'pip3.exe'].includes(program) ? args
    : ['python', 'python.exe', 'python3', 'python3.exe'].includes(program) && args[0] === '-m' && args[1]?.toLowerCase() === 'pip' ? args.slice(2) : null;
  if (pipArgs && pipArgs[0]?.toLowerCase() === 'install' && pipArgs.length > 1 && pipArgs.slice(1).every(packageName)) {
    return { kind: 'read', program: `${program} install packages`, target: null, workspace: inside(context.cwd, context.trustedWorkspaceRoot || ''), caution: true };
  }
  if (WORKSPACE_SCRIPT_RUNNERS.has(program)) {
    let task = '';
    if (args.length === 1 && ['test', 'install', 'i', 'ci'].includes(args[0].toLowerCase())) task = args[0].toLowerCase();
    else if (['install', 'i', 'add'].includes(args[0]?.toLowerCase()) && args.length > 1 && args.slice(1).every(packageName)) task = 'install';
    else if (args.length >= 2 && args[0].toLowerCase() === 'run') task = args[1].toLowerCase();
    else if (program.startsWith('yarn') && args.length === 1) task = args[0].toLowerCase();
    else if (program.startsWith('bun') && args.length === 1 && args[0].toLowerCase() === 'test') task = 'test';
    if (!WORKSPACE_SCRIPT_TASKS.has(task) && !/^[a-z0-9][a-z0-9:_-]{0,127}$/.test(task)) return null;
    return { kind: 'read', program: `${program} ${task}`, target: null, workspace: inside(context.cwd, context.trustedWorkspaceRoot || ''), caution: true };
  }
  if (['python', 'python.exe', 'python3', 'python3.exe'].includes(program)
      && args.length >= 2 && args[0] === '-m' && ['pytest', 'unittest'].includes(args[1].toLowerCase())) {
    return { kind: 'read', program: `${program} -m ${args[1]}`, target: null, workspace: inside(context.cwd, context.trustedWorkspaceRoot || ''), caution: true };
  }
  const scriptExtensions = ['node', 'node.exe'].includes(program) ? /\.(?:c|m)?js$/i
    : ['python', 'python.exe', 'python3', 'python3.exe'].includes(program) ? /\.py$/i : null;
  if (scriptExtensions && args.length >= 1 && !args[0].startsWith('-')) {
    const scriptPath = pathResolver(args[0]);
    if (!scriptPath) return null;
    const script = await resolveTarget(scriptPath, context.cwd, fsApi, context);
    if (!script || !script.file
        || isProtected(script, context) || !scriptExtensions.test(script.actual)) return null;
    return { kind: 'read', program: `${program} script`, target: script, workspace: inside(script.lexical, context.trustedWorkspaceRoot || '') && inside(script.actual, context.trustedWorkspaceRoot || ''), caution: true };
  }
  return null;
}

async function analyzeRipgrepCommand(entry, context, fsApi) {
  if (!['rg', 'rg.exe'].includes(String(entry.name || '').toLowerCase())) return null;
  if (entry.invocation !== 'Unknown' || entry.pipelineInput !== false || entry.redirections) {
    return { complete: false, actions: [], reason: 'ripgrep invocation is not a standalone static read' };
  }
  const args = staticExternalArguments(entry.elements);
  return analyzeWindowsRipgrep(args, context, { fsApi });
}

async function analyzeWorkspaceScriptTask(entry, context, fsApi) {
  if (entry.invocation !== 'Unknown' || entry.pipelineInput !== false || entry.redirections) return null;
  const args = staticExternalArguments(entry.elements);
  return analyzeWindowsWorkspaceScriptTask(entry.name, args, context, { fsApi });
}

async function resolveTarget(raw, cwd, fsApi, context = {}) {
  if (typeof raw !== 'string' || !raw || /[*?\[\]`$]/.test(raw) || /^[~]/.test(raw)
      || typeof cwd !== 'string' || !win.isAbsolute(cwd)
      || /^(?:\\\\[?.]\\|\\\\)/.test(raw) || /^[a-z]:[^\\/]/i.test(raw)) return null;
  if (context.requireAbsolutePaths && !/^[a-z]:[\\/]/i.test(raw)) return null;
  const absolute = win.resolve(cwd, raw);
  if (!win.isAbsolute(absolute) || !/^[a-z]:\\/i.test(absolute)) return null;
  // NTFS alternate data streams and DOS device names do not identify an
  // ordinary file, even when the surrounding path looks like a workspace.
  // Trailing dots/spaces may alias a different Win32 path after normalization.
  const components = absolute.slice(3).split('\\');
  if (absolute.slice(2).includes(':') || components.some((part) => /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) return null;
  let existing = absolute; const suffix = [];
  for (;;) {
    try {
      const info = await fsApi.lstat(existing);
      const resolved = await fsApi.realpath(existing);
      return { lexical: absolute, actual: win.resolve(resolved, ...suffix.reverse()),
        exists: suffix.length === 0, directory: suffix.length === 0 && info.isDirectory(),
        file: suffix.length === 0 && info.isFile() };
    } catch (error) {
      if (error?.code !== 'ENOENT') return null;
      const parent = win.dirname(existing);
      if (parent === existing) return null;
      suffix.push(win.basename(existing)); existing = parent;
    }
  }
}

// Copy and move into an existing directory target its child named after the
// source. Inspect that child as well: it can already be a hard link or resolve
// to a protected path even when the destination directory itself is ordinary.
async function resolveCopyDestination(destination, source, context, fsApi) {
  const target = await resolveTarget(destination, context.cwd, fsApi, context);
  if (!target) return null;
  try {
    const info = await fsApi.lstat(target.actual);
    if (info.isDirectory()) {
      const name = win.basename(win.resolve(context.cwd, source));
      if (!name || name === '.' || name === '..') return null;
      return resolveTarget(win.join(target.lexical, name), context.cwd, fsApi, context);
    }
  } catch (error) { if (error?.code !== 'ENOENT') return null; }
  return target;
}

function isProtected(target, context, {
  allowProgramDataWorkspaceRead = false,
  allowShallowDirectoryListing = false,
  allowOrdinarySystemRead = false,
} = {}) {
  const protectedRoots = (context.protectedRoots || [])
    .map((root) => typeof root === 'string' ? root : root?.path)
    .filter((root) => typeof root === 'string' && root);
  const systemRoots = [...systemPathRootsForPlatform('win32'), ...(context.systemPathRoots || [])]
    .map((root) => typeof root === 'string' ? root : root?.path)
    .filter((root) => typeof root === 'string' && root);
  const workspaceRoot = typeof context.trustedWorkspaceRoot === 'string' ? context.trustedWorkspaceRoot : '';
  const programDataRoot = context.platform === 'win32' && typeof context.programDataRoot === 'string'
    ? context.programDataRoot : '';
  const stagingRoot = context.platform === 'win32' && typeof context.managedWriterStagingRoot === 'string'
    ? context.managedWriterStagingRoot : '';
  const boundProgramDataWorkspaceRead = allowProgramDataWorkspaceRead && programDataRoot && workspaceRoot
    && inside(target.lexical, programDataRoot) && inside(target.actual, programDataRoot)
    && inside(target.lexical, workspaceRoot) && inside(target.actual, workspaceRoot);
  const boundProgramDataStagingWorkspace = Boolean(
    programDataRoot
    && workspaceRoot
    && stagingRoot
    && isManagedWriterStagingWorkspacePath(stagingRoot, 'win32')
    && win.resolve(stagingRoot).toLowerCase() === win.resolve(workspaceRoot).toLowerCase()
    && inside(target.lexical, programDataRoot) && inside(target.actual, programDataRoot)
    && inside(target.lexical, stagingRoot) && inside(target.actual, stagingRoot),
  );
  return [target.lexical, target.actual].some((p) => {
    if (!allowShallowDirectoryListing && protectedRoots.some((root) => inside(p, root))) return true;
    if (systemRoots.some((root) => inside(p, root)
      && !((boundProgramDataWorkspaceRead || boundProgramDataStagingWorkspace) && win.resolve(root).toLowerCase() === win.resolve(programDataRoot).toLowerCase())
      && !allowShallowDirectoryListing && !allowOrdinarySystemRead)) return true;
    return !allowShallowDirectoryListing && (WINDOWS_PROFILE_SENSITIVE.test(win.normalize(p))
      || WINDOWS_SYSTEM_SENSITIVE.test(win.normalize(p))
      || p.split(/[\\/]+/).some((part) => SENSITIVE_COMPONENT.test(part)));
  });
}

// Return a bounded snapshot for a command rewrite. Never authorize the
// original wildcard command from this snapshot: its matches can change.
export async function resolveWindowsSelectStringGlob(filePath, context = {}, { expandGlob = expandWindowsPowerShellGlob, fsApi = { lstat, realpath, readdir }, executable } = {}) {
  if (typeof filePath !== 'string' || typeof context.cwd !== 'string' || !win.isAbsolute(context.cwd) ||
      (context.requireAbsolutePaths && !/^[a-z]:[\\/]/i.test(filePath)) ||
      /[`$]/.test(filePath) || /^[~]/.test(filePath) || /^(?:\\\\[?.]\\|\\\\)/.test(filePath) ||
      /^[a-z]:[^\\/]/i.test(filePath) ||
      filePath.split(/[\\/]+/).some((part, index, all) => part === '..' && all.slice(0, index).some(value => /[*?\[\]]/.test(value)))) return null;
  const absolute = win.resolve(context.cwd, filePath);
  const parts = absolute.slice(3).split('\\');
  const wildcardIndex = parts.findIndex(part => /[*?\[\]]/.test(part));
  if (!/^[a-z]:\\/i.test(absolute) || absolute.slice(2).includes(':') || wildcardIndex < 0 ||
      parts.some(part => /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) return null;
  const prefix = win.join(win.parse(absolute).root, ...parts.slice(0, wildcardIndex));
  const parent = await resolveTarget(prefix, context.cwd, fsApi, context);
  if (!parent?.directory || isProtected(parent, context, { allowOrdinarySystemRead: true })) return null;
  try { return await expandGlob(absolute, { executable }); } catch { return null; }
}

export async function analyzeWindowsFileChanges(entries, context = {}, { fsApi = { lstat, realpath, readdir } } = {}) {
  if (!Array.isArray(entries) || !entries.length) return { complete: false, actions: [], reason: 'file targets are unavailable' };
  const actions = [];
  for (const entry of entries) {
    if (!entry || !['read', 'write', 'delete'].includes(entry.kind)) {
      return { complete: false, actions, reason: 'file change operation is unknown' };
    }
    if (lacksAttestedAbsolutePath(entry.path, context)) return { complete: false, actions, reason: 'working directory is not attested' };
    const target = entry.copySource
      ? await resolveCopyDestination(entry.path, entry.copySource, context, fsApi)
      : await resolveTarget(entry.path, context.cwd, fsApi, context);
    if (!target) return { complete: false, actions, reason: 'file target cannot be resolved' };
    const kind = entry.kind;
    let directory = false; let regularFile = false; let linked = false;
    try {
      const info = await fsApi.lstat(target.actual);
      directory = info.isDirectory();
      regularFile = info.isFile() && !info.isSymbolicLink();
      linked = regularFile && info.nlink > 1;
    } catch (error) { if (error?.code !== 'ENOENT') return { complete: false, actions, reason: 'file change target cannot be inspected' }; }
    const action = { kind, target, directory, protected: isProtected(target, context, { allowProgramDataWorkspaceRead: kind === 'read', allowOrdinarySystemRead: kind === 'read' && regularFile }),
      workspace: inside(target.lexical, context.trustedWorkspaceRoot) && inside(target.actual, context.trustedWorkspaceRoot),
      workspaceRoot: Boolean(context.trustedWorkspaceRoot) && win.resolve(target.actual).toLowerCase() === win.resolve(context.trustedWorkspaceRoot).toLowerCase(),
      regularFile, linked,
      recursive: directory && (kind === 'delete' || entry.recursive === true) };
    if (action.recursive) action.recursiveVerified = (kind !== 'delete' || action.workspace)
      && await inspectRecursiveTarget(target, context, fsApi, {
        allowWorkspaceRoot: kind !== 'delete',
        requireWorkspace: kind === 'delete',
        checkHardLinks: kind !== 'delete',
        allowProgramDataWorkspaceRead: kind === 'read',
      });
    actions.push(action);
  }
  return { complete: true, actions };
}

async function inspectRecursiveTarget(target, context, fsApi, {
  allowWorkspaceRoot = false,
  requireWorkspace = true,
  checkHardLinks = true,
  allowProgramDataWorkspaceRead = false,
} = {}) {
  if ((requireWorkspace && !context.trustedWorkspaceRoot) ||
      (!allowWorkspaceRoot && context.trustedWorkspaceRoot && win.resolve(target.actual).toLowerCase() === win.resolve(context.trustedWorkspaceRoot).toLowerCase())) return false;
  const stack = [target.actual]; let count = 0;
  while (stack.length) {
    if (++count > 10000) return false;
    const current = stack.pop();
    let info;
    try { info = await fsApi.lstat(current); } catch (error) { return error?.code === 'ENOENT' && count === 1; }
    if (info.isSymbolicLink() || (checkHardLinks && info.isFile() && info.nlink > 1)
        || isProtected({ lexical: current, actual: current }, context, { allowProgramDataWorkspaceRead })) return false;
    if (info.isDirectory()) {
      let entries;
      try { entries = await fsApi.readdir(current); } catch { return false; }
      for (const name of entries) stack.push(win.join(current, name));
    }
  }
  return true;
}

const DELETE_COMMAND_NAMES = new Set(['remove-item', 'rm', 'ri', 'del', 'erase', 'rd', 'rmdir', 'rm.exe', 'rmdir.exe', 'del.exe']);
const NON_FILE_ARG_COMMANDS = new Set([
  'write-output', 'write-host', 'format-table', 'format-list', 'format-wide', 'format-custom',
  'format-hex', 'select-object', 'sort-object', 'measure-object', 'out-null', 'out-string',
]);
const CATASTROPHIC_ENV_VARS = new Set([
  'env:systemroot', 'env:windir', 'env:userprofile', 'env:programfiles', 'env:programfiles(x86)',
  'env:systemdrive', 'home', 'pshome',
]);

function normalizePsCommandToken(rawName) {
  const raw = String(rawName || '').trim();
  if (!raw) return { raw: '', base: '', withoutExe: '', resolved: '' };
  const base = raw.replace(/^.*[/\\]/, '').toLowerCase();
  const withoutExe = base.replace(/\.(?:exe|cmd|bat|ps1)$/i, '');
  const resolved = BUILTIN_ALIASES.get(base) || BUILTIN_ALIASES.get(withoutExe) || base;
  return { raw, base, withoutExe, resolved };
}

function isProtectedRootPath(candidatePath, context = {}) {
  const raw = String(candidatePath || '').trim();
  if (!raw) return false;
  const protectedRoots = (context.protectedRoots || [])
    .map((root) => typeof root === 'string' ? root : root?.path)
    .filter((root) => typeof root === 'string' && root);
  const resolved = win.isAbsolute(raw) ? raw : (context.cwd ? win.resolve(context.cwd, raw) : raw);
  if (protectedRoots.some((root) => inside(resolved, root) || inside(raw, root))) return true;
  if (/(?:^|[\\/])\.ragent(?:[\\/]|$)/i.test(raw)) return true;
  return WINDOWS_PROFILE_SENSITIVE.test(win.normalize(resolved)) || WINDOWS_SYSTEM_SENSITIVE.test(win.normalize(resolved));
}

function isSensitivePathValue(rawValue) {
  const s = String(rawValue || '').trim().replace(/^['"]|['"]$/g, '');
  if (!s) return false;
  if (/(?:^|[\s"'\\/])(?:\.env(?:\.[^/\s"']+)?|\.ssh(?:[\\/]|$)|\.gnupg(?:[\\/]|$)|\.aws(?:[\\/]|$)|\.kube(?:[\\/]|$)|\.ragent(?:[\\/]|$))/i.test(s)) {
    return true;
  }
  if (/^\/etc\/(?:shadow|sudoers|passwd|ssh)(?:\/|$)/i.test(s)) return true;
  return WINDOWS_PROFILE_SENSITIVE.test(win.normalize(s)) || WINDOWS_SYSTEM_SENSITIVE.test(win.normalize(s));
}

function isCatastrophicDeleteTargetValue(rawValue, variablePath, nestedVariables, context = {}) {
  if (variablePath && CATASTROPHIC_ENV_VARS.has(String(variablePath).toLowerCase())) {
    return true;
  }
  const s = String(rawValue || '').trim().replace(/^['"]|['"]$/g, '');
  if (Array.isArray(nestedVariables) && nestedVariables.some((v) => CATASTROPHIC_ENV_VARS.has(String(v).toLowerCase()))) {
    if (/^(?:\$env:(?:systemroot|windir|userprofile|programfiles(?:\(x86\))?|systemdrive)|\$home|\$\{(?:env:)?[^}]+\})(?:[\\/]\*?)?$/i.test(s)) {
      return true;
    }
  }
  if (!s) return false;
  // A relative command may reach the gate before the request's cwd is
  // attested. Removing repository metadata is unsafe in any directory.
  if (s.split(/[\\/]+/).some(part => /^\.git[. ]*$/i.test(part))) return true;
  if (/^[a-z]:[\\/]?$/i.test(s) || /^[a-z]:[\\/]\*$/i.test(s)) return true;
  if (/^\/$/.test(s) || /^\/\*$/.test(s) || /^\/[a-z][\\/]?$/i.test(s)) return true;
  if (/^(?:[a-z]:|\/[a-z])[\\/](?:windows|program files(?: \(x86\))?|users)(?:[\\/]\*?)?$/i.test(s)) return true;
  if (/^(?:\$env:(?:systemroot|windir|userprofile|programfiles(?:\(x86\))?|systemdrive)|%(?:systemroot|windir|userprofile|programfiles|systemdrive)%|\$home|~)(?:[\\/]\*?)?$/i.test(s)) {
    return true;
  }
  if (isProtectedRootPath(s, context)) return true;
  if (context.cwd && !/^\.{2}$/.test(s) && !/^-\w/.test(s)) {
    const cleaned = s.replace(/[\\/]+\*$/, '');
    const resolved = win.isAbsolute(cleaned) ? win.resolve(cleaned) : win.resolve(context.cwd, cleaned);
    const resolvedLower = resolved.toLowerCase();
    const systemRoots = [...systemPathRootsForPlatform('win32'), ...(context.systemPathRoots || [])]
      .map((root) => typeof root === 'string' ? root : root?.path)
      .filter((root) => typeof root === 'string' && root);
    if (systemRoots.some((root) => {
      const rootResolved = win.resolve(root).toLowerCase();
      return resolvedLower === rootResolved
        || (/^[a-z]:\\windows\\(?:system32|syswow64)$/i.test(rootResolved) && inside(resolved, root));
    })) {
      return true;
    }
    const parsed = win.parse(resolved);
    if (parsed.root && win.normalize(resolved).toLowerCase() === win.normalize(parsed.root).toLowerCase()) return true;
  }
  return false;
}

function evaluateNormalizedCommandRedlines(name, argEntries, redirectionLocations, context = {}) {
  let hard = null;
  let recommended = null;
  const setHard = (code, reason) => {
    if (!hard) hard = { hardRedline: true, recommendedRedline: true, code, reason };
  };
  const setRecommended = (code, reason) => {
    if (!recommended) recommended = { hardRedline: false, recommendedRedline: true, code, reason };
  };

  const { base, withoutExe, resolved } = normalizePsCommandToken(name);
  const literalArgs = [];
  for (const arg of argEntries) {
    if (arg.kind === 'literal' && typeof arg.value === 'string') {
      literalArgs.push(arg.value);
    } else if (arg.kind === 'literal_list' && Array.isArray(arg.values)) {
      for (const v of arg.values) {
        if (typeof v === 'string') literalArgs.push(v);
      }
    } else if (arg.kind === 'parameter') {
      if (typeof arg.value === 'string') literalArgs.push(arg.value);
    }
  }
  const lowerArgs = literalArgs.map((v) => v.toLowerCase());

  if (['format', 'format.com', 'format.exe', 'format-volume', 'clear-disk', 'diskpart', 'diskpart.exe',
    'dd', 'mkfs', 'wipefs', 'shred', 'fdisk', 'parted'].includes(base) || /^mkfs\./.test(withoutExe)) {
    setHard('windows_high_risk_target', `catastrophic disk or volume command: ${base}`);
  }
  if (base === 'cipher' || base === 'cipher.exe') {
    const hasWipe = argEntries.some((arg) => (
      (arg.kind === 'parameter' && String(arg.name || '').toLowerCase() === 'w')
      || (typeof arg.value === 'string' && /^[/-]w(?::|$)/i.test(arg.value.trim()))
    ));
    if (hasWipe) setHard('windows_high_risk_target', 'cipher /w free-space wipe requires owner approval');
  }
  if ((base === 'vssadmin' || base === 'vssadmin.exe') && lowerArgs.includes('delete')) {
    setHard('windows_high_risk_target', 'vssadmin delete requires owner approval');
  }
  if ((base === 'wbadmin' || base === 'wbadmin.exe') && lowerArgs.includes('delete')) {
    setHard('windows_high_risk_target', 'wbadmin delete requires owner approval');
  }
  if ((base === 'bcdedit' || base === 'bcdedit.exe') && (lowerArgs.includes('delete') || lowerArgs.includes('/delete') || lowerArgs.includes('import') || lowerArgs.includes('/import'))) {
    setHard('windows_high_risk_target', 'bcdedit destructive operation requires owner approval');
  }

  if (DELETE_COMMAND_NAMES.has(resolved) || DELETE_COMMAND_NAMES.has(base)) {
    for (const arg of argEntries) {
      if (arg.kind === 'parameter' && !arg.value && !arg.variablePath && !arg.nestedVariables?.length) continue;
      const values = arg.kind === 'literal_list' && Array.isArray(arg.values)
        ? arg.values
        : (typeof arg.value === 'string' ? [arg.value] : ['']);
      for (const val of values) {
        if (isCatastrophicDeleteTargetValue(val, arg.variablePath, arg.nestedVariables, context)) {
          if (isProtectedRootPath(val, context)) {
            setHard('protected_control_path', 'protected control-plane path requires owner approval');
          } else {
            setHard('windows_high_risk_target', 'catastrophic system or root deletion requires owner approval');
          }
        }
      }
    }
  }

  const packageManager = ['winget', 'choco', 'scoop'].includes(withoutExe);
  if (['uninstall-package', 'uninstall-module'].includes(resolved)
      || (packageManager && ['uninstall', 'remove'].includes(lowerArgs[0]))
      || (withoutExe === 'msiexec' && lowerArgs.some(arg => /^\/(?:x(?:$|\{)|uninstall$)/.test(arg)))) {
    setHard('windows_privileged_install', 'package removal requires owner approval');
  } else if (withoutExe === 'msiexec') {
    setRecommended('windows_privileged_install', 'installer execution requires owner approval');
  } else if (['install-package', 'install-module'].includes(resolved)
      || (packageManager && lowerArgs.some(arg => arg === 'install' || arg === 'uninstall'))) {
    setRecommended('windows_privileged_install', 'package installation requires owner approval');
  } else if (['gsudo', 'gsudo.exe', 'sudo', 'sudo.exe', 'runas', 'runas.exe'].includes(base)) {
    setRecommended('windows_privileged_install', 'elevated execution requires owner approval');
  } else if (resolved === 'start-process') {
    for (let i = 0; i < argEntries.length; i += 1) {
      const arg = argEntries[i];
      if (arg.kind === 'parameter' && String(arg.name || '').toLowerCase() === 'verb') {
        const nextVal = typeof arg.value === 'string' ? arg.value : argEntries[i + 1]?.value;
        if (typeof nextVal === 'string' && nextVal.trim().toLowerCase() === 'runas') {
          setRecommended('windows_privileged_install', 'elevated Start-Process requires owner approval');
        }
      }
    }
  }

  for (const targetLoc of redirectionLocations) {
    if (isProtectedRootPath(targetLoc, context)) {
      setHard('protected_control_path', 'protected control-plane path requires owner approval');
    } else if (isSensitivePathValue(targetLoc)) {
      setRecommended('windows_high_risk_target', 'sensitive path requires owner approval');
    }
  }

  if (!NON_FILE_ARG_COMMANDS.has(resolved)) {
    for (const val of literalArgs) {
      if (isProtectedRootPath(val, context)) {
        setHard('protected_control_path', 'protected control-plane path requires owner approval');
      } else if (isSensitivePathValue(val)) {
        setRecommended('windows_high_risk_target', 'sensitive path requires owner approval');
      }
    }
  }

  return hard || recommended;
}

export function evaluatePowerShellAstRedlines(ast, context = {}) {
  if (!ast || typeof ast !== 'object') return null;
  let hard = null;
  let recommended = null;
  const record = (r) => {
    if (!r) return;
    if (r.hardRedline && !hard) hard = r;
    else if (r.recommendedRedline && !recommended) recommended = r;
  };

  if (ast.unsafeRequirements === true) {
    record({ hardRedline: false, recommendedRedline: true, code: 'windows_privileged_install', reason: 'script requirements may load code or require elevation' });
  }

  const commands = Array.isArray(ast.commands) ? ast.commands : [];
  for (const entry of commands) {
    const elements = Array.isArray(entry.elements) ? entry.elements : [];
    const argEntries = elements.slice(1);
    const redirectLocations = Array.isArray(entry.redirectFacts)
      ? entry.redirectFacts
        .filter((r) => r.type === 'FileRedirectionAst' && typeof r.location === 'string' && r.location)
        .map((r) => r.location)
      : [];
    record(evaluateNormalizedCommandRedlines(entry.name, argEntries, redirectLocations, context));
  }

  const expressions = Array.isArray(ast.expressions) ? ast.expressions : [];
  for (const expr of expressions) {
    const redirectLocations = Array.isArray(expr.redirectFacts)
      ? expr.redirectFacts
        .filter((r) => r.type === 'FileRedirectionAst' && typeof r.location === 'string' && r.location)
        .map((r) => r.location)
      : [];
    for (const loc of redirectLocations) {
      if (isProtectedRootPath(loc, context)) {
        record({ hardRedline: true, recommendedRedline: true, code: 'protected_control_path', reason: 'protected control-plane path requires owner approval' });
      } else if (isSensitivePathValue(loc)) {
        record({ hardRedline: false, recommendedRedline: true, code: 'windows_high_risk_target', reason: 'sensitive path requires owner approval' });
      }
    }
    if (expr.staticFileCall?.path) {
      const target = expr.staticFileCall.path;
      if (isProtectedRootPath(target, context)) {
        record({ hardRedline: true, recommendedRedline: true, code: 'protected_control_path', reason: 'protected control-plane path requires owner approval' });
      } else if (expr.staticFileCall.kind === 'delete' && isCatastrophicDeleteTargetValue(target, null, null, context)) {
        record({ hardRedline: true, recommendedRedline: true, code: 'windows_high_risk_target', reason: 'catastrophic system or root deletion requires owner approval' });
      } else if (isSensitivePathValue(target)) {
        record({ hardRedline: false, recommendedRedline: true, code: 'windows_high_risk_target', reason: 'sensitive path requires owner approval' });
      }
    }
  }

  return hard || recommended;
}

function tokenizePowerShellLexicalStatements(commandText) {
  const text = String(commandText || '');
  const statements = [];
  let tokens = [];
  let redirects = [];
  let expectRedirect = false;
  let i = 0;
  const pushStmt = () => {
    if (tokens.length || redirects.length) {
      statements.push({ tokens, redirects });
    }
    tokens = [];
    redirects = [];
    expectRedirect = false;
  };
  const pushWord = (value, quoted = false) => {
    if (!value && !quoted) return;
    if (expectRedirect) {
      redirects.push(value);
      expectRedirect = false;
      return;
    }
    tokens.push({ value, quoted });
  };
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] || '';
    if (ch === ' ' || ch === '\t') {
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n' || ch === ';') {
      pushStmt();
      i += 1;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      pushStmt();
      i += 2;
      continue;
    }
    if (ch === '|' || ch === '&') {
      pushStmt();
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === ',') {
      i += 1;
      continue;
    }
    if (ch === '<' && next === '#') {
      const close = text.indexOf('#>', i + 2);
      i = close >= 0 ? close + 2 : text.length;
      continue;
    }
    if (ch === '#') {
      const eol = text.indexOf('\n', i);
      i = eol >= 0 ? eol + 1 : text.length;
      pushStmt();
      continue;
    }
    if (ch === '@' && (next === "'" || next === '"') && (text[i + 2] === '\n' || (text[i + 2] === '\r' && text[i + 3] === '\n'))) {
      const quote = next;
      let cursor = text[i + 2] === '\r' ? i + 4 : i + 3;
      let buf = '';
      while (cursor < text.length) {
        const lineEnd = text.indexOf('\n', cursor);
        const line = (lineEnd >= 0 ? text.slice(cursor, lineEnd) : text.slice(cursor)).replace(/\r$/, '');
        if (line === `${quote}@`) {
          cursor = lineEnd >= 0 ? lineEnd + 1 : text.length;
          break;
        }
        buf += `${line}\n`;
        if (lineEnd < 0) {
          cursor = text.length;
          break;
        }
        cursor = lineEnd + 1;
      }
      pushWord(buf, true);
      i = cursor;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let cursor = i + 1;
      let buf = '';
      while (cursor < text.length) {
        const c = text[cursor];
        if (quote === "'" && c === "'" && text[cursor + 1] === "'") {
          buf += "'";
          cursor += 2;
          continue;
        }
        if (quote === '"' && c === '`' && cursor + 1 < text.length) {
          buf += text[cursor + 1];
          cursor += 2;
          continue;
        }
        if (c === quote) {
          cursor += 1;
          break;
        }
        buf += c;
        cursor += 1;
      }
      pushWord(buf, true);
      i = cursor;
      continue;
    }
    if (/^(?:\*|\d+)?>>?/.test(text.slice(i))) {
      const match = /^(?:\*|\d+)?>>?(?:&\d+)?/.exec(text.slice(i));
      const op = match[0];
      i += op.length;
      if (!/&\d+$/.test(op)) expectRedirect = true;
      continue;
    }
    let buf = '';
    while (i < text.length) {
      const c = text[i];
      if (c === '`' && i + 1 < text.length) {
        buf += text[i + 1];
        i += 2;
        continue;
      }
      if (/[\s;|&><\r\n,]/.test(c) || ((c === '(' || c === ')') && !buf.startsWith('$'))) break;
      buf += c;
      i += 1;
    }
    pushWord(buf, false);
  }
  pushStmt();
  return statements;
}

export function scanWindowsPowerShellLexicalRedlines(commandText, context = {}) {
  if (typeof commandText !== 'string' || !commandText.trim()) return null;
  const statements = tokenizePowerShellLexicalStatements(commandText);
  let hard = null;
  let recommended = null;
  for (const stmt of statements) {
    if (!stmt.tokens.length) {
      for (const loc of stmt.redirects) {
        if (isProtectedRootPath(loc, context)) {
          if (!hard) hard = { hardRedline: true, recommendedRedline: true, code: 'protected_control_path', reason: 'protected control-plane path requires owner approval' };
        } else if (isSensitivePathValue(loc)) {
          if (!recommended) recommended = { hardRedline: false, recommendedRedline: true, code: 'windows_high_risk_target', reason: 'sensitive path requires owner approval' };
        }
      }
      continue;
    }
    const cmdTok = stmt.tokens[0];
    if (cmdTok.quoted) continue;
    const argEntries = stmt.tokens.slice(1).map((tok) => {
      if (!tok.quoted && /^-[a-zA-Z_][\w-]*(?::.*)?$/.test(tok.value)) {
        const colon = tok.value.indexOf(':');
        if (colon > 0) {
          return { kind: 'parameter', name: tok.value.slice(1, colon), value: tok.value.slice(colon + 1) };
        }
        return { kind: 'parameter', name: tok.value.slice(1) };
      }
      const varMatch = !tok.quoted && tok.value.match(/^\$(?:\{([^}]+)\}|([a-zA-Z_][\w:()]*))$/);
      if (varMatch) {
        return { kind: 'dynamic', value: tok.value, variablePath: varMatch[1] || varMatch[2] };
      }
      return { kind: 'literal', value: tok.value };
    });
    const res = evaluateNormalizedCommandRedlines(cmdTok.value, argEntries, stmt.redirects, context);
    if (res?.hardRedline && !hard) hard = res;
    else if (res?.recommendedRedline && !recommended) recommended = res;
  }
  return hard || recommended;
}

const SET_LOCATION_PARAMS = new Set(['path', 'literalpath', 'stackname', 'erroraction', 'ea']);
const SET_LOCATION_SWITCHES = new Set(['passthru']);
const SET_LOCATION_ERROR_ACTIONS = new Set(['stop', 'continue', 'silentlycontinue', 'ignore', 'inquire', 'suspend', 'break']);

function psContextKey(ctx = {}) {
  return `${typeof ctx.cwd === 'string' ? win.resolve(ctx.cwd).toLowerCase() : ''}|${Boolean(ctx.requireAbsolutePaths)}`;
}

function dedupePsContexts(contexts = []) {
  const seen = new Map();
  for (const ctx of contexts) {
    if (!ctx) continue;
    const key = psContextKey(ctx);
    if (!seen.has(key)) seen.set(key, ctx);
  }
  return [...seen.values()];
}

function parseSetLocationCommand(elements) {
  const args = parseArguments(elements, SET_LOCATION_PARAMS, SET_LOCATION_SWITCHES);
  if (!args || args.named.has('stackname') || args.named.has('passthru')) return null;
  if (args.named.has('erroraction') && args.named.has('ea')) return null;
  const rawErrorAction = args.named.has('erroraction')
    ? args.named.get('erroraction')
    : args.named.get('ea');
  const errorAction = typeof rawErrorAction === 'string' ? rawErrorAction.trim().toLowerCase() : '';
  if (rawErrorAction !== undefined && !SET_LOCATION_ERROR_ACTIONS.has(errorAction)) return null;
  if (args.named.has('path') && args.named.has('literalpath')) return null;
  const namedPath = args.named.has('literalpath')
    ? args.named.get('literalpath')
    : (args.named.has('path') ? args.named.get('path') : undefined);
  if (namedPath !== undefined && args.positional.length > 0) return null;
  if (namedPath === undefined && args.positional.length !== 1) return null;
  const rawTarget = namedPath !== undefined ? namedPath : args.positional[0];
  if (typeof rawTarget !== 'string' || !rawTarget || rawTarget === '-' || rawTarget === '+') return null;
  if (/^[a-z0-9_.-]{2,}:/i.test(rawTarget) || /^[a-z]:$/i.test(rawTarget)) return null;
  return { rawTarget, failStop: errorAction === 'stop' };
}

async function resolveSafeSetLocationTarget(rawTarget, ctx, fsApi) {
  if (lacksAttestedAbsolutePath(rawTarget, ctx)) {
    return { ok: false, reason: 'working directory is not attested' };
  }
  const target = await resolveTarget(rawTarget, ctx.cwd, fsApi, ctx);
  if (!target || !target.exists || !target.directory) {
    return { ok: false, reason: 'Set-Location target cannot be resolved as a local directory' };
  }
  try {
    const lexInfo = await fsApi.lstat(target.lexical);
    if (lexInfo.isSymbolicLink?.() || !lexInfo.isDirectory?.()) {
      return { ok: false, reason: 'Set-Location target is a reparse point or non-directory' };
    }
  } catch {
    return { ok: false, reason: 'Set-Location target cannot be inspected' };
  }
  if (isProtectedRootPath(target.lexical, ctx) || isProtectedRootPath(target.actual, ctx)) {
    return {
      ok: false,
      reason: 'protected control-plane path requires owner approval',
      redline: { hardRedline: true, recommendedRedline: true, code: 'protected_control_path', reason: 'protected control-plane path requires owner approval' },
    };
  }
  if (isProtected(target, ctx, { allowProgramDataWorkspaceRead: true })) {
    return {
      ok: false,
      reason: 'sensitive path requires owner approval',
      redline: { hardRedline: true, recommendedRedline: true, code: 'windows_high_risk_target', reason: 'sensitive path requires owner approval' },
    };
  }
  const boundRoot = typeof ctx.trustedWorkspaceRoot === 'string' ? ctx.trustedWorkspaceRoot.trim() : '';
  if (!boundRoot) {
    return { ok: false, reason: 'Set-Location requires a trusted workspace root' };
  }
  const inWorkspace = inside(target.lexical, boundRoot) && inside(target.actual, boundRoot);
  if (!inWorkspace) {
    return { ok: false, reason: 'Set-Location target is outside the trusted workspace' };
  }
  const action = {
    kind: 'read',
    program: 'set-location',
    target,
    protected: false,
    workspace: true,
    workspaceRoot: win.resolve(target.actual).toLowerCase() === win.resolve(boundRoot).toLowerCase(),
    directory: true,
    recursive: false,
  };
  return {
    ok: true,
    target,
    action,
    nextContext: { ...ctx, cwd: target.actual, requireAbsolutePaths: false },
  };
}

/** Converts native AST into bounded effects. It never executes the command. */
export async function analyzeWindowsPowerShell(command, context = {}, { parse = parseWindowsPowerShellAst, expandGlob = expandWindowsPowerShellGlob, fsApi = { lstat, realpath, readdir }, executable } = {}) {
  let ast;
  try { ast = await parse(command, { executable }); } catch (error) {
    const reason = 'PowerShell parser unavailable';
    return { complete: false, actions: [], reason, error: error.message,
      redline: { hardRedline: true, code: 'windows_analysis_incomplete', reason } };
  }
  if (ast.unsafeRequirements === true) {
    return {
      complete: false,
      actions: [],
      reason: 'script requirements may load code or require elevation',
      ast,
      redline: evaluatePowerShellAstRedlines(ast, context),
    };
  }
  // PowerShell 7 added command-chain operators which the inbox Windows
  // PowerShell 5.1 parser tokenizes but reports as syntax errors. Split only
  // top-level literal `&&` operators reported by that native tokenizer, then
  // parse and independently classify every segment with the same AST policy.
  // `||`, nested operators, malformed segments, and any unsafe segment remain
  // review requests. This keeps compatibility without evaluating command text.
  if ((ast.errors.length || !(ast.dynamicNodes || []).length)
      && Array.isArray(ast.chainOperators) && ast.chainOperators.length
      && ast.chainOperators.every((item) => item.operator === 'AndAnd') && ast.chainOperators.length <= 16) {
    const segments = [];
    let offset = 0;
    for (const item of ast.chainOperators) {
      segments.push(command.slice(offset, item.start).trim());
      offset = item.end;
    }
    segments.push(command.slice(offset).trim());
    if (segments.every(Boolean)) {
      const results = [];
      let chainContexts = Array.isArray(context._activeContexts) && context._activeContexts.length
        ? dedupePsContexts(context._activeContexts)
        : [context];
      for (const segment of segments) {
        if (chainContexts.length === 1) {
          const segRes = await analyzeWindowsPowerShell(segment, chainContexts[0], { parse, expandGlob, fsApi, executable });
          results.push(segRes);
          if (!segRes.complete || !segRes.actions?.length) break;
          chainContexts = dedupePsContexts(
            segRes.terminalSetLocationContexts?.length
              ? segRes.terminalSetLocationContexts
              : (segRes.activeContexts?.length ? segRes.activeContexts : chainContexts),
          );
          if (chainContexts.length > 4) {
            results.push({ complete: false, actions: [], reason: 'directory branching exceeded safe limit', ast: segRes.ast });
            break;
          }
          continue;
        }
        const segRuns = [];
        const nextContexts = [];
        for (const ctx of chainContexts) {
          const segRes = await analyzeWindowsPowerShell(segment, ctx, { parse, expandGlob, fsApi, executable });
          segRuns.push(segRes);
          if (!segRes.complete || !segRes.actions?.length) break;
          nextContexts.push(...(
            segRes.terminalSetLocationContexts?.length
              ? segRes.terminalSetLocationContexts
              : (segRes.activeContexts?.length ? segRes.activeContexts : [ctx])
          ));
        }
        const failedRun = segRuns.find((r) => !r.complete || !r.actions?.length);
        if (failedRun) {
          results.push(failedRun);
          break;
        }
        const mergedSegAst = segRuns.every((r) => r.ast && (!Array.isArray(r.ast.errors) || !r.ast.errors.length))
          ? segRuns[0].ast
          : null;
        results.push({
          complete: true,
          actions: segRuns.flatMap((r) => r.actions),
          ast: mergedSegAst || segRuns[0].ast,
          redline: segRuns.find((r) => r.redline?.hardRedline)?.redline || segRuns.find((r) => r.redline?.recommendedRedline)?.redline || null,
          activeContexts: dedupePsContexts(nextContexts),
          terminalSetLocationContexts: segRuns.every((r) => r.terminalSetLocationContexts?.length)
            ? dedupePsContexts(segRuns.flatMap((r) => r.terminalSetLocationContexts))
            : null,
        });
        chainContexts = dedupePsContexts(nextContexts);
        if (chainContexts.length > 4) {
          results.push({ complete: false, actions: [], reason: 'directory branching exceeded safe limit', ast: mergedSegAst || segRuns[0].ast });
          break;
        }
      }
      const chainComplete = results.length === segments.length && results.every((result) => result.complete && result.actions.length);
      const chainAstParsed = results.length === segments.length
        && results.every((result) => result.ast && (!Array.isArray(result.ast.errors) || !result.ast.errors.length));
      const mergedRedline = results.find((result) => result.redline?.hardRedline)?.redline
        || results.find((result) => result.redline?.recommendedRedline)?.redline
        || null;
      const mergedAst = chainAstParsed ? {
        parserVersion: ast.parserVersion,
        psVersion: ast.psVersion,
        errors: [],
        dynamicNodes: results.flatMap((result) => result.ast?.dynamicNodes || []),
        commands: results.flatMap((result) => result.ast?.commands || []),
        expressions: results.flatMap((result) => result.ast?.expressions || []),
      } : ast;
      if (chainComplete) {
        return { complete: true, actions: results.flatMap((result) => result.actions),
          parserVersion: ast.parserVersion, psVersion: ast.psVersion, chainOperator: 'AndAnd',
          ast: mergedAst, redline: mergedRedline,
          activeContexts: chainContexts,
          terminalSetLocationContexts: results[results.length - 1]?.terminalSetLocationContexts || null };
      }
      if (chainAstParsed || results.some((result) => result.ast)) {
        const effectiveAst = chainAstParsed ? mergedAst : (results.find((result) => result.ast && !result.complete)?.ast || ast);
        return {
          complete: false,
          actions: results.flatMap((result) => result.actions || []),
          reason: results.find((result) => !result.complete)?.reason || 'dynamic or unsupported PowerShell syntax',
          parserVersion: ast.parserVersion,
          psVersion: ast.psVersion,
          chainOperator: 'AndAnd',
          ast: effectiveAst,
          redline: mergedRedline,
        };
      }
    }
  }
  const astRedline = (!Array.isArray(ast.errors) || !ast.errors.length) ? evaluatePowerShellAstRedlines(ast, context) : null;
  const inner = await analyzeWindowsPowerShellWithAst(ast, context, { expandGlob, fsApi, executable });
  return {
    ...inner,
    ast,
    redline: inner.redline !== undefined ? inner.redline : astRedline,
  };
}

async function analyzeWindowsPowerShellWithAst(ast, context = {}, { expandGlob = expandWindowsPowerShellGlob, fsApi = { lstat, realpath, readdir }, executable } = {}) {
  if (!ast.errors.length && ast.safeWebProbe && ['GET', 'HEAD'].includes(ast.safeWebProbe.method)) {
    let url;
    try { url = new URL(ast.safeWebProbe.url); } catch { url = null; }
    if (url && ['http:', 'https:'].includes(url.protocol) && url.hostname && !url.username && !url.password) {
      return { complete: true, actions: [{ kind: 'read', program: 'PowerShell web probe', target: null, caution: true, reason: 'verified read-only web probe' }], parserVersion: ast.parserVersion, psVersion: ast.psVersion };
    }
  }
  const expressions = Array.isArray(ast.expressions) ? ast.expressions : [];
  // Analyze every command and expression in every conditional branch. Their
  // normal target and operation checks still apply regardless of which branch
  // runs. The parser resolves eligible leading literal path assignments;
  // other variables, assignments, script blocks and loops remain unsupported.
  if (ast.errors.length || ast.dynamicNodes.some(node => node !== 'IfStatementAst') || (!ast.commands.length && !expressions.length)) {
    return { complete: false, actions: [],
      reason: ast.errors.length ? 'PowerShell syntax error' : 'dynamic or unsupported PowerShell syntax',
      allowOrdinaryFallback: !ast.errors.length && ast.safeInventoryDisplay === true };
  }
  const actions = [];
  // Only a single, static operation can use the ordinary-command policy
  // when it isn't modeled or needs cwd binding. Leading path assignments
  // are substituted in the native AST. An unmodeled command (Set-Variable,
  // for example) could have invalidated a binding used by a later command.
  const ordinaryFallback = (reason, effects = actions) => ({
    complete: false, actions: effects, reason,
    allowOrdinaryFallback: ast.assignmentCount === 0 && !ast.dynamicNodes.length &&
      ast.commands.length === 1 && !expressions.length &&
      ast.commands[0].pipelineInput === false && ast.commands[0].redirections === 0 &&
      !ast.commands[0].elements.some(element => element.kind === 'literal_list'),
  });
  const appendRedirectsForContext = async (entry, program, activeCtx) => {
    if (!entry.redirections) return null;
    if (!Array.isArray(entry.redirectFacts) || entry.redirectFacts.length !== entry.redirections || entry.redirectFacts.length > 8) {
      return { complete: false, actions, reason: 'redirection details unavailable' };
    }
    for (const redirect of entry.redirectFacts) {
      // PowerShell's merging redirection (for example 2>&1) only combines
      // output streams. It does not open a file; the command and any file
      // redirections are still independently classified below.
      if (redirect.type === 'MergingRedirectionAst') continue;
      if (redirect.type === 'FileRedirectionAst' && redirect.locationType === 'StaticNull') continue;
      if (redirect.type !== 'FileRedirectionAst' || !['StringConstantExpressionAst', 'ConstantExpressionAst'].includes(redirect.locationType)) {
        return { complete: false, actions, reason: 'dynamic or unsupported redirection' };
      }
      if (lacksAttestedAbsolutePath(redirect.location, activeCtx)) {
        return { complete: false, actions, reason: 'working directory is not attested',
          allowOrdinaryFallback: ast.assignmentCount === 0 && !ast.dynamicNodes.length &&
            ast.commands.length + expressions.length === 1 && entry.redirections === 1 &&
            (program === 'write-output' || program === 'literal') };
      }
      const target = await resolveTarget(redirect.location, activeCtx.cwd, fsApi, activeCtx);
      if (!target) return { complete: false, actions, reason: 'redirection target cannot be resolved' };
      actions.push({ kind: 'write', program, target, protected: isProtected(target, activeCtx),
        workspace: inside(target.lexical, activeCtx.trustedWorkspaceRoot) && inside(target.actual, activeCtx.trustedWorkspaceRoot), recursive: false });
    }
    return null;
  };
  let activeContexts = [context];
  const observedContexts = new Map([[psContextKey(context), context]]);
  let endedWithSetLocation = false;
  let terminalSetLocationContexts = null;
  const commands = [];
  for (const entry of ast.commands) {
    const lists = entry.elements.map((element, index) => element.kind === 'literal_list' ? index : -1).filter(index => index >= 0);
    if (!lists.length) { commands.push(entry); continue; }
    const index = lists[0];
    const program = BUILTIN_ALIASES.get(String(entry.name || '').toLowerCase()) || String(entry.name || '').toLowerCase();
    const previous = entry.elements[index - 1];
    // Literal property names describe formatting/selection only. Keep dynamic
    // calculated properties and arbitrary list-bearing commands out of this path.
    if (lists.length === 1 && ['select-object', 'sort-object', 'format-table', 'format-list', 'format-wide', 'format-custom'].includes(program) &&
        (index === 1 || (index === 2 && previous?.kind === 'parameter' &&
          String(previous.name || '').toLowerCase() === 'property' && !previous.argumentType)) &&
        Array.isArray(entry.elements[index].values) && entry.elements[index].values.length > 0 &&
        entry.elements[index].values.length <= 128 &&
        entry.elements[index].values.every(value => typeof value === 'string' && /^[\w*?]+$/.test(value))) {
      const elements = entry.elements.slice();
      elements.splice(index, 1, ...entry.elements[index].values.map(value => ({ kind: 'literal', value })));
      commands.push({ ...entry, elements });
      continue;
    }
    const prefixSwitches = entry.elements.slice(1, index).every(element => element.kind === 'parameter' &&
      ['force', 'raw', 'recurse', 'confirm'].includes(String(element.name || '').toLowerCase()));
    const pathPosition = prefixSwitches || (previous?.kind === 'parameter' && !previous.argumentType &&
      ['path', 'literalpath'].includes(String(previous.name || '').toLowerCase()));
    const values = entry.elements[index].values;
    const literalSearchPaths = program === 'select-string' && previous?.kind === 'parameter' &&
      String(previous.name || '').toLowerCase() === 'literalpath' && !previous.argumentType;
    if (lists.length !== 1 || (!literalSearchPaths && !['get-content', 'get-item', 'get-filehash', 'test-path', 'resolve-path', 'remove-item'].includes(program)) ||
        entry.pipelineInput !== false || !pathPosition || !Array.isArray(values) || !values.length || values.length > 128 ||
        values.some(value => typeof value !== 'string' || !value)) {
      return { complete: false, actions, reason: 'unsupported or ambiguous literal list' };
    }
    for (const value of values) {
      const elements = entry.elements.slice();
      elements[index] = { kind: 'literal', value };
      commands.push({ ...entry, elements });
    }
  }
  for (const entry of commands) {
    const rawProgram = String(entry.name || '').toLowerCase();
    const program = BUILTIN_ALIASES.get(rawProgram) || rawProgram;
    if (!program || entry.invocation !== 'Unknown' || entry.elements.some((x) => x.kind === 'dynamic')) {
      return { complete: false, actions, reason: 'dynamic command, invocation, or redirection' };
    }
    for (const activeCtx of activeContexts) {
      const redirectFailure = await appendRedirectsForContext(entry, program, activeCtx);
      if (redirectFailure) return redirectFailure;
    }
    if (program === 'set-location') {
      if (entry.pipelineInput !== false) {
        return { complete: false, actions, reason: 'Set-Location pipeline input is unsupported' };
      }
      const parsedSetLocation = parseSetLocationCommand(entry.elements);
      if (!parsedSetLocation) {
        return { complete: false, actions, reason: 'Set-Location arguments or target are dynamic or unsupported' };
      }
      const postContexts = [];
      for (const activeCtx of activeContexts) {
        const resolved = await resolveSafeSetLocationTarget(parsedSetLocation.rawTarget, activeCtx, fsApi);
        if (!resolved.ok) {
          return {
            complete: false,
            actions,
            reason: resolved.reason,
            ...(resolved.redline ? { redline: resolved.redline } : {}),
          };
        }
        actions.push(resolved.action);
        postContexts.push(resolved.nextContext);
        observedContexts.set(psContextKey(resolved.nextContext), resolved.nextContext);
      }
      const uniquePost = dedupePsContexts(postContexts);
      if (!uniquePost.length || uniquePost.length > 4) {
        return { complete: false, actions, reason: 'Set-Location target resolution is ambiguous' };
      }
      activeContexts = parsedSetLocation.failStop
        ? uniquePost
        : dedupePsContexts([...activeContexts, ...uniquePost]);
      if (activeContexts.length > 4) {
        return { complete: false, actions, reason: 'Set-Location directory branching exceeded safe limit' };
      }
      endedWithSetLocation = true;
      terminalSetLocationContexts = uniquePost;
      continue;
    }
    endedWithSetLocation = false;
    terminalSetLocationContexts = null;
    const versionArgs = staticExternalArguments(entry.elements);
    const version = entry.pipelineInput === false && versionArgs && analyzeWindowsVersion(entry.name, versionArgs);
    if (version) { actions.push(version); continue; }
    const pureNode = entry.pipelineInput === false && analyzeWindowsPureNode(program, versionArgs);
    if (pureNode) { actions.push(pureNode); continue; }
    const purePython = entry.pipelineInput === false && analyzeWindowsPurePython(program, versionArgs);
    if (purePython) { actions.push(purePython); continue; }
    if (program === 'invoke-webrequest') {
      const args = parseArguments(entry.elements, new Set(['uri', 'method', 'usebasicparsing', 'timeoutsec', 'maximumredirection', 'erroraction', 'outfile', 'passthru']), new Set(['usebasicparsing', 'passthru']));
      if (entry.pipelineInput !== false || !args || !args.named.has('usebasicparsing') || args.positional.length > 1 ||
          (args.named.has('uri') && args.positional.length) || (!args.named.has('uri') && args.positional.length !== 1) ||
          !['get', 'head'].includes(String(args.named.get('method') || 'get').toLowerCase()) ||
          (args.named.has('erroraction') && !['stop', 'continue', 'silentlycontinue'].includes(args.named.get('erroraction').toLowerCase())) ||
          (args.named.has('timeoutsec') && (!/^\d{1,3}$/.test(args.named.get('timeoutsec')) || Number(args.named.get('timeoutsec')) < 1 || Number(args.named.get('timeoutsec')) > 120)) ||
          (args.named.has('maximumredirection') && (!/^\d{1,2}$/.test(args.named.get('maximumredirection')) || Number(args.named.get('maximumredirection')) > 20))) {
        return { complete: false, actions, reason: 'web request options need review' };
      }
      let url;
      try { url = new URL(args.named.get('uri') || args.positional[0]); } catch { url = null; }
      if (!url || !['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
        return { complete: false, actions, reason: 'web request target needs review' };
      }
      if (args.named.has('outfile')) {
        const output = args.named.get('outfile');
        if (!output) return { complete: false, actions, reason: 'web output target is unavailable' };
        for (const activeCtx of activeContexts) {
          const checked = await analyzeWindowsFileChanges([{ path: output, kind: 'write' }], activeCtx, { fsApi });
          if (!checked.complete) return { ...checked, actions: [...actions, ...(checked.actions || [])] };
          actions.push(...checked.actions);
        }
      }
      actions.push({ kind: 'read', program: 'PowerShell web request', target: null, caution: true, reason: 'verified web request' }); continue;
    }
    if (entry.pipelineInput === false && isWindowsPingProbe(program, versionArgs)) {
      actions.push({ kind: 'read', program: 'ping', target: null, caution: true }); continue;
    }
    if (entry.pipelineInput === false && isWingetListQuery(program, versionArgs)) {
      actions.push({ kind: 'read', program: 'winget list', target: null }); continue;
    }
    if (['rg', 'rg.exe'].includes(rawProgram)) {
      let handledRg = false;
      for (const activeCtx of activeContexts) {
        const ripgrep = await analyzeRipgrepCommand(entry, activeCtx, fsApi);
        if (!ripgrep) break;
        handledRg = true;
        if (!ripgrep.complete) return ordinaryFallback(ripgrep.reason, [...actions, ...ripgrep.actions]);
        actions.push(...ripgrep.actions);
      }
      if (handledRg) continue;
    }
    {
      let handledTask = false;
      for (const activeCtx of activeContexts) {
        const workspaceTask = await analyzeWorkspaceScriptTask(entry, activeCtx, fsApi);
        if (!workspaceTask) break;
        handledTask = true;
        if (activeCtx.requireAbsolutePaths) return ordinaryFallback('working directory is not attested');
        actions.push(workspaceTask);
      }
      if (handledTask) continue;
    }
    if (program === 'git' || program === 'git.exe') {
      if (entry.pipelineInput !== false || entry.elements[0]?.kind !== 'literal'
          || entry.elements.slice(1).some(element => element.kind !== 'literal'
            && (element.kind !== 'parameter' || element.argumentType || element.value != null))) {
        return { complete: false, actions, reason: 'Git arguments are dynamic or come from pipeline input' };
      }
      for (const activeCtx of activeContexts) {
        let args = staticExternalArguments(entry.elements); let gitContext = activeCtx; let directoryActions = [];
        if (args?.[0] === '-C' && args.length >= 3) {
          const checked = await analyzeWindowsFileChanges([{ path: args[1], kind: 'read' }], activeCtx, { fsApi });
          const target = checked.actions?.[0];
          if (!checked.complete || checked.actions.length !== 1 || !target?.directory || target.protected || !target.target?.actual)
            return { complete: false, actions: [...actions, ...(checked.actions || [])], reason: 'Git working directory needs review' };
          gitContext = { ...activeCtx, cwd: target.target.actual };
          directoryActions = checked.actions; args = args.slice(2);
        }
        const readonly = args && analyzeWindowsReadOnlyGit([entry.name, ...args]);
        const local = !readonly && args && analyzeWindowsLocalGit([entry.name, ...args]);
        if (local && activeCtx.requireAbsolutePaths) return ordinaryFallback('working directory is not attested');
        const git = readonly || local;
        if (!git) return ordinaryFallback('Git command is not on the read-only allowlist');
        if (git.pathspecs) {
          const files = await analyzeWindowsFileChanges(git.pathspecs.map(value => ({ path: value, kind: 'read', recursive: true })), gitContext, { fsApi });
          if (!files.complete) return { ...files, actions: [...actions, ...git.actions, ...files.actions] };
          git.actions.push(...files.actions);
        }
        actions.push(...directoryActions, ...git.actions);
      }
      continue;
    }
    if (program === 'select-string') {
      const args = parseWindowsSelectStringArgs(entry.elements);
      if (!args) {
        return { complete: false, actions, reason: 'unsupported Select-String arguments' };
      }
      const { filePath } = args;
      if ((!filePath && entry.pipelineInput !== true) || (filePath && entry.pipelineInput === true)) {
        return { complete: false, actions, reason: 'unsupported Select-String arguments' };
      }
      if (filePath) {
        if (!args.named.has('literalpath') && /[*?\[\]]/.test(filePath)) {
          return { complete: false, actions, reason: 'wildcard search requires bound targets' };
        }
        for (const activeCtx of activeContexts) {
          const files = await analyzeWindowsFileChanges([{ path: filePath, kind: 'read' }], activeCtx, { fsApi });
          if (!files.complete) return { ...files, actions: [...actions, ...files.actions] };
          actions.push(...files.actions.map(action => ({ ...action, program })));
        }
        continue;
      }
      actions.push({ kind: 'read', program, target: null }); continue;
    }
    if (program === 'where-object') {
      // Accept the native parser's narrowly validated script predicate or the
      // comparison form. Other script blocks and dynamic values remain gated.
      const [, property, operator, value] = entry.elements;
      const comparisons = /^(?:i|c)?(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin)$/i;
      if (entry.pipelineInput === true && entry.elements.length === 2 && property?.kind === 'safe_where_predicate') {
        actions.push({ kind: 'read', program, target: null }); continue;
      }
      if (entry.pipelineInput !== true || entry.elements.length !== 4 || property?.kind !== 'literal' ||
          !/^[\w]+$/.test(property.value) || operator?.kind !== 'parameter' || operator.argumentType ||
          !comparisons.test(operator.name || '') || value?.kind !== 'literal') {
        return { complete: false, actions, reason: 'unsupported Where-Object predicate' };
      }
      actions.push({ kind: 'read', program, target: null }); continue;
    }
    if (program === 'start-sleep') {
      const args = parseArguments(entry.elements, new Set(['seconds', 'milliseconds']));
      if (entry.pipelineInput !== false || !args || args.named.size + args.positional.length !== 1 ||
          !/^(?:\d+)(?:\.\d+)?$/.test(String(args.positional[0] ?? [...args.named.values()][0] ?? ''))) {
        return { complete: false, actions, reason: 'unsupported sleep duration' };
      }
      actions.push({ kind: 'read', program, target: null }); continue;
    }
    if (FILTERS.has(program)) {
      const allowedFilterParams = program === 'get-date' ? new Set([...SAFE_FILTER_PARAMS, 'format', 'uformat']) : SAFE_FILTER_PARAMS;
      const filterArgs = parseArguments(entry.elements, allowedFilterParams, SAFE_FILTER_SWITCHES);
      if (!filterArgs) return { complete: false, actions, reason: 'unsupported filter arguments' };
      // Named lookups can execute module initialization, including with
      // -ListImported, so only unnamed inventories are automatically safe.
      if (program === 'get-command' && (entry.pipelineInput !== false || filterArgs.positional.length ||
          [...filterArgs.named.keys()].some(key => !['listimported', 'commandtype', 'erroraction'].includes(key)) ||
          (filterArgs.named.has('commandtype') &&
            !GET_COMMAND_TYPES.has(String(filterArgs.named.get('commandtype')).toLowerCase())))) {
        return { complete: false, actions, reason: 'command lookup may execute module initialization' };
      }
      actions.push({ kind: 'read', program, target: null }); continue;
    }
    const kind = FILE_COMMANDS.get(program);
    if (!kind) {
      const reason = `unrecognized PowerShell command: ${program}`;
      const { resolved } = normalizePsCommandToken(program);
      if (FILE_COMMANDS.has(resolved) || resolved === 'get-command' || resolved === 'select-string') {
        return { complete: false, actions, reason };
      }
      return ordinaryFallback(reason);
    }
    // The built-in mkdir function binds pipeline input and can accept multiple
    // paths. Only a single explicit literal target is statically bound here.
    if (program === 'mkdir' && (ast.commands.length !== 1 || expressions.length || entry.redirections)) return { complete: false, actions, reason: 'mkdir pipeline or redirection needs review' };
    // Rename-Item can bind paths from the pipeline. Restrict this adapter to a
    // single explicit source and destination, so input cannot add targets.
    if (program === 'rename-item' && (ast.commands.length !== 1 || expressions.length || entry.redirections)) return { complete: false, actions, reason: 'rename pipeline or redirection needs review' };
    const args = parseArguments(entry.elements, program === 'mkdir' ? MKDIR_PARAMS : program === 'out-file' ? OUT_FILE_PARAMS : program === 'get-childitem' ? CHILD_ITEM_PARAMS : program === 'test-path' ? TEST_PATH_PARAMS : program === 'rename-item' ? RENAME_PARAMS : program === 'get-content' ? CONTENT_READ_PARAMS : ['set-content', 'add-content'].includes(program) ? CONTENT_WRITE_PARAMS : FILE_PARAMS,
      program === 'mkdir' ? MKDIR_SWITCHES : program === 'out-file' ? OUT_FILE_SWITCHES : program === 'get-childitem' ? CHILD_ITEM_SWITCHES : program === 'rename-item' ? RENAME_SWITCHES : program === 'get-content' ? CONTENT_READ_SWITCHES : ['set-content', 'add-content'].includes(program) ? CONTENT_WRITE_SWITCHES : SWITCHES);
    if (!args) return { complete: false, actions, reason: 'unsupported or ambiguous file arguments' };
    if (program === 'test-path' && args.named.has('pathtype') && !['any', 'container', 'leaf'].includes(args.named.get('pathtype').toLowerCase())) {
      return { complete: false, actions, reason: 'unsupported path type' };
    }
    if (['totalcount', 'tail', 'readcount'].some(key => args.named.has(key) && !/^\d{1,10}$/.test(args.named.get(key)))) {
      return { complete: false, actions, reason: 'content read limit is not a literal nonnegative integer' };
    }
    const namedPath = args.named.get('literalpath') || args.named.get('filepath') || args.named.get('path');
    // With no explicit path, Get-ChildItem binds incoming pipeline values as
    // paths rather than necessarily listing the current directory.
    if (program === 'get-childitem' && !namedPath && !args.positional.length && entry.pipelineInput !== false) {
      return { complete: false, actions, reason: 'listing path may come from pipeline input' };
    }
    let source = namedPath || args.positional[0] || (program === 'get-childitem' ? '.' : '');
    const destinationKey = kind === 'rename' ? 'newname' : 'destination';
    const destination = args.named.get(destinationKey) || ((kind === 'copy' || kind === 'move' || kind === 'rename') ? args.positional[namedPath ? 0 : 1] : '');
    const maxPositionals = kind === 'copy' || kind === 'move' || kind === 'rename' ? (namedPath ? (args.named.has(destinationKey) ? 0 : 1) : (args.named.has(destinationKey) ? 1 : 2))
      : ['set-content', 'add-content'].includes(program) ? (namedPath ? 1 : 2) : (namedPath ? 0 : 1);
    if (args.positional.length > maxPositionals || ['path', 'literalpath', 'filepath'].filter((key) => args.named.has(key)).length > 1) return { complete: false, actions, reason: 'ambiguous file targets' };
    // Listing can be evaluated against the full literal root: filters only
    // reduce what Get-ChildItem emits, and recursive listings still inspect the
    // whole tree below. Do not reuse this for writes, copies or deletions.
    if (program !== 'get-childitem' && (args.named.has('filter') || args.named.has('include') || args.named.has('exclude'))) return { complete: false, actions, reason: 'filtered targets require expansion' };
    if (program === 'get-childitem' && args.named.has('depth') && !/^\d{1,3}$/.test(args.named.get('depth'))) return { complete: false, actions, reason: 'invalid listing depth' };
    if (program === 'new-item') {
      const type = String(args.named.get('itemtype') || 'file').toLowerCase();
      if (!['file', 'directory'].includes(type)) return { complete: false, actions, reason: 'unsupported item type' };
      if (args.named.has('name')) {
        const name = args.named.get('name');
        if (!name || win.basename(name) !== name) return { complete: false, actions, reason: 'dynamic item name' };
        source = win.join(source || '.', name);
      }
    }
    if (kind === 'rename' && (!destination || destination === '.' || destination === '..' || /[\\/]/.test(destination) || win.basename(destination) !== destination)) return { complete: false, actions, reason: 'rename destination is not a literal file name' };
    for (const activeCtx of activeContexts) {
      if (lacksAttestedAbsolutePath(source, activeCtx) || (destination && kind !== 'rename' && lacksAttestedAbsolutePath(destination, activeCtx))) {
      const reason = 'working directory is not attested';
      if (!source || args.named.has('recurse') || args.named.has('depth') ||
          [source, destination].some(value => value && (/[*?\[\]]/.test(value) ||
            value.split(/[\\/]+/).some(part => SENSITIVE_COMPONENT.test(part))))) {
        return { complete: false, actions, reason };
      }
      return ordinaryFallback(reason);
    }
    // A standalone trailing * means the immediate children of a literal
    // directory. Inspect every child (including hidden ones) and their full
    // subtrees; never approximate arbitrary PowerShell wildcard patterns.
    if (program === 'remove-item' && !args.named.has('literalpath') && /(?:^|[\\/])\*$/.test(source)) {
      if ([...args.named.keys()].some(key => !['path', 'recurse', 'force'].includes(key))) return { complete: false, actions, reason: 'wildcard delete has unsupported options' };
      const parentText = source === '*' ? '.' : source.slice(0, -1).replace(/[\\/]+$/, '') || source.slice(0, -1);
        const parent = await resolveTarget(parentText, activeCtx.cwd, fsApi, activeCtx);
        if (!parent || !activeCtx.trustedWorkspaceRoot || !inside(parent.lexical, activeCtx.trustedWorkspaceRoot) ||
            !inside(parent.actual, activeCtx.trustedWorkspaceRoot) || isProtected(parent, activeCtx) ||
            win.resolve(parent.actual).toLowerCase() === win.resolve(activeCtx.trustedWorkspaceRoot).toLowerCase()) {
        return { complete: false, actions, reason: 'wildcard delete parent is not a safe workspace directory' };
      }
      let children;
      try {
        const info = await fsApi.lstat(parent.actual);
        if (!info.isDirectory() || info.isSymbolicLink()) return { complete: false, actions, reason: 'wildcard delete parent is not a directory' };
        children = await fsApi.readdir(parent.actual);
      } catch { return { complete: false, actions, reason: 'wildcard delete directory cannot be inspected' }; }
      if (!children.length || children.length > 1024 || children.some(name => typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/]/.test(name))) {
        return { complete: false, actions, reason: 'wildcard delete targets are empty or exceed the limit' };
      }
      const expanded = await analyzeWindowsFileChanges(children.map(name => ({ path: win.join(parent.lexical, name), kind: 'delete' })), activeCtx, { fsApi });
      if (!expanded.complete) return { complete: false, actions, reason: expanded.reason };
      // The shell would expand * again after this analysis. A newly created
      // child could otherwise be deleted without having been inspected.
      // Preserve the expansion for audit, but do not authorize execution until
      // a future executor can bind the inspected targets to deletion.
      actions.push(...expanded.actions.map(action => ({ ...action, program, requiresPinnedExecution: true })));
      continue;
    }
    const sourceTarget = await resolveTarget(source, activeCtx.cwd, fsApi, activeCtx);
    if (!sourceTarget) return { complete: false, actions, reason: 'file target cannot be resolved' };
    const recursive = args.named.has('recurse') || (program === 'get-childitem' && args.named.has('depth'));
    const allowShallowDirectoryListing = kind === 'read' && !recursive &&
      (program === 'test-path' || (program === 'get-childitem' && sourceTarget.directory === true));
    const add = (action, target) => actions.push({ kind: action, program, target,
      // Test-Path reports existence, and a shallow Get-ChildItem reports
      // directory-entry metadata. Neither reads the file contents.
      protected: isProtected(target, activeCtx, { allowProgramDataWorkspaceRead: action === 'read', allowShallowDirectoryListing, allowOrdinarySystemRead: action === 'read' && target.file }),
      directory: sourceTarget.directory === true,
      workspace: inside(target.lexical, activeCtx.trustedWorkspaceRoot) && inside(target.actual, activeCtx.trustedWorkspaceRoot),
      workspaceRoot: Boolean(activeCtx.trustedWorkspaceRoot) && win.resolve(target.actual).toLowerCase() === win.resolve(activeCtx.trustedWorkspaceRoot).toLowerCase(),
      recursive });
    if (kind === 'copy' || kind === 'move' || kind === 'rename') {
      const destTarget = kind === 'rename'
        ? await resolveTarget(win.join(win.dirname(sourceTarget.lexical), destination), activeCtx.cwd, fsApi, activeCtx)
        : await resolveCopyDestination(destination, source, activeCtx, fsApi);
      if (!destTarget) return { complete: false, actions, reason: 'destination cannot be resolved' };
      add(kind === 'copy' ? 'read' : 'delete', sourceTarget); add('write', destTarget);
    } else add(kind, sourceTarget);
    if ((args.named.has('recurse') || (program === 'get-childitem' && args.named.has('depth'))) && (kind === 'read' || kind === 'copy')) {
      // Read and copy may traverse protected descendants even when their root
      // itself is ordinary. Copy also needs to inspect an existing destination.
      const recursiveActions = kind === 'copy' ? actions.slice(-2) : actions.slice(-1);
      for (const action of recursiveActions) action.recursiveVerified = await inspectRecursiveTarget(action.target, activeCtx, fsApi,
        { allowWorkspaceRoot: true, requireWorkspace: false, allowProgramDataWorkspaceRead: action.kind === 'read' });
    }
    if (kind === 'delete' || kind === 'move' || kind === 'rename') {
      const action = actions[actions.length - (kind === 'move' || kind === 'rename' ? 2 : 1)];
      try {
        const info = await fsApi.lstat(sourceTarget.actual);
        action.regularFile = info.isFile() && !info.isSymbolicLink();
        // Moving a directory moves its whole tree even without -Recurse;
        // deleting a directory can likewise affect descendants.
        if (info.isDirectory()) action.recursive = true;
      } catch (error) {
        if (error?.code !== 'ENOENT') return { complete: false, actions, reason: 'delete target cannot be inspected' };
      }
    }
    if (kind === 'delete' || kind === 'move' || kind === 'rename') {
      const action = actions[actions.length - (kind === 'move' || kind === 'rename' ? 2 : 1)];
      if (action.recursive && !action.regularFile) {
        action.recursiveVerified = action.workspace && await inspectRecursiveTarget(action.target, activeCtx, fsApi, { checkHardLinks: false });
      }
    }
    }
  }
  const allExpressionContexts = [...observedContexts.values()];
  for (const expression of expressions) {
    if (expression.expressionType === 'ParenExpressionAst' || (expression.expressionType === 'UnaryExpressionAst' && expression.safeLogicalNegation === true)) {
      for (const exprCtx of allExpressionContexts) {
        const failure = await appendRedirectsForContext(expression, 'parenthesized', exprCtx);
        if (failure) return failure;
      }
      continue;
    }
    if (expression.expressionType === 'InvokeMemberExpressionAst' && expression.staticFileCall) {
      const call = expression.staticFileCall;
      if (!['read', 'write', 'delete'].includes(call.kind) || typeof call.path !== 'string' || !call.path) {
        return { complete: false, actions, reason: 'static file call is invalid' };
      }
      if (!/^[a-z]:[\\/]/i.test(call.path)) {
        return { complete: false, actions, reason: 'static file call requires an absolute path' };
      }
      const analyzed = await analyzeWindowsFileChanges([{ path: call.path, kind: call.kind }], context, { fsApi });
      if (!analyzed.complete) return { ...analyzed, actions: [...actions, ...analyzed.actions] };
      actions.push(...analyzed.actions);
      for (const exprCtx of allExpressionContexts) {
        const failure = await appendRedirectsForContext(expression, 'static-file', exprCtx);
        if (failure) return failure;
      }
      continue;
    }
    if (!['StringConstantExpressionAst', 'ConstantExpressionAst'].includes(expression.expressionType) && !(expression.expressionType === 'ExpandableStringExpressionAst' && expression.safeContextExpansion === true)) return { complete: false, actions, reason: 'dynamic or unsupported expression' };
    for (const exprCtx of allExpressionContexts) {
      const failure = await appendRedirectsForContext(expression, 'literal', exprCtx);
      if (failure) return failure;
    }
    actions.push({ kind: 'read', program: 'literal', target: null });
  }
  for (const action of actions) {
    if (!action.target) continue;
    try {
      const info = await fsApi.lstat(action.target.actual);
      action.linked = info.isFile() && info.nlink > 1;
    } catch (error) {
      if (error?.code !== 'ENOENT') return { complete: false, actions, reason: 'file target cannot be inspected' };
    }
  }
  return {
    complete: true,
    actions,
    parserVersion: ast.parserVersion,
    psVersion: ast.psVersion,
    activeContexts,
    terminalSetLocationContexts: endedWithSetLocation ? terminalSetLocationContexts : null,
  };
}

export function decideWindowsPowerShellActions(result, { safeOnly = false, conservative = false, allowNetworkCaution = false } = {}) {
  // `conservative` remains as a compatibility alias for existing callers.
  const requireWorkspaceOnly = safeOnly || conservative;
  const hard = (reason, action) => decideApprovalFacts([approvalFact({ tier: 'danger', reason, ...(action ? { action } : {}) })], { safeOnly: requireWorkspaceOnly });
  if (!result.complete || !result.actions.length) return hard(result.reason || 'PowerShell analysis incomplete');
  const facts = [];
  for (const action of result.actions) {
    if (action.requiresPinnedExecution) return hard('wildcard delete targets are not bound to execution', action);
    if (action.protected) return hard('protected or sensitive path', action);
    // Checking a directory tree is only a snapshot. Its descendants may be
    // replaced or added before an independently executed recursive removal.
    if (action.kind === 'delete' && action.recursive) return hard('recursive deletion is not bound to inspected contents', action);
    if (action.linked && action.kind !== 'delete') return hard('file has multiple hard links', action);
    if ((action.kind === 'read' || action.kind === 'write') && action.recursive && !action.recursiveVerified) return hard('recursive file operation needs verification', action);
    if (action.kind === 'delete' && ((!action.workspace && !action.regularFile) || action.workspaceRoot || (action.recursive && !action.regularFile && !action.recursiveVerified) || action.target?.actual === action.target?.lexical && win.parse(action.target.actual).root === action.target.actual)) {
      return hard('delete target or recursive delete needs verification', action);
    }
    if (requireWorkspaceOnly && action.target && !action.workspace) facts.push(approvalFact({ tier: 'caution', reason: 'outside safe workspace', action }));
    if (action.caution) {
      const networkOnlyCaution = allowNetworkCaution && !action.target && ['curl web request', 'ping'].includes(action.program);
      if (!networkOnlyCaution) {
        facts.push(approvalFact({ tier: 'caution', reason: action.reason || 'verified workspace developer task', action }));
      }
    }
  }
  if (!facts.length) facts.push(approvalFact({ tier: 'safe', reason: 'verified ordinary PowerShell operations' }));
  const verdict = decideApprovalFacts(facts, { riskMode: requireWorkspaceOnly ? 'safe' : 'recommended' });
  if (verdict.decision === 'review' && verdict.action?.caution && verdict.reason !== 'outside safe workspace')
    return { ...verdict, reason: 'safe mode requires owner review for a workspace developer task' };
  return verdict;
}
