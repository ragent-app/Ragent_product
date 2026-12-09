import { redactSensitiveText } from './tool-call-schema.mjs';

function text(value) { return typeof value === 'string' ? value.trim() : ''; }

function clip(value, max = 160) {
  const safe = redactSensitiveText(text(value)).replace(/\s+/g, ' ');
  return safe.length <= max ? safe : `${safe.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function basename(value) {
  return text(value).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || text(value);
}

function tokenizePowerShell(command) {
  const tokens = [];
  let current = '';
  let quote = '';
  let escaped = false;
  for (const char of String(command || '')) {
    if (escaped) { current += char; escaped = false; continue; }
    if (char === '`' && !quote) { escaped = true; continue; }
    if (quote) {
      if (char === quote) quote = '';
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (/\s/.test(char)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return { tokens, dynamic: Boolean(quote) || /[{}$()]/.test(command || '') };
}

function tokenizeCmd(command) {
  const tokens = [];
  let current = '';
  let quote = false;
  let escaped = false;
  for (const char of String(command || '')) {
    if (escaped) { current += char; escaped = false; continue; }
    if (char === '^') { escaped = true; continue; }
    if (char === '"') { quote = !quote; continue; }
    if (!quote && /\s/.test(char)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return { tokens, dynamic: Boolean(quote) || /[%!]/.test(command || '') };
}

function normalizeExecutable(value) {
  return text(value).replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/i, '');
}

function argsAfter(tokens, index) {
  return tokens.slice(index + 1).filter((arg) => arg && !arg.startsWith('-') && !arg.startsWith('/'));
}

function action(semanticKind, subject, detail, rawCommand, confidence = 'high', groupable = true) {
  return {
    semanticKind,
    subject: clip(subject, 80),
    detail: clip(detail, 320),
    groupable,
    confidence,
    rawCommand: clip(rawCommand, 320),
  };
}

export function inferShellKind({ executionPlatform = process.platform, shellKind = '', shellPath = '', command = '' } = {}) {
  const explicit = text(shellKind).toLowerCase();
  if (explicit) return explicit;
  const path = text(shellPath).toLowerCase();
  const first = text(command).toLowerCase();
  if (path.includes('powershell') || path.endsWith('pwsh')) return 'powershell';
  if (path.endsWith('cmd.exe') || first.startsWith('cmd ') || first.startsWith('cmd.exe ')) return 'cmd';
  if (executionPlatform === 'win32') {
    const commandName = first.split(/\s+/, 1)[0].replace(/\.exe$/, '');
    if (['dir', 'type', 'findstr', 'ver', 'where', 'cd', 'chdir'].includes(commandName)) return 'cmd';
    return 'powershell';
  }
  if (executionPlatform === 'darwin') return 'zsh';
  return 'bash';
}

function stripPowerShellPreamble(command) {
  const parts = [];
  let current = '';
  let quote = '';
  let escaped = false;
  for (const char of String(command || '')) {
    if (escaped) { current += char; escaped = false; continue; }
    if (char === '`' && !quote) { current += char; escaped = true; continue; }
    if (quote) {
      if (char === quote) quote = '';
      current += char;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    if (char === ';' || char === '\n') {
      const stmt = current.trim();
      if (stmt) parts.push(stmt);
      current = '';
      continue;
    }
    current += char;
  }
  const tail = current.trim();
  if (tail) parts.push(tail);
  const preambleRe = /^(?:\[console\]::outputencoding\s*=|\$[a-z0-9_:]+(?:\.[a-z0-9_]+)?\s*=|chcp\b|set-strictmode\b|set-location\b|cd\s+|push-location\b|export\s+[a-z_][a-z0-9_]*=)/i;
  const remaining = [];
  let skipping = true;
  for (const part of parts) {
    if (skipping && preambleRe.test(part)) continue;
    skipping = false;
    remaining.push(part);
  }
  return remaining.join('; ');
}

function unwrapPowerShellWrapper(command, depth = 0) {
  if (depth >= 3) return text(command);
  const raw = text(command);
  if (!raw) return '';
  const { tokens } = tokenizePowerShell(raw);
  if (tokens.length >= 2 && ['powershell', 'pwsh'].includes(normalizeExecutable(tokens[0]))) {
    const commandFlag = tokens.findIndex((token) => ['-command', '-c'].includes(token.toLowerCase()));
    if (commandFlag >= 0 && tokens[commandFlag + 1]) {
      return unwrapPowerShellWrapper(tokens.slice(commandFlag + 1).join(' '), depth + 1);
    }
  }
  return raw;
}

function unwrapPowerShellGrouping(command) {
  const trimmed = text(command);
  const match = trimmed.match(/^\(([\s\S]+)\)(?:\.[A-Za-z_][A-Za-z0-9_]*)?$/);
  return match ? text(match[1]) : trimmed;
}

function extractFirstPipelineStage(command) {
  const input = text(command);
  let quote = '';
  let escaped = false;
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) { escaped = false; continue; }
    if (ch === '`' && !quote) { escaped = true; continue; }
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '{') { depth += 1; continue; }
    if (ch === ')' || ch === '}') { depth = Math.max(0, depth - 1); continue; }
    if (ch === '|' && depth === 0) {
      return {
        first: text(input.slice(0, i)),
        rest: text(input.slice(i + 1)),
      };
    }
  }
  return { first: input, rest: '' };
}

function gitSubcommandAfterOptions(tokens = []) {
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!tok) continue;
    if (tok === '-c' || tok === '-C' || tok === '--git-dir' || tok === '--work-tree') {
      i += 1;
      continue;
    }
    if (tok.startsWith('-')) continue;
    return tok.toLowerCase();
  }
  return '';
}

export function parsePowerShellCommand(command, { cwd = '' } = {}) {
  const raw = text(command);
  if (!raw) return null;
  const unwrapped = unwrapPowerShellWrapper(raw);
  const effective = unwrapPowerShellGrouping(stripPowerShellPreamble(unwrapped) || unwrapped);
  const { first: firstStage, rest: pipelineRest } = extractFirstPipelineStage(effective);
  const { tokens, dynamic } = tokenizePowerShell(effective);
  if (tokens.length === 0) return action('execute', 'PowerShell command', raw, raw, 'low', false);
  const executable = normalizeExecutable(tokens[0]);
  const args = argsAfter(tokens, 0);
  if (['rg', 'ripgrep', 'grep'].includes(executable) && !/(?:\|\||&&|;)/.test(effective)) {
    const query = args[0] || '';
    const searchPath = args[1] || text(cwd);
    return action('search', [query, searchPath].filter(Boolean).join(' in '), [query, searchPath].filter(Boolean).join(' · '), raw);
  }
  if (executable === 'git' && !/(?:\||&&|;)/.test(effective)) {
    const subcommand = gitSubcommandAfterOptions(tokens);
    if (['status', 'diff', 'log', 'branch'].includes(subcommand)) {
      const subjects = { status: 'workspace status', diff: 'workspace changes', log: 'commit history', branch: 'branches' };
      return action('inspect', subjects[subcommand], raw, raw, 'medium');
    }
  }
  if (executable === 'node' && args[0] && !/(?:\||&&|;|<|>)/.test(effective)) {
    const scriptName = basename(args[0]);
    if (scriptName && !dynamic) {
      return action('execute', `node ${scriptName}`, raw, raw, 'medium', false);
    }
  }
  if (pipelineRest && firstStage && !/[;&<>]/.test(firstStage)) {
    const firstParsed = tokenizePowerShell(firstStage);
    const firstExec = normalizeExecutable(firstParsed.tokens[0]);
    const firstArgs = argsAfter(firstParsed.tokens, 0);
    const restExec = normalizeExecutable(tokenizePowerShell(pipelineRest).tokens[0] || '');
    const stagePath = firstArgs.find((arg) => !arg.startsWith('-')) || text(cwd) || '.';
    if (['get-childitem', 'gci', 'dir', 'ls'].includes(firstExec) && ['measure-object', 'measure', 'select-object', 'select'].includes(restExec)) {
      return action('list', stagePath, stagePath, raw, 'medium');
    }
    if (['get-content', 'gc', 'cat'].includes(firstExec) && ['select-string', 'sls', 'select-object', 'select', 'measure-object', 'measure'].includes(restExec)) {
      return action('read', basename(stagePath), stagePath, raw, 'medium');
    }
  }
  if (dynamic || /(?:\||&&|;|<|>)/.test(effective)) {
    if (['node', 'python', 'python3', 'pytest', 'npm', 'pnpm', 'gradle', 'gradlew', 'go', 'cargo', 'ragent'].includes(executable) && args[0]) {
      return action('execute', `${executable} ${basename(args[0])}`, raw, raw, 'low', false);
    }
    return action('execute', 'PowerShell command', raw, raw, 'low', false);
  }
  const path = args.find((arg) => !arg.startsWith('-')) || text(cwd) || '.';
  if (['get-content', 'gc', 'cat', 'get-item', 'gi', 'get-filehash'].includes(executable)) {
    return action('read', basename(path), path, raw);
  }
  if (['get-childitem', 'gci', 'dir', 'ls'].includes(executable)) {
    return action('list', path, path, raw);
  }
  if (['select-string', 'sls'].includes(executable)) {
    const query = args.find((arg) => !arg.startsWith('-')) || '';
    return action('search', query, [query, path].filter(Boolean).join(' · '), raw);
  }
  if (['get-location', 'pwd', 'test-path', 'get-command', 'get-service', 'get-process'].includes(executable)) {
    return action('inspect', executable === 'pwd' ? 'current location' : executable, raw, raw, 'medium');
  }
  if (['set-content', 'add-content', 'new-item'].includes(executable)) return action('edit', basename(path), path, raw);
  if (['copy-item'].includes(executable)) return action('execute', 'copy item', raw, raw, 'medium', false);
  if (['move-item'].includes(executable)) return action('execute', 'move item', raw, raw, 'medium', false);
  if (['remove-item'].includes(executable)) return action('execute', 'remove item', raw, raw, 'low', false);
  return action('execute', effective, raw, raw, 'low', false);
}

export function parseCmdCommand(command, { cwd = '' } = {}) {
  const raw = text(command);
  if (!raw) return null;
  const { tokens, dynamic } = tokenizeCmd(raw);
  if (dynamic || /(?:\||&&|&|<|>)/.test(raw)) return action('execute', 'CMD command', raw, raw, 'low', false);
  let index = 0;
  if (['cmd', 'cmd.exe'].includes(normalizeExecutable(tokens[0]))) {
    const commandFlag = tokens.findIndex((token) => ['/c', '/k'].includes(token.toLowerCase()));
    if (commandFlag >= 0 && tokens[commandFlag + 1]) return parseCmdCommand(tokens[commandFlag + 1], { cwd });
    index = 1;
  }
  const executable = normalizeExecutable(tokens[index]);
  const args = argsAfter(tokens, index);
  const path = args.find((arg) => !arg.startsWith('/')) || text(cwd) || '.';
  if (['type', 'more'].includes(executable)) return action('read', basename(path), path, raw);
  if (executable === 'dir') return action('list', path, path, raw);
  if (executable === 'findstr') {
    const query = args[0] || '';
    return action('search', query, [query, path].filter(Boolean).join(' · '), raw);
  }
  if (['cd', 'chdir', 'where', 'ver', 'set', 'echo'].includes(executable)) return action('inspect', executable, raw, raw, 'medium');
  return action('execute', raw, raw, raw, 'low', false);
}

export function parsePlatformShellCommand(command, options = {}) {
  const shellKind = inferShellKind({ ...options, command });
  if (shellKind === 'cmd') return parseCmdCommand(command, options);
  if (shellKind === 'powershell' || shellKind === 'pwsh' || shellKind === 'powershell-5.1') return parsePowerShellCommand(command, options);
  return null;
}
