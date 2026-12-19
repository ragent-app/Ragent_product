// 100% Code-Faithful Android ChatSurface Parity
// Directly ports WorkbenchScreen.kt, TurnTimeline.kt, TurnTimelineModels.kt, AgentUiComponents.kt,
// AgentMarkdown.kt, and ChatComposerAddons.kt over E2E RagentTransport.

import { createIconSvg } from './icons.js';
import { getLocale, t } from './i18n.js';
import {
  applyLinkMetadataToRenderedDom,
  buildSourcesStripElement,
  enhanceRenderedLinks,
  extractPreviewCandidateUrlsFromContainer,
  normalizeWebHost,
  parseWebUri,
  resolveSiteIconKey,
} from './link-presentation.js';

const PAGE_LIMIT = 50;
const FULLSCREEN_LINE_THRESHOLD = 4;
const CODE_COLLAPSE_THRESHOLD = 48;

const DEFAULT_EFFORT_KEYS = ['low', 'medium', 'high', 'max'];
const RISK_MODE_IDS = ['recommended', 'safe', 'conservative-auto', 'full-auto'];
const SLASH_QUICK_COMMANDS = ['/schedule', '/grill-me', '/learn'];

const GENERIC_OPERATION_TITLES = new Set([
  'bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd', 'shell',
  'shell_command', 'run_command', 'exec_command', 'tool', 'tool_use', 'operation',
]);

export function buildToolSummaryMap(events = []) {
  const map = new Map();
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || String(ev.type || '').toLowerCase() !== 'tool_summary') continue;
    const summary = String(ev.summary || '').trim();
    if (!summary) continue;
    const opId = String(ev.targetOperationId || ev.operationId || '').trim();
    const tuId = String(ev.providerToolUseId || '').trim();
    if (opId) map.set(opId, summary);
    if (tuId) map.set(tuId, summary);
  }
  return map;
}

function localizeRawOperationTitle(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const lang = String(getLocale?.() || '').toLowerCase();
  if (!lang.startsWith('zh')) return s;
  let m = s.match(/^Run\s+(?:PowerShell|pwsh)\s+(.+)$/i);
  if (m) return `运行 PowerShell：${m[1].trim()}`;
  m = s.match(/^Run\s+(?:Bash|Shell|cmd(?:\.exe)?)\s+(.+)$/i);
  if (m) return `运行命令：${m[1].trim()}`;
  m = s.match(/^Run\s+command\b[:\s]*(.*)$/i);
  if (m) return m[1].trim() ? `运行命令：${m[1].trim()}` : '运行命令';
  if (/^(?:Running|Executing)\s+(?:powershell|pwsh)$/i.test(s)) return '正在运行 PowerShell';
  if (/^(?:Running|Executing)\s+(?:bash|shell|command)$/i.test(s)) return '正在运行命令';
  return s;
}

export function resolveOperationDisplayTitle(ev, summaryMap = null, fallback = '') {
  if (!ev || typeof ev !== 'object') return fallback;
  const pres = ev.presentation && typeof ev.presentation === 'object' ? ev.presentation : {};
  const opId = String(ev.operationId || ev.id || '').trim();
  const tuId = String(ev.providerToolUseId || '').trim();
  const mappedSummary = summaryMap ? (summaryMap.get(opId) || summaryMap.get(tuId) || '') : '';
  const actionSummary = String(ev.actionSummary || pres.actionSummary || mappedSummary || '').trim();
  if (actionSummary) return actionSummary;

  const actDesc = String(ev.activityDescription || pres.activityDescription || '').trim();
  const actSource = String(ev.activityDescriptionSource || pres.activityDescriptionSource || '').trim();
  if (actDesc && actSource === 'tool_input_description') {
    return localizeRawOperationTitle(actDesc);
  }
  if (actDesc && ['provider_title', 'ai_action_summary'].includes(actSource)) {
    return actSource === 'ai_action_summary' ? actDesc : localizeRawOperationTitle(actDesc);
  }

  const explicitTitle = String(pres.headline || pres.title || ev.summary || ev.title || '').trim();
  if (explicitTitle && !(actDesc && GENERIC_OPERATION_TITLES.has(explicitTitle.toLowerCase()))) {
    return localizeRawOperationTitle(explicitTitle);
  }
  if (actDesc) return localizeRawOperationTitle(actDesc);
  return localizeRawOperationTitle(explicitTitle || String(ev.toolName || ev.name || '').trim()) || fallback;
}

const LANG_DISPLAY_NAMES = {
  js: 'JavaScript',
  javascript: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  py: 'Python',
  python: 'Python',
  kt: 'Kotlin',
  kotlin: 'Kotlin',
  java: 'Java',
  go: 'Go',
  rs: 'Rust',
  rust: 'Rust',
  sh: 'Shell',
  bash: 'Bash',
  zsh: 'Zsh',
  ps1: 'PowerShell',
  powershell: 'PowerShell',
  pwsh: 'PowerShell',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  xml: 'XML',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sql: 'SQL',
  md: 'Markdown',
  markdown: 'Markdown',
  c: 'C',
  cpp: 'C++',
  cs: 'C#',
  swift: 'Swift',
  dart: 'Dart',
  dockerfile: 'Dockerfile',
  diff: 'Diff',
};

function formatCodeLanguage(rawLang) {
  const key = String(rawLang || '').trim().toLowerCase();
  if (!key) return t('chat.plain_text');
  return LANG_DISPLAY_NAMES[key] || (key.length <= 4 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));
}

// ---- Exact Android AgentoSpeedometerIcon SVG (AgentUiComponents.kt:816-879) ----
function createSpeedometerSvg(effortFraction = 0.5) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(effortFraction) ? effortFraction : 0.5));
  const cx = 12;
  const cy = 13;
  const r = 8.4;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const pt = (deg) => [
    cx + r * Math.cos(toRad(deg)),
    cy + r * Math.sin(toRad(deg)),
  ];
  const arcPath = (startDeg, sweepDeg) => {
    const endDeg = startDeg + sweepDeg;
    const [sx, sy] = pt(startDeg);
    const [ex, ey] = pt(endDeg);
    const largeArc = sweepDeg > 180 ? 1 : 0;
    return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
  };
  const activeSweep = Math.max(3, clamped * 240);
  const needleDeg = 150 + clamped * 240;
  const needleLen = r * 0.68;
  const nx = cx + needleLen * Math.cos(toRad(needleDeg));
  const ny = cy + needleLen * Math.sin(toRad(needleDeg));

  const tpl = document.createElement('template');
  tpl.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" aria-hidden="true">
    <path d="${arcPath(150, 240)}" stroke="rgba(142,142,147,0.28)" stroke-width="2.2" stroke-linecap="round"/>
    <path d="${arcPath(150, activeSweep)}" stroke="var(--brand-accent)" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="2" fill="var(--text-primary)"/>
    <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(2)}" y2="${ny.toFixed(2)}" stroke="var(--text-primary)" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
  return tpl.content.firstElementChild;
}

// ---- Android AgentoSwitch (RagentComponents.kt: 48x28px pill track, 22px white thumb) ----
function createAgentoSwitch(checked, onToggle, ariaLabel) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.role = 'switch';
  btn.className = `agento-switch${checked ? ' is-checked' : ''}`;
  btn.setAttribute('aria-checked', checked ? 'true' : 'false');
  if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
  const thumb = document.createElement('span');
  thumb.className = 'agento-switch-thumb';
  btn.appendChild(thumb);
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = !btn.classList.contains('is-checked');
    btn.classList.toggle('is-checked', next);
    btn.setAttribute('aria-checked', next ? 'true' : 'false');
    onToggle?.(next);
  });
  return btn;
}

// ---- Safe Markdown Rendering (AgentMarkdown.kt + RagentodeBlock parity) ----
let markedReadyPromise = null;
function ensureMarkedLoaded() {
  if (window.marked?.parse) return Promise.resolve(window.marked);
  if (!markedReadyPromise) {
    markedReadyPromise = new Promise((resolve) => {
      const cleanupAndResolve = (scriptEl, val) => {
        if (!val) {
          markedReadyPromise = null;
          if (scriptEl && scriptEl.parentNode) scriptEl.remove();
        }
        resolve(val);
      };
      const existing = document.getElementById('ragent-marked-script');
      if (existing) {
        if (window.marked?.parse) {
          resolve(window.marked);
          return;
        }
        existing.addEventListener('load', () => resolve(window.marked || null), { once: true });
        existing.addEventListener('error', () => cleanupAndResolve(existing, null), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.id = 'ragent-marked-script';
      script.src = './marked.min.js';
      script.async = true;
      script.addEventListener('load', () => resolve(window.marked || null), { once: true });
      script.addEventListener('error', () => cleanupAndResolve(script, null), { once: true });
      document.head.appendChild(script);
    });
  }
  return markedReadyPromise;
}

const ALLOWED_TAGS = new Set([
  'P', 'BR', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S', 'CODE', 'PRE', 'BLOCKQUOTE',
  'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'A',
  'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'SPAN', 'DIV', 'IMG',
]);

function sanitizeMarkdownHtml(rawHtml) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml || ''), 'text/html');
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toUpperCase();
      if (!ALLOWED_TAGS.has(tag)) {
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
          child.remove();
        } else {
          const frag = doc.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          walk(node);
        }
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'style' || name === 'srcdoc') {
          child.removeAttribute(attr.name);
          continue;
        }
        if (tag === 'A' && name === 'href') {
          const val = attr.value.trim();
          if (!/^(https?:|mailto:|#)/i.test(val)) child.removeAttribute('href');
          else {
            child.setAttribute('target', '_blank');
            child.setAttribute('rel', 'noopener noreferrer');
          }
        } else if (tag === 'IMG' && name === 'src') {
          const val = attr.value.trim();
          if (!/^(https?:|blob:|data:image\/)/i.test(val)) child.removeAttribute('src');
        } else if (name !== 'class' && name !== 'alt' && name !== 'title') {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body;
}

function renderMarkdownInto(container, markdownText, onCopy, { linkMetadata = null, isStreaming = false } = {}) {
  container.replaceChildren();
  const text = String(markdownText || '');
  if (!text.trim()) return;
  if (window.marked?.parse) {
    try {
      const html = window.marked.parse(text, { gfm: true, breaks: true });
      const cleanBody = sanitizeMarkdownHtml(html);
      while (cleanBody.firstChild) container.appendChild(cleanBody.firstChild);

      // Exact Android RagentodeBlock (AgentMarkdown.kt: 16dp radius, 34dp header bar, icon-only 28dp copy disc, >=48 line fold)
      for (const pre of container.querySelectorAll('pre')) {
        const codeEl = pre.querySelector('code');
        const langMatch = (codeEl?.className || '').match(/language-([a-z0-9_+-]+)/i);
        const langLabel = formatCodeLanguage(langMatch ? langMatch[1] : '');
        const codeText = pre.textContent || '';
        const lineCount = codeText.split('\n').length;

        const wrap = document.createElement('div');
        wrap.className = 'md-code-wrap';

        const header = document.createElement('div');
        header.className = 'md-code-header';

        const langSpan = document.createElement('span');
        langSpan.className = 'md-code-lang';
        langSpan.textContent = langLabel;

        const actions = document.createElement('div');
        actions.className = 'md-code-actions';

        let collapsed = lineCount >= CODE_COLLAPSE_THRESHOLD;
        let toggleBtn = null;
        if (collapsed) {
          pre.classList.add('is-code-collapsed');
          toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'md-code-fold-btn';
          toggleBtn.textContent = t('chat.show_all_lines', { n: lineCount });
          toggleBtn.addEventListener('click', () => {
            collapsed = !collapsed;
            pre.classList.toggle('is-code-collapsed', collapsed);
            toggleBtn.textContent = collapsed ? t('chat.show_all_lines', { n: lineCount }) : t('chat.collapse_code');
          });
          actions.appendChild(toggleBtn);
        }

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'md-code-copy-disc';
        copyBtn.title = t('chat.copy_code');
        copyBtn.setAttribute('aria-label', t('chat.copy_code'));
        copyBtn.appendChild(createIconSvg('copy', 13));
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(codeText);
            copyBtn.classList.add('is-copied');
            copyBtn.replaceChildren(createIconSvg('check', 13));
            onCopy?.(t('chat.copied_code'));
            setTimeout(() => {
              copyBtn.classList.remove('is-copied');
              copyBtn.replaceChildren(createIconSvg('copy', 13));
            }, 2000);
          } catch {}
        });
        actions.appendChild(copyBtn);

        header.append(langSpan, actions);
        pre.replaceWith(wrap);
        wrap.append(header, pre);
      }

      // Wrap wide tables in horizontal scroll container matching AgentMarkdown.kt
      for (const table of container.querySelectorAll('table')) {
        if (table.parentElement?.classList.contains('md-table-scroll')) continue;
        const scroller = document.createElement('div');
        scroller.className = 'md-table-scroll';
        table.replaceWith(scroller);
        scroller.appendChild(table);
      }

      enhanceRenderedLinks(container, { linkMetadata, isStreaming, onToast: onCopy });
      return;
    } catch {}
  }
  const p = document.createElement('p');
  p.style.whiteSpace = 'pre-wrap';
  p.textContent = text;
  container.appendChild(p);
}

// ---- Event & TurnGroupProjector Helpers (TurnTimelineModels.kt parity) ----
const HIDDEN_EVENT_TYPES = new Set([
  'approval_request', 'approval_response', 'privileged_batch_request', 'privileged_batch_response',
  'privileged_exec_result', 'approved_action_batch_request', 'approved_action_batch_response',
  'approved_action_state', 'run_regenerate', 'run_terminal', 'context_barrier',
]);

const PROCESS_ONLY_TYPES = new Set([
  'thinking_block', 'collapsed_block', 'thinking', 'reasoning',
  'tool_use', 'tool_result', 'operation',
]);

function extractEventText(ev) {
  for (const key of ['content', 'text', 'delta', 'bodyMarkdown', 'body', 'detail', 'output', 'message']) {
    if (typeof ev?.[key] === 'string' && ev[key].length > 0) return ev[key];
  }
  return '';
}

function eventSeq(ev) {
  for (const k of ['endSeq', 'seq', 'startSeq']) {
    if (Number.isInteger(ev?.[k]) && ev[k] > 0) return ev[k];
  }
  return 0;
}

function isUserEvent(ev) {
  const type = String(ev?.type || '').toLowerCase();
  const role = String(ev?.role || (type === 'user_message' ? 'user' : '')).toLowerCase();
  return role === 'user' || type === 'user_message';
}

function isNoticeEvent(ev) {
  const type = String(ev?.type || '').toLowerCase();
  const role = String(ev?.role || '').toLowerCase();
  return type === 'status' || role === 'system';
}

function isProcessOnlyEvent(ev) {
  const type = String(ev?.type || '').toLowerCase();
  return PROCESS_ONLY_TYPES.has(type);
}

function isPlanEvent(ev) {
  return String(ev?.type || '').toLowerCase() === 'plan';
}

function isAsyncMessageEvent(ev) {
  if (!ev || isUserEvent(ev) || (ev.role && ev.role !== 'assistant')) return false;
  return String(ev.messageDelivery || ev.delivery || '').toLowerCase() === 'async'
    || Boolean(ev.asyncQuestions?.length)
    || ev.type === 'async_question' || ev.type === 'request_user_input_async';
}

function asyncMessageKey(ev) {
  return String(ev.asyncQuestionMessageId || ev.canonicalMessageId || ev.providerMessageId
    || ev.itemId || ev.id || ev.messageId || eventSeq(ev) || ev.requestId);
}

function isAssistantMessageEvent(ev) {
  if (isUserEvent(ev) || isNoticeEvent(ev) || isProcessOnlyEvent(ev) || isPlanEvent(ev) || isAsyncMessageEvent(ev)) return false;
  const text = extractEventText(ev);
  const atts = Array.isArray(ev?.attachments) ? ev.attachments : [];
  return Boolean(text.trim() || atts.length > 0);
}

function normalizePlanComparisonText(value) {
  return String(value || '').replace(/<\/?proposed_plan>/gi, '').replace(/\s+/g, ' ').trim();
}

function isFinalAnswerPhase(ev) {
  const phase = String(ev?.messagePhase || ev?.phase || ev?.metadata?.messagePhase || '').toLowerCase();
  return phase === 'final_answer' || phase === 'final';
}

/**
 * Exact port of TurnGroupProjector + splitTurnEntries (TurnTimelineModels.kt:204-253, 332-543).
 * Groups events into turns anchored by each user prompt. Within each turn, finds the final
 * assistant reply and collapses all preceding thinking rows, tool operations, AND intermediate
 * assistant commentary into processEntries under a single quiet "处理过程 >" toggle!
 */
function projectTurnGroups(events, isSessionWorking) {
  const rawVisible = (events || []).filter((ev) => !HIDDEN_EVENT_TYPES.has(String(ev?.type || '').toLowerCase()));
  const planBodiesByRun = new Map();
  const mergedPlanByKey = new Map();
  const coalesced = [];
  for (const ev of rawVisible) {
    // Keep process history in the run inspector. Never project shell output
    // (which can have role=system) into the chat transcript as a notice.
    if ((isProcessOnlyEvent(ev) || ev.type === 'codex_summary_title')
        && !ev.attachments?.length && !isAsyncMessageEvent(ev)) continue;
    if (isPlanEvent(ev)) {
      const intent = String(ev.planIntent || '').trim().toLowerCase() || 'proposal';
      const pid = String(ev.planId || ev.artifactId || ev.id || '').trim();
      const rid = String(ev.runId || '').trim();
      const body = normalizePlanComparisonText(ev.bodyMarkdown || extractEventText(ev));
      if (rid && body && intent !== 'progress') {
        if (!planBodiesByRun.has(rid)) planBodiesByRun.set(rid, new Set());
        planBodiesByRun.get(rid).add(body);
      }
      const key = pid ? (intent === 'progress' ? `progress:${rid}:${pid}` : `proposal:${pid}`) : '';
      if (key && mergedPlanByKey.has(key)) {
        const idx = mergedPlanByKey.get(key);
        const prev = coalesced[idx];
        coalesced[idx] = {
          ...prev,
          ...ev,
          seq: prev.seq || ev.seq,
          bodyMarkdown: String(ev.bodyMarkdown || '').trim() ? ev.bodyMarkdown : (prev.bodyMarkdown || ''),
          items: Array.isArray(ev.items) && ev.items.length ? ev.items : (prev.items || []),
          title: String(ev.title || '').trim() || prev.title || '',
        };
        continue;
      }
      if (key) mergedPlanByKey.set(key, coalesced.length);
    }
    coalesced.push(ev);
  }
  const visible = coalesced.filter((ev) => {
    if (!isAssistantMessageEvent(ev)) return true;
    const rid = String(ev.runId || '').trim();
    const bodies = rid ? planBodiesByRun.get(rid) : null;
    if (!bodies) return true;
    const rawMsg = extractEventText(ev);
    if (bodies.has(normalizePlanComparisonText(rawMsg))) return false;
    const tagged = String(rawMsg || '').match(/<proposed_plan\b[^>]*>([\s\S]*?)<\/proposed_plan>/i);
    if (tagged && bodies.has(normalizePlanComparisonText(tagged[1]))) return false;
    return true;
  });
  const rawTurns = [];
  let current = null;

  for (let i = 0; i < visible.length; i += 1) {
    const ev = visible[i];
    if (isUserEvent(ev)) {
      const text = extractEventText(ev);
      const attachments = Array.isArray(ev?.attachments) ? ev.attachments : [];
      if (!text.trim() && !attachments.length) continue;
      current = {
        key: ev.id || ev.requestId || `turn-${i}`,
        userEvent: ev,
        userText: text,
        userRequestId: ev.requestId || '',
        userAttachments: attachments,
        entries: [],
      };
      rawTurns.push(current);
    } else {
      if (!current) {
        current = {
          key: `turn-leading-${i}`,
          userEvent: null,
          userText: '',
          userRequestId: '',
          userAttachments: [],
          entries: [],
        };
        rawTurns.push(current);
      }
      current.entries.push(ev);
    }
  }

  return rawTurns.map((turn, turnIdx) => {
    const isLastTurn = turnIdx === rawTurns.length - 1;
    const isTurnActive = isLastTurn && isSessionWorking;
    const entries = turn.entries;

    // Locate finalIndex: prefer explicit final_answer phase, else when settled use last assistant message
    let finalIndex = -1;
    for (let j = entries.length - 1; j >= 0; j -= 1) {
      if (isAssistantMessageEvent(entries[j]) && isFinalAnswerPhase(entries[j])) {
        finalIndex = j;
        break;
      }
    }
    if (finalIndex === -1 && !isTurnActive) {
      for (let j = entries.length - 1; j >= 0; j -= 1) {
        if (isAssistantMessageEvent(entries[j])) {
          finalIndex = j;
          break;
        }
      }
    }

    const processEntries = [];
    const outsideEntries = [];

    if (finalIndex >= 0) {
      for (let j = 0; j < entries.length; j += 1) {
        const entry = entries[j];
        if (j < finalIndex) {
          if (isPlanEvent(entry) || isAsyncMessageEvent(entry)) {
            outsideEntries.push(entry);
          } else if (isNoticeEvent(entry)) {
            if (extractEventText(entry).trim()) outsideEntries.push(entry);
          } else {
            processEntries.push(entry);
          }
        } else {
          outsideEntries.push(entry);
        }
      }
    } else {
      // Turn has no assistant final_answer bubble yet (or only a Plan card)
      for (const entry of entries) {
        if (isPlanEvent(entry) || isAsyncMessageEvent(entry)) {
          outsideEntries.push(entry);
        } else if (isNoticeEvent(entry)) {
          if (extractEventText(entry).trim()) outsideEntries.push(entry);
        } else {
          processEntries.push(entry);
        }
      }
    }

    return {
      ...turn,
      isLastTurn,
      isTurnActive,
      processEntries,
      outsideEntries,
    };
  });
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return n > 0 ? `${n} B` : '';
}

function normalizeEffortLevels(modelMeta, toolEffortLevels = null) {
  const capLevels = Array.isArray(modelMeta?.capabilities?.effort?.levels) && modelMeta.capabilities.effort.levels.length
    ? modelMeta.capabilities.effort.levels
    : null;
  const raw = Array.isArray(modelMeta?.effortLevels) && modelMeta.effortLevels.length
    ? modelMeta.effortLevels
    : capLevels || (Array.isArray(toolEffortLevels) && toolEffortLevels.length ? toolEffortLevels : null);
  if (!raw) {
    return DEFAULT_EFFORT_KEYS.map((id) => ({ id, label: t(`chat.effort.${id}`) }));
  }
  const keyMap = { low: 'low', medium: 'medium', high: 'high', max: 'max', xhigh: 'max', persistent: 'persistent' };
  return raw.map((item) => {
    const id = typeof item === 'string' ? item : String(item?.id || item?.value || 'medium');
    const mapped = keyMap[id.toLowerCase()];
    const lbl = mapped ? t(`chat.effort.${mapped}`) : (typeof item === 'string' ? id : (item?.label || id));
    return { id, label: lbl };
  });
}

function normalizeModelEntry(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    const id = entry.trim();
    return id ? { id, label: id, effortLevels: null, supportsFast: false } : null;
  }
  const id = String(entry.id || entry.model || '').trim();
  if (!id) return null;
  const label = String(entry.label || entry.displayName || entry.name || id).trim() || id;
  const effortLevels = Array.isArray(entry.effortLevels) && entry.effortLevels.length
    ? entry.effortLevels
    : (Array.isArray(entry.capabilities?.effort?.levels) && entry.capabilities.effort.levels.length
      ? entry.capabilities.effort.levels
      : null);
  const supportsFast = Boolean(
    entry.supportsFast
    || entry.fastModeSupported
    || entry.supportsFastResponses
    || entry.capabilities?.serviceTier?.supportsFast
    || (Array.isArray(entry.capabilities?.serviceTier?.values) && entry.capabilities.serviceTier.values.includes('fast'))
  );
  return {
    ...entry,
    id,
    label,
    effortLevels,
    supportsFast,
  };
}

function extractModelsFromApiResponse(data) {
  const seen = new Set();
  const models = [];
  const pushList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const raw of arr) {
      const norm = normalizeModelEntry(raw);
      if (!norm || seen.has(norm.id)) continue;
      seen.add(norm.id);
      models.push(norm);
    }
  };
  pushList(data?.models);
  pushList(data?.catalog?.models);
  if (Array.isArray(data?.catalogs)) {
    for (const cat of data.catalogs) pushList(cat?.models);
  }
  const defaultModel = String(data?.defaultModel || data?.catalog?.defaultModel || models[0]?.id || '').trim();
  const effortLevels = Array.isArray(data?.effortLevels) && data.effortLevels.length
    ? data.effortLevels
    : null;
  return { models, defaultModel, effortLevels, reasoning: data?.reasoning || null };
}

function resolveSpeechLang(locale) {
  const map = {
    en: 'en-US',
    'zh-CN': 'zh-CN',
    'zh-TW': 'zh-TW',
    ja: 'ja-JP',
    ko: 'ko-KR',
    fr: 'fr-FR',
    es: 'es-ES',
  };
  return map[locale] || 'en-US';
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function computeFileSha256Hex(file) {
  const buf = await file.arrayBuffer();
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return bytesToHex(new Uint8Array(digest));
}

function normalizeApprovalEntry(raw, fallbackRunId = '') {
  if (!raw || typeof raw !== 'object') return null;
  const approvalId = String(raw.approvalId || raw.id || '').trim();
  if (!approvalId) return null;
  const status = String(raw.status || raw.state || '').trim().toLowerCase();
  if (['approved', 'denied', 'declined', 'cancelled', 'canceled', 'responded', 'resolved'].includes(status)) {
    return null;
  }
  return {
    ...raw,
    questions: raw.questions ?? raw.params?.questions ?? raw.params?.input?.questions,
    isBlocking: raw.isBlocking ?? raw.params?.isBlocking ?? true,
    approvalId,
    runId: String(raw.runId || fallbackRunId || '').trim(),
  };
}

function isBlockingApproval(apr) {
  return !(apr.isBlocking === false && (apr.kind === 'question' || apr.questions?.length));
}

function extractPendingApprovalsFromSnapshot(data, activeRun, events) {
  const resolvedIds = new Set();
  for (const ev of (Array.isArray(events) ? events : [])) {
    if (ev?.type === 'approval_response') {
      const id = String(ev.approvalId || '').trim();
      if (id) resolvedIds.add(id);
    }
  }
  const fallbackRunId = String(
    activeRun?.id
    || activeRun?.runId
    || data?.runActivity?.runId
    || data?.session?.activity?.run?.id
    || '',
  ).trim();
  const byId = new Map();
  const push = (raw) => {
    const norm = normalizeApprovalEntry(raw, fallbackRunId);
    if (!norm || resolvedIds.has(norm.approvalId)) return;
    byId.set(norm.approvalId, norm);
  };
  if (Array.isArray(data?.pendingApprovals)) data.pendingApprovals.forEach(push);
  else if (data?.pendingApproval) push(data.pendingApproval);
  if (Array.isArray(activeRun?.pendingApprovals)) activeRun.pendingApprovals.forEach(push);
  if (Array.isArray(activeRun?.appServerPendingApprovals)) activeRun.appServerPendingApprovals.forEach(push);
  if (Array.isArray(data?.runActivity?.pendingApprovals)) data.runActivity.pendingApprovals.forEach(push);
  for (const ev of (Array.isArray(events) ? events : [])) {
    if (ev?.type === 'approval_request') push(ev);
  }
  return [...byId.values()];
}

function extractAsyncQuestionsFromEvents(events, acceptedAnswers) {
  const answeredMap = new Map(acceptedAnswers);
  const list = Array.isArray(events) ? events : [];
  for (const ev of list) {
    if (Array.isArray(ev?.asyncQuestionReplies)) {
      for (const rep of ev.asyncQuestionReplies) {
        const qid = String(rep?.questionItemId || rep?.id || '').trim();
        const ans = String(rep?.answer ?? rep?.value ?? rep?.text ?? '').trim();
        if (qid && ans) answeredMap.set(qid, ans);
      }
    }
    if (Array.isArray(ev?.answeredQuestionItemIds)) {
      for (const qid of ev.answeredQuestionItemIds) {
        const key = String(qid || '').trim();
        if (key && !answeredMap.has(key)) answeredMap.set(key, '');
      }
    }
  }
  const groups = new Map();
  for (const ev of list) {
    if (!isAsyncMessageEvent(ev)) continue;
    const msgId = asyncMessageKey(ev);
    const rawItems = Array.isArray(ev?.asyncQuestions)
      ? ev.asyncQuestions
      : (ev?.type === 'async_question' || ev?.type === 'request_user_input_async')
        ? (Array.isArray(ev.questions) ? ev.questions : [ev])
        : null;
    if (!rawItems?.length) {
      if (!extractEventText(ev).trim() && !ev.attachments?.length) continue;
      const key = `followup:${msgId}`;
      groups.set(msgId, { key, event: ev, followup: true, items: [{ id: key, promptText: '', options: [], answered: answeredMap.has(key) }] });
      continue;
    }
    const items = rawItems.map((q, idx) => {
      const id = String(q?.questionItemId || q?.id || q?.itemId || JSON.stringify(['request_user_input_async', msgId, q?.index ?? idx]));
      const promptText = String(q?.question || q?.prompt || q?.title || q?.header || '').trim();
      const options = Array.isArray(q?.options)
        ? q.options.map((opt) => (typeof opt === 'string'
          ? { label: opt, value: opt, description: '' }
          : {
            label: String(opt?.label || opt?.value || opt?.text || '').trim(),
            value: String(opt?.value || opt?.label || opt?.text || '').trim(),
            description: String(opt?.description || '').trim(),
          })).filter((o) => o.label)
        : [];
      const answered = Boolean(q?.answered || q?.isAnswered || q?.status === 'answered' || answeredMap.has(id));
      const answeredText = String(q?.answeredText || q?.answer || answeredMap.get(id) || '').trim();
      return {
        id,
        header: String(q?.header || '').trim(),
        promptText: promptText || String(q?.header || 'Question'),
        options,
        multiSelect: Boolean(q?.multiSelect || q?.allowMultiple),
        isSecret: Boolean(q?.isSecret || q?.secret),
        answered,
        answeredText,
      };
    }).filter((q) => q.promptText);
    if (items.length) {
      groups.set(msgId, { key: `aq-${msgId}`, event: ev, items });
    }
  }
  return [...groups.values()];
}

export function createNativeChatController({
  mountEl,
  getTransport,
  getActiveComputer,
  getActiveProjectId,
  getProjects,
  getAccountPolicy = () => 'full-auto',
  getLinkPreviewEnabled = () => true,
  onSessionStateChange,
  onSessionError,
  onCatalogDirty,
  onToast,
  onOpenSheet,
  onCloseSheet,
  onOpenWorkspacePage,
  onOpenAgentsPage,
  onOpenConnectorsPage,
  onVoiceListeningChange,
  onOpenSessionId,
}) {
  const ctx = {
    sessionId: '',
    sessionMeta: null,
    events: [],
    latestSeq: 0,
    earliestSeq: 0,
    hasOlder: false,
    loadingInitial: false,
    loadingOlder: false,
    loadError: '',

    // Live run state
    runStatus: 'idle', // idle | running | waiting | failed | completed
    activeRunId: '',
    runStartedAt: 0,
    runEndedAt: 0,
    totalTokens: 0,
    streamingText: '',
    pendingApprovals: [],
    asyncQuestionGroups: [],
    acceptedAsyncAnswers: new Map(),
    asyncQuestionAttempts: new Map(),
    submittingAsyncQuestionKeys: new Set(),
    submittingPlanIds: new Set(),
    expandedAnsweredQuestions: new Set(),
    approvalDrafts: new Map(),
    asyncQuestionDrafts: new Map(),
    stepTraces: [],
    currentAction: '',
    revealedAction: '',
    changedFiles: [],
    liveProgressText: '',
    optimisticTurns: [],

    // Android AgentComposer state
    draftText: '',
    attachments: [],
    sending: false,
    editingRequestId: '',
    composerExpanded: false,
    composerFullscreen: false,
    planMode: false,
    sessionGoalMode: false,
    fastResponses: false,
    voiceListening: false,
    voiceRecognition: null,
    voiceBaseDraft: '',
    popoverMode: null, // null | 'effort' | 'tools' | 'models'
    toolsCatalog: [],
    modelsByTool: new Map(), // toolId -> { models, defaultModel, effortLevels, reasoning, loading, loaded, error }
    selectedTool: '',
    selectedModel: '',
    selectedEffort: 'medium',
    selectedRiskMode: '',
    selectedRiskModeExplicit: false,

    // Timeline UI state
    followTail: true,
    expandedUserMsgs: new Set(),
    expandedProcessGroups: new Set(),
    expandedThinkingRows: new Set(),
    activeContextMenu: null,
    pollTimer: null,
    deltaInFlight: false,
    pendingRuntimePersist: null,
    openGeneration: 0,
  };

  const linkPreviewCache = new Map(); // `${instanceId}:${url}` -> meta | null
  const linkPreviewInFlight = new Map(); // `${instanceId}:${url}` -> Promise

  function linkCacheKey(url) {
    const instanceId = getActiveComputer?.()?.instanceId || 'default';
    return `${instanceId}:${url}`;
  }

  function scheduleContainerLinkPreviews(container, existingMetaMap = new Map()) {
    if (!container || !getLinkPreviewEnabled?.()) return;
    const candidates = extractPreviewCandidateUrlsFromContainer(container, 3)
      .filter((url) => !existingMetaMap.has(url));
    if (candidates.length === 0) return;

    const cachedApply = new Map();
    const pendingFetch = [];
    for (const url of candidates) {
      const key = linkCacheKey(url);
      if (linkPreviewCache.has(key)) {
        const hit = linkPreviewCache.get(key);
        if (hit) cachedApply.set(url, hit);
      } else {
        pendingFetch.push(url);
      }
    }
    if (cachedApply.size > 0) {
      applyLinkMetadataToRenderedDom(container, cachedApply, (msg) => onToast?.(msg));
    }
    if (pendingFetch.length === 0) return;

    const transport = getTransport?.();
    if (!transport?.fetch) return;

    const batchKey = pendingFetch.map((u) => linkCacheKey(u)).join('|');
    let reqPromise = linkPreviewInFlight.get(batchKey);
    if (!reqPromise) {
      reqPromise = (async () => {
        try {
          const resp = await transport.fetch('/api/link-preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ urls: pendingFetch }),
          });
          if (!resp.ok) return new Map();
          const data = await resp.json();
          const items = data?.items && typeof data.items === 'object' ? data.items : {};
          const resolved = new Map();
          for (const url of pendingFetch) {
            const entry = items[url];
            const key = linkCacheKey(url);
            if (entry && entry.status === 'ok') {
              linkPreviewCache.set(key, entry);
              resolved.set(url, entry);
            } else {
              linkPreviewCache.set(key, null);
            }
            while (linkPreviewCache.size > 200) {
              linkPreviewCache.delete(linkPreviewCache.keys().next().value);
            }
          }
          return resolved;
        } catch {
          return new Map();
        } finally {
          linkPreviewInFlight.delete(batchKey);
        }
      })();
      linkPreviewInFlight.set(batchKey, reqPromise);
    }
    reqPromise.then((resolved) => {
      if (resolved.size > 0 && container.isConnected) {
        applyLinkMetadataToRenderedDom(container, resolved, (msg) => onToast?.(msg));
      }
    });
  }

  void ensureMarkedLoaded().then((m) => {
    if (m && ctx.events?.length && mountEl.isConnected) {
      renderTimeline();
    }
  });

  // ---- Build Permanent Android ChatSurface DOM ----
  mountEl.replaceChildren();
  mountEl.className = 'native-chat-root';

  const timelineScroll = document.createElement('div');
  timelineScroll.className = 'chat-timeline-scroll pane-scroll';

  const timelineInner = document.createElement('div');
  timelineInner.className = 'chat-timeline-inner';
  timelineScroll.appendChild(timelineInner);

  // Layer 1.5 Bottom: ChatBottomGradientMask
  const bottomGradientMask = document.createElement('div');
  bottomGradientMask.className = 'chat-bottom-gradient-mask';
  bottomGradientMask.setAttribute('aria-hidden', 'true');

  // Android ScrollToBottomFab (40px pure circle with 18px ChevronDown)
  const scrollBottomFab = document.createElement('button');
  scrollBottomFab.type = 'button';
  scrollBottomFab.className = 'scroll-bottom-fab';
  scrollBottomFab.hidden = true;
  scrollBottomFab.setAttribute('aria-label', t('chat.scroll_bottom'));
  scrollBottomFab.appendChild(createIconSvg('chevron-down', 18));
  scrollBottomFab.addEventListener('click', () => {
    ctx.followTail = true;
    scrollBottomFab.hidden = true;
    scrollToBottom(true);
  });

  // ---- Android AgentComposer (2-State Morphing Glass Capsule) ----
  const composerHost = document.createElement('div');
  composerHost.className = 'agent-composer-host';

  const composerFrame = document.createElement('div');
  composerFrame.className = 'agent-composer-frame';

  // Popover backdrop + Anchored EffortSliderPopover / RuntimePickerPopover
  const popoverBackdrop = document.createElement('div');
  popoverBackdrop.className = 'composer-popover-backdrop';
  popoverBackdrop.hidden = true;
  popoverBackdrop.addEventListener('click', () => closePopover());

  const popoverEl = document.createElement('div');
  popoverEl.className = 'composer-popover';
  popoverEl.hidden = true;

  // Edit-resend banner
  const editBanner = document.createElement('div');
  editBanner.className = 'composer-edit-banner';
  editBanner.hidden = true;
  const editBannerText = document.createElement('span');
  editBannerText.textContent = t('chat.editing_banner');
  const editCancelBtn = document.createElement('button');
  editCancelBtn.type = 'button';
  editCancelBtn.className = 'text-action-btn';
  editCancelBtn.textContent = t('chat.cancel');
  editCancelBtn.addEventListener('click', () => {
    ctx.editingRequestId = '';
    ctx.draftText = '';
    textarea.value = '';
    ctx.composerExpanded = false;
    syncComposerHeight();
    renderComposerControls();
  });
  editBanner.append(editBannerText, editCancelBtn);

  const composerShell = document.createElement('div');
  composerShell.className = 'agent-composer-shell';
  composerShell.dataset.expanded = 'false';
  composerShell.dataset.fullscreen = 'false';
  composerShell.dataset.hasRightAction = 'false';
  composerShell.dataset.planMode = 'false';
  composerShell.dataset.voiceActive = 'false';

  // Inline / Fullscreen Header (OpposingCornersIcon when >= 4 lines)
  const inlineHeader = document.createElement('div');
  inlineHeader.className = 'composer-inline-header';
  inlineHeader.hidden = true;
  const fsTitle = document.createElement('span');
  fsTitle.className = 'popover-title';
  fsTitle.textContent = '';
  const fsToggleBtn = document.createElement('button');
  fsToggleBtn.type = 'button';
  fsToggleBtn.className = 'composer-plus-btn';
  fsToggleBtn.style.height = '34px';
  fsToggleBtn.title = t('chat.fullscreen_edit');
  fsToggleBtn.setAttribute('aria-label', t('chat.fullscreen_edit'));
  fsToggleBtn.appendChild(createIconSvg('expand', 16));
  fsToggleBtn.addEventListener('click', () => {
    ctx.composerFullscreen = !ctx.composerFullscreen;
    renderComposerControls();
    requestAnimationFrame(() => textarea.focus());
  });
  inlineHeader.append(fsTitle, fsToggleBtn);

  // Attachment draft tray
  const attachStrip = document.createElement('div');
  attachStrip.className = 'composer-attach-strip';
  attachStrip.hidden = true;

  const composerBody = document.createElement('div');
  composerBody.className = 'composer-body';

  // Editor Wrap
  const editorWrap = document.createElement('div');
  editorWrap.className = 'composer-editor-wrap';

  const textarea = document.createElement('textarea');
  textarea.className = 'composer-textarea';
  textarea.rows = 1;
  textarea.placeholder = t('chat.composer_prompt');
  textarea.setAttribute('aria-label', t('chat.composer_prompt'));
  textarea.addEventListener('focus', () => {
    if (!ctx.composerExpanded) {
      ctx.composerExpanded = true;
      renderComposerControls();
    }
  });
  textarea.addEventListener('input', () => {
    ctx.draftText = textarea.value;
    if (ctx.draftText.length > 0 && !ctx.composerExpanded) {
      ctx.composerExpanded = true;
    }
    syncComposerHeight();
    renderComposerControls();
  });
  let isComposingText = false;
  let lastCompositionEndAt = 0;
  textarea.addEventListener('compositionstart', () => {
    isComposingText = true;
  });
  textarea.addEventListener('compositionend', () => {
    isComposingText = false;
    lastCompositionEndAt = Date.now();
  });
  textarea.addEventListener('keydown', (e) => {
    const recentlyComposed = isComposingText || e.keyCode === 229 || (lastCompositionEndAt && Date.now() - lastCompositionEndAt < 60);
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !recentlyComposed && window.innerWidth >= 768 && !ctx.composerFullscreen) {
      e.preventDefault();
      void handlePrimaryAction();
    } else if (e.key === 'Escape') {
      if (ctx.voiceListening) {
        stopVoiceCapture({ commit: false });
      } else if (ctx.popoverMode) {
        closePopover();
      } else if (ctx.composerFullscreen) {
        ctx.composerFullscreen = false;
        renderComposerControls();
      } else if (ctx.editingRequestId) {
        ctx.editingRequestId = '';
        renderComposerControls();
      } else if (!ctx.draftText.trim() && !ctx.attachments.length && !ctx.planMode) {
        ctx.composerExpanded = false;
        textarea.blur();
        renderComposerControls();
      }
    }
  });
  textarea.addEventListener('paste', (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) addAttachmentFiles(files);
  });
  editorWrap.appendChild(textarea);

  // Clicking collapsed composer body expands and focuses editor
  editorWrap.addEventListener('click', () => {
    if (!ctx.composerExpanded) {
      ctx.composerExpanded = true;
      renderComposerControls();
      requestAnimationFrame(() => textarea.focus());
    }
  });

  // Hidden image & file pickers (invoked by ComposerActionSheet tiles)
  const imageInput = document.createElement('input');
  imageInput.type = 'file';
  imageInput.accept = 'image/*';
  imageInput.multiple = true;
  imageInput.hidden = true;
  imageInput.addEventListener('change', () => {
    const files = [...(imageInput.files || [])];
    imageInput.value = '';
    if (files.length) addAttachmentFiles(files);
  });

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.addEventListener('change', () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    if (files.length) addAttachmentFiles(files);
  });

  // Bottom Action Rail (Android composer-action-rail: Plus + PlanModeBadge + Spacer + Speedometer + Microphone + Send/Stop)
  const actionRail = document.createElement('div');
  actionRail.className = 'composer-action-rail';

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'composer-plus-btn';
  plusBtn.title = t('chat.actions.title');
  plusBtn.setAttribute('aria-label', t('chat.actions.title'));
  plusBtn.appendChild(createIconSvg('new-chat', 19));
  plusBtn.addEventListener('click', () => openComposerActionSheet());

  // Exact Android PlanModeBadge (AgentUiComponents.kt:1866-1921: 34dp pill, "Plan" + 24dp circular close)
  const planBadge = document.createElement('div');
  planBadge.className = 'plan-mode-badge';
  planBadge.hidden = true;
  const planBadgeLabel = document.createElement('span');
  planBadgeLabel.textContent = t('chat.plan');
  const planBadgeClose = document.createElement('button');
  planBadgeClose.type = 'button';
  planBadgeClose.className = 'plan-mode-badge-close';
  planBadgeClose.setAttribute('aria-label', t('chat.cancel'));
  planBadgeClose.appendChild(createIconSvg('close', 12));
  planBadgeClose.addEventListener('click', (e) => {
    e.stopPropagation();
    ctx.planMode = false;
    if (ctx.sessionMeta) ctx.sessionMeta.interactionMode = 'agent';
    void persistSessionRuntime({ interactionMode: 'agent' });
    renderComposerControls();
  });
  planBadge.append(planBadgeLabel, planBadgeClose);

  const railSpacer = document.createElement('div');
  railSpacer.className = 'composer-rail-spacer';

  const runtimeChip = document.createElement('button');
  runtimeChip.type = 'button';
  runtimeChip.className = 'composer-runtime-chip';
  runtimeChip.title = t('chat.runtime_settings');
  runtimeChip.setAttribute('aria-label', t('chat.runtime_settings'));
  runtimeChip.addEventListener('click', (e) => {
    e.stopPropagation();
    if (ctx.popoverMode) closePopover();
    else openPopover('effort');
  });

  const speedoBtn = document.createElement('button');
  speedoBtn.type = 'button';
  speedoBtn.className = 'composer-speedometer-btn';
  speedoBtn.title = t('chat.thinking_effort');
  speedoBtn.setAttribute('aria-label', t('chat.thinking_effort'));
  speedoBtn.hidden = true;
  speedoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (ctx.popoverMode) closePopover();
    else openPopover('effort');
  });

  // Exact Android Microphone button (AgentUiComponents.kt:2144-2152: 48dp hit target, 20dp solid mic icon)
  const micBtn = document.createElement('button');
  micBtn.type = 'button';
  micBtn.className = 'composer-mic-btn';
  micBtn.title = t('chat.voice.start');
  micBtn.setAttribute('aria-label', t('chat.voice.start'));
  micBtn.appendChild(createIconSvg('microphone', 20));
  micBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    startVoiceCapture();
  });

  const sendHit = document.createElement('button');
  sendHit.type = 'button';
  sendHit.className = 'composer-send-hit';
  sendHit.hidden = true;
  sendHit.setAttribute('aria-label', t('chat.send_message'));
  const sendDisc = document.createElement('span');
  sendDisc.className = 'composer-send-disc';
  sendHit.appendChild(sendDisc);
  sendHit.addEventListener('click', () => { void handlePrimaryAction(); });

  actionRail.append(plusBtn, planBadge, railSpacer, runtimeChip, speedoBtn, micBtn, sendHit);

  // Exact Android VoiceCaptureActionRail (AgentUiComponents.kt:2622-2651)
  const voiceRail = document.createElement('div');
  voiceRail.className = 'composer-voice-rail';
  voiceRail.hidden = true;

  const voiceCancelBtn = document.createElement('button');
  voiceCancelBtn.type = 'button';
  voiceCancelBtn.className = 'voice-rail-cancel';
  voiceCancelBtn.setAttribute('aria-label', t('chat.voice.cancel'));
  voiceCancelBtn.appendChild(createIconSvg('close', 18));
  voiceCancelBtn.addEventListener('click', () => stopVoiceCapture({ commit: false }));

  const voiceWaveWrap = document.createElement('div');
  voiceWaveWrap.className = 'voice-wave-wrap';
  const voiceBars = document.createElement('div');
  voiceBars.className = 'voice-wave-bars';
  for (let i = 0; i < 9; i += 1) {
    const bar = document.createElement('span');
    bar.className = 'voice-wave-bar';
    bar.style.setProperty('--bar-idx', String(i));
    voiceBars.appendChild(bar);
  }
  const voiceStatusLabel = document.createElement('span');
  voiceStatusLabel.className = 'voice-status-label';
  voiceStatusLabel.textContent = t('chat.voice.listening');
  voiceWaveWrap.append(voiceBars, voiceStatusLabel);

  const voiceDoneBtn = document.createElement('button');
  voiceDoneBtn.type = 'button';
  voiceDoneBtn.className = 'composer-send-hit';
  voiceDoneBtn.setAttribute('aria-label', t('chat.voice.stop'));
  const voiceDoneDisc = document.createElement('span');
  voiceDoneDisc.className = 'composer-send-disc';
  voiceDoneDisc.appendChild(createIconSvg('check', 17));
  voiceDoneBtn.appendChild(voiceDoneDisc);
  voiceDoneBtn.addEventListener('click', () => stopVoiceCapture({ commit: true }));

  voiceRail.append(voiceCancelBtn, voiceWaveWrap, voiceDoneBtn);

  composerBody.append(editorWrap, actionRail, voiceRail);
  composerShell.append(inlineHeader, attachStrip, composerBody, imageInput, fileInput);
  composerFrame.append(popoverEl, editBanner, composerShell);
  composerHost.appendChild(composerFrame);

  mountEl.append(timelineScroll, bottomGradientMask, scrollBottomFab, popoverBackdrop, composerHost);

  // Clicking on the transcript while composer is empty collapses it smoothly back to 86% idle capsule!
  timelineScroll.addEventListener('pointerdown', () => {
    dismissContextMenu();
    if (ctx.popoverMode) closePopover();
    if (
      ctx.composerExpanded
      && !ctx.composerFullscreen
      && !ctx.voiceListening
      && !ctx.draftText.trim()
      && !ctx.attachments.length
      && !ctx.editingRequestId
      && !ctx.planMode
    ) {
      ctx.composerExpanded = false;
      textarea.blur();
      renderComposerControls();
    }
  });

  // Scroll tracking for smart follow-tail + ScrollToBottomFab + load-older
  let autoScrollIgnoreUntil = 0;
  timelineScroll.addEventListener('scroll', () => {
    const distFromBottom = timelineScroll.scrollHeight - timelineScroll.scrollTop - timelineScroll.clientHeight;
    const isNearBottom = distFromBottom < 72;
    if (isNearBottom) {
      autoScrollIgnoreUntil = 0;
      ctx.followTail = true;
    } else if (Date.now() > autoScrollIgnoreUntil) {
      ctx.followTail = false;
    }
    scrollBottomFab.hidden = ctx.followTail || timelineScroll.scrollHeight <= timelineScroll.clientHeight + 120;
    if (timelineScroll.scrollTop < 80 && ctx.hasOlder && !ctx.loadingOlder && ctx.sessionId) {
      void loadOlderEvents();
    }
  }, { passive: true });

  // ---- Voice Dictation (VoiceCaptureActionRail) ----
  function startVoiceCapture() {
    if (ctx.voiceListening) {
      stopVoiceCapture({ commit: true });
      return;
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      onToast?.(t('chat.voice.unsupported'));
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = resolveSpeechLang(getLocale());
      ctx.voiceBaseDraft = ctx.draftText;
      ctx.voiceRecognition = rec;
      ctx.voiceListening = true;
      ctx.composerExpanded = true;
      onVoiceListeningChange?.(true);
      renderComposerControls();

      rec.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i += 1) {
          transcript += event.results[i][0]?.transcript || '';
        }
        const prefix = ctx.voiceBaseDraft ? `${ctx.voiceBaseDraft.trimEnd()} ` : '';
        ctx.draftText = `${prefix}${transcript}`.trimStart();
        textarea.value = ctx.draftText;
        syncComposerHeight();
      };
      rec.onerror = () => {
        if (ctx.voiceListening) {
          onToast?.(t('chat.voice.error'));
          stopVoiceCapture({ commit: true });
        }
      };
      rec.onend = () => {
        if (ctx.voiceListening) {
          stopVoiceCapture({ commit: true });
        }
      };
      rec.start();
    } catch {
      ctx.voiceListening = false;
      ctx.voiceRecognition = null;
      onVoiceListeningChange?.(false);
      onToast?.(t('chat.voice.unsupported'));
      renderComposerControls();
    }
  }

  function stopVoiceCapture({ commit = true } = {}) {
    const rec = ctx.voiceRecognition;
    ctx.voiceRecognition = null;
    ctx.voiceListening = false;
    onVoiceListeningChange?.(false);
    if (rec) {
      try { rec.onend = null; rec.onerror = null; rec.stop(); } catch {}
    }
    if (!commit) {
      ctx.draftText = ctx.voiceBaseDraft;
      textarea.value = ctx.draftText;
    }
    syncComposerHeight();
    renderComposerControls();
    if (commit) requestAnimationFrame(() => textarea.focus());
  }

  // ---- Exact Android ComposerActionSheet (ChatComposerAddons.kt:173-560) ----
  function openComposerActionSheet() {
    closePopover();
    if (typeof onOpenSheet !== 'function') {
      fileInput.click();
      return;
    }
    onOpenSheet({
      title: t('chat.actions.title'),
      renderBody(container) {
        // 1. 2-column Quick Tiles: Images & Files
        const tileGrid = document.createElement('div');
        tileGrid.className = 'composer-action-tiles';

        const makeTile = (iconName, label, tintClass, onClick) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'composer-action-tile';
          const circle = document.createElement('span');
          circle.className = `composer-tile-icon ${tintClass}`;
          circle.appendChild(createIconSvg(iconName, 18));
          const lbl = document.createElement('span');
          lbl.className = 'composer-tile-label';
          lbl.textContent = label;
          btn.append(circle, lbl);
          btn.addEventListener('click', () => {
            onCloseSheet?.();
            onClick();
          });
          return btn;
        };

        tileGrid.append(
          makeTile('image', t('chat.actions.images'), 'tint-accent', () => imageInput.click()),
          makeTile('file', t('chat.actions.files'), 'tint-green', () => fileInput.click()),
        );
        container.appendChild(tileGrid);

        // 2. Group 1: Plan mode + Session goal (with Android AgentoSwitch)
        const group1 = document.createElement('div');
        group1.className = 'composer-action-group';

        const makeToggleRow = (iconName, label, checked, onChange) => {
          const row = document.createElement('div');
          row.className = 'composer-action-row';
          const iconWrap = document.createElement('span');
          iconWrap.className = 'composer-action-row-icon';
          iconWrap.appendChild(createIconSvg(iconName, 16));
          const lbl = document.createElement('span');
          lbl.className = 'composer-action-row-label';
          lbl.textContent = label;
          const sw = createAgentoSwitch(checked, onChange, label);
          row.addEventListener('click', () => sw.click());
          row.append(iconWrap, lbl, sw);
          return row;
        };

        group1.appendChild(makeToggleRow('edit', t('chat.actions.plan_mode'), ctx.planMode, (next) => {
          ctx.planMode = next;
          if (next) ctx.composerExpanded = true;
          void persistSessionRuntime({ interactionMode: next ? 'plan' : 'agent' });
          renderComposerControls();
        }));
        const d1 = document.createElement('div');
        d1.className = 'composer-action-divider';
        group1.appendChild(d1);
        group1.appendChild(makeToggleRow('target-arrow', t('chat.actions.session_goal'), ctx.sessionGoalMode, (next) => {
          ctx.sessionGoalMode = next;
          void persistSessionRuntime({ goal: { enabled: next } });
        }));
        container.appendChild(group1);

        // 3. Group 2: Agents & apps + Connectors
        const group2 = document.createElement('div');
        group2.className = 'composer-action-group';

        const makeNavRow = (iconName, label, onClick) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'composer-action-row is-clickable';
          const iconWrap = document.createElement('span');
          iconWrap.className = 'composer-action-row-icon';
          iconWrap.appendChild(createIconSvg(iconName, 16));
          const lbl = document.createElement('span');
          lbl.className = 'composer-action-row-label';
          lbl.textContent = label;
          const chev = document.createElement('span');
          chev.className = 'composer-action-row-chev';
          chev.appendChild(createIconSvg('chevron-right', 16));
          row.append(iconWrap, lbl, chev);
          row.addEventListener('click', () => {
            onCloseSheet?.();
            onClick();
          });
          return row;
        };

        group2.appendChild(makeNavRow('sparkle', t('chat.actions.agents'), () => {
          if (onOpenAgentsPage) onOpenAgentsPage();
          else if (onOpenWorkspacePage) onOpenWorkspacePage();
          else insertDraftPrefix('/');
        }));
        const d2 = document.createElement('div');
        d2.className = 'composer-action-divider';
        group2.appendChild(d2);
        group2.appendChild(makeNavRow('share', t('chat.actions.connectors'), () => {
          if (onOpenConnectorsPage) onOpenConnectorsPage();
          else if (onOpenWorkspacePage) onOpenWorkspacePage();
          else openPopover('tools');
        }));
        container.appendChild(group2);

        // 4. Horizontal Slash-Command Pills (/schedule, /grill-me, /learn)
        const slashRow = document.createElement('div');
        slashRow.className = 'composer-slash-pills';
        for (const cmd of SLASH_QUICK_COMMANDS) {
          const pill = document.createElement('button');
          pill.type = 'button';
          pill.className = 'composer-slash-pill';
          pill.textContent = cmd;
          pill.addEventListener('click', () => {
            onCloseSheet?.();
            insertDraftPrefix(`${cmd} `);
          });
          slashRow.appendChild(pill);
        }
        container.appendChild(slashRow);
      },
    });
  }

  function insertDraftPrefix(text) {
    const existing = ctx.draftText.trim();
    ctx.draftText = existing ? `${text}${existing}` : text;
    textarea.value = ctx.draftText;
    ctx.composerExpanded = true;
    syncComposerHeight();
    renderComposerControls();
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    });
  }

  function syncComposerHeight() {
    if (!ctx.composerExpanded || ctx.composerFullscreen) {
      textarea.style.height = '';
      return;
    }
    textarea.style.height = 'auto';
    const next = Math.min(142, Math.max(26, textarea.scrollHeight));
    textarea.style.height = `${next}px`;
  }

  function scrollToBottom(smooth = false) {
    autoScrollIgnoreUntil = Date.now() + (smooth ? 550 : 140);
    requestAnimationFrame(() => {
      timelineScroll.scrollTo({
        top: timelineScroll.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }

  function resolveProjectName() {
    const pid = ctx.sessionMeta?.projectId || getActiveProjectId?.() || '';
    if (!pid) return '';
    const list = getProjects?.() || [];
    return list.find((p) => p.id === pid)?.name || '';
  }

  function notifyOuterState() {
    onSessionStateChange?.({
      sessionId: ctx.sessionId,
      projectId: ctx.sessionMeta?.projectId || getActiveProjectId?.() || '',
      projectName: resolveProjectName(),
      title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || t('chat.new_conversation'),
      runStatus: ctx.runStatus,
      stepCount: ctx.stepTraces.length,
      fileCount: ctx.changedFiles.length,
      pendingApprovalsCount: ctx.pendingApprovals.length,
      activeRunId: ctx.activeRunId,
    });
  }

  // ---- Runtime / Tools & Models Catalog ----
  function getModelsEntryForTool(toolId) {
    const id = String(toolId || '').trim();
    if (!id) return null;
    return ctx.modelsByTool.get(id) || null;
  }

  function getModelsForTool(toolId) {
    const id = String(toolId || '').trim();
    const cached = getModelsEntryForTool(id);
    if (cached && Array.isArray(cached.models) && cached.models.length) {
      return cached.models;
    }
    const tool = ctx.toolsCatalog.find((tl) => tl.id === id);
    if (Array.isArray(tool?.models) && tool.models.length) {
      return tool.models.map(normalizeModelEntry).filter(Boolean);
    }
    return [];
  }

  async function loadModelsForTool(toolId, { refresh = false } = {}) {
    const id = String(toolId || '').trim();
    const transport = getTransport?.();
    if (!id || !transport?.isRealtimeConnected?.()) return [];
    const existing = ctx.modelsByTool.get(id);
    if (!refresh && existing?.loading) return existing.models || [];
    if (!refresh && existing?.loaded && existing.models.length > 0) return existing.models;

    ctx.modelsByTool.set(id, {
      models: existing?.models || [],
      defaultModel: existing?.defaultModel || '',
      effortLevels: existing?.effortLevels || null,
      reasoning: existing?.reasoning || null,
      loading: true,
      loaded: Boolean(existing?.loaded),
      error: '',
    });
    if (ctx.popoverMode === 'models' || ctx.popoverMode === 'effort') renderPopover();

    try {
      const query = `/api/models?tool=${encodeURIComponent(id)}${refresh ? '&refresh=1' : ''}`;
      const res = await transport.fetch(query, { method: 'GET', lane: 'bg' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json().catch(() => ({}));
      const parsed = extractModelsFromApiResponse(data);
      ctx.modelsByTool.set(id, {
        ...parsed,
        loading: false,
        loaded: true,
        error: '',
      });

      // Keep selectedModel aligned with the active tool's real catalog
      const activeToolId = ctx.selectedTool || ctx.sessionMeta?.tool || ctx.toolsCatalog[0]?.id || '';
      if (id === activeToolId && parsed.models.length > 0) {
        const hasCurrent = ctx.selectedModel && parsed.models.some((m) => m.id === ctx.selectedModel);
        if (!hasCurrent) {
          const sessionMatch = ctx.sessionMeta?.model && parsed.models.some((m) => m.id === ctx.sessionMeta.model)
            ? ctx.sessionMeta.model
            : '';
          ctx.selectedModel = sessionMatch || parsed.defaultModel || parsed.models[0].id;
        }
      }
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      return parsed.models;
    } catch (err) {
      const prev = ctx.modelsByTool.get(id);
      ctx.modelsByTool.set(id, {
        models: prev?.models || [],
        defaultModel: prev?.defaultModel || '',
        effortLevels: prev?.effortLevels || null,
        reasoning: prev?.reasoning || null,
        loading: false,
        loaded: true,
        error: err?.message || '',
      });
      if (ctx.popoverMode) renderPopover();
      return prev?.models || [];
    }
  }

  async function loadToolsCatalog({ refresh = false } = {}) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    if (refresh) ctx.modelsByTool.clear();
    try {
      const res = await transport.fetch('/api/tools', { method: 'GET', lane: 'bg' });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const rawList = Array.isArray(data?.tools) ? data.tools : [];
      const list = rawList
        .map((tl) => ({
          ...tl,
          id: String(tl?.id || '').trim(),
          label: String(tl?.label || tl?.name || tl?.id || '').trim(),
          models: Array.isArray(tl?.models) ? tl.models.map(normalizeModelEntry).filter(Boolean) : [],
        }))
        .filter((tl) => tl.id);
      if (list.length) {
        ctx.toolsCatalog = list;
        if (!ctx.selectedTool || !list.some((tl) => tl.id === ctx.selectedTool)) {
          const fromSession = ctx.sessionMeta?.tool && list.some((tl) => tl.id === ctx.sessionMeta.tool)
            ? ctx.sessionMeta.tool
            : '';
          ctx.selectedTool = fromSession || list[0].id || 'codex';
        }
        renderComposerControls();
        if (ctx.popoverMode) renderPopover();
        void loadModelsForTool(ctx.selectedTool, { refresh });
      }
    } catch {}
  }

  function resolveAccountDefaultRiskMode() {
    const raw = String(getAccountPolicy?.() || '').trim().toLowerCase();
    if (raw === 'approval') return 'recommended';
    if (raw === 'conservative-auto') return 'conservative-auto';
    if (raw === 'full-auto') return 'full-auto';
    return RISK_MODE_IDS.includes(raw) ? raw : 'full-auto';
  }

  function resolveEffectiveRiskMode() {
    if (ctx.selectedRiskMode && RISK_MODE_IDS.includes(ctx.selectedRiskMode)) {
      return ctx.selectedRiskMode;
    }
    return resolveAccountDefaultRiskMode();
  }

  function getSelectedToolMeta() {
    return ctx.toolsCatalog.find((tl) => tl.id === (ctx.selectedTool || ctx.sessionMeta?.tool)) || ctx.toolsCatalog[0] || null;
  }

  function getSelectedModelMeta() {
    const tool = getSelectedToolMeta();
    const toolId = tool?.id || ctx.selectedTool || ctx.sessionMeta?.tool || '';
    const models = getModelsForTool(toolId);
    const targetId = ctx.selectedModel || ctx.sessionMeta?.model;
    return models.find((m) => m.id === targetId) || models[0] || null;
  }

  function getEffortFraction() {
    const tool = getSelectedToolMeta();
    const entry = getModelsEntryForTool(tool?.id || ctx.selectedTool);
    const levels = normalizeEffortLevels(getSelectedModelMeta(), entry?.effortLevels);
    if (levels.length <= 1) return 0.5;
    const idx = levels.findIndex((l) => l.id.toLowerCase() === String(ctx.selectedEffort || 'medium').toLowerCase());
    const resolved = idx >= 0 ? idx : Math.min(1, levels.length - 1);
    return resolved / (levels.length - 1);
  }

  // ---- Composer Controls & Speedometer Popover ----
  function renderComposerControls() {
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    const showStop = ctx.runStatus === 'waiting' || (isWorking && !hasContent);
    const showSendAction = hasContent || isWorking || ctx.sending;
    const expanded = ctx.composerExpanded || ctx.composerFullscreen || hasContent || ctx.voiceListening || Boolean(ctx.popoverMode);

    composerShell.dataset.expanded = expanded ? 'true' : 'false';
    composerShell.dataset.fullscreen = ctx.composerFullscreen ? 'true' : 'false';
    composerShell.dataset.hasRightAction = showSendAction ? 'true' : 'false';
    composerShell.dataset.planMode = ctx.planMode ? 'true' : 'false';
    composerShell.dataset.voiceActive = ctx.voiceListening ? 'true' : 'false';
    editBanner.hidden = !ctx.editingRequestId;

    // Inline / fullscreen expand button when >= 4 lines or in fullscreen
    const lineCount = ctx.draftText.split('\n').length;
    const showInlineHeader = ctx.composerFullscreen || (expanded && (lineCount >= FULLSCREEN_LINE_THRESHOLD || textarea.scrollHeight >= 110));
    inlineHeader.hidden = !showInlineHeader;
    fsTitle.textContent = ctx.composerFullscreen ? t('chat.edit_message') : '';
    fsToggleBtn.replaceChildren(createIconSvg(ctx.composerFullscreen ? 'compress' : 'expand', 16));

    // Sync dynamic placeholder, aria-labels, and badges with active locale
    textarea.placeholder = t('chat.composer_prompt');
    textarea.setAttribute('aria-label', t('chat.composer_prompt'));
    editBannerText.textContent = t('chat.editing_banner');
    editCancelBtn.textContent = t('chat.cancel');
    planBadge.hidden = !ctx.planMode;
    planBadgeLabel.textContent = t('chat.plan');
    voiceStatusLabel.textContent = t('chat.voice.listening');
    voiceCancelBtn.setAttribute('aria-label', t('chat.voice.cancel'));
    voiceDoneBtn.setAttribute('aria-label', t('chat.voice.stop'));

    // Voice capture rail swaps in place of actionRail when listening
    actionRail.hidden = ctx.voiceListening;
    voiceRail.hidden = !ctx.voiceListening;

    // Compact runtime selector + speedometer stay accessible whenever not fullscreen
    const toolMeta = getSelectedToolMeta();
    const modelMeta = getSelectedModelMeta();
    const runtimeToolText = toolMeta?.label || ctx.selectedTool || '';
    const runtimeModelText = modelMeta?.label || ctx.selectedModel || '';
    const runtimeSummary = [runtimeToolText, runtimeModelText].filter(Boolean).join(' · ');
    runtimeChip.hidden = ctx.composerFullscreen || (!runtimeSummary && !ctx.toolsCatalog.length);
    if (!runtimeChip.hidden) {
      runtimeChip.textContent = runtimeSummary || t('chat.runtime_settings');
    }
    speedoBtn.hidden = ctx.composerFullscreen;
    if (!speedoBtn.hidden) {
      speedoBtn.replaceChildren(createSpeedometerSvg(getEffortFraction()));
    }

    // Microphone ALWAYS visible in both collapsed and expanded states (exact Android AgentComposer!)
    micBtn.hidden = ctx.composerFullscreen;

    // Send/Stop button ONLY appears when hasContent || working (exact Android AnimatedVisibility!)
    sendHit.hidden = !showSendAction;
    sendHit.disabled = ctx.sending;
    sendDisc.classList.toggle('is-stop', showStop);
    sendDisc.replaceChildren();
    if (showStop) {
      sendDisc.appendChild(createIconSvg('stop', 14));
      sendHit.setAttribute('aria-label', t('chat.stop_generating'));
      sendHit.title = t('chat.stop_generating');
    } else {
      sendDisc.appendChild(createIconSvg('triangle-send', expanded ? 18 : 16));
      sendHit.setAttribute('aria-label', t('chat.send_message'));
      sendHit.title = t('chat.send_message');
    }

    syncComposerHeight();
    renderAttachmentDrafts();
    requestAnimationFrame(() => {
      if (!composerHost.isConnected) return;
      const h = Math.max(76, Math.round(composerHost.getBoundingClientRect().height) + 12);
      scrollBottomFab.style.setProperty('--composer-clearance', `${h}px`);
    });
  }

  function openPopover(mode = 'effort') {
    ctx.composerExpanded = true;
    ctx.popoverMode = mode;
    popoverBackdrop.hidden = false;
    popoverEl.hidden = false;
    composerHost.classList.add('has-popover');
    if (!ctx.toolsCatalog.length) {
      void loadToolsCatalog();
    } else {
      const activeToolId = ctx.selectedTool || ctx.sessionMeta?.tool || ctx.toolsCatalog[0]?.id || '';
      if (activeToolId && !getModelsEntryForTool(activeToolId)?.loaded) {
        void loadModelsForTool(activeToolId);
      }
    }
    renderComposerControls();
    renderPopover();
  }

  function closePopover() {
    if (!ctx.popoverMode) return;
    ctx.popoverMode = null;
    popoverBackdrop.hidden = true;
    popoverEl.hidden = true;
    composerHost.classList.remove('has-popover');
  }

  // Exact Android 20dp rounded capsule track + 4dp stop dots + 32dp pure white circular thumb
  function buildAndroidEffortSlider(effortLevels, currentIdx, onChange, onCommit) {
    const wrap = document.createElement('div');
    wrap.className = 'effort-slider-wrap';

    const maxIdx = Math.max(1, effortLevels.length - 1);
    let activeIdx = Math.max(0, Math.min(maxIdx, currentIdx));

    const sliderHit = document.createElement('div');
    sliderHit.className = 'android-effort-slider';
    sliderHit.setAttribute('role', 'slider');
    sliderHit.setAttribute('tabindex', '0');
    sliderHit.setAttribute('aria-label', t('chat.thinking_effort'));
    sliderHit.setAttribute('aria-valuemin', '0');
    sliderHit.setAttribute('aria-valuemax', String(maxIdx));

    const track = document.createElement('div');
    track.className = 'android-effort-track';

    const fill = document.createElement('div');
    fill.className = 'android-effort-fill';
    track.appendChild(fill);

    const dotsWrap = document.createElement('div');
    dotsWrap.className = 'android-effort-dots';
    const dotEls = effortLevels.map((_, i) => {
      const dot = document.createElement('span');
      dot.className = 'android-effort-dot';
      dot.style.left = `${(i / maxIdx) * 100}%`;
      dotsWrap.appendChild(dot);
      return dot;
    });
    track.appendChild(dotsWrap);

    const thumb = document.createElement('div');
    thumb.className = 'android-effort-thumb';

    sliderHit.append(track, thumb);

    const stopsRow = document.createElement('div');
    stopsRow.className = 'effort-stops-row';
    const stopBtns = effortLevels.map((lv, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'effort-stop-label';
      btn.textContent = lv.label;
      btn.addEventListener('click', () => {
        setIdx(i, true);
      });
      stopsRow.appendChild(btn);
      return btn;
    });

    const paint = () => {
      const frac = activeIdx / maxIdx;
      const pct = frac * 100;
      fill.style.width = `${pct}%`;
      thumb.style.left = `calc(16px + (100% - 32px) * ${frac.toFixed(4)})`;
      sliderHit.setAttribute('aria-valuenow', String(activeIdx));
      sliderHit.setAttribute('aria-valuetext', effortLevels[activeIdx]?.label || '');
      dotEls.forEach((d, i) => d.classList.toggle('is-active', i <= activeIdx));
      stopBtns.forEach((b, i) => b.classList.toggle('is-selected', i === activeIdx));
    };

    const setIdx = (nextIdx, commitNow = false) => {
      const clamped = Math.max(0, Math.min(maxIdx, Math.round(nextIdx)));
      if (clamped !== activeIdx) {
        activeIdx = clamped;
        paint();
        onChange?.(effortLevels[activeIdx], activeIdx);
      }
      if (commitNow) onCommit?.(effortLevels[activeIdx], activeIdx);
    };

    const idxFromClientX = (clientX) => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return activeIdx;
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return Math.round(frac * maxIdx);
    };

    let dragging = false;
    sliderHit.addEventListener('pointerdown', (e) => {
      dragging = true;
      sliderHit.setPointerCapture?.(e.pointerId);
      setIdx(idxFromClientX(e.clientX), false);
    });
    sliderHit.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      setIdx(idxFromClientX(e.clientX), false);
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      sliderHit.releasePointerCapture?.(e.pointerId);
      onCommit?.(effortLevels[activeIdx], activeIdx);
    };
    sliderHit.addEventListener('pointerup', endDrag);
    sliderHit.addEventListener('pointercancel', endDrag);
    sliderHit.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        setIdx(activeIdx + 1, true);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        setIdx(activeIdx - 1, true);
      }
    });

    paint();
    wrap.append(sliderHit, stopsRow);
    return wrap;
  }

  function renderPopover() {
    popoverEl.replaceChildren();
    if (!ctx.popoverMode) return;

    const toolMeta = getSelectedToolMeta();
    const activeToolId = toolMeta?.id || ctx.selectedTool || ctx.sessionMeta?.tool || '';
    const modelsEntry = getModelsEntryForTool(activeToolId);
    const modelMeta = getSelectedModelMeta();
    const effortLevels = normalizeEffortLevels(modelMeta, modelsEntry?.effortLevels);

    if (ctx.popoverMode === 'effort') {
      const curIdx = Math.max(0, effortLevels.findIndex((l) => l.id.toLowerCase() === String(ctx.selectedEffort || 'medium').toLowerCase()));
      const curLevel = effortLevels[curIdx] || effortLevels[0];

      // 1. Thinking Effort Header + Custom 20dp/32dp Android Slider
      const head = document.createElement('div');
      head.className = 'popover-head';
      const title = document.createElement('span');
      title.className = 'popover-title';
      title.textContent = t('chat.thinking_effort');
      const sup = document.createElement('span');
      sup.className = 'popover-supporting';
      sup.textContent = curLevel?.label || '';
      head.append(title, sup);
      popoverEl.appendChild(head);

      if (effortLevels.length > 1) {
        popoverEl.appendChild(buildAndroidEffortSlider(
          effortLevels,
          curIdx,
          (next) => {
            if (!next) return;
            ctx.selectedEffort = next.id;
            sup.textContent = next.label;
            speedoBtn.replaceChildren(createSpeedometerSvg(getEffortFraction()));
          },
          () => {
            void persistSessionRuntime({ effort: ctx.selectedEffort });
          },
        ));
      }

      // Optional Fast Responses toggle (EffortSliderPopover.kt: when model supportsFast)
      if (modelMeta?.supportsFast || modelMeta?.fastModeSupported || modelMeta?.supportsFastResponses) {
        const divFast = document.createElement('div');
        divFast.className = 'popover-divider';
        popoverEl.appendChild(divFast);

        const fastRow = document.createElement('div');
        fastRow.className = 'popover-row';
        const fLbl = document.createElement('span');
        fLbl.textContent = t('chat.fast_responses');
        const fSwitch = createAgentoSwitch(ctx.fastResponses, (next) => {
          ctx.fastResponses = next;
          void persistSessionRuntime({ serviceTier: next ? 'fast' : '' });
        }, t('chat.fast_responses'));
        fastRow.append(fLbl, fSwitch);
        popoverEl.appendChild(fastRow);
      }

      // 2. Harness / Tool & Model Rows -> open Tools / Models pickers
      if (ctx.toolsCatalog.length > 0) {
        const divTool = document.createElement('div');
        divTool.className = 'popover-divider';
        popoverEl.appendChild(divTool);

        const toolRow = document.createElement('div');
        toolRow.className = 'popover-row';
        const tLbl = document.createElement('span');
        tLbl.textContent = t('chat.tool');
        const tPill = document.createElement('button');
        tPill.type = 'button';
        tPill.className = 'popover-model-pill';
        const tName = document.createElement('span');
        tName.textContent = toolMeta?.label || activeToolId || t('chat.choose_tool');
        tPill.append(tName, createIconSvg('chevron-down', 12));
        tPill.addEventListener('click', () => {
          ctx.popoverMode = 'tools';
          renderPopover();
        });
        toolRow.append(tLbl, tPill);
        popoverEl.appendChild(toolRow);
      }

      const div1 = document.createElement('div');
      div1.className = 'popover-divider';
      popoverEl.appendChild(div1);

      const modelRow = document.createElement('div');
      modelRow.className = 'popover-row';
      const mLbl = document.createElement('span');
      mLbl.textContent = t('chat.model');
      const mPill = document.createElement('button');
      mPill.type = 'button';
      mPill.className = 'popover-model-pill';
      const mName = document.createElement('span');
      mName.textContent = modelMeta?.label || ctx.selectedModel || toolMeta?.label || t('chat.default_model');
      mPill.append(mName, createIconSvg('chevron-down', 12));
      mPill.addEventListener('click', () => {
        ctx.popoverMode = 'models';
        if (activeToolId && !getModelsEntryForTool(activeToolId)?.loaded) {
          void loadModelsForTool(activeToolId);
        }
        renderPopover();
      });
      modelRow.append(mLbl, mPill);
      popoverEl.appendChild(modelRow);

      // 3. Approval Mode (4-way segment matching Android)
      const div2 = document.createElement('div');
      div2.className = 'popover-divider';
      popoverEl.appendChild(div2);

      const riskHead = document.createElement('div');
      riskHead.className = 'popover-head';
      const rTitle = document.createElement('span');
      rTitle.style.fontSize = '14px';
      rTitle.textContent = t('chat.approval_mode');
      const rHint = document.createElement('span');
      rHint.className = 'popover-supporting';
      rHint.textContent = t('chat.next_message');
      riskHead.append(rTitle, rHint);
      popoverEl.appendChild(riskHead);

      const riskGrid = document.createElement('div');
      riskGrid.className = 'risk-mode-grid';
      const activeRiskMode = resolveEffectiveRiskMode();
      for (const modeId of RISK_MODE_IDS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `risk-mode-btn${activeRiskMode === modeId ? ' is-selected' : ''}`;
        btn.textContent = t(`chat.risk.${modeId}`);
        btn.addEventListener('click', () => {
          ctx.selectedRiskMode = modeId;
          ctx.selectedRiskModeExplicit = true;
          void persistSessionRuntime({ riskMode: modeId });
          renderComposerControls();
          renderPopover();
        });
        riskGrid.appendChild(btn);
      }
      popoverEl.appendChild(riskGrid);
      const riskDesc = document.createElement('div');
      riskDesc.className = 'popover-supporting';
      riskDesc.style.marginTop = '8px';
      riskDesc.textContent = t(`chat.risk.${activeRiskMode}.desc`);
      popoverEl.appendChild(riskDesc);
      return;
    }

    if (ctx.popoverMode === 'models') {
      const head = document.createElement('div');
      head.className = 'popover-head';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'text-action-btn';
      backBtn.style.display = 'inline-flex';
      backBtn.style.alignItems = 'center';
      backBtn.style.gap = '4px';
      backBtn.append(createIconSvg('chevron-left', 14), document.createTextNode(toolMeta?.label || activeToolId || t('chat.choose_model')));
      backBtn.addEventListener('click', () => {
        ctx.popoverMode = ctx.toolsCatalog.length > 1 ? 'tools' : 'effort';
        renderPopover();
      });
      const headActions = document.createElement('div');
      headActions.style.display = 'inline-flex';
      headActions.style.alignItems = 'center';
      headActions.style.gap = '10px';
      if (activeToolId) {
        const refBtn = document.createElement('button');
        refBtn.type = 'button';
        refBtn.className = 'text-action-btn';
        refBtn.textContent = t('nav.refresh');
        refBtn.disabled = Boolean(modelsEntry?.loading);
        refBtn.addEventListener('click', () => {
          void loadModelsForTool(activeToolId, { refresh: true });
        });
        headActions.appendChild(refBtn);
      }
      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'text-action-btn';
      doneBtn.textContent = t('chat.done');
      doneBtn.addEventListener('click', () => {
        ctx.popoverMode = 'effort';
        renderPopover();
      });
      headActions.appendChild(doneBtn);
      head.append(backBtn, headActions);
      popoverEl.appendChild(head);

      const list = document.createElement('div');
      list.className = 'picker-list';
      const models = getModelsForTool(activeToolId);
      if (modelsEntry?.loading && !models.length) {
        const loadingEl = document.createElement('div');
        loadingEl.className = 'popover-supporting';
        loadingEl.style.padding = '10px 4px';
        loadingEl.textContent = t('chat.loading_models');
        list.appendChild(loadingEl);
      } else if (!models.length) {
        const empty = document.createElement('div');
        empty.className = 'popover-supporting';
        empty.style.padding = '8px 4px';
        empty.textContent = t('chat.no_models');
        list.appendChild(empty);
      } else {
        for (const m of models) {
          const selected = (ctx.selectedModel || modelMeta?.id) === m.id;
          const opt = document.createElement('button');
          opt.type = 'button';
          opt.className = `picker-option${selected ? ' is-selected' : ''}`;
          const lbl = document.createElement('span');
          lbl.textContent = m.label || m.id;
          opt.appendChild(lbl);
          if (selected) {
            const chk = document.createElement('span');
            chk.className = 'picker-option-check';
            chk.appendChild(createIconSvg('check', 18));
            opt.appendChild(chk);
          }
          opt.addEventListener('click', () => {
            ctx.selectedModel = m.id;
            void persistSessionRuntime({
              ...(activeToolId ? { tool: activeToolId } : {}),
              model: m.id,
            });
            ctx.popoverMode = 'effort';
            renderComposerControls();
            renderPopover();
          });
          list.appendChild(opt);
        }
      }
      popoverEl.appendChild(list);
      return;
    }

    if (ctx.popoverMode === 'tools') {
      const head = document.createElement('div');
      head.className = 'popover-head';
      const title = document.createElement('span');
      title.className = 'popover-title';
      title.textContent = t('chat.choose_tool');
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'text-action-btn';
      back.textContent = t('chat.done');
      back.addEventListener('click', () => { ctx.popoverMode = 'effort'; renderPopover(); });
      head.append(title, back);
      popoverEl.appendChild(head);

      const list = document.createElement('div');
      list.className = 'picker-list';
      for (const tl of ctx.toolsCatalog) {
        const selected = (ctx.selectedTool || toolMeta?.id) === tl.id;
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = `picker-option${selected ? ' is-selected' : ''}`;
        const lbl = document.createElement('span');
        lbl.textContent = tl.label || tl.id;
        opt.appendChild(lbl);
        if (selected) {
          const chk = document.createElement('span');
          chk.className = 'picker-option-check';
          chk.appendChild(createIconSvg('check', 18));
          opt.appendChild(chk);
        }
        opt.addEventListener('click', () => {
          ctx.selectedTool = tl.id;
          const cached = getModelsEntryForTool(tl.id);
          const firstModel = cached?.defaultModel || cached?.models?.[0]?.id || tl.models?.[0]?.id || '';
          ctx.selectedModel = firstModel;
          ctx.popoverMode = 'models';
          void persistSessionRuntime({
            tool: tl.id,
            ...(firstModel ? { model: firstModel } : {}),
          });
          renderComposerControls();
          renderPopover();
          void loadModelsForTool(tl.id).then((loadedModels) => {
            if (ctx.selectedTool === tl.id && !ctx.selectedModel && loadedModels.length > 0) {
              const chosen = getModelsEntryForTool(tl.id)?.defaultModel || loadedModels[0].id;
              ctx.selectedModel = chosen;
              void persistSessionRuntime({ tool: tl.id, model: chosen });
              renderComposerControls();
              if (ctx.popoverMode) renderPopover();
            }
          });
        });
        list.appendChild(opt);
      }
      popoverEl.appendChild(list);
    }
  }

  function renderAttachmentDrafts() {
    attachStrip.replaceChildren();
    attachStrip.hidden = ctx.attachments.length === 0;
    for (const att of ctx.attachments) {
      const chip = document.createElement('div');
      chip.className = 'attach-draft-chip';
      if (att.previewUrl && att.mimeType.startsWith('image/')) {
        const img = document.createElement('img');
        img.src = att.previewUrl;
        img.alt = att.originalName;
        img.className = 'attach-draft-thumb';
        chip.appendChild(img);
      }
      const name = document.createElement('span');
      name.className = 'attach-draft-name';
      name.textContent = att.uploading ? `${t('chat.uploading')} ${att.originalName}` : att.originalName;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-draft-rm';
      rm.setAttribute('aria-label', t('chat.remove_attachment'));
      rm.appendChild(createIconSvg('close', 12));
      rm.addEventListener('click', () => {
        if (att.previewUrl) try { URL.revokeObjectURL(att.previewUrl); } catch {}
        ctx.attachments = ctx.attachments.filter((x) => x.localId !== att.localId);
        renderComposerControls();
      });
      chip.append(name, rm);
      attachStrip.appendChild(chip);
    }
  }

  function addAttachmentFiles(files) {
    for (const file of files) {
      if (ctx.attachments.length >= 8) {
        onToast?.(t('chat.max_attachments'));
        break;
      }
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : '';
      ctx.attachments.push({
        localId: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        originalName: file.name || t('chat.attachment'),
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size || 0,
        assetId: '',
        uploading: false,
        previewUrl,
      });
    }
    ctx.composerExpanded = true;
    renderComposerControls();
  }

  async function uploadAttachments(sessionId, quotaBatchId = '') {
    const transport = getTransport?.();
    if (!transport || !ctx.attachments.length) return [];
    const batchId = quotaBatchId || (globalThis.crypto?.randomUUID?.() || `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const uploaded = [];
    for (const att of ctx.attachments) {
      if (att.assetId) {
        uploaded.push({
          assetId: att.assetId,
          originalName: att.originalName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
        });
        continue;
      }
      att.uploading = true;
      renderAttachmentDrafts();
      try {
        const sha256 = att.sha256 || await computeFileSha256Hex(att.file);
        att.sha256 = sha256;
        const uploadRequestId = att.uploadRequestId || (globalThis.crypto?.randomUUID?.() || `upl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
        att.uploadRequestId = uploadRequestId;

        const intentRes = await transport.fetch('/api/assets/upload-intents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId,
            originalName: att.originalName,
            mimeType: att.mimeType || 'application/octet-stream',
            sizeBytes: att.sizeBytes,
            requestId: uploadRequestId,
            quotaBatchId: batchId,
            sha256,
          }),
        });
        if (!intentRes.ok) {
          const errBody = await intentRes.json().catch(() => ({}));
          throw new Error(errBody?.error || `Upload intent failed (${intentRes.status})`);
        }
        const intent = await intentRes.json();
        const assetId = intent?.asset?.id || intent?.assetId;
        if (!assetId) throw new Error('Invalid upload response');

        const alreadyReady = intent?.asset?.status === 'ready' || !intent?.upload;
        if (!alreadyReady) {
          const uploadUrl = intent?.upload?.url || intent?.uploadUrl;
          if (!uploadUrl) throw new Error('Invalid upload response');
          const uploadHeaders = {
            ...(intent?.upload?.headers && typeof intent.upload.headers === 'object' ? intent.upload.headers : {}),
            'Content-Type': att.mimeType || 'application/octet-stream',
          };
          const putRes = await transport.fetch(uploadUrl, {
            method: intent?.upload?.method || 'POST',
            headers: uploadHeaders,
            body: att.file,
          });
          if (!putRes.ok) {
            const errBody = await putRes.json().catch(() => ({}));
            throw new Error(errBody?.error || `Upload failed (${putRes.status})`);
          }

          const finRes = await transport.fetch(`/api/assets/${encodeURIComponent(assetId)}/finalize`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sizeBytes: att.sizeBytes }),
          });
          if (!finRes.ok) {
            const errBody = await finRes.json().catch(() => ({}));
            throw new Error(errBody?.error || `Upload finalize failed (${finRes.status})`);
          }
        }

        att.assetId = assetId;
        uploaded.push({
          assetId,
          originalName: att.originalName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
        });
      } finally {
        att.uploading = false;
        renderAttachmentDrafts();
      }
    }
    return uploaded;
  }

  // ---- Session Data Loading & Delta Polling ----
  function applySnapshot(data) {
    if (data?.session) ctx.sessionMeta = data.session;
    if (Array.isArray(data?.events)) {
      ctx.events = data.events;
      ctx.latestSeq = Number(data?.latestSeq) || ctx.events.reduce((m, e) => Math.max(m, eventSeq(e)), 0);
      ctx.earliestSeq = ctx.events.length ? eventSeq(ctx.events[0]) : 0;
    } else if (Number(data?.latestSeq) > ctx.latestSeq) {
      ctx.latestSeq = Number(data.latestSeq);
    }
    ctx.hasOlder = Boolean(data?.hasOlder || data?.hasMoreBefore || data?.pagination?.hasOlder || data?.pagination?.hasMoreBefore);

    const runActivity = data?.runActivity || data?.session?.activity || null;
    ctx.liveProgressText = String(runActivity?.progress?.text || '').trim();
    const activeRun = data?.session?.activity?.run || data?.activeRun || data?.run || null;
    ctx.activeRunId = String(activeRun?.id || activeRun?.runId || runActivity?.runId || '').trim();
    const rawStarted = activeRun?.startedAt || activeRun?.createdAt || runActivity?.since || 0;
    ctx.runStartedAt = typeof rawStarted === 'number'
      ? (rawStarted > 0 ? rawStarted : 0)
      : (rawStarted ? Date.parse(rawStarted) || 0 : 0);
    const rawEnded = activeRun?.completedAt || activeRun?.endedAt || 0;
    ctx.runEndedAt = typeof rawEnded === 'number'
      ? (rawEnded > 0 ? rawEnded : 0)
      : (rawEnded ? Date.parse(rawEnded) || 0 : 0);

    const usageObj = activeRun?.usage || data?.usage || data?.session?.usage || null;
    if (usageObj) {
      ctx.totalTokens = Number(usageObj.totalTokens || ((Number(usageObj.inputTokens) || 0) + (Number(usageObj.outputTokens) || 0))) || 0;
    }

    ctx.pendingApprovals = extractPendingApprovalsFromSnapshot(data, activeRun, ctx.events);
    ctx.asyncQuestionGroups = extractAsyncQuestionsFromEvents(ctx.events, ctx.acceptedAsyncAnswers);

    const statusCandidates = [
      runActivity?.state,
      activeRun?.state,
      activeRun?.status,
      data?.session?.activity?.state,
      data?.session?.status,
    ].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
    const hasWaiting = ctx.pendingApprovals.some(isBlockingApproval)
      || runActivity?.actionRequired === true
      || statusCandidates.some((s) => s.includes('approval') || s === 'waiting' || s === 'waiting_user' || s === 'awaiting_approval');
    const hasRunning = statusCandidates.some((s) => ['running', 'working', 'streaming', 'active', 'queued', 'starting', 'preparing'].includes(s));
    const hasFailed = statusCandidates.some((s) => s === 'failed' || s === 'error');

    if (hasWaiting) {
      ctx.runStatus = 'waiting';
    } else if (hasRunning) {
      ctx.runStatus = 'running';
    } else if (hasFailed) {
      ctx.runStatus = 'failed';
      ctx.liveProgressText = '';
    } else {
      ctx.runStatus = 'idle';
      ctx.streamingText = '';
      ctx.liveProgressText = '';
    }

    if (!ctx.pendingRuntimePersist) {
      if (ctx.sessionMeta?.tool) {
        ctx.selectedTool = ctx.sessionMeta.tool;
        if (!getModelsEntryForTool(ctx.selectedTool)?.loaded) {
          void loadModelsForTool(ctx.selectedTool);
        }
      }
      if (ctx.sessionMeta?.model) ctx.selectedModel = ctx.sessionMeta.model;
      if (ctx.sessionMeta?.effort) ctx.selectedEffort = ctx.sessionMeta.effort;
      const sessionRiskMode = String(ctx.sessionMeta?.riskMode || ctx.sessionMeta?.permissionMode || '').trim();
      if (sessionRiskMode) {
        ctx.selectedRiskMode = sessionRiskMode;
        ctx.selectedRiskModeExplicit = Boolean(
          ctx.sessionMeta?.riskModeExplicit || sessionRiskMode !== resolveAccountDefaultRiskMode(),
        );
      } else {
        ctx.selectedRiskMode = '';
        ctx.selectedRiskModeExplicit = false;
      }
      if (typeof ctx.sessionMeta?.serviceTier === 'string') {
        ctx.fastResponses = ctx.sessionMeta.serviceTier.trim().toLowerCase() === 'fast';
      }
      if (typeof ctx.sessionMeta?.interactionMode === 'string') {
        ctx.planMode = ctx.sessionMeta.interactionMode.trim().toLowerCase() === 'plan';
      }
    }
    if (ctx.sessionMeta?.goal && typeof ctx.sessionMeta.goal === 'object') {
      ctx.sessionGoalMode = ctx.sessionMeta.goal.enabled === true;
    }

    deriveRunArtifactsFromEvents();
    reconcileOptimisticTurns();
    updatePolling();
    notifyOuterState();
    renderComposerControls();
    renderTimeline();
    if (ctx.followTail) scrollToBottom(false);
  }

  function deriveRunArtifactsFromEvents() {
    const traces = [];
    const files = new Set();
    const summaryMap = buildToolSummaryMap(ctx.events);
    const active = new Map();
    let tokenSum = 0;
    for (const ev of ctx.events) {
      const type = String(ev?.type || '').toLowerCase();
      const inRun = ctx.runStatus === 'running' && Boolean(ctx.activeRunId) && ev.runId === ctx.activeRunId;
      if (inRun && type === 'codex_summary_title') {
        const txt = String(ev.turnProgressText || ev.title || '').trim();
        if (txt && ctx.runStatus === 'running') ctx.liveProgressText = txt;
      }
      if (type === 'tool_use' || type === 'operation' || type === 'thinking_block' || type === 'collapsed_block') {
        const title = resolveOperationDisplayTitle(
          ev,
          summaryMap,
          type.includes('think') ? t('chat.thinking') : t('chat.operation_fallback'),
        );
        traces.push({
          title: String(title),
          status: ev.state || ev.status || 'completed',
          isTool: type === 'tool_use' || type === 'operation',
        });
      }
      if (inRun && ['tool_use', 'operation', 'tool_result'].includes(type)) {
        const key = ev.operationId || ev.providerToolUseId || ev.providerItemId || ev.toolUseId || 'current';
        const phase = String(ev.operationLifecycle || ev.state || ev.status || '').toLowerCase();
        active.delete(key);
        if (type !== 'tool_result' && ['started', 'running', 'in_progress', 'inprogress', 'pending'].includes(phase)) {
          active.set(key, traces.at(-1)?.title || '');
        }
      }
      const fp = ev?.filePath || ev?.path || ev?.file;
      if (typeof fp === 'string' && fp.trim()) files.add(fp.trim());
      if (Array.isArray(ev?.changedFiles)) {
        for (const f of ev.changedFiles) {
          if (typeof f === 'string') files.add(f);
          else if (f?.path) files.add(f.path);
        }
      }
      const evTokens = Number(ev?.usage?.totalTokens || ev?.tokens || 0);
      if (evTokens > 0) tokenSum += evTokens;
    }
    if (tokenSum > ctx.totalTokens) ctx.totalTokens = tokenSum;
    ctx.stepTraces = traces.slice(-30);
    ctx.currentAction = Array.from(active.values()).at(-1) || '';
    ctx.changedFiles = [...files].slice(-40);
  }

  function reconcileOptimisticTurns() {
    if (!ctx.optimisticTurns.length) return;
    const confirmedReqs = new Set(ctx.events.map((e) => e.requestId).filter(Boolean));
    const confirmedTexts = new Set(
      ctx.events
        .filter((e) => isUserEvent(e))
        .map((e) => extractEventText(e).trim()),
    );
    ctx.optimisticTurns = ctx.optimisticTurns.filter((turn) =>
      !confirmedReqs.has(turn.requestId) && !confirmedTexts.has(turn.text.trim()),
    );
  }

  async function openSession(sessionId) {
    const transport = getTransport?.();
    const gen = ++ctx.openGeneration;
    ctx.sessionId = String(sessionId || '');
    ctx.events = [];
    ctx.latestSeq = 0;
    ctx.earliestSeq = 0;
    ctx.hasOlder = false;
    ctx.loadError = '';
    ctx.streamingText = '';
    ctx.pendingApprovals = [];
    ctx.asyncQuestionGroups = [];
    ctx.approvalDrafts.clear();
    ctx.asyncQuestionDrafts.clear();
    ctx.acceptedAsyncAnswers.clear();
    ctx.asyncQuestionAttempts.clear();
    ctx.submittingAsyncQuestionKeys.clear();
    ctx.expandedAnsweredQuestions.clear();
    ctx.optimisticTurns = [];
    ctx.editingRequestId = '';
    ctx.runStatus = 'idle';
    ctx.runStartedAt = 0;
    ctx.runEndedAt = 0;
    ctx.totalTokens = 0;
    ctx.deltaInFlight = false;
    ctx.loadingOlder = false;
    ctx.followTail = true;
    ctx.composerExpanded = false;
    ctx.composerFullscreen = false;
    if (ctx.voiceListening) stopVoiceCapture({ commit: false });
    closePopover();
    dismissContextMenu();
    stopPolling();

    if (!ctx.sessionId) {
      ctx.sessionMeta = null;
      ctx.loadingInitial = false;
      ctx.toolsCatalog = [];
      ctx.modelsByTool.clear();
      ctx.selectedTool = '';
      ctx.selectedModel = '';
      ctx.selectedEffort = 'medium';
      ctx.selectedRiskMode = '';
      ctx.selectedRiskModeExplicit = false;
      ctx.planMode = false;
      ctx.sessionGoalMode = false;
      ctx.fastResponses = false;
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      void loadToolsCatalog();
      return;
    }

    if (!transport?.isRealtimeConnected?.()) {
      ctx.loadError = t('chat.connect_first');
      renderTimeline();
      return;
    }

    ctx.loadingInitial = true;
    renderTimeline();
    void loadToolsCatalog();

    try {
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/snapshot?limit=${PAGE_LIMIT}`, {
        method: 'GET',
      });
      if (gen !== ctx.openGeneration) return;
      if (!res.ok) {
        if (res.status === 404 || res.status === 403) {
          const failedSessionId = ctx.sessionId;
          ctx.sessionId = '';
          onSessionError?.({ sessionId: failedSessionId, status: res.status });
        }
        throw new Error(`${t('chat.load_failed')} (${res.status})`);
      }
      const data = await res.json();
      if (gen !== ctx.openGeneration) return;
      ctx.loadingInitial = false;
      applySnapshot(data);
      scrollToBottom(false);
    } catch (err) {
      if (gen !== ctx.openGeneration) return;
      ctx.loadingInitial = false;
      ctx.loadError = err?.message || t('chat.load_failed');
      renderTimeline();
    }
  }

  async function loadOlderEvents() {
    const transport = getTransport?.();
    const sessionId = ctx.sessionId;
    const gen = ctx.openGeneration;
    if (!sessionId || !ctx.hasOlder || ctx.loadingOlder || !ctx.earliestSeq || !transport?.isRealtimeConnected?.()) return;
    ctx.loadingOlder = true;
    renderTimeline();
    const prevHeight = timelineScroll.scrollHeight;
    const prevTop = timelineScroll.scrollTop;
    let shouldRestoreScroll = false;
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/events?filter=visible&direction=before&beforeSeq=${ctx.earliestSeq}&limit=40`,
        { method: 'GET', lane: 'bulk' },
      );
      if (!res.ok || gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
      const data = await res.json();
      if (gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
      const older = Array.isArray(data?.events) ? data.events : [];
      if (older.length) {
        const seen = new Set(ctx.events.map((e) => e.id || eventSeq(e)));
        const fresh = older.filter((e) => !seen.has(e.id || eventSeq(e)));
        ctx.events = [...fresh, ...ctx.events];
        ctx.asyncQuestionGroups = extractAsyncQuestionsFromEvents(ctx.events, ctx.acceptedAsyncAnswers);
        ctx.earliestSeq = eventSeq(ctx.events[0]) || ctx.earliestSeq;
        shouldRestoreScroll = fresh.length > 0;
      }
      if (typeof data?.pagination?.hasMoreBefore === 'boolean') {
        ctx.hasOlder = data.pagination.hasMoreBefore;
      } else if (typeof data?.hasMoreBefore === 'boolean') {
        ctx.hasOlder = data.hasMoreBefore;
      } else if (typeof data?.pagination?.hasOlder === 'boolean') {
        ctx.hasOlder = data.pagination.hasOlder;
      } else if (typeof data?.hasOlder === 'boolean') {
        ctx.hasOlder = data.hasOlder;
      } else if (typeof data?.hasMore === 'boolean') {
        ctx.hasOlder = data.hasMore;
      } else {
        ctx.hasOlder = false;
      }
    } catch {
    } finally {
      if (gen === ctx.openGeneration && ctx.sessionId === sessionId) {
        ctx.loadingOlder = false;
        renderTimeline();
        if (shouldRestoreScroll) {
          requestAnimationFrame(() => {
            if (gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
            const deltaH = timelineScroll.scrollHeight - prevHeight;
            timelineScroll.scrollTop = prevTop + Math.max(0, deltaH);
          });
        }
      }
    }
  }

  function computeTimelineRenderSignature() {
    const lastEv = ctx.events.length ? ctx.events[ctx.events.length - 1] : null;
    const lastEvKey = lastEv ? `${lastEv.id || ''}:${eventSeq(lastEv)}:${String(lastEv.state || lastEv.status || '')}` : '';
    const aprIds = ctx.pendingApprovals.map((a) => `${a.approvalId || ''}:${a.status || ''}`).join(',');
    const qIds = ctx.asyncQuestionGroups
      .map((g) => `${g.key}:${(g.items || []).filter((q) => !q.answered).length}`)
      .join(',');
    const optIds = ctx.optimisticTurns.map((o) => o.requestId).join(',');
    return [
      ctx.sessionId,
      ctx.loadingInitial ? '1' : '0',
      ctx.loadingOlder ? '1' : '0',
      ctx.hasOlder ? '1' : '0',
      ctx.loadError,
      ctx.events.length,
      lastEvKey,
      ctx.streamingText.length,
      ctx.runStatus,
      ctx.activeRunId,
      ctx.currentAction,
      ctx.liveProgressText,
      aprIds,
      qIds,
      optIds,
      ctx.submittingAsyncQuestionKeys.size,
    ].join('|');
  }

  async function fetchDelta() {
    const transport = getTransport?.();
    const sessionId = ctx.sessionId;
    const gen = ctx.openGeneration;
    if (!sessionId || ctx.deltaInFlight || !transport?.isRealtimeConnected?.()) return;
    ctx.deltaInFlight = true;
    const beforeSig = computeTimelineRenderSignature();
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/events/delta?filter=visible&afterSeq=${ctx.latestSeq}`,
        { method: 'GET', lane: 'bg' },
      );
      if (!res.ok || gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
      const data = await res.json();
      if (gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
      if (data?.snapshot) {
        applySnapshot(data.snapshot);
        return;
      }
      const incoming = Array.isArray(data?.events) ? data.events : [];
      const serverLatestSeq = Number(data?.latestSeq || 0);
      const deltaRunActivity = data?.runActivity || null;
      const deltaRunState = String(deltaRunActivity?.state || '').trim().toLowerCase();
      const deltaActionRequired = deltaRunActivity?.actionRequired === true || deltaRunState === 'waiting_user';
      if (data?.resetRequired) {
        // Backend visible-delta returns `resetRequired: true` with `events: []` whenever `afterSeq`
        // is already at `latestSeq` (bounded projection refresh). Never overwrite loaded history with
        // an empty delta; only reload the authoritative snapshot when timeline, approvals, or terminal state changed.
        const activeToTerminal = (ctx.runStatus === 'running' || ctx.runStatus === 'waiting')
          && ['completed', 'failed', 'cancelled', 'idle'].includes(deltaRunState);
        const deltaApprovalIds = Array.isArray(deltaRunActivity?.pendingApprovals)
          ? deltaRunActivity.pendingApprovals.map((a) => String(a?.approvalId || a?.id || '').trim()).filter(Boolean).join(',')
          : null;
        const currentApprovalIds = ctx.pendingApprovals.map((a) => String(a?.approvalId || a?.id || '').trim()).filter(Boolean).join(',');
        const approvalStateChanged = (deltaActionRequired && ctx.pendingApprovals.length === 0)
          || (!deltaActionRequired && deltaRunActivity && ctx.pendingApprovals.length > 0 && ctx.runStatus === 'waiting')
          || (deltaApprovalIds !== null && deltaApprovalIds !== currentApprovalIds);
        const needsSnapshotReload = incoming.length > 0
          || serverLatestSeq !== ctx.latestSeq
          || (ctx.events.length === 0 && serverLatestSeq > 0)
          || approvalStateChanged
          || activeToTerminal;
        if (needsSnapshotReload) {
          const snapRes = await transport.fetch(
            `/api/sessions/${encodeURIComponent(sessionId)}/snapshot?limit=${PAGE_LIMIT}`,
            { method: 'GET' },
          );
          if (snapRes.ok && gen === ctx.openGeneration && ctx.sessionId === sessionId) {
            const snapData = await snapRes.json();
            if (gen === ctx.openGeneration && ctx.sessionId === sessionId) {
              applySnapshot(snapData);
            }
          }
          return;
        }
      } else if (incoming.length) {
        const seen = new Set(ctx.events.map((e) => e.id || eventSeq(e)));
        for (const ev of incoming) {
          const key = ev.id || eventSeq(ev);
          if (!seen.has(key)) {
            ctx.events.push(ev);
            seen.add(key);
          }
          const s = eventSeq(ev);
          if (s > ctx.latestSeq) ctx.latestSeq = s;
        }
        ctx.streamingText = '';
      }
      if (data?.session) ctx.sessionMeta = data.session;
      const activeRun = data?.activeRun || data?.run || null;
      if (activeRun) {
        ctx.activeRunId = activeRun.id || activeRun.runId || ctx.activeRunId;
        if (activeRun.startedAt) ctx.runStartedAt = Date.parse(activeRun.startedAt) || ctx.runStartedAt;
        if (activeRun.completedAt || activeRun.endedAt) {
          ctx.runEndedAt = Date.parse(activeRun.completedAt || activeRun.endedAt) || ctx.runEndedAt;
        }
      }
      if (Array.isArray(data?.pendingApprovals) || data?.pendingApproval !== undefined) {
        ctx.pendingApprovals = extractPendingApprovalsFromSnapshot(
          {
            ...data,
            pendingApprovals: Array.isArray(data?.pendingApprovals)
              ? data.pendingApprovals
              : (data?.pendingApproval ? [data.pendingApproval] : []),
          },
          activeRun,
          ctx.events,
        );
      } else if (incoming.length) {
        ctx.pendingApprovals = extractPendingApprovalsFromSnapshot(data, activeRun, ctx.events);
      }
      if (incoming.length) {
        ctx.asyncQuestionGroups = extractAsyncQuestionsFromEvents(ctx.events, ctx.acceptedAsyncAnswers);
      }
      const statusRaw = String(activeRun?.status || deltaRunState || data?.status || data?.session?.status || '').toLowerCase();
      if (ctx.pendingApprovals.some(isBlockingApproval) || deltaActionRequired || statusRaw.includes('approval') || statusRaw === 'waiting' || statusRaw === 'waiting_user') {
        ctx.runStatus = 'waiting';
      } else if (statusRaw === 'running' || statusRaw === 'working' || statusRaw === 'streaming' || statusRaw === 'active' || statusRaw === 'queued' || statusRaw === 'starting') {
        ctx.runStatus = 'running';
      } else if (statusRaw === 'failed' || statusRaw === 'error') {
        ctx.runStatus = 'failed';
        ctx.streamingText = '';
        ctx.liveProgressText = '';
      } else if (statusRaw === 'completed' || statusRaw === 'idle' || statusRaw === 'cancelled' || (activeRun === null && !deltaRunState)) {
        ctx.runStatus = 'idle';
        ctx.streamingText = '';
      }
      if (incoming.length) {
        deriveRunArtifactsFromEvents();
        reconcileOptimisticTurns();
      }
      updatePolling();
      notifyOuterState();
      renderComposerControls();
      if (computeTimelineRenderSignature() !== beforeSig) {
        renderTimeline();
        if (ctx.followTail) scrollToBottom(false);
      }
    } catch {
    } finally {
      if (gen === ctx.openGeneration && ctx.sessionId === sessionId) {
        ctx.deltaInFlight = false;
      }
    }
  }

  function updatePolling() {
    const needsPoll = Boolean(ctx.sessionId) && (ctx.runStatus === 'running' || ctx.runStatus === 'waiting' || ctx.optimisticTurns.length > 0);
    if (needsPoll && !ctx.pollTimer) {
      ctx.pollTimer = setInterval(() => { void fetchDelta(); }, 1800);
    } else if (!needsPoll && ctx.pollTimer) {
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
    }
  }

  // ---- Send / Cancel / Branch / Regenerate / Approval ----
  async function handlePrimaryAction() {
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    if (ctx.runStatus === 'waiting' || (isWorking && !hasContent)) {
      await cancelCurrentRun();
      return;
    }
    await sendCurrentMessage();
  }

  async function cancelCurrentRun() {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    try {
      let res = null;
      if (ctx.activeRunId) {
        res = await transport.fetch(`/api/runs/${encodeURIComponent(ctx.activeRunId)}/cancel`, { method: 'POST' });
      }
      if (!res?.ok && ctx.sessionId) {
        res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/cancel`, { method: 'POST' });
      }
      if (res?.ok) {
        onToast?.(t('chat.stopped'));
        void fetchDelta();
      }
    } catch (err) {
      onToast?.(err?.message || t('chat.stop_failed'));
    }
  }

  async function branchFromEvent(ev) {
    const transport = getTransport?.();
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) return;
    try {
      const seq = eventSeq(ev);
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || `fork_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      let res = null;
      if (seq > 0) {
        res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/fork-at`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            anchorSeq: seq,
            mode: 'inclusive',
            idempotencyKey,
          }),
        });
      }
      if (!res || res.status === 404) {
        res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/fork`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      }
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.branch_failed')} (${res.status})`);
      }
      const data = await res.json().catch(() => ({}));
      const newSess = data?.session || data;
      const newId = newSess?.id || data?.sessionId || '';
      if (newId) {
        onToast?.(t('chat.branch_created'));
        onCatalogDirty?.();
        if (onOpenSessionId) onOpenSessionId(newId, newSess?.title || '');
        else await openSession(newId);
      } else {
        onToast?.(t('chat.branch_failed'));
      }
    } catch (err) {
      onToast?.(err?.message || t('chat.branch_failed'));
    }
  }

  async function regenerateTurn(lastUserTurn) {
    const transport = getTransport?.();
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) {
      onToast?.(t('chat.connect_first'));
      return;
    }
    if (ctx.sending) return;
    const parentRequestId = String(lastUserTurn?.requestId || '').trim();
    if (!parentRequestId) {
      await sendCurrentMessage({ overrideText: lastUserTurn?.text || '' });
      return;
    }
    ctx.sending = true;
    ctx.runStatus = 'running';
    ctx.runStartedAt = Date.now();
    ctx.runEndedAt = 0;
    ctx.followTail = true;
    notifyOuterState();
    renderComposerControls();
    renderTimeline();
    try {
      const newRequestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/regenerate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newRequestId },
        body: JSON.stringify({
          requestId: parentRequestId,
          newRequestId,
          uiLanguage: getLocale(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.send_failed')} (${res.status})`);
      }
      const respData = await res.json().catch(() => ({}));
      if (respData?.run?.id) ctx.activeRunId = respData.run.id;
      updatePolling();
      setTimeout(() => { void fetchDelta(); }, 450);
      onCatalogDirty?.();
    } catch (err) {
      ctx.runStatus = 'idle';
      onToast?.(err?.message || t('chat.send_failed'));
      notifyOuterState();
      renderTimeline();
    } finally {
      ctx.sending = false;
      renderComposerControls();
    }
  }

  async function submitAsyncQuestionReplies(groupKey, replies, text = '') {
    const transport = getTransport?.();
    const gen = ctx.openGeneration;
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) {
      onToast?.(t('chat.connect_first'));
      return;
    }
    if (!replies.length && !text.trim()) return;
    if (ctx.submittingAsyncQuestionKeys.has(groupKey)) return;
    ctx.submittingAsyncQuestionKeys.add(groupKey);
    renderTimeline();
    try {
      const fingerprint = JSON.stringify([replies, text]);
      const previous = ctx.asyncQuestionAttempts.get(groupKey);
      const requestId = previous?.fingerprint === fingerprint
        ? previous.requestId : `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      ctx.asyncQuestionAttempts.set(groupKey, { fingerprint, requestId });
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify({
          text,
          ...(replies.length ? { asyncQuestionReplies: replies } : {}),
          steerIfRunning: true,
          requestId,
          ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
          ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
          ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
          ...(ctx.fastResponses ? { serviceTier: 'fast' } : {}),
          uiLanguage: getLocale(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.send_failed')} (${res.status})`);
      }
      const respData = await res.json().catch(() => ({}));
      if (gen !== ctx.openGeneration) return;
      ctx.asyncQuestionAttempts.delete(groupKey);
      if (replies.length) {
        for (const reply of replies) ctx.acceptedAsyncAnswers.set(reply.questionItemId, reply.answer);
      } else {
        ctx.acceptedAsyncAnswers.set(groupKey, '');
      }
      ctx.asyncQuestionGroups = extractAsyncQuestionsFromEvents(ctx.events, ctx.acceptedAsyncAnswers);
      if (ctx.asyncQuestionGroups.find((g) => g.key === groupKey)?.items.every((q) => q.answered)) {
        ctx.asyncQuestionDrafts.delete(groupKey);
      }
      if (respData?.run?.id) ctx.activeRunId = respData.run.id;
      if (ctx.runStatus !== 'running' && ctx.runStatus !== 'waiting') {
        ctx.runStatus = 'running';
        ctx.runStartedAt = Date.now();
      }
      notifyOuterState();
      renderComposerControls();
      updatePolling();
      void fetchDelta();
      onCatalogDirty?.();
    } catch (err) {
      if (gen === ctx.openGeneration) onToast?.(err?.message || t('chat.send_failed'));
    } finally {
      if (gen === ctx.openGeneration) {
        ctx.submittingAsyncQuestionKeys.delete(groupKey);
        renderTimeline();
      }
    }
  }

  async function sendCurrentMessage({ overrideText = null, overrideEditTarget = '' } = {}) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) {
      onToast?.(t('chat.connect_first'));
      return;
    }
    const text = (overrideText !== null ? overrideText : ctx.draftText).trim();
    const hadAttachments = overrideText === null && ctx.attachments.length > 0;
    if (!text && !hadAttachments) return;
    if (ctx.sending) return;

    const sendGen = ctx.openGeneration;
    let targetSessionId = ctx.sessionId;
    const savedDraft = overrideText === null
      ? {
        draftText: ctx.draftText,
        editingRequestId: ctx.editingRequestId,
        attachments: [...ctx.attachments],
      }
      : null;

    ctx.sending = true;
    if (ctx.voiceListening) stopVoiceCapture({ commit: true });
    closePopover();
    ctx.composerFullscreen = false;
    ctx.composerExpanded = false;
    renderComposerControls();

    try {
      if (ctx.pendingRuntimePersist) {
        await Promise.resolve(ctx.pendingRuntimePersist).catch(() => {});
        if (sendGen !== ctx.openGeneration) return;
      }
      if (!targetSessionId) {
        const projectId = getActiveProjectId?.() || '';
        const createRes = await transport.fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(projectId ? { projectId } : {}),
            ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
            ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
            ...(ctx.selectedRiskModeExplicit && ctx.selectedRiskMode ? { riskMode: ctx.selectedRiskMode } : {}),
            ...(ctx.planMode ? { interactionMode: 'plan' } : {}),
            uiLanguage: getLocale(),
          }),
        });
        if (!createRes.ok) throw new Error(`${t('chat.send_failed')} (${createRes.status})`);
        const created = await createRes.json();
        if (sendGen !== ctx.openGeneration) return;
        const createdMeta = created?.session || created;
        const createdId = createdMeta?.id || created?.id || '';
        if (!createdId) throw new Error(t('chat.send_failed'));
        targetSessionId = createdId;
        ctx.sessionMeta = createdMeta;
        ctx.sessionId = createdId;
      }

      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const uploadedAttachments = hadAttachments ? await uploadAttachments(targetSessionId, requestId) : [];
      if (sendGen !== ctx.openGeneration || ctx.sessionId !== targetSessionId) return;
      const editTarget = overrideEditTarget || (savedDraft ? savedDraft.editingRequestId : ctx.editingRequestId);
      const sendText = text || (uploadedAttachments.length ? uploadedAttachments.map((a) => a.originalName).join(', ') : '');
      const activePlanMode = ctx.planMode;

      ctx.optimisticTurns.push({
        requestId,
        text: sendText,
        attachments: uploadedAttachments,
        createdAt: Date.now(),
      });
      if (savedDraft) {
        ctx.draftText = '';
        ctx.editingRequestId = '';
        textarea.value = '';
        ctx.attachments = [];
      }
      ctx.runStatus = 'running';
      ctx.runStartedAt = Date.now();
      ctx.runEndedAt = 0;
      ctx.followTail = true;
      syncComposerHeight();
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      scrollToBottom(true);

      const endpoint = editTarget
        ? `/api/sessions/${encodeURIComponent(targetSessionId)}/resend-edited`
        : `/api/sessions/${encodeURIComponent(targetSessionId)}/messages`;

      const payload = editTarget
        ? {
          requestId: editTarget,
          prompt: sendText,
          newRequestId: requestId,
          ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
          ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
          ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
          ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
          ...(ctx.fastResponses ? { serviceTier: 'fast' } : {}),
          uiLanguage: getLocale(),
        }
        : {
          text: sendText,
          requestId,
          ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
          ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
          ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
          ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
          ...(ctx.fastResponses ? { serviceTier: 'fast' } : {}),
          interactionMode: activePlanMode ? 'plan' : 'agent',
          ...(activePlanMode && ['claude', 'claude-bidi'].includes(ctx.selectedTool) ? { permissionMode: 'plan' } : {}),
          uiLanguage: getLocale(),
        };

      const sendRes = await transport.fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify(payload),
      });
      if (!sendRes.ok) {
        const err = await sendRes.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.send_failed')} (${sendRes.status})`);
      }
      if (savedDraft) {
        for (const a of savedDraft.attachments) {
          if (a.previewUrl) try { URL.revokeObjectURL(a.previewUrl); } catch {}
        }
      }
      if (sendGen !== ctx.openGeneration || ctx.sessionId !== targetSessionId) return;
      const respData = await sendRes.json().catch(() => ({}));
      if (respData?.run?.id) ctx.activeRunId = respData.run.id;
      updatePolling();
      setTimeout(() => { void fetchDelta(); }, 450);
      onCatalogDirty?.();
    } catch (err) {
      if (sendGen !== ctx.openGeneration || (targetSessionId && ctx.sessionId !== targetSessionId)) {
        onToast?.(err?.message || t('chat.send_failed'));
        return;
      }
      if (savedDraft) {
        ctx.draftText = savedDraft.draftText;
        ctx.editingRequestId = savedDraft.editingRequestId;
        ctx.attachments = savedDraft.attachments;
        textarea.value = savedDraft.draftText;
      }
      ctx.optimisticTurns = [];
      ctx.runStatus = 'idle';
      onToast?.(err?.message || t('chat.send_failed'));
      syncComposerHeight();
      notifyOuterState();
      renderTimeline();
    } finally {
      ctx.sending = false;
      renderComposerControls();
    }
  }

  async function submitApproval(approval, decision, extraPayload = {}) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) {
      onToast?.(t('chat.connect_first'));
      return;
    }
    const gen = ctx.openGeneration;
    const runId = approval.runId || ctx.activeRunId;
    if (!runId || !approval.approvalId) {
      onToast?.(t('chat.approval_failed'));
      return;
    }
    const draft = approval.questions?.length ? ctx.approvalDrafts.get(approval.approvalId) : null;
    if (draft?.submitting) return;
    const fingerprint = draft && JSON.stringify([decision, extraPayload]);
    const requestId = draft && draft.fingerprint === fingerprint
      ? draft.requestId : `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (draft) {
      Object.assign(draft, { submitting: true, fingerprint, requestId });
      renderTimeline();
    }
    try {
      const res = await transport.fetch(
        `/api/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approval.approvalId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            requestId,
            ...extraPayload,
          }),
        },
      );
      if (gen !== ctx.openGeneration) return;
      if (!res.ok && (draft || (res.status !== 404 && res.status !== 409))) {
        const err = await res.json().catch(() => ({}));
        if (res.status === 404 || res.status === 409) void fetchDelta();
        throw new Error(err?.error || `${t('chat.approval_failed')} (${res.status})`);
      }
      ctx.pendingApprovals = ctx.pendingApprovals.filter((a) => a.approvalId !== approval.approvalId);
      ctx.approvalDrafts.delete(approval.approvalId);
      if (!ctx.pendingApprovals.some(isBlockingApproval) && ctx.runStatus === 'waiting') {
        ctx.runStatus = ctx.activeRunId ? 'running' : 'idle';
      }
      if (!extraPayload.emptySkip) {
        onToast?.(decision === 'deny' ? t('chat.denied') : t(draft ? 'chat.question.answered' : 'chat.approved'));
      }
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      void fetchDelta();
      onCatalogDirty?.();
    } catch (err) {
      if (gen !== ctx.openGeneration) return;
      if (draft) {
        draft.submitting = false;
        renderTimeline();
      }
      onToast?.(err?.message || t('chat.approval_failed'));
    }
  }

  // ---- User Bubble Long-Press / Right-Click Context Menu (AgentoDropdownMenu) ----
  function dismissContextMenu() {
    if (ctx.activeContextMenu) {
      ctx.activeContextMenu.remove();
      ctx.activeContextMenu = null;
    }
  }

  function openUserBubbleContextMenu(anchorRect, { text, requestId, event }) {
    dismissContextMenu();
    const wrap = document.createElement('div');
    const backdrop = document.createElement('div');
    backdrop.className = 'bubble-context-backdrop';
    backdrop.addEventListener('click', dismissContextMenu);

    const menu = document.createElement('div');
    menu.className = 'bubble-context-menu';
    const menuWidth = 186;
    const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, anchorRect.right - menuWidth));
    const top = Math.max(64, Math.min(window.innerHeight - 160, anchorRect.bottom + 6));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    const addItem = (icon, label, onClick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bubble-context-item';
      btn.append(createIconSvg(icon, 16), document.createTextNode(label));
      btn.addEventListener('click', () => {
        dismissContextMenu();
        onClick();
      });
      menu.appendChild(btn);
    };

    if (text) {
      addItem('copy', t('chat.copy'), async () => {
        try { await navigator.clipboard.writeText(text); onToast?.(t('chat.copied')); } catch {}
      });
    }
    if (ctx.sessionId && event) {
      addItem('fork', t('chat.branch'), () => {
        void branchFromEvent(event);
      });
    }
    if (requestId && ctx.runStatus !== 'running' && ctx.runStatus !== 'waiting') {
      addItem('edit', t('chat.edit_and_resend'), () => {
        ctx.editingRequestId = requestId;
        ctx.draftText = text;
        textarea.value = text;
        ctx.composerExpanded = true;
        syncComposerHeight();
        renderComposerControls();
        requestAnimationFrame(() => textarea.focus());
      });
    }

    wrap.append(backdrop, menu);
    document.body.appendChild(wrap);
    ctx.activeContextMenu = wrap;
  }

  // ---- Exact Android EmptyConversationSuggestionRail (WorkbenchScreen.kt:4580-4669) ----
  function buildEmptySuggestionRail() {
    const rail = document.createElement('div');
    rail.className = 'empty-suggestion-rail';

    const prompt = document.createElement('div');
    prompt.className = 'empty-suggestion-prompt';
    prompt.textContent = t('chat.composer_prompt');
    rail.appendChild(prompt);

    const suggestions = [
      { icon: 'folder-solid', tint: 'accent', label: t('chat.suggestion.organize') },
      { icon: 'file', tint: 'green', label: t('chat.suggestion.explain') },
      { icon: 'target-arrow', tint: 'purple', label: t('chat.suggestion.plan') },
    ];

    for (const s of suggestions) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'suggestion-pill-chip';
      const iconSpan = document.createElement('span');
      iconSpan.className = `suggestion-pill-icon tint-${s.tint}`;
      iconSpan.appendChild(createIconSvg(s.icon, 16));
      const textSpan = document.createElement('span');
      textSpan.textContent = s.label;
      chip.append(iconSpan, textSpan);
      chip.addEventListener('click', () => {
        ctx.draftText = s.label;
        textarea.value = s.label;
        ctx.composerExpanded = true;
        syncComposerHeight();
        renderComposerControls();
        requestAnimationFrame(() => textarea.focus());
      });
      rail.appendChild(chip);
    }

    return rail;
  }

  // ---- Render TurnTimelineView (Exact Android TurnGroupProjector + splitTurnEntries) ----
  function buildProcessDisclosure(groupKey, items) {
    if (!items.length) return null;
    const expanded = ctx.expandedProcessGroups.has(groupKey);
    const wrap = document.createElement('div');
    wrap.className = 'process-disclosure';

    // Exact Android TurnTimelineView: transparent 36dp row ("处理过程 >" / "Activity >")
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'process-toggle-row';
    toggle.append(
      document.createTextNode(t('chat.process')),
      createIconSvg(expanded ? 'chevron-down' : 'chevron-right', 14),
    );
    toggle.addEventListener('click', () => {
      if (expanded) ctx.expandedProcessGroups.delete(groupKey);
      else ctx.expandedProcessGroups.add(groupKey);
      renderTimeline();
    });
    wrap.appendChild(toggle);

    if (expanded) {
      const list = document.createElement('div');
      list.className = 'process-list';
      items.forEach((pEv, pIdx) => {
        const pType = String(pEv.type || '').toLowerCase();
        const detailText = extractEventText(pEv);
        if (pType.includes('think') || pType === 'reasoning') {
          const tKey = pEv.id || `${groupKey}-t-${pIdx}`;
          const tOpen = ctx.expandedThinkingRows.has(tKey);
          const tRow = document.createElement('div');
          tRow.className = 'thinking-row';
          const tState = String(pEv.state || pEv.status || '').trim().toLowerCase();
          if (tState) tRow.dataset.state = tState;
          const tHead = document.createElement('button');
          tHead.type = 'button';
          tHead.className = `thinking-header${tOpen ? ' is-open' : ''}`;
          const firstLine = detailText.split('\n').map((l) => l.trim()).find(Boolean) || '';
          const lbl = document.createElement('span');
          lbl.textContent = t('chat.thinking');
          tHead.appendChild(lbl);
          if (!tOpen && firstLine) {
            const prev = document.createElement('span');
            prev.className = 'thinking-preview';
            prev.textContent = firstLine;
            tHead.appendChild(prev);
          } else {
            const sp = document.createElement('span');
            sp.style.flex = '1';
            tHead.appendChild(sp);
          }
          if (detailText) {
            tHead.appendChild(createIconSvg(tOpen ? 'chevron-down' : 'chevron-right', 14));
            tHead.addEventListener('click', () => {
              if (tOpen) ctx.expandedThinkingRows.delete(tKey);
              else ctx.expandedThinkingRows.add(tKey);
              renderTimeline();
            });
          }
          tRow.appendChild(tHead);
          if (tOpen && detailText) {
            const pre = document.createElement('pre');
            pre.className = 'thinking-detail';
            pre.textContent = detailText;
            tRow.appendChild(pre);
          }
          list.appendChild(tRow);
        } else if (isAssistantMessageEvent(pEv)) {
          // Intermediate assistant commentary tucked cleanly inside 处理过程
          const comm = document.createElement('div');
          comm.className = 'process-commentary-line';
          comm.textContent = detailText.trim();
          list.appendChild(comm);
        } else {
          const line = document.createElement('div');
          line.className = 'process-op-line';
          const opState = String(pEv.state || pEv.status || '').trim().toLowerCase();
          if (opState) line.dataset.state = opState;
          const title = resolveOperationDisplayTitle(
            pEv,
            buildToolSummaryMap(ctx.events),
            detailText.split('\n')[0] || t('chat.operation_fallback'),
          );
          line.textContent = String(title).slice(0, 140);
          list.appendChild(line);
        }
      });
      wrap.appendChild(list);
    }
    return wrap;
  }

  function renderTimeline() {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const activeDraftFocus = activeEl && timelineInner.contains(activeEl) && activeEl.dataset?.draftFocusKey
      ? {
        key: activeEl.dataset.draftFocusKey,
        start: typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null,
        end: typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null,
      }
      : null;

    timelineInner.replaceChildren();
    timelineInner.classList.remove('is-empty-state');

    if (ctx.loadingInitial) {
      const skel = document.createElement('div');
      skel.className = 'chat-skeleton-stack';
      for (let i = 0; i < 3; i += 1) {
        const bubble = document.createElement('div');
        bubble.className = `skeleton-bubble ${i % 2 === 0 ? 'right' : 'left'}`;
        skel.appendChild(bubble);
      }
      timelineInner.appendChild(skel);
      return;
    }

    if (ctx.loadError) {
      const errCard = document.createElement('div');
      errCard.className = 'grouped-card quiet-card-body';
      errCard.style.marginTop = '24px';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = ctx.loadError;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      retry.textContent = t('chat.retry_load');
      retry.addEventListener('click', () => { void openSession(ctx.sessionId); });
      errCard.append(p, retry);
      timelineInner.appendChild(errCard);
      return;
    }

    if (!ctx.events.length && !ctx.optimisticTurns.length && !ctx.streamingText) {
      timelineInner.classList.add('is-empty-state');
      timelineInner.appendChild(buildEmptySuggestionRail());
      return;
    }

    if (ctx.hasOlder) {
      const olderBtn = document.createElement('button');
      olderBtn.type = 'button';
      olderBtn.className = 'load-older-pill text-action-btn';
      olderBtn.textContent = ctx.loadingOlder ? t('chat.loading_older') : t('chat.load_older');
      olderBtn.disabled = ctx.loadingOlder;
      olderBtn.addEventListener('click', () => { void loadOlderEvents(); });
      timelineInner.appendChild(olderBtn);
    }

    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    const turns = projectTurnGroups(ctx.events, isWorking);
    const questionsByEvent = new Map(ctx.asyncQuestionGroups.map((group) => [group.event, group]));

    for (const turn of turns) {
      const groupEl = document.createElement('div');
      groupEl.className = 'turn-group';

      if (turn.userEvent) {
        groupEl.appendChild(buildUserBubble({
          id: turn.key,
          requestId: turn.userRequestId,
          text: turn.userText,
          attachments: turn.userAttachments,
          event: turn.userEvent,
        }));
      }

      const procEl = buildProcessDisclosure(`proc-${turn.key}`, turn.processEntries);
      if (procEl) groupEl.appendChild(procEl);

      turn.outsideEntries.forEach((ev, outIdx) => {
        if (isAsyncMessageEvent(ev)) {
          // Started/completed events share a message id. Only render the latest card.
          const group = questionsByEvent.get(ev);
          if (group) groupEl.appendChild(buildAsyncQuestionsCard(group));
          return;
        }
        if (isPlanEvent(ev)) {
          groupEl.appendChild(buildPlanCard(ev));
          return;
        }
        const text = extractEventText(ev);
        const attachments = Array.isArray(ev?.attachments) ? ev.attachments : [];
        if (isNoticeEvent(ev)) {
          if (!text.trim()) return;
          const notice = document.createElement('div');
          const errLike = String(ev.level || ev.status || '').includes('err')
            || String(ev.status || '').includes('fail')
            || /^\s*(?:error|failed)\s*[:：]/i.test(text);
          notice.className = `timeline-notice${errLike ? ' is-error' : ''}`;
          notice.textContent = text;
          groupEl.appendChild(notice);
          return;
        }
        if (!text.trim() && !attachments.length) return;
        const isLastOutside = outIdx === turn.outsideEntries.length - 1;
        const settled = !turn.isTurnActive && !ctx.streamingText;
        const showCopyBar = settled && isLastOutside;
        const showRegenerate = showCopyBar && turn.isLastTurn && Boolean(turn.userText);
        groupEl.appendChild(buildAssistantBlock({
          text,
          attachments,
          event: ev,
          isStreaming: Boolean(turn.isTurnActive && isLastOutside),
          showActionBar: showCopyBar,
          showBranch: showCopyBar && Boolean(ctx.sessionId),
          lastUserTurn: showRegenerate ? { text: turn.userText, requestId: turn.userRequestId } : null,
        }));
      });

      timelineInner.appendChild(groupEl);
    }

    for (const opt of ctx.optimisticTurns) {
      const groupEl = document.createElement('div');
      groupEl.className = 'turn-group';
      groupEl.appendChild(buildUserBubble({
        id: opt.requestId,
        requestId: opt.requestId,
        text: opt.text,
        attachments: opt.attachments,
        pending: true,
      }));
      timelineInner.appendChild(groupEl);
    }

    if (ctx.streamingText) {
      timelineInner.appendChild(buildAssistantBlock({ text: ctx.streamingText, isStreaming: true, showActionBar: false }));
    } else if (ctx.runStatus === 'running') {
      const live = document.createElement('div');
      live.className = 'live-thinking-row';
      const dot = document.createElement('span');
      dot.className = 'status-dot running';
      const txt = document.createElement('span');
      txt.textContent = ctx.currentAction || ctx.liveProgressText || t('chat.processing');
      const actionKey = [ctx.sessionId, ctx.activeRunId, txt.textContent].join('|');
      if (ctx.revealedAction !== actionKey) txt.className = 'live-action-wipe';
      ctx.revealedAction = actionKey;
      live.append(dot, txt);
      timelineInner.appendChild(live);
    }

    for (const apr of ctx.pendingApprovals) {
      timelineInner.appendChild(buildApprovalCard(apr));
    }

    if (activeDraftFocus) {
      const target = Array.from(timelineInner.querySelectorAll('[data-draft-focus-key]'))
        .find((el) => el.dataset.draftFocusKey === activeDraftFocus.key);
      if (target && typeof target.focus === 'function') {
        try {
          target.focus({ preventScroll: true });
          if (activeDraftFocus.start !== null && typeof target.setSelectionRange === 'function') {
            target.setSelectionRange(activeDraftFocus.start, activeDraftFocus.end ?? activeDraftFocus.start);
          }
        } catch {}
      }
    }
  }

  function buildUserBubble({ id, requestId, text, attachments = [], pending = false, event = null }) {
    const row = document.createElement('div');
    row.className = `turn-user-row${pending ? ' is-pending' : ''}`;

    if (attachments.length) {
      row.appendChild(buildAttachmentsStrip(attachments));
    }

    if (text || !attachments.length) {
      const bubble = document.createElement('div');
      bubble.className = 'turn-user-bubble';
      bubble.title = t('chat.bubble_hint');

      const body = document.createElement('div');
      body.className = 'turn-user-text';
      // Exact Android UserPromptBlock parity: render Markdown inside user bubble!
      renderMarkdownInto(body, text, (msg) => onToast?.(msg), { isStreaming: pending });
      if (!pending) scheduleContainerLinkPreviews(body);
      const expanded = ctx.expandedUserMsgs.has(id);
      const isLong = text.length > 260 || text.split('\n').length > 6;
      if (isLong && !expanded) body.classList.add('is-clipped');
      bubble.appendChild(body);

      if (isLong) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'bubble-expand-btn';
        toggle.append(
          document.createTextNode(expanded ? t('chat.collapse') : t('chat.expand')),
          createIconSvg('chevron-down', 12),
        );
        if (expanded) toggle.lastElementChild.style.transform = 'rotate(180deg)';
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expanded) ctx.expandedUserMsgs.delete(id);
          else ctx.expandedUserMsgs.add(id);
          renderTimeline();
        });
        bubble.appendChild(toggle);
      }

      // Android long-press & desktop right-click context menu (NO visible bar under bubble!)
      if (!pending) {
        bubble.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          openUserBubbleContextMenu(bubble.getBoundingClientRect(), { text, requestId, event });
        });
        let pressTimer = null;
        bubble.addEventListener('touchstart', () => {
          pressTimer = setTimeout(() => {
            pressTimer = null;
            openUserBubbleContextMenu(bubble.getBoundingClientRect(), { text, requestId, event });
          }, 480);
        }, { passive: true });
        bubble.addEventListener('touchend', () => { if (pressTimer) clearTimeout(pressTimer); }, { passive: true });
        bubble.addEventListener('touchcancel', () => { if (pressTimer) clearTimeout(pressTimer); }, { passive: true });
        bubble.addEventListener('touchmove', () => { if (pressTimer) clearTimeout(pressTimer); }, { passive: true });
      }

      row.appendChild(bubble);
    }

    return row;
  }

  function buildAssistantBlock({
    text,
    attachments = [],
    event = null,
    isStreaming = false,
    showActionBar = false,
    showBranch = false,
    lastUserTurn = null,
  }) {
    const block = document.createElement('div');
    block.className = 'turn-assistant-block';
    const rawLinkMetadata = Array.isArray(event?.linkMetadata)
      ? event.linkMetadata
      : (Array.isArray(event?.metadata?.linkMetadata) ? event.metadata.linkMetadata : []);
    const linkMetaMap = new Map();
    for (const item of rawLinkMetadata) {
      if (item && item.url) linkMetaMap.set(item.url, item);
    }

    if (text) {
      const prose = document.createElement('div');
      prose.className = 'turn-assistant-prose';
      renderMarkdownInto(prose, text, (msg) => onToast?.(msg), {
        linkMetadata: linkMetaMap,
        isStreaming,
      });
      if (!isStreaming) scheduleContainerLinkPreviews(prose, linkMetaMap);
      block.appendChild(prose);
    }

    const toolSources = rawLinkMetadata.filter((item) => item && item.url && (!item.origin || item.origin === 'tool'));
    if (toolSources.length > 0) {
      const sourcesStrip = buildSourcesStripElement(toolSources);
      if (sourcesStrip) block.appendChild(sourcesStrip);
    }

    if (attachments.length) {
      block.appendChild(buildAttachmentsStrip(attachments));
    }

    // Exact Android AgentMessageActionBar: 48dp hit targets, 32dp circular discs (Copy + Branch + 2-arrow Regenerate)
    if (showActionBar && text) {
      const bar = document.createElement('div');
      bar.className = 'agent-action-bar';

      const makeAction = (iconName, label, onClick) => {
        const hit = document.createElement('button');
        hit.type = 'button';
        hit.className = 'agent-action-hit';
        hit.title = label;
        hit.setAttribute('aria-label', label);
        const disc = document.createElement('span');
        disc.className = 'agent-action-disc';
        disc.appendChild(createIconSvg(iconName, 16));
        hit.appendChild(disc);
        hit.addEventListener('click', () => onClick(disc));
        return hit;
      };

      bar.appendChild(makeAction('copy', t('chat.copy_message'), async (disc) => {
        try {
          await navigator.clipboard.writeText(text);
          disc.classList.add('is-copied');
          disc.replaceChildren(createIconSvg('check', 16));
          setTimeout(() => {
            disc.classList.remove('is-copied');
            disc.replaceChildren(createIconSvg('copy', 16));
          }, 2000);
        } catch {}
      }));

      if (showBranch && event) {
        bar.appendChild(makeAction('fork', t('chat.branch'), () => {
          void branchFromEvent(event);
        }));
      }

      if (lastUserTurn?.text) {
        bar.appendChild(makeAction('refresh', t('chat.regenerate'), () => {
          void regenerateTurn(lastUserTurn);
        }));
      }

      block.appendChild(bar);
    }

    return block;
  }

  function buildAttachmentsStrip(attachments) {
    const strip = document.createElement('div');
    strip.className = 'msg-attachments-strip';
    const transport = getTransport?.();

    for (const att of attachments) {
      const name = att.originalName || att.filename || att.name || t('chat.attachment');
      const mime = String(att.mimeType || '');
      const url = att.downloadUrl || att.url || (att.assetId ? `/api/assets/${encodeURIComponent(att.assetId)}/download` : '');

      if (mime.startsWith('image/') && url && transport?.fetchBlobUrl) {
        const img = document.createElement('img');
        img.className = 'msg-attach-img';
        img.alt = name;
        void transport.fetchBlobUrl(url).then((blobUrl) => {
          img.src = blobUrl;
        }).catch(() => {});
        img.addEventListener('click', () => {
          if (img.src) window.open(img.src, '_blank', 'noopener');
        });
        strip.appendChild(img);
      } else {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'msg-attach-chip';
        chip.append(
          createIconSvg('file', 14),
          document.createTextNode(`${name}${att.sizeBytes ? ` (${formatFileSize(att.sizeBytes)})` : ''}`),
        );
        if (url && transport?.downloadFile) {
          chip.addEventListener('click', () => {
            void transport.downloadFile(url, name).catch((err) => onToast?.(err?.message || t('chat.download_failed')));
          });
        }
        strip.appendChild(chip);
      }
    }
    return strip;
  }

  function buildAsyncQuestionsCard(group) {
    const items = Array.isArray(group?.items) ? group.items : [];
    const allAnswered = items.length > 0 && items.every((q) => q.answered);
    const expanded = ctx.expandedAnsweredQuestions.has(group.key);

    const card = document.createElement('div');
    card.className = 'approval-card async-question-card';
    const text = extractEventText(group.event);
    const attachments = Array.isArray(group.event.attachments) ? group.event.attachments : [];
    if (text || attachments.length) {
      card.appendChild(buildAssistantBlock({ text, attachments, event: group.event }));
    }
    if (allAnswered && group.followup) {
      const label = document.createElement('span');
      label.className = 'muted-copy';
      label.textContent = t('chat.question.answered');
      card.appendChild(label);
      return card;
    }
    if (allAnswered) {
      const chip = document.createElement('div');
      chip.className = 'async-q-answered-card';
      const headBtn = document.createElement('button');
      headBtn.type = 'button';
      headBtn.className = 'async-q-answered-head';
      const summary = items.map((q) => {
        const ans = q.isSecret && q.answeredText ? '••••••' : q.answeredText;
        return ans ? `${q.promptText}: ${ans}` : q.promptText;
      }).join(' · ');
      const checkWrap = document.createElement('span');
      checkWrap.className = 'async-q-check-icon';
      checkWrap.appendChild(createIconSvg('check', 15));
      const lbl = document.createElement('span');
      lbl.className = 'async-q-answered-summary';
      lbl.textContent = `${t('chat.question.answered')} · ${summary}`;
      headBtn.append(checkWrap, lbl, createIconSvg(expanded ? 'chevron-down' : 'chevron-right', 14));
      headBtn.addEventListener('click', () => {
        if (expanded) ctx.expandedAnsweredQuestions.delete(group.key);
        else ctx.expandedAnsweredQuestions.add(group.key);
        renderTimeline();
      });
      chip.appendChild(headBtn);
      if (expanded) {
        const detail = document.createElement('div');
        detail.className = 'async-q-answered-detail';
        for (const q of items) {
          const row = document.createElement('div');
          row.className = 'async-q-answered-row';
          const qt = document.createElement('strong');
          qt.textContent = q.promptText;
          const at = document.createElement('span');
          at.className = 'muted-copy';
          at.textContent = q.isSecret && q.answeredText ? '••••••' : (q.answeredText || '—');
          row.append(qt, at);
          detail.appendChild(row);
        }
        chip.appendChild(detail);
      }
      card.appendChild(chip);
      return card;
    }

    if (!group.followup) {
      const head = document.createElement('div');
      head.className = 'approval-card-head';
      head.append(createIconSvg('chat', 18), document.createTextNode(t('chat.question.title')));
      card.appendChild(head);
    }

    let stateByIdx = ctx.asyncQuestionDrafts.get(group.key);
    if (!Array.isArray(stateByIdx) || stateByIdx.length !== items.length) {
      stateByIdx = items.map(() => ({ selected: new Set(), custom: '' }));
      ctx.asyncQuestionDrafts.set(group.key, stateByIdx);
    }
    const submitting = ctx.submittingAsyncQuestionKeys.has(group.key);

    items.forEach((q, qIdx) => {
      if (q.answered) return;
      const st = stateByIdx[qIdx];
      const block = document.createElement('div');
      block.className = 'question-item-block';
      if (q.header) {
        const h = document.createElement('div');
        h.className = 'question-item-header';
        h.textContent = q.header;
        block.appendChild(h);
      }
      if (q.promptText && text.trim() !== q.promptText) {
        const prompt = document.createElement('p');
        prompt.className = 'question-item-prompt';
        prompt.textContent = q.promptText;
        block.appendChild(prompt);
      }

      if (q.options.length > 0) {
        const chipWrap = document.createElement('div');
        chipWrap.className = 'question-options-wrap';
        q.options.forEach((opt) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `question-option-chip${st.selected.has(opt.value) ? ' is-selected' : ''}`;
          btn.disabled = submitting;
          btn.textContent = opt.label;
          if (opt.description) btn.title = opt.description;
          btn.addEventListener('click', () => {
            if (q.multiSelect) {
              if (st.selected.has(opt.value)) st.selected.delete(opt.value);
              else st.selected.add(opt.value);
              btn.classList.toggle('is-selected', st.selected.has(opt.value));
            } else {
              st.selected.clear();
              st.selected.add(opt.value);
              st.custom = '';
              input.value = '';
              for (const sibling of chipWrap.querySelectorAll('.question-option-chip')) {
                sibling.classList.toggle('is-selected', sibling === btn);
              }
            }
          });
          chipWrap.appendChild(btn);
        });
        block.appendChild(chipWrap);
      }

      const input = document.createElement('input');
      input.type = q.isSecret ? 'password' : 'text';
      input.className = 'text-input question-custom-input';
      input.dataset.draftFocusKey = `aq:${group.key}:${qIdx}`;
      input.disabled = submitting;
      input.value = st.custom;
      input.placeholder = q.options.length > 0 ? t('chat.question.custom_placeholder') : t('chat.question.input_placeholder');
      input.addEventListener('input', () => {
        st.custom = input.value;
        if (!q.multiSelect && st.custom.trim()) {
          st.selected.clear();
          block.querySelectorAll('.is-selected').forEach((btn) => btn.classList.remove('is-selected'));
        }
      });
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        submitBtn.click();
      });
      block.appendChild(input);
      card.appendChild(block);
    });

    const actions = document.createElement('div');
    actions.className = 'approval-card-actions';
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    submitBtn.disabled = submitting;
    submitBtn.textContent = submitting ? t('chat.question.submitting') : t('chat.question.submit');
    submitBtn.addEventListener('click', () => {
      const replies = [];
      items.forEach((q, qIdx) => {
        if (q.answered) return;
        const st = stateByIdx[qIdx];
        const parts = [...st.selected];
        if (st.custom.trim()) parts.push(st.custom.trim());
        const answer = parts.join(', ').trim();
        if (answer) {
          replies.push({ questionItemId: q.id, question: q.promptText, answer });
        }
      });
      if (!replies.length) {
        onToast?.(t('chat.question.answer_required'));
        return;
      }
      if (group.followup) void submitAsyncQuestionReplies(group.key, [], replies[0].answer);
      else void submitAsyncQuestionReplies(group.key, replies);
    });
    actions.appendChild(submitBtn);
    card.appendChild(actions);
    return card;
  }

  async function submitPlanCardAction(planEv, action, text = '') {
    const transport = getTransport?.();
    const planId = String(planEv?.planId || planEv?.artifactId || planEv?.id || '').trim();
    if (!ctx.sessionId || !planId || !transport?.isRealtimeConnected?.()) {
      onToast?.(t('chat.connect_first'));
      return;
    }
    if (ctx.submittingPlanIds.has(planId)) return;
    ctx.submittingPlanIds.add(planId);
    renderTimeline();
    const requestId = `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/plans/${encodeURIComponent(planId)}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify({
          action,
          requestId,
          ...(text ? { text } : {}),
          ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
          ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
          ...(ctx.fastResponses ? { serviceTier: 'fast' } : {}),
          uiLanguage: getLocale(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.plan.action_failed')} (${res.status})`);
      }
      const data = await res.json().catch(() => ({}));
      if (action === 'execute') {
        ctx.planMode = false;
        if (ctx.sessionMeta) ctx.sessionMeta.interactionMode = 'agent';
        onToast?.(t('chat.plan.started'));
      } else {
        onToast?.(t('chat.plan.revise_sent'));
      }
      if (data?.run?.id) ctx.activeRunId = data.run.id;
      ctx.runStatus = 'running';
      ctx.runStartedAt = Date.now();
      ctx.runEndedAt = 0;
      notifyOuterState();
      renderComposerControls();
      updatePolling();
      await fetchDelta();
      onCatalogDirty?.();
    } catch (err) {
      onToast?.(err?.message || t('chat.plan.action_failed'));
    } finally {
      ctx.submittingPlanIds.delete(planId);
      renderTimeline();
    }
  }

  function buildPlanCard(ev) {
    const planId = String(ev?.planId || ev?.artifactId || ev?.id || '').trim();
    const state = String(ev?.state || 'awaiting_decision').trim().toLowerCase();
    const intent = String(ev?.planIntent || 'proposal').trim().toLowerCase();
    const titleText = String(ev?.title || '').trim() || t('chat.plan.title');
    let bodyText = String(ev?.bodyMarkdown || extractEventText(ev) || '').trim();
    if (!bodyText && Array.isArray(ev?.items) && ev.items.length) {
      bodyText = ev.items.map((item, idx) => {
        if (typeof item === 'string') return `${idx + 1}. ${item}`;
        const label = String(item?.step || item?.title || item?.text || '').trim();
        if (!label) return '';
        const mark = item?.completed === true || item?.status === 'completed' ? '[x] ' : '';
        return `${idx + 1}. ${mark}${label}`;
      }).filter(Boolean).join('\n');
    }

    const card = document.createElement('div');
    card.className = 'plan-card';
    if (planId) card.dataset.planId = planId;
    card.dataset.planState = state;

    const head = document.createElement('div');
    head.className = 'plan-card-head';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'plan-card-title-wrap';
    titleWrap.append(createIconSvg('edit', 16), document.createTextNode(titleText));
    const badge = document.createElement('span');
    const stateClass = state === 'completed'
      ? ' is-completed'
      : (state === 'cancelled' || state === 'failed' ? ` is-${state}` : '');
    badge.className = `plan-card-badge${stateClass}`;
    badge.textContent = t(`chat.plan.state.${state}`) !== `chat.plan.state.${state}`
      ? t(`chat.plan.state.${state}`)
      : state;
    head.append(titleWrap, badge);
    card.appendChild(head);

    if (bodyText) {
      const body = document.createElement('div');
      body.className = 'plan-card-body assistant-markdown';
      renderMarkdownInto(body, bodyText, (msg) => onToast?.(msg), {});
      card.appendChild(body);
    }

    const busy = Boolean(planId && ctx.submittingPlanIds.has(planId));
    const canAct = Boolean(planId && ctx.sessionId && intent !== 'progress' && !['executing', 'completed'].includes(state));
    const actions = document.createElement('div');
    actions.className = 'plan-card-actions';

    if (bodyText) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      copyBtn.textContent = t('chat.copy');
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(bodyText);
          onToast?.(t('chat.copied'));
        } catch {}
      });
      actions.appendChild(copyBtn);
    }

    if (canAct) {
      const reviseBtn = document.createElement('button');
      reviseBtn.type = 'button';
      reviseBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      reviseBtn.textContent = t('chat.plan.revise');
      reviseBtn.disabled = busy || ctx.runStatus === 'running';
      reviseBtn.addEventListener('click', () => {
        if (onOpenSheet) {
          onOpenSheet({
            title: t('chat.plan.revise'),
            subtitle: titleText,
            renderBody(container) {
              const form = document.createElement('form');
              form.className = 'login-form';
              const inp = document.createElement('textarea');
              inp.className = 'text-input';
              inp.rows = 4;
              inp.placeholder = t('chat.plan.revise_prompt');
              inp.required = true;
              const btn = document.createElement('button');
              btn.type = 'submit';
              btn.className = 'pill-btn pill-btn-primary full-width';
              btn.textContent = t('chat.plan.revise');
              form.append(inp, btn);
              form.addEventListener('submit', (e) => {
                e.preventDefault();
                const feedback = inp.value.trim();
                if (!feedback) return;
                onCloseSheet?.();
                void submitPlanCardAction(ev, 'revise', feedback);
              });
              container.appendChild(form);
              requestAnimationFrame(() => inp.focus());
            },
          });
        } else {
          const feedback = window.prompt(t('chat.plan.revise_prompt'), '')?.trim();
          if (feedback) void submitPlanCardAction(ev, 'revise', feedback);
        }
      });

      const execBtn = document.createElement('button');
      execBtn.type = 'button';
      execBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      execBtn.textContent = t('chat.plan.execute');
      execBtn.disabled = busy || ctx.runStatus === 'running';
      execBtn.addEventListener('click', () => {
        void submitPlanCardAction(ev, 'execute');
      });
      actions.append(reviseBtn, execBtn);
    }

    if (actions.childElementCount > 0) {
      card.appendChild(actions);
    }
    return card;
  }

  function buildApprovalCard(apr) {
    const card = document.createElement('div');
    card.className = 'approval-card';
    const questions = Array.isArray(apr.questions) && apr.questions.length ? apr.questions : null;
    const optional = !isBlockingApproval(apr);

    const head = document.createElement('div');
    head.className = 'approval-card-head';
    head.append(createIconSvg(questions ? 'chat' : 'shield', 18), document.createTextNode(
      apr.title || t(optional ? 'chat.question.optional' : questions ? 'chat.question.title' : 'chat.approval_title'),
    ));
    card.appendChild(head);

    if (apr.summary || apr.description || (!questions && apr.reason) || apr.message) {
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.style.margin = '0';
      p.textContent = apr.summary || apr.description || apr.reason || apr.message;
      card.appendChild(p);
    }

    // 1. Multi-question approval (e.g. ask_user_question / request_user_input)
    const draftKey = String(apr.approvalId || apr.id || 'apr');
    const draftBucket = ctx.approvalDrafts.get(draftKey) || {};
    ctx.approvalDrafts.set(draftKey, draftBucket);

    if (questions) {
      if (!Array.isArray(draftBucket.answersState) || draftBucket.answersState.length !== questions.length) {
        draftBucket.answersState = questions.map(() => ({ selected: new Set(), custom: '' }));
      }
      const answersState = draftBucket.answersState;
      const codex = apr.providerMethod === 'item/tool/requestUserInput' || apr.source === 'codex-app-server'
        || apr.approvalId.startsWith('item/tool/requestUserInput:') || optional;
      questions.forEach((q, qIdx) => {
        const st = answersState[qIdx];
        const isMulti = Boolean(q?.multiSelect || q?.allowMultiple);
        const block = document.createElement('div');
        block.className = 'question-item-block';
        if (q?.header) {
          const h = document.createElement('div');
          h.className = 'question-item-header';
          h.textContent = String(q.header);
          block.appendChild(h);
        }
        const prompt = document.createElement('p');
        prompt.className = 'question-item-prompt';
        prompt.textContent = String(q?.question || q?.prompt || q?.title || '');
        block.appendChild(prompt);

        const opts = Array.isArray(q?.options) ? q.options : [];
        if (opts.length) {
          const chipWrap = document.createElement('div');
          chipWrap.className = 'question-options-wrap';
          opts.forEach((rawOpt, value) => {
            const label = typeof rawOpt === 'string' ? rawOpt : String(rawOpt?.label || rawOpt?.value || '');
            if (!label) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `question-option-chip${st.selected.has(value) ? ' is-selected' : ''}`;
            btn.disabled = Boolean(draftBucket.submitting);
            btn.textContent = label;
            if (rawOpt?.description) btn.title = String(rawOpt.description);
            btn.addEventListener('click', () => {
              if (isMulti) {
                if (st.selected.has(value)) st.selected.delete(value);
                else st.selected.add(value);
                btn.classList.toggle('is-selected', st.selected.has(value));
              } else {
                st.selected.clear();
                st.selected.add(value);
                st.custom = '';
                input.value = '';
                for (const s of chipWrap.querySelectorAll('.question-option-chip')) {
                  s.classList.toggle('is-selected', s === btn);
                }
              }
            });
            chipWrap.appendChild(btn);
          });
          block.appendChild(chipWrap);
        }

        const input = document.createElement('input');
        input.type = q?.isSecret ? 'password' : 'text';
        input.className = 'text-input question-custom-input';
        input.dataset.draftFocusKey = `apr:${draftKey}:${qIdx}`;
        input.disabled = Boolean(draftBucket.submitting);
        input.value = st.custom;
        input.placeholder = opts.length ? t('chat.question.custom_placeholder') : t('chat.question.input_placeholder');
        input.addEventListener('input', () => {
          st.custom = input.value;
          if (!isMulti && st.custom.trim()) {
            st.selected.clear();
            block.querySelectorAll('.is-selected').forEach((btn) => btn.classList.remove('is-selected'));
          }
        });
        if (!codex || !opts.length || q.isOther !== false) block.appendChild(input);
        card.appendChild(block);
      });

      const actions = document.createElement('div');
      actions.className = 'approval-card-actions';
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      submitBtn.disabled = Boolean(draftBucket.submitting);
      submitBtn.textContent = t(draftBucket.submitting ? 'chat.question.submitting' : 'chat.question.submit');
      submitBtn.addEventListener('click', () => {
        const customAnswers = answersState.map((st) => st.custom.trim());
        const multiChoices = answersState.map((st) => [...st.selected]);
        const answered = multiChoices.map((selected, idx) => selected.length > 0 || Boolean(customAnswers[idx]));
        if (optional ? !answered.some(Boolean) : !answered.every(Boolean)) {
          onToast?.(t('chat.question.answer_required'));
          return;
        }
        if (codex) {
          const answers = Object.create(null);
          questions.forEach((q, idx) => {
            if (!answered[idx]) return;
            const key = String(q.id || q.key || q.name || `question_${idx + 1}`);
            const values = multiChoices[idx].map((index) => {
              const opt = q.options[index];
              return typeof opt === 'string' ? opt : (opt.label || opt.value);
            });
            if (customAnswers[idx]) values.push(customAnswers[idx]);
            answers[key] = { answers: values };
          });
          void submitApproval(apr, 'approve', { answers });
        } else if (apr.provider === 'claude' || apr.approvalId.startsWith('claude:') || questions.some((q) => q.multiSelect || q.allowMultiple)) {
          void submitApproval(apr, 'approve_with_multi_choices', { multiChoices, customAnswers });
        } else {
          const choices = multiChoices.map(([index], idx) => {
            const opt = questions[idx].options?.[index];
            return typeof opt === 'string' ? opt : (opt?.value || opt?.label || '');
          });
          void submitApproval(apr, customAnswers.some(Boolean) ? 'approve_with_answers' : 'approve', { choices, customAnswers });
        }
      });

      const denyBtn = document.createElement('button');
      denyBtn.type = 'button';
      denyBtn.className = optional ? 'pill-btn pill-btn-sm' : 'pill-btn pill-btn-danger pill-btn-sm';
      denyBtn.disabled = Boolean(draftBucket.submitting);
      denyBtn.textContent = t(optional ? 'chat.question.skip' : 'chat.deny');
      denyBtn.addEventListener('click', () => {
        if (optional) void submitApproval(apr, 'approve', { emptySkip: true });
        else void submitApproval(apr, 'deny');
      });

      actions.append(submitBtn, denyBtn);
      card.appendChild(actions);
      return card;
    }

    // 2. MCP Elicitation form approval (requestedSchema)
    const elicitationSchema = apr.requestedSchema || apr.elicitation?.requestedSchema || null;
    if (elicitationSchema && typeof elicitationSchema === 'object' && elicitationSchema.properties) {
      if (!draftBucket.elicitationValues || typeof draftBucket.elicitationValues !== 'object') {
        draftBucket.elicitationValues = {};
      }
      const values = draftBucket.elicitationValues;
      const props = elicitationSchema.properties || {};
      const requiredFields = new Set(Array.isArray(elicitationSchema.required) ? elicitationSchema.required : []);
      for (const [key, spec] of Object.entries(props)) {
        const field = document.createElement('label');
        field.className = 'field-group';
        const labelSpan = document.createElement('span');
        labelSpan.textContent = `${spec?.title || key}${requiredFields.has(key) ? ' *' : ''}`;
        field.appendChild(labelSpan);

        if (spec?.type === 'boolean') {
          if (values[key] === undefined) values[key] = Boolean(spec?.default);
          const sw = createAgentoSwitch(Boolean(values[key]), (next) => { values[key] = next; }, key);
          field.appendChild(sw);
        } else if (Array.isArray(spec?.enum) && spec.enum.length) {
          const sel = document.createElement('select');
          sel.className = 'text-input';
          sel.dataset.draftFocusKey = `elic:${draftKey}:${key}`;
          if (values[key] === undefined) values[key] = String(spec?.default ?? spec.enum[0] ?? '');
          for (const optVal of spec.enum) {
            const opt = document.createElement('option');
            opt.value = String(optVal);
            opt.textContent = String(optVal);
            if (opt.value === String(values[key])) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener('change', () => { values[key] = sel.value; });
          field.appendChild(sel);
        } else {
          const inp = document.createElement('input');
          inp.className = 'text-input';
          inp.dataset.draftFocusKey = `elic:${draftKey}:${key}`;
          inp.type = spec?.type === 'number' || spec?.type === 'integer' ? 'number' : 'text';
          if (values[key] !== undefined) {
            inp.value = String(values[key]);
          } else if (spec?.default !== undefined) {
            inp.value = String(spec.default);
            values[key] = spec.default;
          }
          if (spec?.description) inp.placeholder = String(spec.description);
          inp.addEventListener('input', () => {
            if (spec?.type === 'number' || spec?.type === 'integer') {
              values[key] = inp.value === '' ? undefined : Number(inp.value);
            } else {
              values[key] = inp.value;
            }
          });
          field.appendChild(inp);
        }
        card.appendChild(field);
      }

      const actions = document.createElement('div');
      actions.className = 'approval-card-actions';
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      acceptBtn.textContent = t('chat.question.submit');
      acceptBtn.addEventListener('click', () => {
        for (const reqKey of requiredFields) {
          if (values[reqKey] === undefined || values[reqKey] === '') {
            onToast?.(t('chat.question.answer_required'));
            return;
          }
        }
        void submitApproval(apr, 'approve', {
          elicitationResponse: { action: 'accept', content: values },
        });
      });
      const declineBtn = document.createElement('button');
      declineBtn.type = 'button';
      declineBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
      declineBtn.textContent = t('chat.deny');
      declineBtn.addEventListener('click', () => {
        void submitApproval(apr, 'deny', {
          elicitationResponse: { action: 'decline' },
        });
      });
      actions.append(acceptBtn, declineBtn);
      card.appendChild(actions);
      return card;
    }

    // 3. Standard tool/command approval
    if (apr.command || apr.toolInput) {
      const cmd = document.createElement('pre');
      cmd.className = 'approval-card-cmd';
      cmd.textContent = typeof apr.command === 'string' ? apr.command : JSON.stringify(apr.toolInput, null, 2);
      card.appendChild(cmd);
    }

    const actions = document.createElement('div');
    actions.className = 'approval-card-actions';
    const allowBtn = document.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    allowBtn.textContent = t('chat.approve');
    allowBtn.addEventListener('click', () => { void submitApproval(apr, 'approve'); });

    const sessionBtn = document.createElement('button');
    sessionBtn.type = 'button';
    sessionBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
    sessionBtn.textContent = t('chat.approve_session');
    sessionBtn.addEventListener('click', () => { void submitApproval(apr, 'approve_for_session'); });

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
    denyBtn.textContent = t('chat.deny');
    denyBtn.addEventListener('click', () => { void submitApproval(apr, 'deny'); });

    actions.append(allowBtn, sessionBtn, denyBtn);
    card.appendChild(actions);
    return card;
  }

  function persistSessionRuntime(patch) {
    if (patch && typeof patch === 'object') {
      if (ctx.sessionMeta) {
        if (typeof patch.tool === 'string') ctx.sessionMeta.tool = patch.tool;
        if (typeof patch.model === 'string') ctx.sessionMeta.model = patch.model;
        if (typeof patch.effort === 'string') ctx.sessionMeta.effort = patch.effort;
        if (typeof patch.riskMode === 'string') ctx.sessionMeta.riskMode = patch.riskMode;
        if (typeof patch.interactionMode === 'string') ctx.sessionMeta.interactionMode = patch.interactionMode;
      }
      notifyOuterState();
    }
    const transport = getTransport?.();
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) return Promise.resolve();
    const sessionId = ctx.sessionId;
    const nextPersist = Promise.resolve(ctx.pendingRuntimePersist)
      .catch(() => {})
      .then(async () => {
        await transport.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
      })
      .catch(() => {})
      .finally(() => {
        if (ctx.pendingRuntimePersist === nextPersist) {
          ctx.pendingRuntimePersist = null;
        }
      });
    ctx.pendingRuntimePersist = nextPersist;
    return nextPersist;
  }

  async function compactCurrentSession() {
    const transport = getTransport?.();
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) return;
    const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/compact`, { method: 'POST' });
    if (res.ok) {
      onToast?.(t('chat.compacted'));
      void fetchDelta();
    } else {
      onToast?.(t('chat.compact_failed'));
    }
  }

  function handleRealtimeEvent(payload) {
    if (!ctx.sessionId || !payload) return;
    const evSessId = String(payload.sessionId || payload.session_id || '');
    if (evSessId && evSessId !== ctx.sessionId) return;
    const type = String(payload.type || '').toLowerCase();
    if (type === 'session_events' && Array.isArray(payload.events)) {
      let hasStreamDelta = false;
      let hasOther = false;
      for (const inner of payload.events) {
        const innerType = String(inner?.type || '').toLowerCase();
        if (innerType === 'codex_summary_title') {
          const title = String(inner?.turnProgressText || inner?.title || '').trim();
          if (title) ctx.liveProgressText = title;
        } else if (innerType.includes('delta') || innerType.includes('stream')) {
          const chunk = inner?.delta || inner?.text || inner?.content || '';
          if (typeof chunk === 'string' && chunk) {
            ctx.streamingText += chunk;
            ctx.runStatus = 'running';
            hasStreamDelta = true;
          }
        } else {
          hasOther = true;
        }
      }
      if (hasStreamDelta || ctx.liveProgressText) {
        notifyOuterState();
        if (hasStreamDelta) {
          renderComposerControls();
          renderTimeline();
          if (ctx.followTail) scrollToBottom(false);
        }
      }
      if (hasOther || !hasStreamDelta) void fetchDelta();
      return;
    }
    if (type === 'codex_summary_title') {
      const title = String(payload.turnProgressText || payload.title || '').trim();
      if (title) {
        ctx.liveProgressText = title;
        notifyOuterState();
      }
      return;
    }
    if (type.includes('delta') || type.includes('stream')) {
      const chunk = payload.delta || payload.text || payload.content || '';
      if (typeof chunk === 'string' && chunk) {
        ctx.streamingText += chunk;
        ctx.runStatus = 'running';
        notifyOuterState();
        renderComposerControls();
        renderTimeline();
        if (ctx.followTail) scrollToBottom(false);
        return;
      }
    }
    void fetchDelta();
  }

  function stopPolling() {
    if (ctx.pollTimer) {
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
    }
  }

  renderComposerControls();

  return {
    openSession,
    startNewSession() {
      void openSession('');
    },
    openEffortPopover(mode = 'effort') {
      openPopover(mode);
    },
    getRuntimeState() {
      const toolMeta = getSelectedToolMeta();
      const activeToolId = toolMeta?.id || ctx.selectedTool || ctx.sessionMeta?.tool || '';
      const modelsEntry = getModelsEntryForTool(activeToolId);
      const modelMeta = getSelectedModelMeta();
      const effortLevels = normalizeEffortLevels(modelMeta, modelsEntry?.effortLevels);
      return {
        sessionId: ctx.sessionId,
        tool: activeToolId,
        toolLabel: toolMeta?.label || activeToolId,
        model: ctx.selectedModel || modelMeta?.id || '',
        modelLabel: modelMeta?.label || ctx.selectedModel || '',
        effort: ctx.selectedEffort || 'medium',
        effortLevels,
        riskMode: resolveEffectiveRiskMode(),
        riskModeExplicit: ctx.selectedRiskModeExplicit,
        accountDefaultRiskMode: resolveAccountDefaultRiskMode(),
        interactionMode: ctx.planMode ? 'plan' : 'agent',
        toolsCatalog: [...ctx.toolsCatalog],
        models: getModelsForTool(activeToolId),
        modelsLoading: Boolean(modelsEntry?.loading),
      };
    },
    async setRuntimeState(patch = {}) {
      if (!patch || typeof patch !== 'object') return;
      const persistPatch = {};
      if (typeof patch.tool === 'string' && patch.tool.trim()) {
        ctx.selectedTool = patch.tool.trim();
        persistPatch.tool = ctx.selectedTool;
        const cached = getModelsEntryForTool(ctx.selectedTool);
        if (!patch.model) {
          ctx.selectedModel = cached?.defaultModel || cached?.models?.[0]?.id || '';
          if (ctx.selectedModel) persistPatch.model = ctx.selectedModel;
        }
        void loadModelsForTool(ctx.selectedTool).then((loadedModels) => {
          if (ctx.selectedTool === patch.tool.trim() && !ctx.selectedModel && loadedModels.length > 0) {
            ctx.selectedModel = getModelsEntryForTool(ctx.selectedTool)?.defaultModel || loadedModels[0].id;
            void persistSessionRuntime({ tool: ctx.selectedTool, model: ctx.selectedModel });
            renderComposerControls();
          }
        });
      }
      if (typeof patch.model === 'string') {
        ctx.selectedModel = patch.model.trim();
        if (ctx.selectedModel) persistPatch.model = ctx.selectedModel;
      }
      if (typeof patch.effort === 'string' && patch.effort.trim()) {
        ctx.selectedEffort = patch.effort.trim();
        persistPatch.effort = ctx.selectedEffort;
      }
      if (typeof patch.riskMode === 'string' && RISK_MODE_IDS.includes(patch.riskMode.trim())) {
        ctx.selectedRiskMode = patch.riskMode.trim();
        ctx.selectedRiskModeExplicit = true;
        persistPatch.riskMode = ctx.selectedRiskMode;
      }
      if (typeof patch.interactionMode === 'string' && ['agent', 'plan'].includes(patch.interactionMode.trim().toLowerCase())) {
        ctx.planMode = patch.interactionMode.trim().toLowerCase() === 'plan';
        persistPatch.interactionMode = ctx.planMode ? 'plan' : 'agent';
      }
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      if (Object.keys(persistPatch).length > 0) {
        await persistSessionRuntime(persistPatch);
      } else {
        notifyOuterState();
      }
    },
    onAccountPolicyChanged() {
      if (!ctx.sessionId && !ctx.selectedRiskModeExplicit) {
        ctx.selectedRiskMode = '';
      } else if (ctx.sessionId && ctx.sessionMeta && !ctx.sessionMeta.riskModeExplicit) {
        ctx.selectedRiskModeExplicit = Boolean(
          ctx.selectedRiskMode && ctx.selectedRiskMode !== resolveAccountDefaultRiskMode(),
        );
      }
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      notifyOuterState();
    },
    rerenderLocale() {
      scrollBottomFab.setAttribute('aria-label', t('chat.scroll_bottom'));
      plusBtn.title = t('chat.actions.title');
      plusBtn.setAttribute('aria-label', t('chat.actions.title'));
      speedoBtn.title = t('chat.thinking_effort');
      speedoBtn.setAttribute('aria-label', t('chat.thinking_effort'));
      micBtn.title = t('chat.voice.start');
      micBtn.setAttribute('aria-label', t('chat.voice.start'));
      fsToggleBtn.title = t('chat.fullscreen_edit');
      fsToggleBtn.setAttribute('aria-label', t('chat.fullscreen_edit'));
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      renderTimeline();
    },
    refresh() { return fetchDelta(); },
    refreshLinkPreviews() { renderTimeline(); },
    refreshRuntimeCatalog() { return loadToolsCatalog({ refresh: true }); },
    cancelRun: cancelCurrentRun,
    compactSession: compactCurrentSession,
    handleRealtimeEvent,
    getRunDetails() {
      const toolMeta = getSelectedToolMeta();
      const modelMeta = getSelectedModelMeta();
      const durationMs = ctx.runStartedAt > 0
        ? Math.max(0, (ctx.runEndedAt || Date.now()) - ctx.runStartedAt)
        : 0;
      const toolCallCount = ctx.stepTraces.filter((s) => s.isTool).length || ctx.stepTraces.length;
      return {
        sessionId: ctx.sessionId,
        projectId: ctx.sessionMeta?.projectId || getActiveProjectId?.() || '',
        projectName: resolveProjectName(),
        title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || t('chat.new_conversation'),
        runStatus: ctx.runStatus,
        activeRunId: ctx.activeRunId,
        runStartedAt: ctx.runStartedAt,
        durationMs,
        toolCallCount,
        totalTokens: ctx.totalTokens,
        toolLabel: toolMeta?.label || ctx.selectedTool || '',
        modelLabel: modelMeta?.label || ctx.selectedModel || '',
        liveProgressText: ctx.runStatus === 'running' ? ctx.currentAction || ctx.liveProgressText : '',
        stepTraces: [...ctx.stepTraces],
        changedFiles: [...ctx.changedFiles],
        pendingApprovals: [...ctx.pendingApprovals],
      };
    },
    destroy() {
      stopPolling();
      if (ctx.voiceListening) stopVoiceCapture({ commit: false });
      closePopover();
      dismissContextMenu();
    },
  };
}
