import assert from 'node:assert/strict';
import { formatToolCall } from '../chat/tool-call-formatters.mjs';
import { buildRunActivityProjection } from '../chat/run-activity-projection.mjs';
import { createClaudeAdapter } from '../chat/adapters/claude.mjs';
import { createAcpEventParser } from '../chat/adapters/acp-stdio.mjs';
import { parseShellCommand } from '../chat/action-parser.mjs';
import { buildOperationProjection } from '../chat/operation-projection.mjs';

function claudeTool(name, input) {
  const [event] = createClaudeAdapter().parseLine(JSON.stringify({ type: 'assistant', message: {
    content: [{ type: 'tool_use', id: 'toolu_description', name, input }],
  } }));
  return { ...event, seq: 1, runId: 'r' };
}
const [operation] = buildOperationProjection([claudeTool('Bash', {
  command: 'cat README.md', description: 'Check the project instructions',
})]).operations;
const presentation = operation.presentation;
assert.equal(presentation.activityDescription, 'Check the project instructions');
assert.equal(presentation.activityDescriptionSource, 'tool_input_description');
const [powershell] = buildOperationProjection([claudeTool('PowerShell', {
  description: 'Read-only two-sample inspection of directory and README.md',
})]).operations;
assert.equal(powershell.presentation.activityDescription, 'Read-only two-sample inspection of directory and README.md');
assert.equal(powershell.presentation.activityDescriptionSource, 'tool_input_description');
assert.equal(claudeTool('Agent', { description: 'Inspect build errors', prompt: 'Check logs' }).activityDescription, 'Inspect build errors');
assert.equal(claudeTool('AskUserQuestion', { question: 'Which environment should we deploy to?' }).activityDescription, 'Which environment should we deploy to?');
assert.equal(claudeTool('mcp__github__list_issues', { toolSummary: 'List open release blockers' }).activityDescription, 'List open release blockers');
assert.equal(formatToolCall({ kind: 'read' }, { input: { description: 'unrelated' } }).activityDescription, undefined);
assert.equal(claudeTool('Read', { description: 'unrelated' }).activityDescription, undefined);
assert.equal(claudeTool('Bash', { description: 'Check API_TOKEN=do-not-display' }).activityDescription.includes('do-not-display'), false);

// Claude tool_use_summary folds into actionSummary without touching approval/classification.
const [summaryEvent] = createClaudeAdapter().parseLine(JSON.stringify({
  type: 'tool_use_summary',
  summary: 'Inspect README instructions and shell environment',
  preceding_tool_use_ids: ['toolu_description'],
}));
assert.equal(summaryEvent.type, 'tool_summary');
const [summarizedOp] = buildOperationProjection([
  claudeTool('Bash', { command: 'cat README.md' }),
  { ...summaryEvent, seq: 2, runId: 'r' },
]).operations;
assert.equal(summarizedOp.actionSummary, 'Inspect README instructions and shell environment');
assert.equal(summarizedOp.actionSummarySource, 'provider_tool_summary');

// ACP / Agy: prefer rawInput.toolSummary, allow genuine human titles, reject raw command/path titles.
const acpParser = createAcpEventParser({ provider: 'agy', runtimeFamily: 'agy-acp' });
const [agyToolSummary] = acpParser.parseLine(JSON.stringify({
  jsonrpc: '2.0',
  method: 'session/update',
  params: {
    sessionId: 's1',
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 'agy-call-1',
      kind: 'execute',
      title: 'pwsh -Command "git status"',
      rawInput: {
        CommandLine: 'git status',
        toolSummary: 'Check repository status',
      },
    },
  },
}));
assert.equal(agyToolSummary.activityDescription, 'Check repository status');
assert.equal(agyToolSummary.activityDescriptionSource, 'tool_input_description');

const [agyRawPathTitle] = acpParser.parseLine(JSON.stringify({
  jsonrpc: '2.0',
  method: 'session/update',
  params: {
    sessionId: 's1',
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 'agy-call-2',
      kind: 'read',
      title: 'G:\\AgentoC\\Ragent_product\\README.md',
      rawInput: { path: 'G:\\AgentoC\\Ragent_product\\README.md' },
    },
  },
}));
assert.equal(agyRawPathTitle.activityDescription, undefined);

const [agyHumanTitle] = acpParser.parseLine(JSON.stringify({
  jsonrpc: '2.0',
  method: 'session/update',
  params: {
    sessionId: 's1',
    update: {
      sessionUpdate: 'tool_call',
      toolCallId: 'agy-call-3',
      kind: 'execute',
      title: 'Inspect Android release configuration',
      rawInput: { command: 'cat android/app/build.gradle.kts' },
    },
  },
}));
assert.equal(agyHumanTitle.activityDescription, 'Inspect Android release configuration');
assert.equal(agyHumanTitle.activityDescriptionSource, 'provider_title');

// PowerShell preamble, wrapper, and git -c options should parse cleanly rather than "PowerShell command".
const psGit = parseShellCommand(
  "$env:GIT_PAGER='cat'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; git -C G:\\AgentoC -c core.quotepath=false status --short",
  { platform: 'win32', shellKind: 'powershell' },
);
assert.equal(psGit.semanticKind, 'inspect');
assert.equal(psGit.subject, 'workspace status');

const psWrappedNode = parseShellCommand(
  'pwsh -NoProfile -Command "$ErrorActionPreference = \'Stop\'; node scripts/check-public-boundary.mjs"',
  { platform: 'win32', shellKind: 'powershell' },
);
assert.equal(psWrappedNode.semanticKind, 'execute');
assert.equal(psWrappedNode.subject, 'node check-public-boundary.mjs');

const activity = buildRunActivityProjection([{
  ...operation,
}], { sessionRunning: true, run: { id: 'r' } });
assert.equal(activity.activityDescription, 'Check the project instructions');
console.log('Activity descriptions are projected with redaction');
