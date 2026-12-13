import { redactSensitiveText } from './tool-call-schema.mjs';

const GENERIC_ACTIVITY_PLACEHOLDER_RE = /^(?:tool|using tool|running tool|executing tool|execute|command|running command|pending|in progress|working)$/i;
const RAW_PATH_TITLE_RE = /^(?:File\s+(?:\/?[A-Za-z]:[\\/]|\/|\.{1,2}[\\/])|(?:\/?[A-Za-z]:[\\/]|\\\\|\/(?:usr|etc|var|home|opt|tmp|Users|ProgramData|Program Files)\b))/i;
const RAW_COMMAND_TITLE_RE = /(?:^\$env:|2>\$null|&&|\|\||;\s*\$|\$\(|(?:^|\s)--[a-z0-9-]+(?:=|\s))/i;
const RAW_CLI_INVOCATION_RE = /^(?:(?:Get|Set|New|Remove|Select|Where|ForEach|Invoke|Test|Start|Stop)-[A-Z][a-z]+|(?:node|pwsh|powershell|cmd(?:\.exe)?|bash|sh|python3?|pip|npm|npx|git|rg|curl|ragent)\s+(?:["'\/\-.$]|api\b|exec\b|run\b|test\b|status\b|diff\b|log\b)|Run\s+(?:PowerShell|pwsh|Bash|Shell|cmd(?:\.exe)?|command)\b)/i;

function compareNormalizedText(value) {
  return value.toLocaleLowerCase().replace(/[\s_.-]+/g, ' ').trim();
}

function parseInputObject(input) {
  let value = input;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function isUsableDescription(description, toolName = '') {
  const normalized = compareNormalizedText(description);
  if (!normalized) return false;
  if (toolName && normalized === compareNormalizedText(toolName)) return false;
  return !GENERIC_ACTIVITY_PLACEHOLDER_RE.test(normalized);
}

export function needsActivityDescriptionLocalization(description, uiLanguage = '') {
  const text = typeof description === 'string' ? description.trim() : '';
  const lang = typeof uiLanguage === 'string' ? uiLanguage.trim().toLowerCase() : '';
  if (!text || !lang) return false;
  const hasLatinWords = /[A-Za-z]{2,}/.test(text);
  if (!hasLatinWords) return false;
  if (lang.startsWith('zh')) return !/[\u4e00-\u9fff]/.test(text);
  if (lang.startsWith('ja')) return !/[\u3040-\u30ff\u4e00-\u9fff]/.test(text);
  if (lang.startsWith('ko')) return !/[\uac00-\ud7af]/.test(text);
  return false;
}

// Provider text is display data, never an execution or authorization signal.
export function safeActivityDescription(value) {
  if (typeof value !== 'string') return '';
  const clean = redactSensitiveText(value.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, ''))
    .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(clean);
  return chars.length > 120 ? `${chars.slice(0, 119).join('').trimEnd()}…` : clean;
}

export function claudeShellDescription(name, input) {
  if (name !== 'Bash' && name !== 'PowerShell') return {};
  const value = parseInputObject(input);
  const description = safeActivityDescription(value?.description);
  return description ? { activityDescription: description, activityDescriptionSource: 'tool_input_description' } : {};
}

export function claudeToolDescription(name, input) {
  const shell = claudeShellDescription(name, input);
  if (shell.activityDescription) return shell;
  const value = parseInputObject(input);
  if (!value) return {};
  let candidate = '';
  if (name === 'Agent' || name === 'Task') {
    candidate = value.description;
  } else if (name === 'AskUserQuestion') {
    const first = Array.isArray(value.questions) ? value.questions[0] : null;
    candidate = first?.header || first?.question || value.question || '';
  } else if (name === 'call_mcp_tool' || String(name || '').startsWith('mcp__')) {
    candidate = value.toolSummary ?? value.tool_summary ?? value.summary ?? '';
  }
  const description = safeActivityDescription(candidate);
  return isUsableDescription(description, name)
    ? { activityDescription: description, activityDescriptionSource: 'tool_input_description' }
    : {};
}

export function acpInputDescription(input, toolName = '') {
  const value = parseInputObject(input);
  if (!value) return {};
  const normalizedTool = String(toolName || '').trim();
  const isShellOrAgent = ['run_command', 'bash', 'Bash', 'PowerShell', 'powershell', 'Agent', 'Task'].includes(normalizedTool);
  const candidate = value.toolSummary
    ?? value.tool_summary
    ?? value.summary
    ?? (isShellOrAgent ? value.description : '');
  const description = safeActivityDescription(candidate);
  return isUsableDescription(description, normalizedTool)
    ? { activityDescription: description, activityDescriptionSource: 'tool_input_description' }
    : {};
}

export function acpTitleDescription(title, toolName = '') {
  const description = safeActivityDescription(title);
  if (!isUsableDescription(description, toolName)) return {};
  if (RAW_PATH_TITLE_RE.test(description) || RAW_COMMAND_TITLE_RE.test(description) || RAW_CLI_INVOCATION_RE.test(description)) {
    return {};
  }
  return { activityDescription: description, activityDescriptionSource: 'provider_title' };
}
