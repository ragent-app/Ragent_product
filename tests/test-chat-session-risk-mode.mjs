#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(__dirname);

const toolingSource = readFileSync(join(repoRoot, 'static', 'chat', 'tooling.js'), 'utf8');
const composeSource = readFileSync(join(repoRoot, 'static', 'chat', 'compose.js'), 'utf8');
const realtimeSource = readFileSync(join(repoRoot, 'static', 'chat', 'realtime.js'), 'utf8');
const sessionHttpSource = readFileSync(join(repoRoot, 'static', 'chat', 'session-http.js'), 'utf8');
const accountPolicySource = readFileSync(join(repoRoot, 'static', 'chat', 'account-policy.js'), 'utf8');
const htmlSource = readFileSync(join(repoRoot, 'templates', 'chat.html'), 'utf8');

function extractFunctionSource(source, functionName) {
  const marker = `function ${functionName}`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${functionName} should exist`);
  const paramsStart = source.indexOf('(', start);
  let paramsDepth = 0;
  let braceStart = -1;
  for (let i = paramsStart; i < source.length; i += 1) {
    if (source[i] === '(') paramsDepth += 1;
    if (source[i] === ')') {
      paramsDepth -= 1;
      if (paramsDepth === 0) {
        braceStart = source.indexOf('{', i);
        break;
      }
    }
  }
  let depth = 0;
  for (let i = braceStart; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`Unable to extract ${functionName}`);
}

const fnNames = [
  'normalizeComposerRiskMode',
  'getAccountDefaultSessionRiskMode',
  'resolveEffectiveComposerRiskMode',
  'getRiskModeDisplayLabel',
  'getRiskModeNote',
  'canUseComposerRiskModeControls',
  'syncComposerRiskModeMenuBackEntry',
  'setComposerRiskModeMenuOpen',
  'renderComposerRiskModeOptions',
  'syncComposerRiskModeUi',
];
const asyncStart = toolingSource.indexOf('async function setComposerRiskMode(');
assert.notEqual(asyncStart, -1, 'setComposerRiskMode should exist');
let depth = 0;
let asyncEnd = -1;
for (let i = toolingSource.indexOf('{', asyncStart); i < toolingSource.length; i += 1) {
  if (toolingSource[i] === '{') depth += 1;
  if (toolingSource[i] === '}') {
    depth -= 1;
    if (depth === 0) {
      asyncEnd = i + 1;
      break;
    }
  }
}
const asyncRiskSource = toolingSource.slice(asyncStart, asyncEnd);

function makeNode(id = '') {
  const attrs = {};
  const classes = new Set();
  return {
    id,
    children: [],
    dataset: {},
    hidden: false,
    disabled: false,
    textContent: '',
    title: '',
    innerHTML: '',
    classList: {
      toggle(c, f) { if (f) classes.add(c); else classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(type, fn) { this[`on_${type}`] = fn; },
    focus() {},
  };
}

const sessionObj = { id: 'sess-1', tool: 'codex', riskMode: 'safe', effectiveRiskMode: 'safe' };
const dispatched = [];
const portalCalls = [];
const toasts = [];
let busy = false;
let shouldFailDispatch = false;

const composerRiskModeBtn = makeNode('composerRiskModeBtn');
const composerRiskModeLabel = makeNode('composerRiskModeLabel');
const composerRiskModeMenu = makeNode('composerRiskModeMenu');
const composerRiskModeOptions = makeNode('composerRiskModeOptions');
const composerRiskModeHint = makeNode('composerRiskModeHint');

const windowEvents = [];
const ctx = {
  console,
  Event: class Event { constructor(type) { this.type = type; } },
  window: {
    __RAGENT_BOOTSTRAP__: { workbenchExecutionPolicyLocked: false, accountPermissionPolicy: 'approval' },
    RagentComposerMenuPortal: { sync(m, b, o) { portalCalls.push([m.id, b.id, o]); } },
    dispatchEvent(ev) { windowEvents.push(ev.type); },
  },
  document: { createElement() { return makeNode(); } },
  COMPOSER_RISK_MODES: Object.freeze(['recommended', 'safe', 'conservative-auto', 'full-auto']),
  visitorMode: false,
  shareSnapshotMode: false,
  currentSessionId: 'sess-1',
  toolsList: [{ id: 'codex', name: 'Codex' }],
  selectedRiskMode: '',
  composerRiskModeMenuOpen: false,
  composerRiskModeMenuBackEntryId: null,
  composerRuntimeSpeedPanelOpen: false,
  composerRuntimeMenuOpen: false,
  composerPermissionMenuOpen: false,
  sessionRiskModePersistPromise: Promise.resolve(),
  composerRiskModeBtn,
  composerRiskModeLabel,
  composerRiskModeMenu,
  composerRiskModeOptions,
  composerRiskModeHint,
  t(k) { return k; },
  canChangeRuntimeSelectionFromUi() { return true; },
  getCurrentSession() { return sessionObj; },
  isSessionBusy() { return busy; },
  syncComposerRuntimeUi() {},
  syncComposerPermissionUi() {},
  syncComposerPermissionMenuBackEntry() {},
  createComposerRuntimeOption(opts) {
    const node = makeNode();
    node.opts = opts;
    node.onclick = opts.onClick;
    return node;
  },
  async dispatchAction(payload) {
    dispatched.push(payload);
    if (shouldFailDispatch) return false;
    sessionObj.riskMode = payload.riskMode;
    sessionObj.effectiveRiskMode = payload.riskMode;
    return true;
  },
  showSystemToast(msg, tone) { toasts.push({ msg, tone }); },
};

vm.runInNewContext(
  [
    ...fnNames.map((n) => extractFunctionSource(toolingSource, n)),
    asyncRiskSource,
  ].join('\n\n'),
  ctx,
);

ctx.syncComposerRiskModeUi();
assert.equal(composerRiskModeBtn.hidden, false);
assert.equal(composerRiskModeLabel.textContent, 'compose.riskMode.safe');
assert.equal(composerRiskModeHint.textContent, 'compose.riskMode.nextMessageHint');
assert.equal(composerRiskModeOptions.children.length, 4);

busy = true;
ctx.syncComposerRiskModeUi();
assert.equal(composerRiskModeHint.textContent, 'compose.riskMode.nextMessageBusyHint');

const ok = await ctx.setComposerRiskMode('recommended');
assert.equal(ok, true);
assert.equal(
  JSON.stringify(dispatched[0]),
  JSON.stringify({ action: 'session_preferences', sessionId: 'sess-1', riskMode: 'recommended' }),
);
assert.equal(sessionObj.riskMode, 'recommended');
assert.equal(composerRiskModeLabel.textContent, 'compose.riskMode.recommended');
assert.ok(windowEvents.includes('ragent:session-risk-mode-change'));

shouldFailDispatch = true;
const failed = await ctx.setComposerRiskMode('full-auto');
assert.equal(failed, false);
assert.equal(sessionObj.riskMode, 'recommended', 'failed update must revert optimistic state');
assert.equal(composerRiskModeLabel.textContent, 'compose.riskMode.recommended');
assert.equal(toasts.length, 1);

// Legacy sessions work even before toolsList finishes loading or with pre-migration fields
ctx.window.__RAGENT_BOOTSTRAP__.workbenchExecutionPolicyLocked = false;
shouldFailDispatch = false;
ctx.toolsList = [];
const legacyPrivSession = { id: 'sess-legacy-priv', tool: 'claude', privilegedMode: true };
assert.equal(ctx.resolveEffectiveComposerRiskMode(legacyPrivSession), 'safe');
assert.equal(ctx.resolveEffectiveComposerRiskMode({ id: 'sess-legacy-auto', riskMode: 'full-auto' }), 'recommended');
assert.equal(ctx.canUseComposerRiskModeControls(), true, 'controls stay usable even with empty toolsList on existing sessions');
ctx.getCurrentSession = () => legacyPrivSession;
ctx.currentSessionId = 'sess-legacy-priv';
ctx.syncComposerRiskModeUi();
assert.equal(composerRiskModeBtn.hidden, false);
assert.equal(composerRiskModeLabel.textContent, 'compose.riskMode.safe');
const switchedLegacy = await ctx.setComposerRiskMode('recommended');
assert.equal(switchedLegacy, true);
assert.equal(legacyPrivSession.riskMode, 'recommended');

// Workbench lock hides riskMode selector
ctx.window.__RAGENT_BOOTSTRAP__.workbenchExecutionPolicyLocked = true;
ctx.syncComposerRiskModeUi();
assert.equal(composerRiskModeBtn.hidden, true);
assert.equal(ctx.resolveEffectiveComposerRiskMode(sessionObj), 'safe');

// Structural integration checks across Web files
assert.match(htmlSource, /class="composer-runtime-btn composer-risk-mode-btn"[^>]*id="composerRiskModeBtn"/);
assert.match(htmlSource, /class="composer-runtime-menu composer-risk-mode-menu"[^>]*id="composerRiskModeMenu"/);
assert.match(htmlSource, /id="accountPolicyApplySessionBtn"/);
assert.match(composeSource, /ragentAwaitPendingRiskModePersist/);
assert.match(realtimeSource, /case "session_preferences":[\s\S]*?payload\.riskMode = msg\.riskMode/);
assert.match(sessionHttpSource, /effectiveRiskMode:/);
assert.match(sessionHttpSource, /ragentSyncComposerRiskModeUi/);
assert.match(accountPolicySource, /ragentApplySessionRiskMode/);

console.log('test-chat-session-risk-mode: ok');
