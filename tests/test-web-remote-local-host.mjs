#!/usr/bin/env node
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { WebSocketServer } from 'ws';

const tempConfigDir = mkdtempSync(join('G:\\AgentoC\\_task-temp', `web-remote-local-test-${process.pid}-`));
process.env.RAGENT_CONFIG_DIR = tempConfigDir;
process.env.RAGENT_AUTH_SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const { issueSession, closeAuthSessionStore } = await import('../lib/auth.mjs');
const { resolveProviderPermissionPolicy } = await import('../chat/provider-contract.mjs');
const { parsePowerShellCommand } = await import('../chat/action-parser-platform.mjs');
const {
  handleTargetRuntimeGatewayRoutes,
  __resetTargetRuntimeSummaryStateForTest,
} = await import('../chat/router-target-runtime-routes.mjs');
const {
  buildToolSummaryMap,
  resolveOperationDisplayTitle,
} = await import('../static/web-remote/chat-view.js');
const { buildSessionDisplayEvents } = await import('../chat/session-display-events.mjs');
const { handleRequest, stopFrontendBuildWatchers } = await import('../chat/router.mjs');

// 1. PowerShell parenthesized Measure-Object pipeline parser check
const psAction = parsePowerShellCommand(
  '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "(Get-ChildItem -File \\"G:\\AgentoC\\Ragent_product\\chat\\adapters\\" | Measure-Object).Count"',
);
assert.equal(psAction?.semanticKind, 'list');
assert.equal(psAction?.confidence, 'medium');
assert.ok(!/PowerShell command/i.test(psAction?.subject || ''), 'should not fall back to opaque PowerShell command');

// Explicit plan interactionMode must resolve plan/read-only even under safe/recommended/conservative-auto riskMode
for (const riskMode of ['safe', 'recommended', 'conservative-auto', 'full-auto']) {
  assert.equal(
    resolveProviderPermissionPolicy('codex-app-server-json', { riskMode, interactionMode: 'plan' })?.id,
    'never-read-only',
    `codex plan mode must resolve read-only under riskMode=${riskMode}`,
  );
  assert.equal(
    resolveProviderPermissionPolicy('claude-stream-json-bidi', { riskMode, interactionMode: 'plan' })?.id,
    'plan',
    `claude-bidi plan mode must resolve plan under riskMode=${riskMode}`,
  );
}

// 2. Target runtime summary gracefully degrades 500 upstream errors to 200 degraded payload
__resetTargetRuntimeSummaryStateForTest();
let summaryStatus = 0;
let summaryBody = null;
const handled = await handleTargetRuntimeGatewayRoutes({
  req: { method: 'GET', url: '/api/target-runtime/summary?targetId=inst_remote_500', headers: {} },
  res: {},
  pathname: '/api/target-runtime/summary',
  parsedUrl: { query: { targetId: 'inst_remote_500' } },
  authSession: { role: 'owner', principalKind: 'owner' },
  identity: { instanceId: 'inst_local_test' },
  catalog: {
    targets: [{
      targetId: 'inst_remote_500',
      instanceId: 'inst_remote_500',
      endpoint: 'http://127.0.0.1:19999',
      status: 'online',
      hasEndpoint: true,
      snapshotVersion: 1,
    }],
  },
  authorizeImpl: async () => {
    const err = new Error('Upstream Accounts 500');
    err.statusCode = 500;
    err.code = 'owner_auth_broker_error';
    throw err;
  },
  writeJson: (_res, status, body) => {
    summaryStatus = status;
    summaryBody = body;
  },
});
assert.equal(handled, true);
assert.equal(summaryStatus, 200);
assert.equal(summaryBody?.degraded, true);
assert.equal(summaryBody?.reachable, false);

// 3. Operation natural-language title resolution (actionSummary -> activityDescription -> tool_summary map)
const summaryMap = buildToolSummaryMap([
  { type: 'tool_summary', targetOperationId: 'op_delta', summary: '统计适配器目录文件数量' },
]);
assert.equal(
  resolveOperationDisplayTitle({
    operationId: 'op_proj',
    title: 'Bash',
    actionSummary: '检查服务端口并读取状态',
    activityDescription: 'Running powershell',
  }, summaryMap),
  '检查服务端口并读取状态',
);
assert.equal(
  resolveOperationDisplayTitle({
    operationId: 'op_desc',
    title: 'bash',
    activityDescription: 'Search auth routes',
    activityDescriptionSource: 'tool_input_description',
  }, summaryMap),
  'Search auth routes',
);
assert.equal(
  resolveOperationDisplayTitle({
    operationId: 'op_delta',
    title: 'bash',
  }, summaryMap),
  '统计适配器目录文件数量',
);

// 4. Full HTTP Router GET / -> web-remote HTML & Playwright interactive E2E test
const sentPayloads = [];
const approvalPayloads = [];
let sessionRiskMode = 'recommended';
const sessions = [
  {
    id: 'sess-e2e-1',
    title: 'Codex & Permission Verification',
    projectId: 'proj-1',
    status: 'waiting',
    waitingAction: 'approval',
    tool: 'codex',
    model: 'gpt-5',
    riskMode: 'safe',
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'sess-older-ok',
    title: 'Older Pagination Verification',
    projectId: 'proj-1',
    status: 'completed',
    tool: 'codex',
    model: 'gpt-5',
    riskMode: 'recommended',
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
  },
  {
    id: 'sess-older-race',
    title: 'Older Generation Race',
    projectId: 'proj-1',
    status: 'completed',
    tool: 'codex',
    model: 'gpt-5',
    riskMode: 'recommended',
    updatedAt: new Date(Date.now() - 120_000).toISOString(),
  },
  {
    id: 'sess-mixed-lang',
    title: 'Mixed Lang & Layer 3 Convergence',
    projectId: 'proj-1',
    status: 'failed',
    tool: 'codex',
    model: 'gpt-5',
    riskMode: 'recommended',
    updatedAt: new Date(Date.now() - 180_000).toISOString(),
  },
];

const mixedLangRawHistory = [
  { seq: 1, type: 'message', role: 'user', runId: 'run-mixed-1', content: 'Run build & tests' },
  { seq: 2, type: 'reasoning', role: 'assistant', runId: 'run-mixed-1', providerMessageId: 'm-mix', providerBlockId: 't-mix', state: 'running', content: 'Analyzing repository state' },
  { seq: 3, type: 'tool_use', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-mix-1', toolName: 'bash', toolInput: '{"command":"cat package.json","description":"Check build config"}', activityDescription: 'Check build config', activityDescriptionSource: 'tool_input_description' },
  { seq: 4, type: 'tool_result', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-mix-1', toolName: 'bash', operationLifecycle: 'completed', exitCode: 0, content: '{"name":"ragent"}', actionSummary: '检查仓库构建配置' },
  { seq: 5, type: 'tool_use', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-mix-2', toolName: 'bash', toolInput: '{"command":"git diff","description":"Inspect git diff"}', activityDescription: 'Inspect git diff', activityDescriptionSource: 'tool_input_description' },
  { seq: 6, type: 'tool_result', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-mix-2', toolName: 'bash', operationLifecycle: 'completed', exitCode: 0, content: 'clean' },
  { seq: 7, type: 'tool_use', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-delta-1', toolName: 'bash', toolInput: '{"command":"npm test"}' },
  { seq: 8, type: 'tool_result', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-delta-1', toolName: 'bash', operationLifecycle: 'completed', exitCode: 0, content: 'ok' },
  { seq: 9, type: 'tool_summary', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-delta-1', summary: '汇总测试运行结果' },
  { seq: 10, type: 'tool_use', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-delta-2', toolName: 'bash', toolInput: '{"command":"git status"}' },
  { seq: 11, type: 'tool_result', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-delta-2', toolName: 'bash', operationLifecycle: 'completed', exitCode: 0, content: 'clean' },
  { seq: 12, type: 'tool_use', role: 'assistant', runId: 'run-mixed-1', providerToolUseId: 'tu-dangling-1', toolName: 'bash', toolInput: '{"command":"sleep 99"}' },
  { seq: 13, type: 'status', runId: 'run-mixed-1', content: 'error: crashed' },
  { seq: 14, type: 'message', role: 'assistant', runId: 'run-mixed-1', content: 'Partial failure recorded.' },
];
const mixedLangDisplayEvents = buildSessionDisplayEvents(mixedLangRawHistory, { sessionRunning: false });
// Ensure actionSummary on op-1 is tested alongside buildSessionDisplayEvents tool_summary folding (tu-delta-1)
// and a separate tool_summary delta event (tu-delta-2) resolved via buildToolSummaryMap().
const mixedOp1 = mixedLangDisplayEvents.find((e) => e.type === 'operation' && e.providerToolUseId === 'tu-mix-1');
if (mixedOp1) mixedOp1.actionSummary = '检查仓库构建配置';
const mixedEventsWithDelta = [
  ...mixedLangDisplayEvents,
  { seq: 15, type: 'tool_summary', providerToolUseId: 'tu-delta-2', summary: '增量工具摘要回填' },
];

const snapshots = {
  'sess-e2e-1': {
    session: {
      id: 'sess-e2e-1',
      title: 'Codex & Permission Verification',
      projectId: 'proj-1',
      tool: 'codex',
      model: 'gpt-5',
      riskMode: 'safe',
      permissionMode: 'safe',
      status: 'waiting_user',
    },
    runActivity: {
      runId: 'run-live-1',
      state: 'running',
      progress: { text: '正在检查权限模式配置', source: 'codex_summary_title' },
    },
    activeRun: {
      id: 'run-live-1',
      state: 'awaiting_approval',
      startedAt: Date.now() - 2500,
    },
    pendingApprovals: [
      {
        approvalId: 'apr-cmd-1',
        runId: 'run-live-1',
        title: 'Run shell command',
        summary: 'Allow running read-only directory listing?',
        command: 'Get-ChildItem G:\\AgentoC\\Ragent_product\\chat',
      },
      {
        approvalId: 'apr-q-1',
        runId: 'run-live-1',
        title: 'Choose permission policy',
        questions: [
          {
            id: 'q-mode',
            header: 'Execution mode',
            question: 'Which permission mode should apply?',
            options: [
              { label: 'recommended', value: 'recommended' },
              { label: 'full-auto', value: 'full-auto' },
            ],
          },
        ],
      },
      {
        approvalId: 'apr-elic-1',
        runId: 'run-live-1',
        title: 'Configure MCP setting',
        requestedSchema: {
          type: 'object',
          required: ['envName'],
          properties: {
            envName: { type: 'string', title: 'Environment Name', default: 'local-qa' },
            strict: { type: 'boolean', title: 'Strict Check', default: true },
          },
        },
      },
    ],
    latestSeq: 3,
    events: [
      {
        seq: 1,
        id: 'ev-u1',
        runId: 'run-live-1',
        type: 'user_message',
        text: 'Check adapters count',
      },
      {
        seq: 2,
        id: 'ev-op1',
        runId: 'run-live-1',
        operationId: 'op-1',
        type: 'operation',
        toolName: 'bash',
        title: 'bash',
        actionSummary: '统计 chat/adapters 目录下的文件数量',
        command: 'pwsh -Command "(Get-ChildItem ... | Measure-Object).Count"',
        status: 'completed',
      },
      {
        seq: 3,
        id: 'ev-a1',
        runId: 'run-live-1',
        type: 'assistant_message',
        text: 'Found 19 files in adapters.',
      },
    ],
  },
  'sess-older-ok': {
    session: {
      id: 'sess-older-ok',
      title: 'Older Pagination Verification',
      projectId: 'proj-1',
      tool: 'codex',
      model: 'gpt-5',
      riskMode: 'recommended',
      status: 'completed',
    },
    pagination: { hasMoreBefore: true },
    latestSeq: 43,
    events: [
      { seq: 41, id: 'ev-ok-41', type: 'user_message', text: 'Latest prompt 41' },
      { seq: 42, id: 'ev-ok-42', type: 'assistant_message', text: 'Latest reply 42' },
    ],
  },
  'sess-older-race': {
    session: {
      id: 'sess-older-race',
      title: 'Older Generation Race',
      projectId: 'proj-1',
      tool: 'codex',
      model: 'gpt-5',
      riskMode: 'recommended',
      status: 'completed',
    },
    pagination: { hasMoreBefore: true },
    latestSeq: 52,
    events: [
      { seq: 51, id: 'ev-race-51', type: 'user_message', text: 'Race prompt 51' },
      { seq: 52, id: 'ev-race-52', type: 'assistant_message', text: 'Race reply 52' },
    ],
  },
  'sess-mixed-lang': {
    session: {
      id: 'sess-mixed-lang',
      title: 'Mixed Lang & Layer 3 Convergence',
      projectId: 'proj-1',
      tool: 'codex',
      model: 'gpt-5',
      riskMode: 'recommended',
      status: 'failed',
    },
    pagination: { hasMoreBefore: false },
    latestSeq: 12,
    events: mixedEventsWithDelta,
  },
};
let olderOkCallCount = 0;
let olderRaceResolved = false;

function jsonRes(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  if (p === '/' || p === '/login' || p.startsWith('/web-remote/') || p === '/manifest.json' || p === '/favicon.ico' || p === '/icon.svg' || p === '/apple-touch-icon.png') {
    await handleRequest(req, res);
    return;
  }
  if (p === '/api/auth/me') {
    jsonRes(res, 200, { authenticated: true, role: 'owner', displayName: 'QA Owner' });
    return;
  }
  if (p === '/api/capabilities') {
    jsonRes(res, 200, { protocolVersion: 2, buildVersion: '1.0.66', features: [] });
    return;
  }
  if (p === '/api/projects') {
    jsonRes(res, 200, { projects: [{ id: 'proj-1', name: 'Ragent QA', rootPath: 'G:\\AgentoC\\Ragent_product' }] });
    return;
  }
  if (p === '/api/sessions' && req.method === 'GET') {
    jsonRes(res, 200, { sessions });
    return;
  }
  if (p === '/api/sessions' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : {};
    const newId = `sess-created-${Date.now()}`;
    const created = {
      id: newId,
      title: 'New Permission Session',
      projectId: body.projectId || 'proj-1',
      tool: body.tool || 'codex',
      model: body.model || 'gpt-5',
      riskMode: body.riskMode || 'recommended',
      permissionMode: body.permissionMode || 'recommended',
      interactionMode: body.interactionMode || '',
      updatedAt: new Date().toISOString(),
    };
    sessions.unshift(created);
    snapshots[newId] = { session: created, events: [], latestSeq: 0, pendingApprovals: [] };
    jsonRes(res, 201, { session: created });
    return;
  }
  if (p === '/api/account-policy' && req.method === 'GET') {
    jsonRes(res, 200, { policy: { permissionPolicy: 'approval' } });
    return;
  }
  if (p === '/api/account-policy/mcp-rules' && req.method === 'GET') {
    jsonRes(res, 200, { rules: [] });
    return;
  }
  if (p === '/api/tools' && req.method === 'GET') {
    jsonRes(res, 200, {
      tools: [
        { id: 'codex', label: 'Codex', defaultModel: 'gpt-5', effortLevels: ['low', 'medium', 'high'] },
      ],
      defaultTool: 'codex',
    });
    return;
  }
  const snapMatch = p.match(/^\/api\/sessions\/([^/]+)\/snapshot$/);
  if (snapMatch && req.method === 'GET') {
    const sid = decodeURIComponent(snapMatch[1]);
    if (sid === 'missing-404') {
      jsonRes(res, 404, { error: 'Session not found' });
      return;
    }
    if (sid === 'forbidden-403') {
      jsonRes(res, 403, { error: 'Access denied' });
      return;
    }
    jsonRes(res, 200, snapshots[sid] || { session: null, events: [], latestSeq: 0 });
    return;
  }
  const olderEventsMatch = p.match(/^\/api\/sessions\/([^/]+)\/events$/);
  if (olderEventsMatch && req.method === 'GET') {
    const sid = decodeURIComponent(olderEventsMatch[1]);
    if (sid === 'sess-older-ok') {
      olderOkCallCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 140));
      if (olderOkCallCount === 1) {
        jsonRes(res, 500, { error: 'Transient pagination failure' });
        return;
      }
      const olderEvents = Array.from({ length: 40 }, (_, i) => ({
        seq: i + 1,
        id: `ev-older-ok-${i + 1}`,
        type: i % 2 === 0 ? 'user_message' : 'assistant_message',
        text: i % 2 === 0 ? `Older prompt ${i + 1}` : `Older reply ${i + 1}`,
      }));
      jsonRes(res, 200, { events: olderEvents, pagination: { hasMoreBefore: false } });
      return;
    }
    if (sid === 'sess-older-race') {
      await new Promise((resolve) => setTimeout(resolve, 350));
      olderRaceResolved = true;
      const staleEvents = Array.from({ length: 20 }, (_, i) => ({
        seq: i + 1,
        id: `ev-stale-race-${i + 1}`,
        type: 'assistant_message',
        text: `Stale race event ${i + 1}`,
      }));
      jsonRes(res, 200, { events: staleEvents, pagination: { hasMoreBefore: false } });
      return;
    }
    jsonRes(res, 200, { events: [], pagination: { hasMoreBefore: false } });
    return;
  }
  const deltaMatch = p.match(/^\/api\/sessions\/([^/]+)\/events\/delta$/);
  if (deltaMatch && req.method === 'GET') {
    const snap = snapshots[decodeURIComponent(deltaMatch[1])];
    jsonRes(res, 200, { events: [], latestSeq: snap?.latestSeq || 0, resetRequired: true });
    return;
  }
  const sessPatchMatch = p.match(/^\/api\/sessions\/([^/]+)$/);
  if (sessPatchMatch && req.method === 'PATCH') {
    let raw = '';
    for await (const ch of req) raw += ch;
    const patch = raw ? JSON.parse(raw) : {};
    sessionRiskMode = patch.riskMode || patch.permissionMode || sessionRiskMode;
    jsonRes(res, 200, { ok: true });
    return;
  }
  const msgMatch = p.match(/^\/api\/sessions\/([^/]+)\/messages$/);
  if (msgMatch && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : {};
    sentPayloads.push(body);
    jsonRes(res, 200, { ok: true, run: { id: 'run-new-1', state: 'completed' } });
    return;
  }
  const aprMatch = p.match(/^\/api\/runs\/([^/]+)\/approvals\/([^/]+)$/);
  if (aprMatch && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    const body = raw ? JSON.parse(raw) : {};
    approvalPayloads.push({ approvalId: decodeURIComponent(aprMatch[2]), ...body });
    snapshots['sess-e2e-1'].pendingApprovals = snapshots['sess-e2e-1'].pendingApprovals
      .filter((a) => a.approvalId !== decodeURIComponent(aprMatch[2]));
    jsonRes(res, 200, { ok: true });
    return;
  }
  jsonRes(res, 200, {});
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/ws') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  } else {
    socket.destroy();
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const ownerSessionToken = await issueSession({ role: 'owner', authMethod: 'local_web' });
assert.ok(ownerSessionToken, 'owner test session token must issue');

try {
  // Check raw HTML variants from real router
  const rootRes = await fetch(`${baseUrl}/`, {
    headers: { Cookie: `session_token=${ownerSessionToken}` },
  });
  const rootHtml = await rootRes.text();
  assert.equal(rootRes.status, 200);
  assert.ok(rootHtml.includes('id="appShell"'), 'GET / must serve web-remote appShell');
  assert.ok(rootHtml.includes('window.__RAGENT_LOCAL_HOST__ = true;'), 'GET / must enable local host mode');
  assert.ok(rootHtml.includes('web-remote/shell.js?v='), 'GET / must point to versioned web-remote/shell.js');
  assert.ok(!rootHtml.includes('accounts.google.com/gsi/client'), 'Local host HTML must strip external GSI script for strict CSP');

  const managerRes = await fetch(`${baseUrl}/?desktop=manager`, {
    headers: { Cookie: `session_token=${ownerSessionToken}` },
  });
  const managerHtml = await managerRes.text();
  assert.equal(managerRes.status, 200);
  assert.ok(managerHtml.includes('id="desktopManagerNav"'), 'Desktop manager query must keep manager compatibility');

  // Playwright real browser test against LocalWebTransportController
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.RAGENT_TEST_BROWSER_CHANNEL ? { channel: process.env.RAGENT_TEST_BROWSER_CHANNEL } : {}),
  });
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    await context.addCookies([{
      name: 'session_token',
      value: ownerSessionToken,
      url: baseUrl,
    }]);
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`);
    });

    await page.goto(`${baseUrl}/?session=sess-e2e-1`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.process-toggle-row, .approval-card', { timeout: 15000 });

    // Expand collapsed process group and confirm natural-language actionSummary renders
    const toggle = page.locator('.process-toggle-row').first();
    await toggle.click();
    const processText = await page.locator('.process-list').innerText();
    assert.ok(
      processText.includes('统计 chat/adapters 目录下的文件数量'),
      `expected actionSummary in process-list, got: ${processText}`,
    );

    // Interactive permission checks: 3 approval cards (command approval, multi-question, MCP elicitation)
    assert.equal(await page.locator('.approval-card').count(), 3, 'should render all 3 interactive cards');

    // Card 1: Command approval (Approve once)
    await page.locator('.approval-card').first().locator('button').first().click();
    await page.waitForTimeout(150);

    // Card 2: Question chip + submit
    await page.locator('.question-option-chip', { hasText: 'full-auto' }).first().click();
    await page.locator('.approval-card').first().locator('.approval-card-actions button').first().click();
    await page.waitForTimeout(150);

    // Card 3: MCP Elicitation accept
    await page.locator('.approval-card').first().locator('.approval-card-actions button').first().click();
    await page.waitForTimeout(150);

    assert.equal(approvalPayloads.length, 3, 'all 3 interactive approval payloads must reach backend');
    assert.equal(approvalPayloads[0].decision, 'approve');
    assert.ok(approvalPayloads[1].choices?.includes('full-auto'));
    assert.equal(approvalPayloads[2].elicitationResponse?.action, 'accept');
    assert.equal(approvalPayloads[2].elicitationResponse?.content?.envName, 'local-qa');

    // Focus composer to expand action rail, switch risk mode in effort/approval popover + send a message
    const composerBox = page.locator('#nativeChatMount textarea').first();
    await composerBox.click();
    await page.locator('.composer-speedometer-btn:not([hidden])').first().click();
    await page.locator('.risk-mode-btn').last().click();
    assert.equal(sessionRiskMode, 'full-auto', 'clicking 4th risk button should PATCH riskMode=full-auto');

    await composerBox.fill('Verify web-remote permission mode send');
    await composerBox.press('Enter');
    await page.waitForTimeout(300);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].interactionMode, 'agent');
    assert.equal(sentPayloads[0].permissionMode, undefined);

    assert.deepEqual(errors, [], `unexpected browser errors: ${errors.join('; ')}`);

    // Live Headless Browser Verification for loadOlderEvents(), syncUrlSessionState(),
    // mixed-language actionSummary priority, and Layer 3 converged terminal states.
    const zhContext = await browser.newContext({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN' });
    try {
      await zhContext.addCookies([{
        name: 'session_token',
        value: ownerSessionToken,
        url: baseUrl,
      }]);
      const zhPage = await zhContext.newPage();
      const zhUnexpectedErrors = [];
      let allowExpectedHttpErrors = false;
      zhPage.on('pageerror', (err) => zhUnexpectedErrors.push(`pageerror: ${err.message}`));
      zhPage.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const txt = msg.text();
        if (allowExpectedHttpErrors && /Failed to load resource: the server responded with a status of (?:403|404|500)/i.test(txt)) {
          return;
        }
        zhUnexpectedErrors.push(`console.error: ${txt}`);
      });
      zhPage.on('response', (res) => {
        if (res.status() >= 400 && !allowExpectedHttpErrors) {
          zhUnexpectedErrors.push(`http ${res.status()}: ${res.url()}`);
        }
      });

      // 1(b) Opening from bare '/' and clicking a session updates window.location.search cleanly
      await zhPage.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      await zhPage.locator('#desktopRail .rail-item[data-nav-target="sessions"]').click();
      await zhPage.locator('.session-row-wrap .list-row-btn', { hasText: 'Older Pagination Verification' }).first().click();
      await zhPage.waitForSelector('.load-older-pill', { timeout: 15000 });
      assert.equal(await zhPage.evaluate(() => window.location.search), '?session=sess-older-ok');

      // 1(a) loadOlderEvents(): transient 500 error resets button; 40-item page with hasMoreBefore===false removes button
      allowExpectedHttpErrors = true;

      const olderBtn = zhPage.locator('.load-older-pill');
      assert.equal(await olderBtn.innerText(), '加载更早消息');
      assert.equal(await olderBtn.isDisabled(), false);

      // Click 1 -> transitions to disabled '正在加载更早消息…', then server returns 500 -> resets & re-enables
      await olderBtn.click();
      await zhPage.waitForFunction(() => {
        const b = document.querySelector('.load-older-pill');
        return b && b.disabled && b.textContent === '正在加载更早消息…';
      }, null, { timeout: 5000 });
      await zhPage.waitForFunction(() => {
        const b = document.querySelector('.load-older-pill');
        return b && !b.disabled && b.textContent === '加载更早消息';
      }, null, { timeout: 5000 });
      assert.equal(olderOkCallCount, 1);

      // Click 2 -> transitions to disabled '正在加载更早消息…', then 40 items + hasMoreBefore:false -> removes button
      allowExpectedHttpErrors = false;
      await olderBtn.click();
      await zhPage.waitForFunction(() => {
        const b = document.querySelector('.load-older-pill');
        return b && b.disabled && b.textContent === '正在加载更早消息…';
      }, null, { timeout: 5000 });
      await zhPage.waitForFunction(() => !document.querySelector('.load-older-pill'), null, { timeout: 5000 });
      assert.equal(olderOkCallCount, 2);
      const timelineTextAfterOlder = await zhPage.locator('.chat-timeline-inner').innerText();
      assert.ok(timelineTextAfterOlder.includes('Older prompt 1'), '40-item page start must render in DOM');
      assert.ok(timelineTextAfterOlder.includes('Older reply 40'), '40-item page end must render in DOM');

      // 1(a) Mid-flight session switch discards stale loadOlderEvents() response via openGeneration
      await zhPage.locator('.session-row-wrap .list-row-btn', { hasText: 'Older Generation Race' }).first().click();
      await zhPage.waitForSelector('.load-older-pill', { timeout: 10000 });
      assert.equal(await zhPage.evaluate(() => window.location.search), '?session=sess-older-race');
      await zhPage.locator('.load-older-pill').click();
      await zhPage.waitForFunction(() => {
        const b = document.querySelector('.load-older-pill');
        return b && b.disabled && b.textContent === '正在加载更早消息…';
      }, null, { timeout: 5000 });
      // Immediately switch to sess-mixed-lang while sess-older-race/events is delayed 350ms on server
      await zhPage.locator('.session-row-wrap .list-row-btn', { hasText: 'Mixed Lang & Layer 3 Convergence' }).first().click();
      await zhPage.waitForFunction(
        () => window.location.search === '?session=sess-mixed-lang'
          && document.querySelector('.chat-timeline-inner')?.textContent?.includes('Partial failure recorded.'),
        null,
        { timeout: 10000 },
      );
      await zhPage.waitForFunction(() => true);
      await zhPage.waitForTimeout(500);
      assert.equal(olderRaceResolved, true, 'delayed older-events request should have settled by now');
      const mixedTimelineText = await zhPage.locator('.chat-timeline-inner').innerText();
      assert.ok(!mixedTimelineText.includes('Stale race event'), 'stale loadOlderEvents response must not leak into new session');
      assert.equal(await zhPage.locator('.load-older-pill').count(), 0, 'new session must not inherit hasOlder button from aborted fetch');

      // 1(c) Mixed-language / actionSummary priority & Layer 3 converged terminal states in rendered DOM
      assert.equal(await zhPage.locator('.live-thinking-row').count(), 0, 'terminal session must not render live spinner');
      assert.match(await zhPage.locator('.timeline-notice.is-error').first().innerText(), /error:\s*crashed/);
      await zhPage.locator('.process-toggle-row').first().click();
      const mixedProcessText = await zhPage.locator('.process-list').innerText();
      assert.ok(mixedProcessText.includes('检查仓库构建配置'), `actionSummary must take precedence over activityDescription, got: ${mixedProcessText}`);
      assert.ok(!mixedProcessText.includes('Check build config'), 'superseded English activityDescription must not render when actionSummary exists');
      assert.ok(mixedProcessText.includes('Inspect git diff'), `activityDescription must render over generic tool title, got: ${mixedProcessText}`);
      assert.ok(mixedProcessText.includes('汇总测试运行结果'), `history tool_summary folded by buildSessionDisplayEvents must render, got: ${mixedProcessText}`);
      assert.ok(mixedProcessText.includes('增量工具摘要回填'), `tool_summary delta must resolve via buildToolSummaryMap, got: ${mixedProcessText}`);
      assert.equal(await zhPage.locator('.thinking-row[data-state="completed"]').count(), 1, 'converged thinking_block must have state=completed');
      assert.equal(await zhPage.locator('.process-op-line[data-state="failed"]').count(), 1, 'converged dangling operation must have state=failed');

      // 1(b) Starting a new session clears ?session= from window.location.search
      await zhPage.locator('#desktopNewChatBtn').click();
      await zhPage.waitForFunction(() => window.location.search === '', null, { timeout: 5000 });

      // 1(b) Hitting 404 and 403 stale ?session= clears window.location.search cleanly
      allowExpectedHttpErrors = true;
      await zhPage.goto(`${baseUrl}/?session=missing-404`, { waitUntil: 'networkidle' });
      await zhPage.waitForFunction(() => window.location.search === '', null, { timeout: 10000 });
      assert.match(await zhPage.locator('.chat-timeline-inner').innerText(), /404/);

      await zhPage.goto(`${baseUrl}/?session=forbidden-403`, { waitUntil: 'networkidle' });
      await zhPage.waitForFunction(() => window.location.search === '', null, { timeout: 10000 });
      assert.match(await zhPage.locator('.chat-timeline-inner').innerText(), /403/);
      allowExpectedHttpErrors = false;

      assert.deepEqual(zhUnexpectedErrors, [], `unexpected browser errors in zhContext: ${zhUnexpectedErrors.join('; ')}`);
    } finally {
      await zhContext.close();
    }

    // 1(b) Mobile viewport exit & 404 stale ?session= clear ?session= cleanly
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
    try {
      await mobileContext.addCookies([{
        name: 'session_token',
        value: ownerSessionToken,
        url: baseUrl,
      }]);
      const mobilePage = await mobileContext.newPage();
      const mobileErrors = [];
      let allowMobileHttpErrors = false;
      mobilePage.on('pageerror', (err) => mobileErrors.push(`pageerror: ${err.message}`));
      mobilePage.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const txt = msg.text();
        if (allowMobileHttpErrors && /Failed to load resource: the server responded with a status of (?:403|404|500)/i.test(txt)) return;
        mobileErrors.push(`console.error: ${txt}`);
      });
      mobilePage.on('response', (res) => {
        if (res.status() >= 400 && !allowMobileHttpErrors) mobileErrors.push(`http ${res.status()}: ${res.url()}`);
      });
      await mobilePage.goto(`${baseUrl}/?session=sess-e2e-1`, { waitUntil: 'networkidle' });
      await mobilePage.waitForSelector('#appShell[data-chat-open="true"]', { timeout: 15000 });
      assert.equal(await mobilePage.evaluate(() => window.location.search), '?session=sess-e2e-1');
      await mobilePage.locator('#chatBackBtn').click();
      await mobilePage.waitForFunction(
        () => document.getElementById('appShell')?.dataset?.chatOpen === 'false' && window.location.search === '',
        null,
        { timeout: 5000 },
      );

      allowMobileHttpErrors = true;
      await mobilePage.goto(`${baseUrl}/?session=missing-404`, { waitUntil: 'networkidle' });
      await mobilePage.waitForFunction(() => window.location.search === '', null, { timeout: 10000 });
      assert.match(await mobilePage.locator('.chat-timeline-inner').innerText(), /404/);
      allowMobileHttpErrors = false;

      assert.deepEqual(mobileErrors, [], `unexpected mobile browser errors: ${mobileErrors.join('; ')}`);
    } finally {
      await mobileContext.close();
    }
  } finally {
    await browser.close();
  }
} finally {
  stopFrontendBuildWatchers();
  closeAuthSessionStore();
  wss.close();
  await new Promise((resolve) => server.close(resolve));
  rmSync(tempConfigDir, { recursive: true, force: true });
}

console.log('test-web-remote-local-host: ok');
