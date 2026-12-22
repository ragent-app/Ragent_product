// Remote chat, backed by the same session and runtime APIs as Android.

import { createIconSvg } from './icons.js';
import { isCodexTextModel } from '../chat/codex-text-model.js';
import { measureComposer } from './composer-sizing.js';
import { getLocale, t } from './i18n.js';
import {
  groupEventsIntoRunTurns,
  mergeIncomingTimelineEvents,
  normalizeDeliveryState,
  reconcilePendingInputs,
} from './timeline-order.js';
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

// An answer is part of the question card, not a second prompt. Keep ordinary
// pasted JSON, attachments and any free text sent alongside the answers.
function visibleUserPrompt(ev, answeredCards) {
  const text = extractEventText(ev);
  if (!ev.asyncQuestionReplies?.length && !ev.answeredQuestionItemIds?.length) return text;
  const envelope = /^\s*<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/i.exec(text);
  if (!envelope) return text;
  const ids = new Set(Array.isArray(ev.answeredQuestionItemIds) ? ev.answeredQuestionItemIds : []);
  const recorded = new Map();
  if (Array.isArray(ev.asyncQuestionReplies)) {
    for (const reply of ev.asyncQuestionReplies) {
      const id = reply?.questionItemId || reply?.id;
      if (id) recorded.set(id, reply.answer ?? reply.value ?? reply.text);
    }
  }
  try {
    const replies = JSON.parse(envelope[1]);
    if (Array.isArray(replies) && replies.length && replies.every(reply =>
      typeof reply?.questionItemId === 'string' && reply.questionItemId
      && typeof reply.answer === 'string' && reply.answer.trim()
      && (recorded.has(reply.questionItemId) ? recorded.get(reply.questionItemId) === reply.answer : ids.has(reply.questionItemId)))) {
      const extra = text.slice(envelope[0].length).trimStart();
      // If history starts after the question, don't echo an unclassified
      // (potentially secret) answer. Its card returns with the previous page.
      if (extra || replies.every(reply => answeredCards.get(reply.questionItemId) === reply.answer)) return extra;
      return t('chat.question.answered');
    }
  } catch { /* Keep non-protocol content intact. */ }
  return text;
}

// Codex can supply the same questions as both a Markdown fallback and
// structured controls. Only remove the fallback if the complete body matches.
function questionIntro(group) {
  const text = extractEventText(group.event);
  if (!text || group.followup) return text;
  const normalize = value => value.replace(/\r\n?/g, '\n').replace(/\n\s*\n/g, '\n').trim();
  const prompts = group.items.map(q => q.promptText).join('\n');
  const fallback = group.items.flatMap(q => [q.promptText, ...q.options.map(opt => '- ' + opt.label)]).join('\n');
  const body = normalize(text);
  return body === normalize(prompts) || body === normalize(fallback) ? '' : text;
}

function isNoticeEvent(ev) {
  const type = String(ev?.type || '').toLowerCase();
  const role = String(ev?.role || '').toLowerCase();
  return type === 'status' || role === 'system';
}

function terminalNotice(ev, text) {
  const notice = isNoticeEvent(ev) || ev.type === 'error';
  if ((notice || /^\s*(?:error|runner launch failed|codex broker)/i.test(text))
    && /CODEX_BROKER_(?:STATE_UNCERTAIN|BINDING_MISMATCH)|CODEX_APP_SERVER_BROKER_(?:ACCESS_DENIED|UNAVAILABLE)|Cannot establish whether the existing Codex broker/i.test(text)) {
    return { status: 'failed', label: t('chat.broker_unavailable') };
  }
  if (notice && /^(?:error\s*[:：]\s*)?cancel(?:l)?ed[.!]?$/i.test(text.trim())) {
    return { status: 'cancelled', label: t('chat.plan.state.cancelled') };
  }
  return null;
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

function isCompletedAssistantMessage(ev) {
  return ((ev.type === 'message' && ev.role === 'assistant') || ev.type === 'assistant_message')
    && (!ev.messageState || ev.messageState === 'completed') && ev.completed !== false
    && ev.textMode !== 'delta' && isAssistantMessageEvent(ev);
}

function isIndependentReply(ev) {
  const phase = String(ev.messagePhase || ev.phase || ev.metadata?.messagePhase || '').trim().toLowerCase();
  if (!phase) return isCompletedAssistantMessage(ev);
  return (phase === 'final_answer' || phase === 'final') && isAssistantMessageEvent(ev);
}

function isInternalCompactionEvent(ev, previous) {
  if (ev.source === 'context_compaction_handoff') return true;
  if (ev.type === 'message' && ev.role === 'assistant' && !ev.runId) {
    const text = extractEventText(ev).trimStart();
    return text.startsWith('# Auto Compress\n') && text.includes('## Kept in current context');
  }
  if (ev.role !== 'system') return false;
  if (ev.type === 'context_operation') {
    return ev.operation === 'compact_context' && ev.trigger === 'automatic'
      && (ev.phase === 'queued' || ev.phase === 'applied');
  }
  if (ev.type !== 'status') return false;
  // The host emits a plain status alongside the structured operation. Only
  // suppress its automatic maintenance notices, never failures or reply text.
  const text = extractEventText(ev).trim();
  return /^Current context (?:exceeded (?:the model window \([^()\r\n]+\)|[\d,.\s]+ tokens)|overflowed) — compacting conversation…$/u.test(text)
    || (text === 'Auto Compress finished — continue from the handoff below'
      && previous?.type === 'context_operation' && previous.operation === 'compact_context'
      && previous.trigger === 'automatic' && previous.phase === 'applied');
}

// Both the main conversation and the member pane receive projected history.
// A run can deliver several independent replies between user prompts.
function projectTurnGroups(events, isSessionWorking, questionGroups = []) {
  const answeredCards = new Map();
  for (const group of questionGroups) {
    if (group.items.every(item => item.answered)) {
      for (const item of group.items) answeredCards.set(item.id, item.answeredText);
    }
  }
  const rawVisible = (events || []).filter((ev, index) =>
    !HIDDEN_EVENT_TYPES.has(String(ev?.type || '').toLowerCase())
    && !isInternalCompactionEvent(ev, events[index - 1]));
  const planBodiesByRun = new Map();
  const mergedPlanByKey = new Map();
  const completedById = new Map();
  const coalesced = [];
  for (const ev of rawVisible) {
    // Keep process history in the run inspector. Never project shell output
    // (which can have role=system) into the chat transcript as a notice.
    if ((isProcessOnlyEvent(ev) || ev.type === 'codex_summary_title')
        && !ev.attachments?.length && !isAsyncMessageEvent(ev)) continue;
    // Overlapping pages can contain two revisions of one message. Keep its
    // original place. Neither the run id nor matching prose proves a replay.
    if (ev.canonicalMessageId && isCompletedAssistantMessage(ev)) {
      const idx = completedById.get(ev.canonicalMessageId);
      if (idx !== undefined) {
        const prev = coalesced[idx];
        if ((ev.lastEventSeq || eventSeq(ev)) >= (prev.lastEventSeq || eventSeq(prev))) {
          coalesced[idx] = {
            ...prev, ...ev, seq: prev.seq,
            ...(ev.textMode === 'metadata' ? { content: extractEventText(prev) } : {}),
            attachments: ev.attachments?.length ? ev.attachments : prev.attachments,
          };
        }
        continue;
      }
      completedById.set(ev.canonicalMessageId, coalesced.length);
    }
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
          // Live decisions can arrive from a later turn. Match the server's
          // history projection so the original proposal never moves on reload.
          ...(prev.runId && prev.runId !== ev.runId ? {
            runId: prev.runId,
            requestId: prev.requestId,
            responseId: prev.responseId,
          } : {}),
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
  return groupEventsIntoRunTurns(visible, {
    isSessionWorking,
    answeredCards,
    visibleUserPrompt,
    isUserEvent,
    isAssistantMessageEvent,
    isIndependentReply,
    isPlanEvent,
    isAsyncMessageEvent,
    isNoticeEvent,
  });
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return n > 0 ? `${n} B` : '';
}

export function normalizeEffortLevels(modelMeta, toolEffortLevels = null) {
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

export function effortChoices(model, fallback) {
  const levels = normalizeEffortLevels(model, fallback);
  // The same model can offer both xhigh and max. Keep their wire IDs
  // separate, and never assign a description by position in the catalog.
  return levels.map((level) => {
    const id = level.id.toLowerCase();
    if (!['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'].includes(id)) return level;
    const label = t('chat.effort.' + (id === 'max' ? 'maximum' : id));
    return { ...level, label, hint: t('chat.effort_hint.' + id) };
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

export async function readPickerCatalog(params, read, active, preview) {
  const deadline = Date.now() + 35000;
  let delay = 1000;
  for (;;) {
    const data = await read('/api/models?' + params);
    const catalog = data?.catalog;
    if (!catalog?.refreshing || !active() || Date.now() + delay > deadline) return data;
    if (data.models?.length) preview?.(data);
    params.delete('refresh');
    await new Promise(resolve => setTimeout(resolve, delay));
    if (!active()) return data;
    delay = Math.min(delay + 1000, 5000);
  }
}

export function catalogMessage(catalog, t) {
  if (catalog?.refreshing) return t('chat.loading_models');
  if (catalog?.status === 'stale') return t('runtime.cached') + ' ' +
    (catalog.fetchedAt ? new Date(catalog.fetchedAt).toLocaleString() : '');
  if (catalog?.status !== 'unavailable') return '';
  const code = catalog.error?.code || '';
  if (/ACCOUNT|CREDENTIAL|BINDING|PROVIDER_DISABLED/.test(code)) return t('runtime.account');
  if (code === 'MODEL_LIST_FILTERED') return t('runtime.filtered');
  if (code === 'MODEL_LIST_EMPTY') return t('chat.no_models');
  return t('runtime.failed');
}

export function extractModelsFromApiResponse(data, toolId) {
  const seen = new Set();
  const models = [];
  const pushList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const raw of arr) {
      const norm = normalizeModelEntry(raw);
      if (!norm || seen.has(norm.id)) continue;
      if (toolId.split('-')[0] === 'codex' && !isCodexTextModel(norm.id)) continue;
      seen.add(norm.id);
      models.push(norm);
    }
  };
  pushList(data?.models);
  pushList(data?.catalog?.models);
  if (Array.isArray(data?.catalogs)) {
    for (const cat of data.catalogs) pushList(cat?.models);
  }
  const preferred = String(data?.defaultModel || data?.catalog?.defaultModel || '').trim();
  const defaultModel = seen.has(preferred) ? preferred : (models[0]?.id || '');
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

export function createAttachmentPicker(addAttachmentFiles, onCloseSheet) {
  const makeInput = (photo, capture = false) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.hidden = true;
    input.multiple = !capture;
    if (photo) input.accept = 'image/*';
    if (capture) input.setAttribute('capture', 'environment');
    input.addEventListener('change', () => {
      const files = [...(input.files || [])];
      input.value = '';
      if (files.length) addAttachmentFiles(files);
    });
    return input;
  };
  const imageInput = makeInput(true);
  const fileInput = makeInput(false);
  const captureInput = makeInput(true, true);
  function tiles() {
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
      makeTile('paperclip', t('chat.actions.files'), 'tint-accent', () => fileInput.click()),
      makeTile('camera', t('chat.actions.capture'), 'tint-accent', () => captureInput.click()),
    );
    return tileGrid;
  }
  return { imageInput, fileInput, captureInput, tiles };
}

export function renderAttachmentChips(attachStrip, attachments, remove, preview) {
  attachStrip.replaceChildren();
  attachStrip.hidden = attachments.length === 0;
  for (const att of attachments) {
    const chip = document.createElement('div');
    chip.className = 'attach-draft-chip';
    if (att.previewUrl && att.mimeType.startsWith('image/')) {
      const img = document.createElement('img');
      img.src = att.previewUrl;
      img.alt = att.originalName;
      img.className = 'attach-draft-thumb';
      if (preview) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'attach-draft-open';
        button.append(img);
        button.addEventListener('click', () => preview(img.src, att.originalName));
        chip.append(button);
      } else chip.appendChild(img);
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
      if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
      remove(att);
    });
    chip.append(name, rm);
    attachStrip.appendChild(chip);
  }
}

export function appendAttachmentFiles(attachments, files, onToast) {
  for (const file of files) {
    if (attachments.length >= 8) {
      onToast?.(t('chat.max_attachments'));
      break;
    }
    const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : '';
    attachments.push({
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
}

export async function uploadMessageAttachments(transport, attachments, sessionId, quotaBatchId, renderAttachmentDrafts = () => {}) {
  if (!transport || !attachments.length) return [];
  const batchId = quotaBatchId || (globalThis.crypto?.randomUUID?.() || `batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const uploaded = [];
  for (const att of attachments) {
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

export function renderMessageAttachments(attachments, { transport, onToast, assistant = false, preview } = {}) {
  const strip = document.createElement('div');
  strip.className = 'msg-attachments-strip';

  for (const att of attachments) {
    const label = att.originalName || att.filename || att.name || t('chat.attachment');
    // Older deliveries retained the closing Markdown delimiter on a path.
    // User uploads and the asset address must stay byte-for-byte intact.
    const name = assistant ? String(label).replace(/^([^`]+\.[a-z0-9]{1,12})`{1,3}$/i, '$1') : label;
    const mime = String(att.mimeType || '');
    const url = att.downloadUrl || att.url || (att.assetId ? `/api/assets/${encodeURIComponent(att.assetId)}/download` : '');

    const local = att.file instanceof Blob && att.previewUrl;
    if (mime.startsWith('image/') && (local || (url && transport?.fetchBlobUrl))) {
      const img = document.createElement('img');
      img.className = 'msg-attach-img';
      img.alt = name;
      if (preview) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'msg-attach-preview';
        button.setAttribute('aria-label', name);
        button.append(createIconSvg('image', 21), img);
        const ready = (async () => {
          img.src = local || await transport.fetchBlobUrl(url);
          await img.decode();
          button.classList.add('decoded');
          return img.src;
        })().catch(() => '');
        button.addEventListener('click', async () => {
          const src = await ready;
          if (!button.isConnected) return;
          if (src) preview(src, name);
          else if (url && transport?.downloadFile) {
            void transport.downloadFile(url, name).catch(() => onToast?.(t('chat.download_failed')));
          }
          else onToast?.(t('chat.download_failed'));
        });
        strip.appendChild(button);
      } else {
        void transport.fetchBlobUrl(url).then(blobUrl => { img.src = blobUrl; }).catch(() => {});
        img.addEventListener('click', () => {
          if (img.src) window.open(img.src, '_blank', 'noopener');
        });
        strip.appendChild(img);
      }
    } else {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'msg-attach-chip';
      if (preview) {
        const details = document.createElement('span');
        const label = document.createElement('span');
        label.textContent = name;
        details.append(label);
        if (att.sizeBytes) {
          const size = document.createElement('small');
          size.textContent = formatFileSize(att.sizeBytes);
          details.append(size);
        }
        chip.title = name;
        chip.append(createIconSvg('file', 18), details);
      } else {
        chip.append(
          createIconSvg('file', 14),
          document.createTextNode(`${name}${att.sizeBytes ? ` (${formatFileSize(att.sizeBytes)})` : ''}`),
        );
      }
      if ((url || preview) && transport?.downloadFile) {
        chip.addEventListener('click', () => {
          // A local card can be mounted before its upload gets an asset id.
          const download = url || (att.assetId && `/api/assets/${encodeURIComponent(att.assetId)}/download`);
          if (!download) return onToast?.(t(att.uploading ? 'chat.uploading' : 'chat.download_failed'));
          void transport.downloadFile(download, name).catch((err) => onToast?.(err?.message || t('chat.download_failed')));
        });
      }
      strip.appendChild(chip);
    }
  }
  return strip;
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
    batchGroup: null,
    handoffOnly: Boolean(raw.batchId || raw.privilegedBatchId || raw.privileged === true),
    questions: raw.questions ?? raw.params?.questions ?? raw.params?.input?.questions,
    isBlocking: raw.isBlocking ?? raw.params?.isBlocking ?? true,
    approvalId,
    runId: String(raw.runId || fallbackRunId || '').trim(),
  };
}

function isBlockingApproval(apr) {
  return !(apr.isBlocking === false && (apr.kind === 'question' || apr.questions?.length));
}

const batchCategories = { other: 'privileged_other', delete: 'destructive_delete' };
const approvalKey = (runId, id, category = '') => JSON.stringify([runId, id, category]);

// A turn requestId can cover both a tool and an unrelated question. Only
// operation/provider identities in the same run can supersede a regular card.
function approvalAliases(item) {
  return [item?.approvalId, item?.providerRequestId, item?.providerItemId, item?.providerToolUseId,
    item?.id, item?.opId, item?.actionId, item?.batchId].map((v) => String(v ?? '').trim()).filter(Boolean);
}

function extractPendingApprovalsFromSnapshot(data, activeRun, ctx) {
  const fallbackRunId = String(
    activeRun?.id
    || activeRun?.runId
    || data?.runActivity?.runId
    || data?.session?.activity?.run?.id
    || ctx.activeRunId
    || '',
  ).trim();
  const events = ctx.events.filter((ev) => ev && (!ev.sessionId || ev.sessionId === ctx.sessionId));
  const resolved = new Set(ctx.approvalReceipts);
  const shadowed = new Set();
  const terminal = new Set();
  const actionStates = new Map();
  for (const ev of events) {
    const run = ev.runId || fallbackRunId;
    if (ev.type === 'approval_response' && ev.approvalId) resolved.add(approvalKey(run, ev.approvalId));
    if (ev.type === 'run_terminal' && ev.runId) terminal.add(ev.runId);
    if (ev.type === 'privileged_batch_response') {
      const category = batchCategories[ev.category] || ev.category;
      if (category) resolved.add(approvalKey(run, ev.batchId, category));
    }
    if (ev.type === 'approved_action_batch_response') resolved.add(approvalKey(run, ev.batchId, 'actions'));
    if (ev.type === 'approved_action_state') actionStates.set(approvalKey(run, ev.batchId, ev.actionId), ev.state);
  }
  if (['completed', 'failed', 'idle', 'cancelled', 'canceled', 'interrupted'].includes(
    data?.runActivity?.state || activeRun?.state || activeRun?.status,
  )) terminal.add(fallbackRunId);

  const byId = new Map();
  const batches = new Map();
  for (const ev of events) {
    if (ev.type !== 'privileged_batch_request' && ev.type !== 'approved_action_batch_request') continue;
    const runId = ev.runId || fallbackRunId;
    const batchId = ev.batchId;
    for (const id of approvalAliases(ev)) shadowed.add(approvalKey(runId, id));
    for (const field of ev.type === 'privileged_batch_request' ? ['other', 'delete', 'installAuto'] : ['actions']) {
      const operations = Array.isArray(ev[field]) ? ev[field] : [];
      if (!operations.length) continue;
      for (const op of operations) {
        for (const id of approvalAliases(op)) shadowed.add(approvalKey(runId, id));
      }
      // Even a resolved batch must continue suppressing its provider shadow.
      const category = batchCategories[field] || field;
      const key = approvalKey(runId, batchId, category);
      if (field === 'installAuto' || terminal.has(runId) || resolved.has(key)
        || (fallbackRunId && runId !== fallbackRunId)) continue;
      // A provider's approval_response only settles its own tool request.
      // A privileged category stays pending until the host resolves it.
      const pending = field === 'actions' ? operations.filter((op) => {
        const state = actionStates.get(approvalKey(runId, batchId, op?.actionId)) || op?.state;
        return !state || ['proposed', 'classified', 'waiting_user', 'pending'].includes(state);
      }) : operations;
      if (!pending.length) continue;
      // A partial or malformed list is unsafe: the host denies every unchecked
      // op in this category. Managed actions require a separate signed manifest.
      const handoffOnly = field === 'actions' || typeof ev.runId !== 'string' || !ev.runId.trim()
        || typeof batchId !== 'string' || !batchId.trim()
        || new Set(operations.map((op) => op?.opId)).size !== operations.length
        || operations.some((op) => typeof op?.opId !== 'string' || !op.opId.trim()
          || typeof op.command !== 'string' || !op.command.trim());
      const defaults = ev.defaultSelected?.[field] ?? ev.defaultSelected?.[category];
      const batchGroup = {
        category, operations: pending, defaults: Array.isArray(defaults) ? defaults : [],
        passkeyRequired: ev.passkeyRequired !== false, unavailable: Boolean(ev.executorUnavailableReasonCode),
      };
      batches.set(key, {
        approvalId: key, runId, batchId, batchGroup, handoffOnly,
        title: t(field === 'delete' ? 'chat.batch.delete' : field === 'other' ? 'chat.batch.other' : 'chat.approval_title'),
        revision: JSON.stringify([batchGroup, handoffOnly]),
      });
    }
  }
  const push = (raw) => {
    const norm = normalizeApprovalEntry(raw, fallbackRunId);
    if (!norm || (raw.sessionId && raw.sessionId !== ctx.sessionId)) return;
    const key = approvalKey(norm.runId, norm.approvalId);
    if (resolved.has(key)
      || approvalAliases(norm).some((id) => shadowed.has(approvalKey(norm.runId, id)))) return;
    // The snapshot can mark a provider request privileged before its delayed
    // batch arrives. A thinner replay of the same request must not downgrade it.
    if (byId.get(key)?.handoffOnly) norm.handoffOnly = true;
    byId.set(key, norm);
  };
  if (Array.isArray(data?.pendingApprovals)) data.pendingApprovals.forEach(push);
  else if (data?.pendingApproval) push(data.pendingApproval);
  if (Array.isArray(activeRun?.pendingApprovals)) activeRun.pendingApprovals.forEach(push);
  if (Array.isArray(activeRun?.appServerPendingApprovals)) activeRun.appServerPendingApprovals.forEach(push);
  if (Array.isArray(data?.runActivity?.pendingApprovals)) data.runActivity.pendingApprovals.forEach(push);
  for (const ev of events) {
    if (ev?.type === 'approval_request') push(ev);
  }
  return [...batches.values(), ...byId.values()];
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
  getRuntimeOwner,
  onOpenComputerSwitcher,
  onCreateProject,
  onOpenRunDetails,
  onReport,
  getProjects,
  getAccountPolicy = () => 'full-auto',
  getLinkPreviewEnabled = () => true,
  onSessionStateChange,
  onSessionError,
  onCatalogDirty,
  onReplySeen,
  onToast,
  onOpenSheet,
  onCloseSheet,
  onConfigureAI,
  onOpenWorkspacePage,
  onOpenAgentsPage,
  onOpenConnectorsPage,
  onVoiceListeningChange,
  onOpenSessionId,
}) {
  const ctx = {
    sessionId: '',
    sessionMeta: null,
    draftProjectId: '',
    setupSelection: null,
    pendingCreation: null,
    queueBusy: new Set(),
    team: [],
    teamRootId: '',
    teamPane: null,
    teamRevision: 0,
    teamRefreshTimer: null,
    organizationId: '',
    teamDrafts: new Map(),
    teamUpdatedAt: 0,
    providers: [],
    selectedProvider: '',
    events: [],
    latestSeq: 0,
    earliestSeq: 0,
    hasOlder: false,
    loadingInitial: false,
    loadingOlder: false,
    loadError: '',

    // Live run state
    runStatus: 'idle', // idle | running | waiting | failed | completed
    terminalNotice: '',
    runtimeCandidate: null,
    draftPreference: null,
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
    approvalReceipts: new Set(),
    asyncQuestionDrafts: new Map(),
    stepTraces: [],
    currentAction: '',
    revealedAction: '',
    activeRunActivity: null,
    activeOperationCount: 0,
    activeActionDescription: '',
    derivedActiveCount: 0,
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
    modeOverride: null,
    fastResponses: false,
    voiceListening: false,
    voiceRecognition: null,
    voiceBaseDraft: '',
    popoverMode: null,
    toolsCatalog: [],
    toolsLoaded: false,
    modelsByTool: new Map(), // toolId -> { models, defaultModel, effortLevels, reasoning, loading, loaded, error }
    selectedTool: '',
    selectedModel: '',
    selectedEffort: 'medium',
    selectedRiskMode: '',
    selectedRiskModeExplicit: false,

    // Timeline UI state
    followTail: true,
    expandedUserMsgs: new Set(),
    activeContextMenu: null,
    pollTimer: null,
    paneVisible: false,
    idleTimer: null,
    idleWait: null,
    deltaInFlight: false,
    deltaQueued: false,
    pendingRuntimePersist: null,
    runtimeEdits: {},
    runtimeSaveError: '',
    runtimeRevision: 0,
    refreshSessionMeta: false,
    lastMetaReadAt: 0,
    openGeneration: 0,
  };

  const linkPreviewCache = new Map(); // `${instanceId}:${url}` -> meta | null
  // The list endpoint also serves legitimate empty sessions. Only hide ids
  // reserved by this client while waiting for the first user turn.
  const provisionalSessions = new Set();
  const candidateKey = (instanceId, sessionId) => JSON.stringify([instanceId, sessionId]);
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

  // Backdrop and anchored runtime picker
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
    toggleFullscreen();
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
        toggleFullscreen();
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

  const { imageInput, fileInput, captureInput, tiles } = createAttachmentPicker(addAttachmentFiles, onCloseSheet);

  // Bottom Action Rail (Android composer-action-rail: Plus + PlanModeBadge + Spacer + Speedometer + Microphone + Send/Stop)
  const actionRail = document.createElement('div');
  actionRail.className = 'composer-action-rail';

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'composer-plus-btn';
  plusBtn.title = t('chat.actions.title');
  plusBtn.setAttribute('aria-label', t('chat.actions.title'));
  plusBtn.appendChild(createIconSvg('plus', 20));
  plusBtn.addEventListener('click', () => openComposerActionSheet());

  // Plan mode shares the action rail with the attachment button.
  const planBadge = document.createElement('div');
  planBadge.className = 'plan-mode-badge';
  planBadge.hidden = true;
  const planBadgeLabel = document.createElement('span');
  planBadgeLabel.textContent = t('chat.plan');
  const planBadgeClose = document.createElement('button');
  planBadgeClose.type = 'button';
  planBadgeClose.className = 'plan-mode-badge-close';
  planBadgeClose.appendChild(createIconSvg('close', 11));
  planBadgeClose.addEventListener('pointerdown', (event) => {
    if (document.activeElement === textarea) event.preventDefault();
  });
  planBadgeClose.addEventListener('click', (e) => {
    e.stopPropagation();
    ctx.planMode = false;
    void persistSessionRuntime({ interactionMode: 'agent' });
    renderComposerControls();
  });
  planBadge.append(planBadgeLabel, planBadgeClose);

  const draftContext = document.createElement('div');
  draftContext.className = 'ctContext';
  const targetButton = document.createElement('button');
  targetButton.type = 'button';
  targetButton.className = 'ctTarget';
  targetButton.setAttribute('aria-haspopup', 'dialog');
  targetButton.addEventListener('click', () => {
    if (!ctx.sessionId && !ctx.pendingCreation && !ctx.sending) openPopover('target', targetButton);
  });
  const makeRuntimeChip = (className) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = className;
    chip.setAttribute('aria-haspopup', 'dialog');
    chip.addEventListener('click', () => {
      if (ctx.popoverMode) closePopover();
      else openPopover('runtime', chip);
    });
    return chip;
  };
  const runtimeChip = makeRuntimeChip('ctSetup');
  const compactRuntime = makeRuntimeChip('ctCompact');
  let sheetRuntimeSummary = null;
  let retainedModelLabel = null;
  draftContext.append(targetButton, compactRuntime);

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

  actionRail.append(plusBtn, planBadge, micBtn, sendHit);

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

  const measure = document.createElement('span');
  measure.className = 'chat-input-measure';
  measure.setAttribute('aria-hidden', 'true');
  const inbox = document.createElement('div');
  inbox.className = 'chat-inbox';
  inbox.hidden = true;
  const team = document.createElement('div');
  team.className = 'chat-team';
  team.hidden = true;
  const teamBar = document.createElement('button');
  teamBar.type = 'button';
  teamBar.className = 'tmBar';
  teamBar.addEventListener('click', () => showMainConversation(mountEl.dataset.team === 'graph'));
  const card = document.createElement('div');
  card.className = 'tmCard';
  card.append(teamBar, timelineScroll);
  composerBody.append(editorWrap, actionRail, voiceRail);
  composerShell.append(inlineHeader, attachStrip, composerBody, imageInput, fileInput, captureInput);
  composerFrame.append(editBanner, composerShell);
  composerHost.append(inbox, draftContext, composerFrame, measure);
  mountEl.append(team, card, bottomGradientMask, scrollBottomFab, composerHost, popoverBackdrop, popoverEl);
  textarea.addEventListener('focus', () => {
    if (mountEl.dataset.team === 'graph') showMainConversation(true);
  });
  let lastTimelineWidth = 0;
  let lastTimelineHeight = 0;
  const composerObserver = new ResizeObserver(() => {
    syncComposerHeight();
    const space = composerHost.offsetHeight;
    mountEl.style.setProperty('--chat-foot', space + 'px');
    scrollBottomFab.style.setProperty('--composer-clearance', space + 'px');
    placePopover();
    lastTimelineWidth = timelineScroll.clientWidth;
    lastTimelineHeight = timelineScroll.clientHeight;
    // A shorter viewport or a taller composer can hide the last actions
    // without firing a scroll event. Preserve an existing tail lock only.
    if (ctx.paneVisible && ctx.followTail && !ctx.loadingOlder && !ctx.composerFullscreen
        && lastTimelineHeight > 0
        && timelineScroll.scrollHeight - lastTimelineHeight - timelineScroll.scrollTop > 2) {
      timelineScroll.scrollTop = timelineScroll.scrollHeight;
    }
  });
  composerObserver.observe(composerHost);
  composerObserver.observe(mountEl);
  composerObserver.observe(timelineScroll);
  composerObserver.observe(planBadge);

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
  let previousScroll = 0;
  let reviewTimer = 0, latestSnapshotSeq = 0, reviewAttempt = 0;
  let reviewReply = null, reviewInstance = '';

  function checkVisibleReply() {
    clearTimeout(reviewTimer);
    if (!onReplySeen || !reviewReply || !ctx.paneVisible || !ctx.followTail || document.hidden) return;
    // Let scrolling, the opening transition and composer measurements settle.
    // Recheck the actual rendered tail rather than acknowledging an open event.
    const generation = ctx.openGeneration;
    reviewTimer = setTimeout(async () => {
      const reply = reviewReply;
      if (generation !== ctx.openGeneration || !reply?.node.isConnected || !ctx.sessionId
          || !ctx.paneVisible || !ctx.followTail || document.visibilityState !== 'visible' || !document.hasFocus()
          || ctx.loadingInitial || ctx.loadingOlder || ctx.loadError || ctx.deltaInFlight || ctx.deltaQueued
          || ctx.runStatus === 'running' || ctx.runStatus === 'waiting' || ctx.streamingText || ctx.optimisticTurns.length
          || ctx.popoverMode || ctx.composerFullscreen || mountEl.closest('[inert]') || mountEl.dataset.team === 'graph'
          || reviewInstance !== getActiveComputer?.()?.instanceId
          || timelineScroll.scrollHeight - timelineScroll.scrollTop - timelineScroll.clientHeight > 2) return;
      const rect = reply.node.getBoundingClientRect();
      if (rect.height < 1 || rect.width < 1 || !reply.node.contains(
        document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - Math.min(6, rect.height / 2)))) return;

      const meta = ctx.sessionMeta;
      const messageAt = updatedMillis(reply.event.timestamp);
      const boundary = Number(reply.event.lastEventSeq) || eventSeq(reply.event);
      if (!messageAt || !boundary || boundary > ctx.latestSeq || Number(meta?.latestSeq) > ctx.latestSeq) return;
      const reviewedAt = updatedMillis(meta?.lastReviewedAt) || 0;
      // The host may count the invisible compaction handoff as its most
      // recent assistant message. Only accept it from the same stable tail.
      const compacted = latestSnapshotSeq === ctx.latestSeq && Number(meta?.latestSeq) === ctx.latestSeq
        && Number(meta.compactedThroughSeq) >= boundary && updatedMillis(meta.lastAssistantMessageAt) > messageAt
        && !ctx.events.some(ev => (Number(ev.lastEventSeq) || eventSeq(ev)) > boundary
          && (isUserEvent(ev) || isAsyncMessageEvent(ev) || isCompletedAssistantMessage(ev)));
      const handoffAt = compacted ? updatedMillis(meta.lastAssistantMessageAt) : 0;
      if (Math.max(messageAt, handoffAt) <= Math.max(reviewedAt, reviewAttempt)) return;
      const stamp = await onReplySeen({ instanceId: reviewInstance, sessionId: ctx.sessionId,
        latestSeq: ctx.latestSeq, messageAt, handoffAt, reviewedAt });
      if (stamp && generation === ctx.openGeneration) reviewAttempt = Math.max(reviewAttempt, stamp);
    }, 320);
  }

  const interruptTail = () => {
    autoScrollIgnoreUntil = 0;
    previousScroll = timelineScroll.scrollTop;
  };
  timelineScroll.addEventListener('pointerdown', interruptTail, { passive: true });
  timelineScroll.addEventListener('wheel', (event) => {
    interruptTail();
    if (event.deltaY < 0) ctx.followTail = false;
  }, { passive: true });
  timelineScroll.addEventListener('scroll', () => {
    const distFromBottom = timelineScroll.scrollHeight - timelineScroll.scrollTop - timelineScroll.clientHeight;
    const movingUp = timelineScroll.scrollTop < previousScroll;
    previousScroll = timelineScroll.scrollTop;
    const isNearBottom = distFromBottom <= 2 || (!movingUp && distFromBottom < 20);
    if (isNearBottom) {
      autoScrollIgnoreUntil = 0;
      ctx.followTail = true;
      checkVisibleReply();
    } else if (Date.now() > autoScrollIgnoreUntil
        && lastTimelineWidth === timelineScroll.clientWidth && lastTimelineHeight === timelineScroll.clientHeight) {
      // A viewport resize can clamp scrollTop before the ResizeObserver runs.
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

  function currentGoal() {
    return ctx.runtimeEdits.goal ?? ctx.pendingCreation?.goal ?? ctx.sessionMeta?.goal;
  }

  // A goal is a complete intent. Sending enabled alone discards the objective
  // on the host. Keep the editor local until Save, including before first send.
  function openGoalEditor() {
    const generation = ctx.openGeneration;
    const original = currentGoal();
    onOpenSheet({
      title: t('chat.actions.session_goal'),
      renderBody(container) {
        const form = document.createElement('form');
        form.className = 'plan-revision-form goal-form';
        const input = document.createElement('textarea');
        input.className = 'text-input';
        input.maxLength = 480;
        input.rows = 4;
        input.required = true;
        input.value = original?.objective || '';
        input.placeholder = t('goal.prompt');
        input.setAttribute('aria-label', t('chat.actions.session_goal'));
        const options = document.createElement('div');
        options.className = 'goal-options';
        let enabled = original?.enabled !== false;
        const toggle = createAgentoSwitch(enabled, next => { enabled = next; }, t('goal.enable'));
        const count = document.createElement('span');
        count.className = 'rg-field-note';
        options.append(toggle, document.createTextNode(t('goal.enable')), count);
        const save = document.createElement('button');
        save.type = 'submit';
        save.className = 'pill-btn pill-btn-primary rg-action';
        save.textContent = t('providers.save');
        function sync() {
          count.textContent = input.value.length + ' / 480';
          save.disabled = !input.value.trim();
        }
        input.addEventListener('input', sync);
        sync();
        form.addEventListener('submit', async event => {
          event.preventDefault();
          // Match the host's normalizeSessionGoalIntent for pasted lines.
          const objective = input.value.replace(/\s+/g, ' ').trim();
          if (!objective || save.disabled || generation !== ctx.openGeneration) return;
          const latest = currentGoal();
          if (!ctx.runtimeEdits.goal && latest?.objective === objective && latest.enabled === enabled) {
            // An unchanged PATCH would reset the goal's progress snapshot.
            onCloseSheet?.();
            return;
          }
          input.readOnly = toggle.disabled = save.disabled = true;
          if (ctx.runtimeEdits.goal) ctx.runtimeSaveError = '';
          const goal = { objective, enabled, tokenBudget: latest?.tokenBudget ?? null, chasing: enabled && latest?.chasing === true };
          await persistSessionRuntime({ goal });
          if (generation !== ctx.openGeneration || !form.isConnected) return;
          if (ctx.runtimeSaveError || currentGoal()?.objective !== objective || currentGoal()?.enabled !== enabled) {
            input.readOnly = toggle.disabled = false;
            sync();
            if (!ctx.runtimeSaveError) onToast?.(t('assistant.save_failed'));
            return;
          }
          onCloseSheet?.();
        });
        form.append(input, options, save);
        container.appendChild(form);
        requestAnimationFrame(() => { if (input.isConnected) input.focus(); });
      },
    });
  }

  // ---- Exact Android ComposerActionSheet (ChatComposerAddons.kt:173-560) ----
  function openComposerActionSheet(more = false) {
    closePopover();
    if (typeof onOpenSheet !== 'function') {
      fileInput.click();
      return;
    }
    onOpenSheet({
      title: t(more ? 'chat.actions.more' : 'chat.actions.title'),
      onClose() { sheetRuntimeSummary = null; },
      renderBody(container) {
        if (!more) container.appendChild(tiles());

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
        if (more) container.appendChild(group1);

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

        const goalRow = makeNavRow('target-arrow', t('chat.actions.session_goal'), openGoalEditor);
        const goal = currentGoal();
        if (goal?.objective) {
          const summary = document.createElement('span');
          summary.className = 'chat-row-value';
          summary.textContent = goal.enabled === false ? t('ws.apps.disabled') : goal.objective;
          goalRow.insertBefore(summary, goalRow.lastElementChild);
        }
        group1.appendChild(goalRow);

        if (!more) {
          const settings = makeNavRow('sliders', t('chat.runtime_settings'), () =>
            openPopover('runtime', plusBtn, { fromActions: true }));
          const summary = document.createElement('span');
          summary.className = 'chat-row-value';
          summary.textContent = runtimeChip.textContent;
          sheetRuntimeSummary = summary;
          settings.insertBefore(summary, settings.lastElementChild);
          group2.append(settings, makeNavRow('blocks', t('chat.actions.more'), () => openComposerActionSheet(true)));
          container.appendChild(group2);
          return;
        }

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
    const maxWidth = composerFrame.clientWidth;
    if (!maxWidth) return;
    const style = getComputedStyle(composerShell);
    const inset = parseFloat(style.getPropertyValue('--ct-field-inset')) || 5;
    const plan = ctx.planMode && !ctx.voiceListening;
    // Measure the translated badge, independent of the animated shell width.
    // Once stacked, the text can use the left side above the action rail.
    const badgeWidth = plan ? planBadge.offsetWidth : 0;
    const side = parseFloat(style.getPropertyValue('--ct-plan-side')) || 58;
    const controls = plan ? side * 2 + badgeWidth : 100 + 2 * inset;
    composerShell.style.setProperty('--ct-badge-width', badgeWidth + 'px');
    const { width, height, tall } = measureComposer(measure, textarea.value, {
      frame: maxWidth, viewport: mountEl.clientWidth, controls,
      stackedControls: plan ? side + 16 : controls,
      expanded: Boolean(ctx.attachments.length),
    });
    const inlineWidth = plan ? Math.min(maxWidth, Math.max(width, controls + 72)) : width;
    composerShell.style.setProperty('--chat-width', (ctx.voiceListening ? maxWidth : inlineWidth) + 'px');
    composerShell.dataset.tall = String(tall);
    textarea.style.height = ctx.composerFullscreen ? '' : height + 'px';
    inlineHeader.hidden = (!tall && !ctx.composerFullscreen) || ctx.voiceListening;
  }

  function toggleFullscreen() {
    const start = composerShell.getBoundingClientRect();
    ctx.composerFullscreen = !ctx.composerFullscreen;
    renderComposerControls();
    morph(composerShell, start);
    textarea.focus({ preventScroll: true });
  }

  function projectIdForChat() {
    return ctx.sessionId ? ctx.sessionMeta?.projectId || '' : ctx.draftProjectId;
  }

  function scrollToBottom(smooth = false) {
    autoScrollIgnoreUntil = Date.now() + (smooth ? 550 : 140);
    requestAnimationFrame(() => {
      if (!ctx.followTail) return;
      timelineScroll.scrollTo({
        top: timelineScroll.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }

  function resolveProjectName() {
    const pid = projectIdForChat();
    if (!pid) return '';
    const list = getProjects?.() || [];
    return list.find((p) => p.id === pid)?.name || '';
  }

  function visibleRunStatus() {
    if (awaitingReply()) return 'waiting';
    if (ctx.runStatus === 'running' || ctx.runStatus === 'waiting') return ctx.runStatus;
    return ctx.terminalNotice || ctx.runStatus;
  }

  function notifyOuterState() {
    // Legacy hosts do not expose provider retries. Show only the observed wait,
    // without guessing whether an upstream service or the network is at fault.
    const indicator = timelineInner.querySelector('.live-thinking-row > span:last-child');
    if (indicator && ctx.runStatus === 'running') {
      const next = progressLabel() || t('chat.processing');
      if (indicator.textContent !== next) indicator.textContent = next;
    }
    onSessionStateChange?.({
      sessionId: ctx.sessionId,
      projectId: projectIdForChat(),
      projectName: resolveProjectName(),
      title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || t('chat.new_conversation'),
      runStatus: visibleRunStatus(),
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
    return ctx.modelsByTool.get(modelCatalogKey(id)) || null;
  }

  function modelCatalogKey(toolId) {
    return JSON.stringify([toolId, ctx.selectedProvider]);
  }

  function getModelsForTool(toolId) {
    const id = String(toolId || '').trim();
    const cached = getModelsEntryForTool(id);
    if (cached && (!cached.transport || cached.transport === getTransport?.()) && Array.isArray(cached.models) && cached.models.length) {
      return cached.models;
    }
    if (ctx.selectedProvider) return [];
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
    const key = modelCatalogKey(id);
    const generation = ctx.openGeneration;
    const previous = ctx.modelsByTool.get(key);
    const existing = previous?.transport === transport ? previous : null;
    if (!refresh && existing?.loading) return existing.models || [];
    if (!refresh && existing?.loaded && existing.models.length > 0 &&
        existing.transport === transport && Date.now() < existing.validUntil) return existing.models;

    const request = {
      transport,
      models: existing?.models || [],
      defaultModel: existing?.defaultModel || '',
      effortLevels: existing?.effortLevels || null,
      reasoning: existing?.reasoning || null,
      loading: true,
      loaded: Boolean(existing?.loaded),
      error: '',
    };
    ctx.modelsByTool.set(key, request);
    if (ctx.popoverMode === 'models' || ctx.popoverMode === 'effort') renderPopover();

    try {
      const params = new URLSearchParams({ tool: id });
      if (ctx.selectedProvider) params.set('provider', ctx.selectedProvider);
      if (refresh) params.set('refresh', '1');
      const active = () => generation === ctx.openGeneration && getTransport?.() === transport &&
        ctx.modelsByTool.get(key) === request && key === modelCatalogKey(ctx.selectedTool);
      const data = await readPickerCatalog(params, async query => {
        const res = await transport.fetch(query, { method: 'GET', lane: 'bg' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      }, active, interim => {
        Object.assign(request, extractModelsFromApiResponse(interim, id), {
          notice: t('runtime.cached') + ' ' + new Date(interim.catalog.fetchedAt).toLocaleString(),
        });
        if (ctx.popoverMode === 'models') renderPopover();
      });
      if (!active()) {
        if (ctx.modelsByTool.get(key) === request) ctx.modelsByTool.delete(key);
        return [];
      }
      const parsed = extractModelsFromApiResponse(data, id);
      if (generation !== ctx.openGeneration || ctx.modelsByTool.get(key) !== request) return [];
      ctx.modelsByTool.set(key, {
        ...parsed, transport,
        validUntil: data.catalog?.status === 'fresh' ? Number(data.catalog.expiresAt || 0) : 0,
        loading: false,
        loaded: true,
        notice: catalogMessage(data.catalog, t),
        error: data.catalog?.status === 'unavailable' ? catalogMessage(data.catalog, t) : '',
      });

      // A different provider may be selected before its predecessor responds.
      // Finish caching by request key without modifying the new selection.
      if (key !== modelCatalogKey(ctx.selectedTool)) return [];
      const activeToolId = ctx.selectedTool || ctx.sessionMeta?.tool || ctx.toolsCatalog[0]?.id || '';
      if (!ctx.sessionId && !ctx.pendingCreation && id === activeToolId && parsed.models.length > 0) {
        const hasCurrent = ctx.selectedModel && parsed.models.some((m) => m.id === ctx.selectedModel);
        if (!hasCurrent && ctx.selectedModel) {
          ctx.selectedModel = '';
          ctx.selectedEffort = '';
          ctx.modelsByTool.get(key).notice = t('chat.choose_model');
        } else if (!hasCurrent) {
          const cached = !ctx.setupSelection && !ctx.selectedProvider && !ctx.selectedModel &&
            !Object.keys(ctx.runtimeEdits).length ? ctx.draftPreference : null;
          const preferred = cached?.tool === id && parsed.models.find(m => {
            const profile = m.providerProfileId || /@([\w.-]+)$/.exec(m.id)?.[1] || '';
            return profile === cached.provider && (m.id === cached.model || m.id === cached.model + '@' + profile);
          });
          ctx.selectedModel = preferred?.id || parsed.defaultModel || parsed.models[0].id;
          if (preferred && effortChoices(preferred, parsed.effortLevels).some(level => level.id === cached.effort)) {
            ctx.selectedEffort = cached.effort;
          }
        }
      }
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      return parsed.models;
    } catch (err) {
      if (generation !== ctx.openGeneration || ctx.modelsByTool.get(key) !== request) return [];
      const prev = ctx.modelsByTool.get(key);
      ctx.modelsByTool.set(key, {
        transport,
        models: prev?.models || [],
        defaultModel: prev?.defaultModel || '',
        effortLevels: prev?.effortLevels || null,
        reasoning: prev?.reasoning || null,
        loading: false,
        loaded: true,
        error: err?.message || '',
      });
      if (key !== modelCatalogKey(ctx.selectedTool)) return [];
      if (ctx.popoverMode) renderPopover();
      return prev?.models || [];
    }
  }

  // Only remember a model after a successful reply. Never inherit permissions or project.
  function runtimeKey() {
    const owner = getRuntimeOwner?.();
    const device = getActiveComputer?.()?.instanceId;
    return owner && device ? 'ragent.runtime.' + JSON.stringify([owner, device]) : '';
  }

  async function rememberedRuntime(transport) {
    try {
      const key = runtimeKey();
      const saved = key && JSON.parse(localStorage.getItem(key));
      if (saved?.tool && saved?.model) return saved;
    } catch {}
    // A new browser can use the device preference also used by Android.
    // Revalidate it against the catalog before selecting any model.
    try {
      const res = await transport.fetch('/api/runtime-selection', { method: 'GET', lane: 'bg' });
      const pref = res.ok && (await res.json())?.selection;
      if (pref?.selectedTool && pref.selectedModel) {
        const provider = pref.selectedProviderProfile || /@([\w.-]+)$/.exec(pref.selectedModel)?.[1] || '';
        return { tool: pref.selectedTool, provider, model: pref.selectedModel, effort: pref.selectedEffort };
      }
    } catch {}
    return null;
  }

  function runtimeCandidate(requestId) {
    const model = ctx.selectedModel;
    const tool = ctx.selectedTool;
    const provider = ctx.selectedProvider || getSelectedModelMeta()?.providerProfileId || /@([\w.-]+)$/.exec(model)?.[1] || '';
    return { requestId, key: runtimeKey(), selection: { tool, provider, model, effort: ctx.selectedEffort } };
  }

  function rememberRuntime(turn) {
    const candidate = ctx.runtimeCandidate;
    if (!candidate || turn.userRequestId !== candidate.requestId || visibleRunStatus() !== 'idle') return;
    const { key, selection } = candidate;
    ctx.runtimeCandidate = null;
    if (!key || key !== runtimeKey() || !selection.tool || !selection.model) return;
    try {
      localStorage.setItem(key, JSON.stringify(selection));
    } catch {}
  }

  async function loadToolsCatalog({ refresh = false } = {}) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    const generation = ctx.openGeneration;
    if (refresh) ctx.modelsByTool.clear();
    try {
      const usePreference = !ctx.sessionId && !ctx.pendingCreation && !ctx.setupSelection && !ctx.selectedTool;
      const [res, preference] = await Promise.all([
        transport.fetch('/api/tools', { method: 'GET', lane: 'bg' }),
        usePreference ? rememberedRuntime(transport) : null,
      ]);
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      if (generation !== ctx.openGeneration) return;
      const rawList = Array.isArray(data?.tools) ? data.tools : [];
      const list = rawList
        .map((tl) => ({
          ...tl,
          id: String(tl?.id || '').trim(),
          label: String(tl?.label || tl?.name || tl?.id || '').trim().replace(/^codex$/i, 'Codex'),
          models: Array.isArray(tl?.models) ? tl.models.map(normalizeModelEntry).filter(Boolean) : [],
        }))
        .filter((tl) => tl.id);
      ctx.toolsCatalog = list;
      ctx.toolsLoaded = true;
      if (!list.length) {
        if (!ctx.sessionId) {
          ctx.selectedTool = ctx.selectedModel = ctx.selectedProvider = '';
          ctx.providers = [];
        }
        renderComposerControls();
        if (ctx.popoverMode) renderPopover();
      } else {
        if (!ctx.selectedTool || (!ctx.sessionId && !ctx.pendingCreation && !list.some((tl) => tl.id === ctx.selectedTool))) {
          const fromSession = ctx.sessionMeta?.tool && list.some((tl) => tl.id === ctx.sessionMeta.tool)
            ? ctx.sessionMeta.tool
            : '';
          const requested = ctx.setupSelection || ctx.sessionMeta;
          if (usePreference && !ctx.selectedTool) ctx.draftPreference = preference;
          const saved = !ctx.sessionId && !ctx.pendingCreation && !requested ? ctx.draftPreference : null;
          ctx.selectedTool = fromSession || toolForFamily(requested?.tool)?.id
            || list.find(item => item.id === saved?.tool)?.id || list[0].id;
        }
        renderComposerControls();
        if (ctx.popoverMode) renderPopover();
        const models = loadModelsForTool(ctx.selectedTool, { refresh });
        if (!ctx.sessionId && onConfigureAI) {
          const discovery = Promise.all([models, loadProviders()]);
          ctx.draftDiscovery = discovery;
          void discovery.finally(() => { if (ctx.draftDiscovery === discovery) ctx.draftDiscovery = null; });
        }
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
    const id = ctx.selectedTool || ctx.sessionMeta?.tool;
    return (id ? ctx.toolsCatalog.find((tl) => tl.id === id) : ctx.toolsCatalog[0]) || null;
  }

  function getSelectedModelMeta() {
    const tool = getSelectedToolMeta();
    const toolId = tool?.id || ctx.selectedTool || ctx.sessionMeta?.tool || '';
    const models = getModelsForTool(toolId);
    const targetId = ctx.selectedModel || getModelsEntryForTool(toolId)?.defaultModel;
    return (targetId ? models.find((m) => m.id === targetId) : models[0]) || null;
  }

  // Match Android's short composer identity. Keep catalog labels and scoped
  // IDs intact for model selection and requests, including during a refresh.
  function compactRuntimeLabels(tool, model) {
    const toolId = tool?.id || ctx.selectedTool || '';
    const modelId = model?.id || ctx.selectedModel || '';
    const providerId = ctx.selectedProvider || model?.providerProfileId || /@([\w.-]+)$/.exec(modelId)?.[1] || '';
    const preset = ctx.setupSelection?.tool === toolId && ctx.setupSelection?.providerProfile === providerId
      ? ctx.setupSelection : null;
    const toolLabel = tool?.label || preset?.toolLabel || (/^codex$/i.test(toolId) ? 'Codex' : toolId);
    const providerLabel = ctx.providers.find(p => p.id === providerId)?.label || preset?.providerLabel
      || (providerId && model?.label?.includes(' · ') ? model.label.split(' · ').at(-1) : '');
    const key = JSON.stringify([toolId, providerId, modelId]);
    if (retainedModelLabel?.key !== key) retainedModelLabel = null;
    const label = model?.label || (preset?.model === modelId && preset?.modelLabel);
    if (label) {
      const suffix = label.lastIndexOf(' · ');
      const name = (suffix < 0 ? label : label.slice(0, suffix)).trim();
      retainedModelLabel = { key, text: name.replace(/^gpt-(?=[0-9])/i, 'GPT-') };
    }
    return { toolLabel, modelLabel: retainedModelLabel?.text || '', providerLabel };
  }

  function providerFamily() {
    const meta = getSelectedToolMeta();
    return [meta?.id || ctx.selectedTool, meta?.runtimeFamily]
      .map((value) => String(value || '').split('-')[0])
      .find((id) => ['codex', 'claude', 'agy'].includes(id)) || '';
  }

  function toolForFamily(family) {
    return family && (ctx.toolsCatalog.find(item => item.id === family)
      || ctx.toolsCatalog.find(item => item.runtimeFamily === family || item.id.split('-')[0] === family));
  }

  function needsProvider() {
    // Some tools work without a managed provider. Only interrupt a new draft
    // after both the model and provider endpoints confirm no usable choice.
    const family = providerFamily();
    const catalog = getModelsEntryForTool(ctx.selectedTool);
    return Boolean(onConfigureAI && !ctx.sessionId && !ctx.pendingCreation && family &&
      ctx.providerFamilyLoaded === family && !ctx.providers.length && !ctx.selectedProvider &&
      !ctx.selectedModel && catalog?.loaded && !catalog.error && !getModelsForTool(ctx.selectedTool).length);
  }

  async function loadProviders() {
    const family = providerFamily();
    const generation = ctx.openGeneration;
    const transport = getTransport?.();
    if (!family || !transport?.isRealtimeConnected?.()) return;
    try {
      const res = await transport.fetch('/api/native-providers?tool=' + encodeURIComponent(family), { lane: 'bg', method: 'GET' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (generation !== ctx.openGeneration || family !== providerFamily()) return;
      if (!Array.isArray(data?.providers)) return;
      ctx.providerFamilyLoaded = family;
      ctx.providers = data.providers
        .filter((p) => p?.agentType === family && (p.id || p.name) && p.enabled !== false && p.credentialOk !== false)
        .map((p) => ({ id: p.id || p.name, label: p.displayName || p.name || p.id }));
      renderComposerControls();
      if (['runtime', 'inference', 'providers'].includes(ctx.popoverMode)) renderPopover();
    } catch (error) {
      if (generation === ctx.openGeneration && ctx.popoverMode === 'providers') onToast?.(error.message);
    }
  }

  function renderComposerControls() {
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    const showStop = isWorking && !hasContent;
    const showSendAction = hasContent || isWorking || ctx.sending;
    const expanded = ctx.composerExpanded || ctx.composerFullscreen || hasContent || ctx.voiceListening || Boolean(ctx.popoverMode);

    composerShell.dataset.expanded = expanded ? 'true' : 'false';
    composerShell.dataset.fullscreen = ctx.composerFullscreen ? 'true' : 'false';
    composerShell.dataset.hasRightAction = showSendAction ? 'true' : 'false';
    composerShell.dataset.planMode = ctx.planMode ? 'true' : 'false';
    composerShell.dataset.voiceActive = ctx.voiceListening ? 'true' : 'false';
    editBanner.hidden = !ctx.editingRequestId;

    fsTitle.textContent = ctx.composerFullscreen ? t('chat.edit_message') : '';
    fsToggleBtn.title = t(ctx.composerFullscreen ? 'assistant.shrink' : 'chat.fullscreen_edit');
    fsToggleBtn.setAttribute('aria-label', fsToggleBtn.title);
    fsToggleBtn.setAttribute('aria-expanded', String(ctx.composerFullscreen));
    fsToggleBtn.replaceChildren(createIconSvg(ctx.composerFullscreen ? 'compress' : 'expand', 16));

    // Sync dynamic placeholder, aria-labels, and badges with active locale
    const draft = !ctx.sessionId;
    mountEl.dataset.draft = String(draft);
    draftContext.hidden = !draft || ctx.composerFullscreen;
    if (draft) {
      const computer = getActiveComputer?.();
      const label = resolveProjectName() || computer?.alias || computer?.displayName || computer?.name || computer?.instanceId || t('nav.computers');
      const caption = document.createElement('span');
      caption.textContent = label;
      targetButton.disabled = ctx.sending || !!ctx.pendingCreation;
      targetButton.setAttribute('aria-label', t('chat.target') + ' · ' + label);
      targetButton.replaceChildren(createIconSvg(ctx.draftProjectId ? 'folder-solid' : 'monitor', 16), caption, createIconSvg('chevron-down', 13));
    }
    textarea.placeholder = t(draft ? 'chat.task_prompt' : 'chat.composer_prompt');
    textarea.setAttribute('aria-label', textarea.placeholder);
    editBannerText.textContent = t('chat.editing_banner');
    editCancelBtn.textContent = t('chat.cancel');
    planBadge.hidden = !ctx.planMode;
    planBadgeLabel.textContent = t('chat.plan');
    planBadgeClose.setAttribute('aria-label', t('chat.cancel') + ' ' + t('chat.actions.plan_mode'));
    voiceStatusLabel.textContent = t('chat.voice.listening');
    voiceCancelBtn.setAttribute('aria-label', t('chat.voice.cancel'));
    voiceDoneBtn.setAttribute('aria-label', t('chat.voice.stop'));

    // Voice capture rail swaps in place of actionRail when listening
    actionRail.hidden = ctx.voiceListening;
    voiceRail.hidden = !ctx.voiceListening;

    const toolMeta = getSelectedToolMeta();
    const modelMeta = getSelectedModelMeta();
    const labels = compactRuntimeLabels(toolMeta, modelMeta);
    const runtimeSummary = [labels.toolLabel, labels.modelLabel, labels.providerLabel]
      .filter((label, i, all) => label && all.indexOf(label) === i).join(' · ');
    const configure = (ctx.toolsLoaded && !ctx.toolsCatalog.length && onConfigureAI) || needsProvider();
    const chipLabel = configure ? t('prefs.add_provider') : runtimeSummary || t('chat.choose_tool');
    if (sheetRuntimeSummary && sheetRuntimeSummary.textContent !== chipLabel) sheetRuntimeSummary.textContent = chipLabel;
    for (const chip of [runtimeChip, compactRuntime]) {
      chip.disabled = ctx.sending;
      chip.setAttribute('aria-label', t('chat.runtime_settings') + ' · ' + chipLabel);
      if (chip.textContent !== chipLabel) {
        const caption = document.createElement('span');
        caption.textContent = chipLabel;
        chip.replaceChildren(caption);
      }
      chip.setAttribute('aria-expanded', String(ctx.popoverMode === 'runtime'));
    }
    plusBtn.disabled = ctx.sending;
    micBtn.hidden = ctx.composerFullscreen || showSendAction;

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
      sendDisc.appendChild(createIconSvg('arrow-up', 21));
      sendHit.setAttribute('aria-label', t('chat.send_message'));
      sendHit.title = t('chat.send_message');
    }

    syncComposerHeight();
    renderAttachmentDrafts();
  }

  let popoverAnchor;
  let popoverAnimation;
  let sheetResize;
  const isRuntimeSheet = () => popoverEl.hasAttribute('data-runtime-sheet');
  let inboxSignature = '';
  const compactMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function morph(element, from, reverse = false) {
    if (!element.animate || compactMotion() || !from?.width || !from.height) return;
    const to = element.getBoundingClientRect();
    if (!to.width || !to.height) return;
    const x = from.left + from.width / 2 - to.left - to.width / 2;
    const y = from.top + from.height / 2 - to.top - to.height / 2;
    const origin = {
      transform: 'translate(' + x + 'px,' + y + 'px) scale(' + from.width / to.width + ',' + from.height / to.height + ')',
      opacity: .5,
    };
    return element.animate([origin, { transform: 'none', opacity: 1 }], {
      duration: reverse ? 235 : 365, direction: reverse ? 'reverse' : 'normal',
      easing: reverse ? 'cubic-bezier(.6,0,.8,.35)' : 'cubic-bezier(.18,.85,.2,1)',
    });
  }

  function animatePopover(anchor, reverse = false) {
    if (!isRuntimeSheet()) return morph(popoverEl, anchor?.getBoundingClientRect(), reverse);
    if (!popoverEl.animate || compactMotion()) return;
    const duration = reverse ? 200 : 310;
    if (reverse) popoverBackdrop.animate([{ opacity: 1 }, { opacity: 0 }], duration);
    return popoverEl.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], {
      duration, direction: reverse ? 'reverse' : 'normal',
      easing: reverse ? 'ease-in' : 'cubic-bezier(.18,.85,.2,1)',
    });
  }

  function openPopover(mode = 'runtime', anchor = plusBtn, { fromActions = false } = {}) {
    popoverAnimation?.cancel();
    sheetResize?.cancel();
    ctx.popoverMode = mode;
    popoverAnchor = anchor;
    popoverEl.toggleAttribute('data-runtime-sheet', fromActions);
    popoverBackdrop.toggleAttribute('data-runtime-sheet', fromActions);
    popoverEl.scrollTop = 0;
    popoverBackdrop.hidden = false;
    popoverEl.hidden = false;
    popoverEl.inert = false;
    popoverEl.setAttribute('role', 'dialog');
    composerHost.classList.add('has-popover');
    if (mode === 'runtime' || mode === 'effort' || mode === 'models') {
      if (ctx.sessionId && Date.now() - ctx.lastMetaReadAt > 5000) void refreshRuntimeMeta();
      if (!ctx.toolsCatalog.length) void loadToolsCatalog();
      else void loadModelsForTool(ctx.selectedTool);
      void loadProviders();
    }
    renderComposerControls();
    renderPopover();
    popoverAnimation = animatePopover(anchor);
    popoverEl.querySelector('button')?.focus({ preventScroll: true });
  }

  function closePopover(immediate = false) {
    if (!ctx.popoverMode && (!immediate || popoverEl.hidden)) return;
    if (ctx.popoverMode === 'team') endTeamPane();
    ctx.popoverMode = null;
    popoverAnimation?.cancel();
    sheetResize?.cancel();
    popoverEl.inert = true;
    runtimeChip.setAttribute('aria-expanded', 'false');
    compactRuntime.setAttribute('aria-expanded', 'false');
    const finish = () => {
      popoverBackdrop.hidden = popoverEl.hidden = true;
      composerHost.classList.remove('has-popover');
      popoverEl.replaceChildren();
      inboxSignature = '';
      checkVisibleReply();
    };
    const destination = popoverAnchor?.isConnected ? popoverAnchor : plusBtn;
    if (popoverEl.contains(document.activeElement)) destination.focus({ preventScroll: true });
    popoverAnimation = immediate ? null : animatePopover(destination, true);
    if (popoverAnimation) popoverAnimation.onfinish = finish;
    else finish();
  }

  function goBack() {
    if (ctx.popoverMode) {
      if (ctx.popoverMode === 'team' && ctx.teamPane) {
        endTeamPane();
        renderPopover();
      } else if (['providers','tools','models','effort','risk','inference'].includes(ctx.popoverMode)) {
        ctx.popoverMode = ['providers','models','effort'].includes(ctx.popoverMode) ? 'inference' : 'runtime';
        renderPopover();
      } else if (ctx.popoverMode === 'runtime' && isRuntimeSheet()) {
        closePopover(true);
        openComposerActionSheet();
      } else closePopover();
      return true;
    }
    if (ctx.composerFullscreen) { toggleFullscreen(); return true; }
    if (ctx.voiceListening) { stopVoiceCapture({ commit: false }); return true; }
    if (mountEl.dataset.team === 'main') { showMainConversation(false); return true; }
    return false;
  }

  popoverEl.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); goBack(); }
  });

  function pickerHeader(title, back = false) {
    const row = document.createElement('div');
    row.className = 'popover-head';
    if (back) {
      const previous = document.createElement('button');
      previous.type = 'button';
      previous.className = 'chat-picker-back';
      previous.setAttribute('aria-label', t('nav.back'));
      previous.append(createIconSvg('chevron-left', 19));
      previous.addEventListener('click', goBack);
      row.append(previous);
    }
    row.append(document.createTextNode(title));
    const exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'chat-picker-close';
    exit.setAttribute('aria-label', t('nav.close'));
    exit.append(createIconSvg('close', 18));
    exit.addEventListener('click', () => closePopover());
    row.append(exit);
    popoverEl.append(row);
    popoverEl.setAttribute('aria-label', title);
  }

  function pickerRow(label, detail, select, selected = null) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'chat-picker-row';
    const name = document.createElement('span');
    name.textContent = label;
    row.append(name);
    if (detail) {
      const value = document.createElement('span');
      value.className = 'chat-row-value';
      value.textContent = detail;
      row.append(value);
    }
    if (selected !== null) row.setAttribute('aria-pressed', String(selected));
    if (selected !== false) row.append(createIconSvg(selected ? 'check' : 'chevron-right', 16));
    row.addEventListener('click', select);
    popoverEl.append(row);
    return row;
  }

  function configureAI(family = '') {
    closePopover(true);
    if (ctx.voiceListening) stopVoiceCapture({ commit: true });
    ctx.composerFullscreen = false;
    renderComposerControls();
    onConfigureAI?.(family);
  }

  function renderTargetPicker() {
    if (ctx.sessionId || ctx.sending || ctx.pendingCreation) return closePopover();
    const generation = ctx.openGeneration;
    pickerHeader(t('chat.target'));
    const computer = getActiveComputer?.();
    if (computer) {
      teamNote(popoverEl, t('nav.computers'), 'picker-section');
      const online = getTransport?.()?.isRealtimeConnected?.();
      const row = pickerRow(computer.alias || computer.displayName || computer.name || computer.instanceId,
        online ? t('connect.connected') : t('connect.status.reconnecting'), () => {}, false);
      row.disabled = true;
      row.removeAttribute('aria-pressed');
      row.prepend(createIconSvg('monitor', 20));
    }
    const pick = (id) => {
      if (generation !== ctx.openGeneration || ctx.sessionId || ctx.sending || ctx.pendingCreation) return;
      ctx.draftProjectId = id;
      closePopover();
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
    };
    teamNote(popoverEl, t('sessions.project'), 'picker-section');
    for (const p of getProjects?.() || []) {
      if (p?.id) pickerRow(p.name || p.id, '', () => pick(p.id), p.id === ctx.draftProjectId);
    }
    if (onCreateProject) pickerRow(t('home.new_project'), '', () => {
      closePopover(true);
      onCreateProject(pick);
    }).prepend(createIconSvg('folder-plus', 20));
    if (ctx.draftProjectId) popoverEl.append(teamButton(t('chat.clear_project'), () => pick('')));
  }

  function placePopover() {
    if (!ctx.popoverMode) return;
    popoverEl.style.bottom = '';
    const origin = popoverAnchor === compactRuntime && !compactRuntime.offsetWidth ? runtimeChip : popoverAnchor;
    if (origin !== runtimeChip || !origin.offsetWidth) return;
    const anchor = origin.getBoundingClientRect();
    const page = mountEl.getBoundingClientRect();
    const bottom = page.bottom - anchor.top - (anchor.height + popoverEl.offsetHeight) / 2;
    popoverEl.style.bottom = Math.max(12, Math.min(page.height - popoverEl.offsetHeight - 68, bottom)) + 'px';
  }

  function renderPopover() {
    const switching = isRuntimeSheet() && ctx.popoverMode && popoverEl.childElementCount &&
      popoverEl.dataset.mode !== ctx.popoverMode;
    const oldHeight = switching && popoverEl.animate && !compactMotion() ? popoverEl.offsetHeight : 0;
    if (switching) sheetResize?.cancel();
    renderPopoverContent();
    placePopover();
    if (switching) {
      popoverEl.scrollTop = 0;
      popoverEl.querySelector('button')?.focus({ preventScroll: true });
      const height = popoverEl.offsetHeight;
      if (oldHeight && height !== oldHeight) {
        sheetResize = popoverEl.animate([{ height: oldHeight + 'px' }, { height: height + 'px' }], {
          duration: 260, easing: 'cubic-bezier(.18,.85,.2,1)',
        });
      }
    }
  }

  function renderPopoverContent() {
    if (!ctx.popoverMode) return;
    popoverEl.dataset.mode = ctx.popoverMode;
    if (ctx.popoverMode === 'inbox') return renderInboxPanel();
    if (ctx.popoverMode === 'find' && popoverEl.querySelector('.chat-search-input')) return;
    if (ctx.popoverMode === 'team' && ctx.teamPane?.surface?.isConnected) return;
    popoverEl.replaceChildren();
    if (ctx.popoverMode === 'find') return renderChatSearch();
    if (ctx.popoverMode === 'target') return renderTargetPicker();
    if (ctx.popoverMode === 'team') return renderTeamPicker();

    const toolMeta = getSelectedToolMeta();
    const activeToolId = toolMeta?.id || ctx.selectedTool || ctx.sessionMeta?.tool || '';
    const modelsEntry = getModelsEntryForTool(activeToolId);
    const modelMeta = getSelectedModelMeta();
    const effortLevels = ['inference', 'effort'].includes(ctx.popoverMode)
      ? effortChoices(modelMeta, modelsEntry?.effortLevels) : [];
    const selectedEffort = String(ctx.selectedEffort || 'medium').toLowerCase();
    const selectedLevel = effortLevels.find((item) => item.id.toLowerCase() === selectedEffort);

    // An unfiltered catalog still selects a specific model@provider. Reflect
    // that provider without forcing a catalog reload or altering the draft.
    const effectiveProvider = ctx.selectedProvider || modelMeta?.providerProfileId
      || /@([\w.-]+)$/.exec(modelMeta?.id || ctx.selectedModel || '')?.[1] || '';
    if (ctx.popoverMode === 'runtime' || ctx.popoverMode === 'inference') {
      const inference = ctx.popoverMode === 'inference';
      pickerHeader(t(inference ? 'chat.inference' : 'chat.runtime_settings'), inference || isRuntimeSheet());
      if (ctx.runtimeSaveError) {
        pickerRow(t('devices.retry'), t('chat.runtime_settings'), () => {
          ctx.runtimeSaveError = '';
          void persistSessionRuntime({});
          renderPopover();
        });
      }
      const navigate = (mode) => {
        ctx.popoverMode = mode;
        renderPopover();
        if (mode === 'providers') void loadProviders();
        if (mode === 'models') void loadModelsForTool(activeToolId);
      };
      const labels = compactRuntimeLabels(toolMeta, modelMeta);
      if (ctx.toolsLoaded && !ctx.toolsCatalog.length && onConfigureAI) {
        pickerRow(t('assistant.configure'), '', () => configureAI());
        pickerRow(t('chat.approval_mode'), t('chat.risk.' + resolveEffectiveRiskMode()), () => navigate('risk'));
        return;
      }
      const setup = needsProvider();
      const model = setup ? t('prefs.add_provider') : labels.modelLabel || t('chat.default_model');
      if (!inference) {
        const family = providerFamily();
        const mark = ['codex', 'claude'].includes(family) ? 'mark-' + family : 'terminal';
        pickerRow(t('chat.tool'), labels.toolLabel || t('chat.choose_tool'), () => navigate('tools')).prepend(createIconSvg(mark, 21));
        pickerRow(t('chat.inference'), model, () => navigate('inference')).prepend(createIconSvg('box', 19));
        pickerRow(t('chat.approval_mode'), t('chat.risk.' + resolveEffectiveRiskMode()), () => navigate('risk')).prepend(createIconSvg('shield-check', 19));
      } else {
        if (providerFamily()) pickerRow(t('chat.provider'), setup ? t('prefs.add_provider') : labels.providerLabel || effectiveProvider || '—',
          () => setup ? configureAI(providerFamily()) : navigate('providers')).prepend(createIconSvg('layers', 21));
        if (setup) return;
        pickerRow(t('chat.model'), model, () => navigate('models')).prepend(createIconSvg('box', 19));
        pickerRow(t('chat.reasoning_effort'), selectedLevel?.label || ctx.selectedEffort, () => navigate('effort')).prepend(createIconSvg('brain', 19));
      }
      return;
    }

    if (ctx.popoverMode === 'providers') {
      pickerHeader(t('chat.provider'), true);
      if (!ctx.providers.length) {
        const empty = document.createElement('p');
        empty.className = 'popover-supporting';
        empty.textContent = t('providers.empty');
        popoverEl.append(empty);
      }
      for (const choice of ctx.providers) {
        pickerRow(choice.label, '', () => {
          if (choice.id !== ctx.selectedProvider || ctx.runtimeSaveError) {
            ctx.setupSelection = null;
            ctx.selectedProvider = choice.id;
            // Pinning the implicit provider must not replace the model shown
            // on the draft with the provider catalog's first recommendation.
            ctx.selectedModel = choice.id === effectiveProvider ? (ctx.selectedModel || modelMeta?.id || '') : '';
            void persistSessionRuntime({ providerProfile: choice.id, model: ctx.selectedModel });
          }
          ctx.popoverMode = 'models';
          void loadModelsForTool(activeToolId, { refresh: true });
          renderComposerControls();
          renderPopover();
        }, choice.id === effectiveProvider);
      }
      if (onConfigureAI) pickerRow(t('providers.add'), '', () => configureAI(providerFamily()));
      return;
    }

    if (ctx.popoverMode === 'effort') {
      pickerHeader(t('chat.reasoning_effort'), true);
      for (const level of effortLevels) {
        const row = pickerRow(level.label, '', () => {
          ctx.selectedEffort = level.id;
          void persistSessionRuntime({ effort: level.id });
          goBack();
        }, level === selectedLevel);
        if (level.hint) {
          const description = document.createElement('small');
          description.textContent = level.hint;
          row.firstElementChild.append(description);
        }
      }

      if (modelMeta?.supportsFast || modelMeta?.fastModeSupported || modelMeta?.supportsFastResponses) {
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

      return;
    }

    if (ctx.popoverMode === 'risk') {
      pickerHeader(t('chat.approval_mode'), true);
      const activeRiskMode = resolveEffectiveRiskMode();
      const selectMode = (modeId) => {
        ctx.selectedRiskMode = modeId;
        ctx.selectedRiskModeExplicit = true;
        void persistSessionRuntime({ riskMode: modeId });
        renderComposerControls();
        if (isRuntimeSheet()) goBack();
        else renderPopover();
      };
      if (isRuntimeSheet()) {
        for (const modeId of RISK_MODE_IDS) {
          const row = pickerRow(t('chat.risk.' + modeId), '', () => selectMode(modeId), activeRiskMode === modeId);
          row.classList.add('risk-mode-btn');
          row.dataset.riskMode = modeId;
          const hint = document.createElement('small');
          hint.textContent = t('chat.risk.' + modeId + '.desc');
          row.firstElementChild.append(hint);
        }
        return;
      }
      const riskHead = document.createElement('div');
      riskHead.className = 'popover-head';
      const rTitle = document.createElement('span');
      rTitle.style.fontSize = '14px';
      rTitle.textContent = t('chat.risk.' + resolveEffectiveRiskMode());
      const rHint = document.createElement('span');
      rHint.className = 'popover-supporting';
      rHint.textContent = t('chat.next_message');
      riskHead.append(rTitle, rHint);
      popoverEl.appendChild(riskHead);

      const riskGrid = document.createElement('div');
      riskGrid.className = 'risk-mode-grid';
      for (const modeId of RISK_MODE_IDS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `risk-mode-btn${activeRiskMode === modeId ? ' is-selected' : ''}`;
        btn.dataset.riskMode = modeId;
        btn.setAttribute('aria-pressed', String(activeRiskMode === modeId));
        btn.textContent = t(`chat.risk.${modeId}`);
        btn.addEventListener('click', () => selectMode(modeId));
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
      let refBtn;
      if (activeToolId) {
        refBtn = document.createElement('button');
        refBtn.type = 'button';
        refBtn.className = 'text-action-btn';
        refBtn.textContent = t('nav.refresh');
        refBtn.disabled = Boolean(modelsEntry?.loading);
        refBtn.addEventListener('click', () => {
          void loadModelsForTool(activeToolId, { refresh: true });
        });
      }
      if (isRuntimeSheet()) {
        pickerHeader(t('chat.model'), true);
      } else {
        const head = document.createElement('div');
        head.className = 'popover-head';
        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'text-action-btn';
        backBtn.style.display = 'inline-flex';
        backBtn.style.alignItems = 'center';
        backBtn.style.gap = '4px';
        backBtn.append(createIconSvg('chevron-left', 14), document.createTextNode(toolMeta?.label || activeToolId || t('chat.choose_model')));
        const toRuntime = () => { ctx.popoverMode = 'runtime'; renderPopover(); };
        backBtn.addEventListener('click', toRuntime);
        const headActions = document.createElement('div');
        headActions.style.display = 'inline-flex';
        headActions.style.alignItems = 'center';
        headActions.style.gap = '10px';
        if (refBtn) headActions.appendChild(refBtn);
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'text-action-btn';
        doneBtn.textContent = t('chat.done');
        doneBtn.addEventListener('click', toRuntime);
        headActions.appendChild(doneBtn);
        head.append(backBtn, headActions);
        popoverEl.appendChild(head);
      }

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
        empty.textContent = modelsEntry?.notice || (modelsEntry?.error ? t('runtime.failed') : t('chat.no_models'));
        list.appendChild(empty);
      } else {
        if (modelsEntry?.notice) {
          const notice = document.createElement('div');
          notice.className = 'popover-supporting';
          notice.textContent = modelsEntry.notice;
          list.appendChild(notice);
        }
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
            ctx.popoverMode = isRuntimeSheet() ? 'inference' : 'runtime';
            renderComposerControls();
            renderPopover();
          });
          list.appendChild(opt);
        }
      }
      popoverEl.appendChild(list);
      if (isRuntimeSheet() && refBtn) popoverEl.append(refBtn);
      return;
    }

    if (ctx.popoverMode === 'tools') {
      if (isRuntimeSheet()) {
        pickerHeader(t('chat.tool'), true);
      } else {
        const head = document.createElement('div');
        head.className = 'popover-head';
        const title = document.createElement('span');
        title.className = 'popover-title';
        title.textContent = t('chat.choose_tool');
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'text-action-btn';
        back.textContent = t('chat.done');
        back.addEventListener('click', () => { ctx.popoverMode = 'runtime'; renderPopover(); });
        head.append(title, back);
        popoverEl.appendChild(head);
      }

      const list = document.createElement('div');
      list.className = 'picker-list';
      for (const tl of ctx.toolsCatalog) {
        const selected = (ctx.selectedTool || toolMeta?.id) === tl.id;
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = `picker-option${selected ? ' is-selected' : ''}`;
        const lbl = document.createElement('span');
        lbl.textContent = tl.label || tl.id;
        const family = tl.id.split('-')[0];
        if (family === 'codex' || family === 'claude') {
          lbl.className = 'picker-tool-name';
          lbl.prepend(createIconSvg('mark-' + family, 21));
        }
        opt.appendChild(lbl);
        if (selected) {
          const chk = document.createElement('span');
          chk.className = 'picker-option-check';
          chk.appendChild(createIconSvg('check', 18));
          opt.appendChild(chk);
        }
        opt.addEventListener('click', () => {
          const changed = tl.id !== ctx.selectedTool;
          if (changed) {
            ctx.setupSelection = null;
            delete ctx.runtimeEdits.providerProfile;
            ctx.selectedProvider = '';
            ctx.providers = [];
          }
          ctx.selectedTool = tl.id;
          const cached = getModelsEntryForTool(tl.id);
          const firstModel = (!changed && ctx.selectedModel) || cached?.defaultModel || cached?.models?.[0]?.id || tl.models?.[0]?.id || '';
          ctx.selectedModel = firstModel;
          ctx.popoverMode = providerFamily() ? 'providers' : 'models';
          if (ctx.popoverMode === 'providers') void loadProviders();
          void persistSessionRuntime({
            tool: tl.id,
            model: firstModel,
          });
          renderComposerControls();
          renderPopover();
          void loadModelsForTool(tl.id);
        });
        list.appendChild(opt);
      }
      popoverEl.appendChild(list);
      if (onConfigureAI) pickerRow(t('assistant.configure'), '', () => configureAI());
    }
  }

  function renderAttachmentDrafts() {
    renderAttachmentChips(attachStrip, ctx.attachments, att => {
      ctx.attachments = ctx.attachments.filter(x => x !== att);
      renderComposerControls();
    });
  }

  function addAttachmentFiles(files) {
    appendAttachmentFiles(ctx.attachments, files, onToast);
    ctx.composerExpanded = true;
    renderComposerControls();
  }

  function uploadAttachments(sessionId, quotaBatchId) {
    return uploadMessageAttachments(getTransport?.(), ctx.attachments, sessionId, quotaBatchId, renderAttachmentDrafts);
  }

  // ---- Session Data Loading & Delta Polling ----
  function updatedMillis(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const numeric = Number(raw);
    const ms = Number.isFinite(numeric) ? (numeric < 1e11 ? numeric * 1000 : numeric) : Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }

  function sessionProfile(session) {
    return session?.providerProfile || session?.providerProfileId
      || (['codex', 'codex-cli', 'claude', 'claude-bidi', 'agy'].includes(session?.tool)
        && /@([\w.-]+)$/.exec(session.model || '')?.[1]) || '';
  }

  function mergeSessionDelta(previous, patch) {
    const session = { ...previous, ...patch };
    const toolChanged = patch.tool && patch.tool !== previous?.tool;
    const profile = sessionProfile(previous);
    if (toolChanged || 'providerProfile' in patch || 'providerProfileId' in patch) {
      session.providerProfile = patch.providerProfile || patch.providerProfileId || '';
      delete session.providerProfileId;
      if ((toolChanged || profile !== session.providerProfile) && !('model' in patch)) session.model = '';
    }
    return session;
  }

  // Session preferences can change on another device without a timeline event.
  // A read started before our PATCH completed cannot supersede its receipt.
  function syncSessionMeta(data, revision, { partial = false, preferencesOnly = false } = {}) {
    if (!data || revision !== ctx.runtimeRevision || (data.id && data.id !== ctx.sessionId)) return;
    const previous = ctx.sessionMeta;
    const before = updatedMillis(previous?.updatedAt);
    const after = updatedMillis(data.updatedAt);
    if (before !== null && after !== null && after < before) return;
    const session = partial ? mergeSessionDelta(previous, data) : data;
    ctx.sessionMeta = session;
    if (!partial) ctx.lastMetaReadAt = Date.now();
    // A preference-only change applies to the next turn, even if the last
    // completed run used a different mode. Explicit local choices still win.
    if (preferencesOnly && previous && latestTurnRun && (!ctx.modeOverride || ctx.modeOverride.fromSession)
        && ['agent', 'plan'].includes(session.interactionMode) && session.interactionMode !== previous.interactionMode) {
      ctx.modeOverride = { value: session.interactionMode, untilRun: latestTurnRun, fromSession: true };
    }
    const edits = ctx.runtimeEdits;
    if (session.tool && !('tool' in edits) && !('providerProfile' in edits) && !('model' in edits)) {
      const provider = sessionProfile(session);
      const catalogChanged = session.tool !== ctx.selectedTool || provider !== ctx.selectedProvider;
      if (catalogChanged) {
        ctx.providers = [];
        ctx.providerFamilyLoaded = '';
      }
      ctx.selectedTool = session.tool;
      ctx.selectedProvider = provider;
      ctx.selectedModel = session.model || '';
      if (catalogChanged) ctx.modelsByTool.delete(modelCatalogKey(session.tool));
      if (!getModelsEntryForTool(ctx.selectedTool)?.loaded) void loadModelsForTool(ctx.selectedTool);
      if (catalogChanged && ['runtime', 'inference', 'providers'].includes(ctx.popoverMode)) void loadProviders();
    }
    if (!('effort' in edits)) ctx.selectedEffort = session.effort || 'medium';
    if (!('serviceTier' in edits)) ctx.fastResponses = String(session.serviceTier || '').trim().toLowerCase() === 'fast';
    if (!('riskMode' in edits)) {
      ctx.selectedRiskMode = String(session.riskMode || session.permissionMode || '').trim();
      ctx.selectedRiskModeExplicit = Boolean(ctx.selectedRiskMode &&
        (session.riskModeExplicit || ctx.selectedRiskMode !== resolveAccountDefaultRiskMode()));
    }
    if (['runtime', 'inference', 'providers', 'models', 'tools', 'risk', 'effort'].includes(ctx.popoverMode)) renderPopover();
  }

  function formatDurationClock(totalSeconds) {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    const rem = secs % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(rem).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function retryDescription(activity) {
    const retry = activity?.providerRetry;
    if (activity?.kind !== 'provider_retry' || !retry || activity.state !== 'working') return '';
    const attempt = Number(retry.attempt);
    const base = Number.isSafeInteger(attempt) && attempt > 0
      ? t(retry.reason === 'network' ? 'chat.retry_network' : 'chat.retry_provider', { n: attempt })
      : t('chat.status_retrying');
    const maxAttempts = Number(retry.maxAttempts);
    const retryAfterMs = Number(retry.retryAfterMs);
    const parts = [base];
    if (Number.isSafeInteger(maxAttempts) && maxAttempts > 0 && Number.isSafeInteger(attempt) && attempt > 0) {
      parts[0] = `${base}/${maxAttempts}`;
    }
    if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
      parts.push(`${Math.max(1, Math.ceil(retryAfterMs / 1000))}s`);
    }
    return parts.join(' · ');
  }

  function syncRunActivityFromServer(runActivity) {
    ctx.activeRunActivity = runActivity || null;
    ctx.activeOperationCount = Math.max(0, Number(runActivity?.activeOperationCount) || 0);
    ctx.activeActionDescription = String(
      runActivity?.presentation?.activityDescription
      || runActivity?.activityDescription
      || '',
    ).trim();
    ctx.retryText = retryDescription(runActivity);
    const progress = String(runActivity?.turnProgress?.text || runActivity?.progress?.text || '').trim();
    if (progress) ctx.liveProgressText = progress;
    else if (!runActivity || ['idle', 'completed', 'failed', 'cancelled'].includes(String(runActivity.state || '').toLowerCase())) {
      ctx.liveProgressText = '';
    }
  }

  function awaitingReply() {
    if (!['running', 'waiting'].includes(ctx.runStatus)) return false;
    if (ctx.pendingApprovals.length) return Boolean(ctx.pendingApprovals[0].questions?.length);
    return ctx.asyncQuestionGroups.some(group => !group.followup &&
      (!ctx.activeRunId || !group.event?.runId || group.event.runId === ctx.activeRunId) &&
      group.items.some(item => !item.answered));
  }

  function progressLabel() {
    if (awaitingReply() || ctx.runStatus === 'waiting') return t('chat.status_waiting_confirm');
    if (ctx.retryText) return ctx.retryText;
    const baseAction = ctx.activeActionDescription || ctx.currentAction || ctx.liveProgressText;
    if (!baseAction) return '';
    const count = Math.max(ctx.activeOperationCount || 0, ctx.derivedActiveCount || 0);
    return count > 1
      ? t('chat.status_concurrent_suffix', { action: baseAction, n: count })
      : baseAction;
  }

  function applySnapshot(data, revision) {
    ctx.loadError = '';
    latestSnapshotSeq = data?.consistency?.stable && data?.pagination?.direction === 'latest'
      && data.sessionId === ctx.sessionId && Array.isArray(data.events) ? Number(data.latestSeq) : 0;
    syncSessionMeta(data?.session, revision, { preferencesOnly: data?.latestSeq === ctx.latestSeq });
    if (Array.isArray(data?.events)) {
      ctx.events = data.events;
      ctx.latestSeq = Number(data?.latestSeq) || ctx.events.reduce((m, e) => Math.max(m, eventSeq(e)), 0);
      ctx.earliestSeq = ctx.events.length ? eventSeq(ctx.events[0]) : 0;
    } else if (Number(data?.latestSeq) > ctx.latestSeq) {
      ctx.latestSeq = Number(data.latestSeq);
    }
    ctx.hasOlder = Boolean(data?.hasOlder || data?.hasMoreBefore || data?.pagination?.hasOlder || data?.pagination?.hasMoreBefore);

    const runActivity = data?.runActivity || data?.session?.activity || null;
    syncRunActivityFromServer(runActivity);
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

    ctx.pendingApprovals = extractPendingApprovalsFromSnapshot(data, activeRun, ctx);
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
      ctx.activeRunActivity = null;
      ctx.activeOperationCount = 0;
      ctx.activeActionDescription = '';
    } else {
      ctx.runStatus = 'idle';
      ctx.streamingText = '';
      ctx.liveProgressText = '';
      ctx.activeRunActivity = null;
      ctx.activeOperationCount = 0;
      ctx.activeActionDescription = '';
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
    ctx.terminalNotice = '';
    let tokenSum = 0;
    for (const ev of ctx.events) {
      const type = String(ev?.type || '').toLowerCase();
      if (isUserEvent(ev)) ctx.terminalNotice = '';
      else if (isNoticeEvent(ev) || ['error', 'message', 'assistant_message'].includes(type)) {
        const notice = terminalNotice(ev, extractEventText(ev));
        if (notice) ctx.terminalNotice = notice.status;
        else if (isIndependentReply(ev)) ctx.terminalNotice = '';
      }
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
          type,
          status: ev.state || ev.status || 'completed',
          isTool: type === 'tool_use' || type === 'operation',
        });
      }
      if (inRun && ['tool_use', 'operation', 'tool_result'].includes(type)) {
        const key = ev.operationId || ev.providerToolUseId || ev.providerItemId || ev.toolUseId || 'current';
        const phase = String(ev.operationLifecycle || ev.state || ev.status || '').toLowerCase();
        active.delete(key);
        const isReasoningOp = Boolean(ev.isReasoning) || String(ev.kind || '').toLowerCase() === 'think';
        if (type !== 'tool_result' && !isReasoningOp && ['started', 'running', 'in_progress', 'inprogress', 'pending', 'waiting_approval'].includes(phase)) {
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
    ctx.derivedActiveCount = active.size;
    ctx.changedFiles = [...files].slice(-40);
  }

  function reconcileOptimisticTurns() {
    if (!ctx.optimisticTurns.length) return;
    ctx.optimisticTurns = reconcilePendingInputs(ctx.events, ctx.optimisticTurns, queuedMessages());
  }

  async function openSession(sessionId, projectId = '', initial = null, deferCatalog = false) {
    const transport = getTransport?.();
    const gen = ++ctx.openGeneration;
    clearTimeout(reviewTimer);
    reviewReply = null;
    latestSnapshotSeq = reviewAttempt = 0;
    reviewInstance = getActiveComputer?.()?.instanceId || '';
    const nextId = String(sessionId || '');
    if (ctx.voiceListening) stopVoiceCapture({ commit: false });
    if (!nextId || nextId !== ctx.sessionId) {
      for (const attachment of ctx.attachments) {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
      }
      ctx.draftText = textarea.value = nextId ? '' : String(initial?.initialText || '');
      ctx.attachments = [];
    }
    ctx.sessionId = nextId;
    ctx.sessionMeta = null;
    ctx.runtimeCandidate = null;
    ctx.draftPreference = null;
    ctx.terminalNotice = '';
    retainedModelLabel = null;
    ctx.modeOverride = null;
    clearRunDetails();
    ctx.sending = false;
    ctx.pendingRuntimePersist = null;
    ctx.runtimeEdits = {};
    ctx.runtimeSaveError = '';
    ctx.runtimeRevision = 0;
    ctx.refreshSessionMeta = false;
    ctx.lastMetaReadAt = 0;
    ctx.pendingCreation = null;
    ctx.draftProjectId = nextId ? '' : String(projectId || '');
    ctx.setupSelection = !nextId && initial?.tool ? initial : null;
    ctx.draftTemplate = !nextId && initial?.templateId
      ? { templateId: initial.templateId, templateName: initial.templateName || '' } : null;
    ctx.providers = [];
    ctx.providerFamilyLoaded = '';
    ctx.draftDiscovery = null;
    ctx.selectedProvider = ctx.setupSelection?.providerProfile || '';
    ctx.queueBusy.clear();
    ctx.activeRunId = ctx.currentAction = ctx.liveProgressText = ctx.retryText = '';
    ctx.activeRunActivity = null;
    ctx.activeOperationCount = 0;
    ctx.activeActionDescription = '';
    ctx.derivedActiveCount = 0;
    ctx.stepTraces = [];
    ctx.changedFiles = [];
    ctx.team = [];
    ctx.teamRootId = '';
    ctx.teamRevision++;
    clearTimeout(ctx.teamRefreshTimer);
    ctx.teamRefreshTimer = null;
    ctx.organizationId = '';
    ctx.teamDrafts.clear();
    endTeamPane();
    ctx.teamUpdatedAt = 0;
    team.hidden = true;
    team.replaceChildren();
    delete mountEl.dataset.team;
    ctx.events = [];
    ctx.latestSeq = 0;
    ctx.earliestSeq = 0;
    ctx.hasOlder = false;
    ctx.loadError = '';
    ctx.streamingText = '';
    ctx.pendingApprovals = [];
    ctx.asyncQuestionGroups = [];
    ctx.approvalDrafts.clear();
    ctx.approvalReceipts.clear();
    ctx.asyncQuestionDrafts.clear();
    ctx.acceptedAsyncAnswers.clear();
    ctx.asyncQuestionAttempts.clear();
    ctx.submittingAsyncQuestionKeys.clear();
    ctx.submittingPlanIds.clear();
    ctx.expandedAnsweredQuestions.clear();
    ctx.optimisticTurns = [];
    ctx.editingRequestId = '';
    ctx.runStatus = 'idle';
    ctx.runStartedAt = 0;
    ctx.runEndedAt = 0;
    ctx.totalTokens = 0;
    ctx.deltaInFlight = false;
    ctx.deltaQueued = false;
    ctx.loadingOlder = false;
    ctx.followTail = true;
    ctx.composerExpanded = false;
    ctx.composerFullscreen = false;
    closePopover(true);
    dismissContextMenu();
    stopPolling();
    ctx.toolsCatalog = [];
    ctx.toolsLoaded = false;
    ctx.modelsByTool.clear();
    ctx.selectedTool = ctx.setupSelection?.tool || '';
    ctx.selectedModel = ctx.setupSelection?.model || '';
    ctx.selectedEffort = 'medium';
    ctx.selectedRiskMode = '';
    ctx.selectedRiskModeExplicit = false;
    ctx.planMode = false;
    ctx.fastResponses = false;
    renderComposerControls();

    if (!ctx.sessionId) {
      ctx.loadingInitial = false;
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      if (!deferCatalog) void loadToolsCatalog();
      return;
    }

    if (!transport?.isRealtimeConnected?.()) {
      ctx.loadingInitial = false;
      ctx.loadError = t('chat.connect_first');
      renderTimeline();
      return;
    }

    ctx.loadingInitial = true;
    renderTimeline();
    void loadToolsCatalog();
    const revision = ctx.runtimeRevision;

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
      applySnapshot(data, revision);
      scrollToBottom(false);
      if (ctx.deltaQueued) void fetchDelta();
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
    const deliveryKey = ctx.events
      .filter((e) => e.deliveryState || e.segmentId)
      .map((e) => `${e.requestId || e.id || ''}:${e.deliveryState || ''}:${e.displaySeq || ''}`)
      .join(',');
    const aprIds = ctx.pendingApprovals.map((a) => [a.runId, a.approvalId, a.status, a.revision].join(':')).join(',');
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
      deliveryKey,
      ctx.streamingText.length,
      ctx.runStatus,
      ctx.activeRunId,
      ctx.currentAction,
      ctx.activeActionDescription,
      ctx.activeOperationCount,
      ctx.derivedActiveCount,
      ctx.retryText,
      ctx.liveProgressText,
      queuedMessages().map((q) => q.requestId).join(','),
      aprIds,
      qIds,
      optIds,
      ctx.submittingAsyncQuestionKeys.size,
    ].join('|');
  }

  async function refreshRuntimeMeta() {
    const transport = getTransport?.();
    const { sessionId, openGeneration, runtimeRevision } = ctx;
    if (!sessionId || !transport?.isRealtimeConnected?.()) return;
    const previous = ctx.sessionMeta;
    ctx.lastMetaReadAt = Date.now();
    try {
      const detail = await transport.fetch('/api/sessions/' + encodeURIComponent(sessionId), { method: 'GET', lane: 'bg' });
      if (!detail.ok) return;
      const { session } = await detail.json();
      if (!session || ctx.openGeneration !== openGeneration || ctx.sessionId !== sessionId) return;
      if (previous !== ctx.sessionMeta && updatedMillis(session.updatedAt) === null) return;
      syncSessionMeta(session, runtimeRevision, { preferencesOnly: true });
      syncInteractionMode();
      notifyOuterState();
      renderComposerControls();
    } catch {
      // Metadata is independent of the timeline. A failed background read
      // must not discard a delta or turn an unsaved change into a saved one.
    }
  }

  async function fetchDelta() {
    const transport = getTransport?.();
    const sessionId = ctx.sessionId;
    const gen = ctx.openGeneration;
    if (!sessionId || !transport?.isRealtimeConnected?.()) return;
    // A push can arrive after a snapshot or a delta has already been read on
    // the host. Coalesce these hints, then read once more from the new cursor.
    if (ctx.loadingInitial || ctx.deltaInFlight) {
      ctx.deltaQueued = true;
      return;
    }
    ctx.deltaQueued = false;
    ctx.deltaInFlight = true;
    const revision = ctx.runtimeRevision;
    const refreshMeta = ctx.refreshSessionMeta;
    ctx.refreshSessionMeta = false;
    const afterSeq = ctx.latestSeq;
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
        applySnapshot(data.snapshot, revision);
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
        const needsSnapshotReload = Boolean(ctx.loadError) || incoming.length > 0
          || serverLatestSeq !== ctx.latestSeq
          || (ctx.events.length === 0 && serverLatestSeq > 0)
          || approvalStateChanged
          || activeToTerminal;
        if (needsSnapshotReload) {
          const snapshotRevision = ctx.runtimeRevision;
          const snapRes = await transport.fetch(
            `/api/sessions/${encodeURIComponent(sessionId)}/snapshot?limit=${PAGE_LIMIT}`,
            { method: 'GET' },
          );
          if (snapRes.ok && gen === ctx.openGeneration && ctx.sessionId === sessionId) {
            const snapData = await snapRes.json();
            if (gen === ctx.openGeneration && ctx.sessionId === sessionId) {
              applySnapshot(snapData, snapshotRevision);
            }
          }
          return;
        }
      } else if (incoming.length) {
        ctx.events = mergeIncomingTimelineEvents(ctx.events, incoming);
        for (const ev of incoming) {
          const s = eventSeq(ev);
          if (s > ctx.latestSeq) ctx.latestSeq = s;
        }
        ctx.streamingText = '';
      }
      if (data?.session) {
        syncSessionMeta(data.session, revision, { partial: true, preferencesOnly: !incoming.length });
        if (!incoming.length) syncInteractionMode();
      } else if (refreshMeta) {
        await refreshRuntimeMeta();
        if (gen !== ctx.openGeneration || ctx.sessionId !== sessionId) return;
      }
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
          ctx,
        );
      } else if (incoming.length) {
        ctx.pendingApprovals = extractPendingApprovalsFromSnapshot(data, activeRun, ctx);
      }
      if (incoming.length) {
        ctx.asyncQuestionGroups = extractAsyncQuestionsFromEvents(ctx.events, ctx.acceptedAsyncAnswers);
      }
      if (Object.hasOwn(data, 'runActivity')) syncRunActivityFromServer(deltaRunActivity);
      const statusRaw = String(activeRun?.status || deltaRunState || data?.status || data?.session?.status || '').toLowerCase();
      if (ctx.pendingApprovals.some(isBlockingApproval) || deltaActionRequired || statusRaw.includes('approval') || statusRaw === 'waiting' || statusRaw === 'waiting_user') {
        ctx.runStatus = 'waiting';
      } else if (statusRaw === 'running' || statusRaw === 'working' || statusRaw === 'streaming' || statusRaw === 'active' || statusRaw === 'queued' || statusRaw === 'starting') {
        ctx.runStatus = 'running';
      } else if (statusRaw === 'failed' || statusRaw === 'error') {
        ctx.runStatus = 'failed';
        ctx.streamingText = '';
        ctx.retryText = '';
        ctx.liveProgressText = '';
        ctx.activeRunActivity = null;
        ctx.activeOperationCount = 0;
        ctx.activeActionDescription = '';
        ctx.derivedActiveCount = 0;
      } else if (statusRaw === 'completed' || statusRaw === 'idle' || statusRaw === 'cancelled' || (activeRun === null && !deltaRunState)) {
        ctx.runStatus = 'idle';
        ctx.streamingText = '';
        ctx.retryText = '';
        ctx.activeRunActivity = null;
        ctx.activeOperationCount = 0;
        ctx.activeActionDescription = '';
        ctx.derivedActiveCount = 0;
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
        if (transport.mode === 'remote' && !ctx.pollTimer && ctx.latestSeq !== afterSeq) onCatalogDirty?.();
        if (ctx.deltaQueued) void fetchDelta();
        else {
          scheduleIdleWait();
          checkVisibleReply();
        }
      }
    }
  }

  // Browser-authenticated peers do not negotiate dc_push_invalidation_v1.
  // Watch only the foreground, idle conversation. The durable wait is a hint:
  // never append its raw event to the visible timeline or advance its cursor.
  function stopIdleWait() {
    clearTimeout(ctx.idleTimer);
    ctx.idleTimer = null;
    ctx.idleWait?.abort();
    ctx.idleWait = null;
  }

  function scheduleIdleWait(delay = 250) {
    const transport = getTransport?.();
    if (!ctx.paneVisible || document.hidden || !ctx.sessionId || ctx.loadingInitial || ctx.deltaInFlight ||
        ctx.pollTimer || ctx.idleWait || ctx.idleTimer || transport?.mode !== 'remote' || !transport.isRealtimeConnected()) return;
    ctx.idleTimer = setTimeout(async () => {
      ctx.idleTimer = null;
      if (ctx.deltaInFlight || !transport.isRealtimeConnected()) return;
      const sessionId = ctx.sessionId;
      const afterSeq = ctx.latestSeq;
      const controller = new AbortController();
      ctx.idleWait = controller;
      let changed = false;
      let retry = false;
      try {
        const res = await transport.fetch(
          `/api/sessions/${encodeURIComponent(sessionId)}/events/wait?afterSeq=${afterSeq}&limit=1&timeoutMs=12000`,
          { method: 'GET', lane: 'bg', signal: controller.signal },
        );
        if (!res.ok) retry = true;
        else {
          const data = await res.json();
          changed = Boolean(data.events?.length || data.notified || Number(data.latestSeq) > afterSeq);
        }
      } catch {
        retry = true;
      }
      if (ctx.idleWait !== controller) return;
      ctx.idleWait = null;
      if (retry) {
        // An older host may only support the visible delta endpoint.
        ctx.idleTimer = setTimeout(() => { ctx.idleTimer = null; void fetchDelta(); }, 3000);
      } else if (changed && afterSeq === ctx.latestSeq) {
        ctx.refreshSessionMeta = true;
        await fetchDelta();
      } else {
        // Remote peers may receive neither a push nor a new event when only
        // preferences changed. Bound this read even when the wait ends early.
        if (Date.now() - ctx.lastMetaReadAt > 30000) void refreshRuntimeMeta();
        // A saturated host may end a wait early. Avoid resubmitting in a tight loop.
        scheduleIdleWait(1000);
      }
    }, delay);
  }

  function onVisibilityChange() {
    stopIdleWait();
    checkVisibleReply();
    if (ctx.paneVisible && !document.hidden && !ctx.loadingInitial) {
      ctx.refreshSessionMeta = true;
      void fetchDelta();
    }
  }

  function updatePolling() {
    const needsPoll = Boolean(ctx.sessionId) && (ctx.runStatus === 'running' || ctx.runStatus === 'waiting' || ctx.optimisticTurns.length > 0 || queuedMessages().length);
    if (!needsPoll && ctx.pollTimer) ctx.teamUpdatedAt = 0;
    void refreshTeam();
    if (needsPoll && !ctx.pollTimer) {
      stopIdleWait();
      ctx.pollTimer = setInterval(() => { if (!ctx.deltaInFlight) void fetchDelta(); }, 1800);
    } else if (!needsPoll && ctx.pollTimer) {
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
    }
    if (!needsPoll) scheduleIdleWait();
  }

  // ---- Send / Cancel / Branch / Regenerate / Approval ----
  async function handlePrimaryAction() {
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    if (isWorking && !hasContent) {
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
      if (!await runtimeReadyForSend(gen)) return;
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
          ...(ctx.sessionMeta?.effort ? { effort: ctx.sessionMeta.effort } : {}),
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
    if (!ctx.sessionId && !ctx.pendingCreation && !ctx.selectedTool && onConfigureAI) {
      const generation = ctx.openGeneration;
      await loadToolsCatalog();
      if (generation !== ctx.openGeneration || ctx.sending || (overrideText === null && ctx.draftText.trim() !== text)) return;
      if (!ctx.selectedTool) return configureAI();
    }

    if (!ctx.sessionId && ctx.draftDiscovery) {
      const generation = ctx.openGeneration;
      await ctx.draftDiscovery;
      if (generation !== ctx.openGeneration || ctx.sending || (overrideText === null && ctx.draftText.trim() !== text)) return;
    }
    if (needsProvider()) return configureAI(providerFamily());
    const sendGen = ctx.openGeneration;
    const creating = !ctx.sessionId;
    const sourceInstance = getActiveComputer?.()?.instanceId || '';
    let targetSessionId = ctx.sessionId || ctx.pendingCreation?.id;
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
      if (!await runtimeReadyForSend(sendGen)) return;
      if (!targetSessionId) {
        const projectId = ctx.draftProjectId;
        const createRes = await transport.fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            awaitFirstMessage: true,
            ...ctx.draftTemplate,
            ...(projectId ? { projectId } : {}),
            ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
            ...(ctx.selectedProvider ? { providerProfile: ctx.selectedProvider } : {}),
            ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
            ...(ctx.selectedRiskModeExplicit && ctx.selectedRiskMode ? { riskMode: ctx.selectedRiskMode } : {}),
            ...(ctx.planMode ? { interactionMode: 'plan' } : {}),
            uiLanguage: getLocale(),
          }),
        });
        if (!createRes.ok) throw new Error(`${t('chat.send_failed')} (${createRes.status})`);
        const created = await createRes.json();
        const createdMeta = created?.session || created;
        const createdId = createdMeta?.id || created?.id || '';
        if (!createdId) throw new Error(t('chat.send_failed'));
        provisionalSessions.add(candidateKey(sourceInstance, createdId));
        if (sendGen !== ctx.openGeneration) return;
        targetSessionId = createdId;
        ctx.pendingCreation = { ...createdMeta, id: createdId };
        // Creation accepts tool, profile and model, but not effort or tier.
        if (Object.keys(ctx.runtimeEdits).length) {
          await persistSessionRuntime({});
          if (!await runtimeReadyForSend(sendGen)) return;
        }
      }

      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const uploadedAttachments = hadAttachments ? await uploadAttachments(targetSessionId, requestId) : [];
      if (!await runtimeReadyForSend(sendGen)) return;
      const editTarget = overrideEditTarget || (savedDraft ? savedDraft.editingRequestId : ctx.editingRequestId);
      const sendText = text || (uploadedAttachments.length ? uploadedAttachments.map((a) => a.originalName).join(', ') : '');
      const activePlanMode = ctx.planMode;
      const modeAtSend = ctx.modeOverride;
      const revision = ctx.runtimeRevision;
      const candidate = runtimeCandidate(requestId);
      // Ordinary messages inherit the host's current tool, profile and model.
      // A resend instead inherits the original run, so it needs the explicit
      // session selection. Effort is a per-turn argument on both paths.
      const runtime = creating || editTarget ? {
        ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
        ...(ctx.selectedProvider ? { providerProfile: ctx.selectedProvider } : {}),
        ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
        ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
        ...(ctx.fastResponses ? { serviceTier: 'fast' } : {}),
      } : ctx.sessionMeta?.effort ? { effort: ctx.sessionMeta.effort } : {};

      const endpoint = editTarget
        ? `/api/sessions/${encodeURIComponent(targetSessionId)}/resend-edited`
        : `/api/sessions/${encodeURIComponent(targetSessionId)}/messages`;

      const payload = editTarget
        ? {
          requestId: editTarget,
          prompt: sendText,
          newRequestId: requestId,
          interactionMode: activePlanMode ? 'plan' : 'agent',
          ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
          ...runtime,
          uiLanguage: getLocale(),
        }
        : {
          text: sendText,
          requestId,
          ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
          ...runtime,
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
      const respData = await sendRes.json().catch(() => ({}));
      if (creating) provisionalSessions.delete(candidateKey(sourceInstance, targetSessionId));
      if (sendGen !== ctx.openGeneration) return;
      // A session id is reserved for uploads first. Only publish it once the
      // message is accepted. A failed send keeps its id and draft for retry.
      if (creating) {
        foldRuntimeChip();
        ctx.sessionId = targetSessionId;
        reviewInstance = sourceInstance;
        ctx.sessionMeta = ctx.pendingCreation;
        ctx.pendingCreation = null;
      }
      syncSessionMeta(respData?.session, revision);
      if (!editTarget && ctx.modeOverride === modeAtSend) ctx.modeOverride = null;
      if (savedDraft) {
        if (ctx.draftText === savedDraft.draftText) ctx.draftText = textarea.value = '';
        ctx.editingRequestId = '';
        ctx.attachments = ctx.attachments.filter((item) => !savedDraft.attachments.includes(item));
        for (const a of savedDraft.attachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      }
      if (!respData?.queued) {
        ctx.runtimeCandidate = candidate;
        ctx.retryText = '';
        ctx.optimisticTurns.push({
          requestId,
          text: sendText,
          attachments: uploadedAttachments,
          deliveryState: respData?.steered ? 'pending_acceptance' : '',
          steered: Boolean(respData?.steered),
          createdAt: Date.now(),
        });
        reconcileOptimisticTurns();
        ctx.runStatus = 'running';
        ctx.runStartedAt = Date.now();
        ctx.runEndedAt = 0;
        ctx.followTail = true;
      }
      if (respData?.run?.id) ctx.activeRunId = respData.run.id;
      updatePolling();
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      if (ctx.followTail) scrollToBottom(true);
      setTimeout(() => { if (sendGen === ctx.openGeneration) void fetchDelta(); }, 450);
      onCatalogDirty?.();
    } catch (err) {
      if (sendGen === ctx.openGeneration) onToast?.(err?.message || t('chat.send_failed'));
    } finally {
      if (sendGen === ctx.openGeneration) {
        ctx.sending = false;
        renderComposerControls();
      }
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
    const group = approval.batchGroup;
    const key = approvalKey(approval.runId, approval.approvalId);
    const draft = ctx.approvalDrafts.get(key);
    const instanceId = transport.getActiveInstance?.()?.instanceId;
    const sameTarget = () => gen === ctx.openGeneration && transport === getTransport?.()
      && instanceId === transport.getActiveInstance?.()?.instanceId;
    const current = () => sameTarget() && transport.isRealtimeConnected()
      && ctx.pendingApprovals.some((item) => item.approvalId === approval.approvalId
        && item.runId === approval.runId && item.revision === approval.revision && !item.handoffOnly);
    if (!runId || !approval.approvalId || !draft || !current()) {
      onToast?.(t('chat.approval_failed'));
      return;
    }
    if (draft.submitting) return;
    const checkedOpIds = group && decision === 'approve'
      ? group.operations.filter((op) => draft.selected.has(op.opId)).map((op) => op.opId) : [];
    if (group && decision !== 'deny' && (!checkedOpIds.length || group.unavailable)) return;
    const fingerprint = JSON.stringify([decision, extraPayload, checkedOpIds]);
    const requestId = draft.fingerprint === fingerprint
      ? draft.requestId : `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    Object.assign(draft, { submitting: true, fingerprint, requestId });
    renderInbox();
    const base = '/api/runs/' + encodeURIComponent(runId);
    const post = async (path, body) => {
      const res = await transport.fetch(base + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, requestId }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok) {
        if (result?.code === 'WEBAUTHN_CREDENTIAL_REQUIRED') throw new Error(t('chat.batch.passkey'));
        throw new Error(result?.error || `${t('chat.approval_failed')} (${res.status})`);
      }
      if (!result || result.error || result.ok === false) throw new Error(result?.error || t('chat.approval_failed'));
      return result;
    };
    try {
      let duplicate = false;
      if (group) {
        const path = '/privileged-batches/' + encodeURIComponent(approval.batchId) + '/categories/' + group.category;
        let webauthnProof;
        if (checkedOpIds.length && group.passkeyRequired) {
          // Challenge and assertion must cover exactly the same signed subset.
          if (!globalThis.PublicKeyCredential?.parseRequestOptionsFromJSON || !navigator.credentials?.get) {
            throw new Error(t('chat.batch.passkey'));
          }
          const options = await post(path + '/webauthn-challenge', { checkedOpIds });
          if (!current()) return;
          if (options?.publicKey?.userVerification !== 'required') throw new Error(t('chat.batch.passkey'));
          const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options.publicKey);
          const credential = await navigator.credentials.get({ publicKey });
          if (!current()) return;
          const proof = credential?.toJSON?.();
          if (!proof?.response?.signature || !proof.id) throw new Error(t('chat.batch.passkey'));
          webauthnProof = { id: proof.id, rawId: proof.rawId, response: proof.response };
        }
        const result = await post(path, { checkedOpIds, webauthnProof });
        if (result?.batchId !== approval.batchId || result?.category !== group.category) {
          throw new Error(t('chat.approval_failed'));
        }
        duplicate = result.duplicate === true;
      } else {
        const result = await post('/approvals/' + encodeURIComponent(approval.approvalId), { decision, ...extraPayload });
        duplicate = result?.duplicate === true;
      }
      if (!sameTarget()) return;
      ctx.approvalReceipts.add(group ? approval.approvalId : key);
      ctx.pendingApprovals = ctx.pendingApprovals.filter((a) => a.approvalId !== approval.approvalId || a.runId !== approval.runId);
      ctx.approvalDrafts.delete(key);
      if (!ctx.pendingApprovals.some(isBlockingApproval) && ctx.runStatus === 'waiting') {
        ctx.runStatus = ctx.activeRunId ? 'running' : 'idle';
      }
      if (!extraPayload.emptySkip) {
        onToast?.(t(duplicate ? 'chat.batch.handled' : decision === 'deny' ? 'chat.denied'
          : approval.questions?.length ? 'chat.question.answered' : 'chat.approved'));
      }
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      void fetchDelta();
      onCatalogDirty?.();
    } catch (err) {
      if (!sameTarget()) return;
      onToast?.(group && ['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(err?.name)
        ? t('chat.batch.passkey') : err?.message || t('chat.approval_failed'));
      void fetchDelta();
    } finally {
      draft.submitting = false;
      if (gen === ctx.openGeneration) renderInbox();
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
  function foldRuntimeChip() {
    const source = compactRuntime.offsetWidth ? compactRuntime : runtimeChip;
    if (!source.isConnected || compactMotion() || !source.animate || !source.offsetWidth) return;
    const from = source.getBoundingClientRect();
    const bounds = mountEl.getBoundingClientRect();
    const clone = source.cloneNode(true);
    clone.inert = true;
    clone.style.cssText = 'position:absolute;display:inline-flex;max-width:none;margin:0;pointer-events:none;z-index:18';
    clone.style.width = from.width + 'px';
    clone.style.left = from.left - bounds.left + 'px';
    clone.style.top = from.top - bounds.top + 'px';
    mountEl.append(clone);
    requestAnimationFrame(() => {
      const animation = morph(clone, plusBtn.getBoundingClientRect(), true);
      if (!animation) { clone.remove(); return; }
      animation.oncancel = () => clone.remove();
      animation.onfinish = () => {
        clone.remove();
        plusBtn.animate([{ transform: 'scale(.78)' }, { transform: 'scale(1.15)' }, { transform: 'none' }], { duration: 230 });
      };
    });
  }

  function buildEmptySuggestionRail() {
    const rail = document.createElement('div');
    rail.className = 'ctFirst';
    const intro = document.createElement('div');
    intro.className = 'ctIntro';
    const prompts = document.createElement('div');
    prompts.className = 'ctPrompts';

    const prompt = document.createElement('h2');
    prompt.textContent = t('chat.start');
    intro.append(createIconSvg('ragent', 29), prompt, prompts);
    rail.append(intro);

    const suggestions = projectIdForChat() ? ['tree', 'changes', 'guide'] : ['files', 'changes', 'schedule'];

    for (const s of suggestions) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ctSuggestion';
      const textSpan = document.createElement('span');
      const label = t('chat.suggestion.' + s);
      textSpan.textContent = label;
      chip.append(textSpan, createIconSvg('corner-down-left', 15));
      chip.addEventListener('click', () => {
        if (ctx.sending) return;
        ctx.draftText = label;
        textarea.value = label;
        ctx.composerExpanded = true;
        syncComposerHeight();
        renderComposerControls();
        textarea.focus({ preventScroll: true });
      });
      prompts.appendChild(chip);
    }

    if (!ctx.sessionId) rail.appendChild(runtimeChip);
    return rail;
  }

  // ---- Render TurnTimelineView (Exact Android TurnGroupProjector + splitTurnEntries) ----

  function queuedMessages() {
    return Array.isArray(ctx.sessionMeta?.queuedMessages) ? ctx.sessionMeta.queuedMessages.filter(Boolean) : [];
  }

  function renderChatSearch() {
    pickerHeader(t('chat.find'));
    const field = document.createElement('input');
    field.type = 'search';
    field.className = 'chat-search-input';
    field.placeholder = t('chat.find');
    field.setAttribute('aria-label', field.placeholder);
    const results = document.createElement('div');
    results.className = 'chat-search-results';
    const update = () => {
      results.replaceChildren();
      const query = field.value.trim().toLocaleLowerCase();
      if (!query) return;
      const selector = '.turn-user-text, .turn-assistant-prose, .plan-card-body, .async-question-card';
      const matches = [...timelineInner.querySelectorAll(selector)].reverse();
      for (const node of matches) {
        const content = node.textContent.trim();
        const index = content.toLocaleLowerCase().indexOf(query);
        if (index < 0) continue;
        const hit = teamButton(content.slice(Math.max(0, index - 45), index + query.length + 80), () => {
          const target = node.isConnected ? node : [...timelineInner.querySelectorAll(selector)].reverse()
            .find((item) => item.textContent.trim() === content);
          if (!target) { update(); return; }
          closePopover(true);
          if (!team.hidden) showMainConversation(true);
          ctx.followTail = false;
          requestAnimationFrame(() => {
            target.scrollIntoView({ block: 'center', behavior: compactMotion() ? 'instant' : 'smooth' });
            if (!compactMotion()) target.animate?.([{ opacity: .35 }, { opacity: 1 }], { duration: 470 });
          });
        });
        hit.classList.add('chat-search-hit');
        results.append(hit);
      }
      if (!results.childElementCount) teamNote(results, t('chat.no_results'));
      if (ctx.hasOlder) results.append(teamButton(t('chat.load_older'), async (event) => {
        event.currentTarget.disabled = true;
        await loadOlderEvents();
        if (field.isConnected) update();
      }));
    };
    field.addEventListener('input', update);
    popoverEl.append(field, results);
  }

  function renderInbox() {
    const count = ctx.pendingApprovals.length;
    const queued = queuedMessages().length;
    inbox.hidden = !count && !queued;
    if (inbox.hidden) {
      if (ctx.popoverMode === 'inbox') closePopover();
      inbox.replaceChildren();
      return;
    }
    const first = ctx.pendingApprovals[0];
    const firstQuestion = first?.questions?.length > 0;
    const pendingLabel = firstQuestion ? t('chat.question.pending') : t('chat.approval_pending');
    const detail = firstQuestion ? '' : first?.title || first?.toolName;
    for (const [kind, amount, label, glyph] of [
      ['approval', count, [pendingLabel, detail || (count > 1 ? count : '')].filter(Boolean).join(' · '),
        firstQuestion ? 'message-circle-question' : 'shield-check'],
      ['queue', queued, queued + ' · ' + t('chat.queue'), 'list-ordered'],
    ]) {
      let pill = inbox.querySelector('[data-inbox="' + kind + '"]');
      if (!amount) { pill?.remove(); continue; }
      if (!pill) {
        pill = document.createElement('button');
        pill.type = 'button';
        pill.dataset.inbox = kind;
        pill.className = 'chat-inbox-pill';
        pill.addEventListener('click', () => openPopover('inbox', pill));
        if (kind === 'approval') inbox.prepend(pill);
        else inbox.append(pill);
      }
      if (pill.textContent !== label) {
        const copy = document.createElement('span');
        copy.textContent = label;
        pill.replaceChildren(createIconSvg(glyph, 17), copy, createIconSvg('chevron-up', 16));
      }
    }
    if (ctx.popoverMode === 'inbox') renderInboxPanel();
  }

  function renderInboxPanel() {
    const scope = popoverAnchor?.dataset.inbox;
    const messages = scope === 'approval' ? [] : queuedMessages();
    const approvals = scope === 'queue' ? [] : ctx.pendingApprovals;
    if (!messages.length && !approvals.length) return closePopover();
    const signature = JSON.stringify([
      approvals.map((item) => [item.runId, item.approvalId, item.status, item.revision, item.handoffOnly,
        ctx.approvalDrafts.get(approvalKey(item.runId, item.approvalId))?.submitting]),
      messages.map((item) => [item.requestId, ctx.queueBusy.has(item.requestId)]),
    ]);
    // Keep form nodes mounted through streaming updates and keyboard resize.
    if (signature === inboxSignature) return;
    inboxSignature = signature;
    const scroll = popoverEl.scrollTop;
    const focus = document.activeElement;
    popoverEl.dataset.mode = 'inbox';
    popoverEl.replaceChildren();
    pickerHeader(t(!approvals.length ? 'chat.queue' : approvals[0].questions?.length ? 'chat.question.pending' : 'chat.approval_title'));
    for (const apr of approvals) popoverEl.appendChild(buildApprovalCard(apr));
    for (const message of messages) {
      const item = document.createElement('div');
      item.className = 'chat-queue-item';
      const body = document.createElement('p');
      const content = String(message.text || '');
      body.textContent = message.asyncQuestionReplies?.length || /<send_user_message_question_reply\b/i.test(content)
        ? t('chat.question.answered')
        : content || (message.attachments || []).map((file) => file.originalName || file.name).join(', ');
      item.append(body);
      for (const action of ['steer', 'delete']) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'text-action-btn';
        button.textContent = t(action === 'steer' ? 'chat.steer' : 'chat.remove');
        button.disabled = !message.requestId || ctx.queueBusy.has(message.requestId);
        button.addEventListener('click', () => changeQueue(message.requestId, action));
        item.append(button);
      }
      popoverEl.append(item);
    }
    popoverEl.scrollTop = scroll;
    if (focus?.dataset?.draftFocusKey) {
      const replacement = [...popoverEl.querySelectorAll('[data-draft-focus-key]')]
        .find((el) => el.dataset.draftFocusKey === focus.dataset.draftFocusKey);
      replacement?.focus({ preventScroll: true });
      if (replacement && typeof focus.selectionStart === 'number') replacement.setSelectionRange(focus.selectionStart, focus.selectionEnd);
    }
  }

  async function changeQueue(requestId, action) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.() || !ctx.sessionId || ctx.queueBusy.has(requestId)) return;
    const gen = ctx.openGeneration;
    const revision = ctx.runtimeRevision;
    ctx.queueBusy.add(requestId);
    renderInboxPanel();
    try {
      const res = await transport.fetch('/api/sessions/' + encodeURIComponent(ctx.sessionId) + '/queue', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, requestId }),
      });
      const data = await res.json();
      if (gen !== ctx.openGeneration) return;
      if (!res.ok) throw new Error(data?.error || 'HTTP ' + res.status);
      syncSessionMeta(data?.session, revision);
      onCatalogDirty?.();
      void fetchDelta();
    } catch (err) {
      if (gen === ctx.openGeneration) onToast?.(err?.message || t('chat.send_failed'));
    } finally {
      if (gen === ctx.openGeneration) {
        ctx.queueBusy.delete(requestId);
        renderInbox();
      }
    }
  }

  function memberName(member) {
    if (member.canonicalId === ctx.teamRootId) return t('chat.main');
    return member.displayName || member.name || member.role || member.canonicalId;
  }

  function memberState(state) {
    const key = state === 'completed' ? 'done' : state === 'running' ? 'working' : state;
    return ['working','waiting','blocked','done','idle','failed','paused','reviewing','provisioning'].includes(key)
      ? t('chat.member_' + key) : '';
  }

  function memberStatus(member) {
    return [...new Set([member.role, member.executionHarnessId, member.model,
      member.activity?.text || memberState(member.activity?.state) || memberState(member.status)].filter(Boolean))].join(' · ');
  }

  function updateTeamBar() {
    if (team.hidden) return;
    const expand = mountEl.dataset.team === 'main';
    teamBar.setAttribute('aria-expanded', String(expand));
    const text = document.createElement('span');
    text.textContent = expand ? t('chat.graph') + ' · ' + t('chat.member_count', { n: ctx.team.length }) : t('chat.main');
    if (!expand) {
      const status = document.createElement('small');
      status.textContent = ctx.retryText || ctx.currentAction || ctx.liveProgressText ||
        timelineInner.querySelector('.turn-group:last-child .turn-assistant-prose')?.textContent ||
        ctx.sessionMeta?.title || '';
      if (status.textContent) text.appendChild(status);
    }
    teamBar.replaceChildren(text, createIconSvg(expand ? 'chevron-down' : 'chevron-up', 17));
    if (expand) teamBar.prepend(createIconSvg('network', 17));
  }

  function showMainConversation(expand) {
    if (team.hidden) return;
    mountEl.dataset.team = expand ? 'main' : 'graph';
    team.inert = expand;
    updateTeamBar();
    if (ctx.followTail) scrollToBottom();
    checkVisibleReply();
  }

  function endTeamPane() {
    if (ctx.teamPane) clearTimeout(ctx.teamPane.timer);
    ctx.teamPane = null;
  }

  function teamButton(label, onClick, icon = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'text-action-btn';
    if (icon) {
      button.append(createIconSvg(icon, 18));
      button.setAttribute('aria-label', label);
      button.title = label;
    } else button.textContent = label;
    if (onClick) button.addEventListener('click', onClick);
    return button;
  }

  function openTeamPane(kind, member = null, anchor = null) {
    if (member && member.canonicalId === ctx.teamRootId) {
      closePopover(true);
      showMainConversation(true);
      return;
    }
    endTeamPane();
    ctx.teamPane = { kind, member, session: ctx.sessionId, gen: ctx.openGeneration, entries: [], channel: '' };
    if (anchor) openPopover('team', anchor);
    else renderPopover();
  }

  function teamNote(container, text, style = '') {
    const note = document.createElement('p');
    note.className = style || 'popover-supporting';
    note.textContent = text;
    container.append(note);
    return note;
  }

  function currentTeamPane(pane) {
    return ctx.teamPane === pane && ctx.popoverMode === 'team' &&
      ctx.sessionId === pane.session && ctx.openGeneration === pane.gen;
  }

  async function teamRequest(pane, path, options = {}) {
    const transport = getTransport?.();
    if (!currentTeamPane(pane) || !transport?.isRealtimeConnected?.()) throw new Error(t('chat.connect_first'));
    const policy = pane.kind === 'collab_settings';
    const endpoint = policy ? '/collaboration-policy' + path : '/organization/' + path;
    const res = await transport.fetch('/api/sessions/' + encodeURIComponent(pane.session) + endpoint, {
      method: 'GET', lane: 'bg', ...options,
    });
    const data = await res.json().catch(() => null);
    if (!currentTeamPane(pane)) return null;
    if (policy) {
      if (res.status === 409) throw new Error(t('chat.collab_conflict'));
      if (res.status === 401 || res.status === 403) throw new Error(t('chat.collab_forbidden'));
      if (res.status === 404 || res.status === 501) throw new Error(t('chat.collab_unsupported'));
      if (!res.ok || data?.sessionId !== pane.session || !Number.isSafeInteger(data?.revision) ||
          typeof data.baseCanDelegate !== 'boolean' || typeof data.effective?.canDelegate !== 'boolean') {
        throw new Error(data?.error || t('chat.collab_load_error'));
      }
      return data;
    }
    if (!res.ok || !data || (data.rootSessionId && data.rootSessionId !== pane.session)) {
      if ([401, 403, 404, 409].includes(res.status)) {
        pane.entries = [];
        pane.surface.replaceChildren();
        if (res.status === 401 || res.status === 403) ctx.teamDrafts.clear();
        ctx.teamUpdatedAt = 0;
        void refreshTeam();
      }
      throw new Error(data?.error || t('chat.load_failed'));
    }
    return data;
  }

  function renderTeamPicker() {
    const pane = ctx.teamPane;
    if (!pane) {
      pickerHeader(t(ctx.team.length > 1 ? 'chat.members' : 'chat.team'));
      pickerRow(t('chat.collab_settings'), '', () => openTeamPane('collab_settings'));
      if (ctx.team.length < 2) return;
      pickerRow(t('chat.tasks'), '', () => openTeamPane('tasks'));
      pickerRow(t('chat.board'), '', () => openTeamPane('board'));
      for (const member of ctx.team) {
        const row = pickerRow(memberName(member), memberStatus(member), () => openTeamPane('member', member));
        row.classList.add('chat-team-member');
      }
      return;
    }
    pickerHeader(pane.member ? memberName(pane.member) : t('chat.' + pane.kind), true);
    const toolbar = popoverEl.querySelector('.popover-head');
    pane.refresh = teamButton(t('nav.refresh'), () => loadTeamPane(pane), 'refresh');
    toolbar.insertBefore(pane.refresh, toolbar.lastElementChild);
    pane.surface = document.createElement('div');
    pane.surface.className = 'chat-team-surface';
    pane.status = document.createElement('div');
    pane.status.className = 'popover-supporting';
    pane.status.setAttribute('role', 'status');
    popoverEl.append(pane.status, pane.surface);
    pane.status.textContent = t('settings.permission_loading');
    void loadTeamPane(pane);
  }

  async function loadTeamPane(pane, direction = '') {
    if (!currentTeamPane(pane) || pane.busy) return;
    clearTimeout(pane.timer);
    pane.busy = pane.refresh.disabled = true;
    let poll = false;
    try {
      if (pane.kind === 'member') {
        poll = await readMember(pane, direction);
      } else if (pane.kind === 'collab_settings') {
        const policy = await teamRequest(pane, '');
        if (policy) renderCollaborationPolicy(pane, policy);
      } else if (pane.kind === 'board') {
        const query = new URLSearchParams({ limit: '200' });
        if (pane.channel) query.set('channel', pane.channel);
        const data = await teamRequest(pane, 'board?' + query);
        if (data) renderTeamBoard(pane, data);
      } else {
        await refreshTeam(true);
        if (!currentTeamPane(pane)) return;
        pane.surface.replaceChildren();
        for (const member of ctx.team) {
          const task = member.currentTask?.objective || member.currentActivity || member.resultPacketSummary || member.resultSummary;
          if (!task) continue;
          const item = teamButton(memberName(member), () => openTeamPane('member', member));
          item.className = 'chat-member-task';
          teamNote(item, [memberState(member.currentTask?.state), task].filter(Boolean).join(' · '));
          pane.surface.append(item);
        }
        if (!pane.surface.childElementCount) teamNote(pane.surface, t('chat.no_tasks'));
      }
      if (currentTeamPane(pane)) pane.status.textContent = '';
    } catch (error) {
      if (currentTeamPane(pane)) pane.status.textContent = error?.message || t('chat.load_failed');
    } finally {
      pane.busy = pane.refresh.disabled = false;
      if (poll && currentTeamPane(pane)) {
        pane.timer = setTimeout(() => {
          if (document.visibilityState !== 'hidden' && mountEl.getClientRects().length) void loadTeamPane(pane, 'after');
        }, 3600);
      }
    }
  }

  async function readMember(pane, direction) {
    const ref = pane.member.conversation;
    const content = pane.surface;
    if (!ref?.ref) {
      content.replaceChildren();
      teamNote(content, memberStatus(pane.member));
      return false;
    }
    const query = new URLSearchParams({ limit: '50' });
    if (direction === 'before') query.set('beforeSeq', pane.before);
    if (direction === 'after' && pane.after) query.set('afterSeq', pane.after);
    const page = await teamRequest(pane, 'members/' + encodeURIComponent(ref.ref) + '/conversation?' + query);
    if (!page) return false;
    if (page.reset || !Number.isSafeInteger(page.generation) || page.generation !== ref.generation ||
        !['full','captured_only','activity_only','unavailable'].includes(page.scope) ||
        (pane.revision != null && page.revision != null && page.revision < pane.revision)) {
      pane.entries = [];
      content.replaceChildren();
      throw new Error(t('chat.load_failed'));
    }
    const oldHeight = content.scrollHeight;
    const oldTop = content.scrollTop;
    const atTail = oldHeight - oldTop - content.clientHeight < 36;
    const reset = !direction || pane.scope !== page.scope;
    const entries = new Map((reset ? [] : pane.entries).map((item) => [eventSeq(item), item]));
    if (page.scope === 'full' || page.scope === 'captured_only') {
      for (const item of page.entries || []) {
        if (eventSeq(item)) entries.set(eventSeq(item), item);
      }
    } else entries.clear();
    pane.scope = page.scope;
    pane.revision = page.revision;
    if (reset || direction === 'before') pane.before = page.hasMoreBefore && page.nextBeforeSeq;
    if (reset || direction !== 'before') pane.after = page.nextAfterSeq;
    const next = [...entries.values()].sort((a, b) => eventSeq(a) - eventSeq(b));
    const status = memberState(page.activity?.state) || memberStatus(pane.member);
    const signature = JSON.stringify([status, pane.scope, pane.before, page.gap, page.coverage, next]);
    if (signature !== pane.signature) {
      pane.signature = signature;
      pane.entries = next;
      content.replaceChildren();
      teamNote(content, status);
      if (pane.before) content.append(teamButton(t('chat.load_older'), () => loadTeamPane(pane, 'before')));
      if (page.scope === 'activity_only' || page.scope === 'unavailable') teamNote(content, t('chat.activity_only'));
      else if (page.scope === 'captured_only' || page.gap || page.coverage === 'unknown') teamNote(content, t('chat.captured'));
      for (const turn of projectTurnGroups(next, false)) {
        if (turn.userText) teamNote(content, /<send_user_message_question_reply\b/i.test(turn.userText)
          ? t('chat.question.answered') : turn.userText, 'team-prompt');
        for (const event of turn.outsideEntries) {
          if (isProcessOnlyEvent(event)) continue;
          const text = extractEventText(event).trim();
          if (text) teamNote(content, terminalNotice(event, text)?.label || text, 'team-answer');
        }
      }
      if (direction === 'before') content.scrollTop = oldTop + content.scrollHeight - oldHeight;
      else content.scrollTop = atTail || reset ? content.scrollHeight : oldTop;
    }
    return page.scope !== 'unavailable' && (page.hasMoreAfter || ctx.runStatus === 'running' || ctx.runStatus === 'waiting');
  }

  function renderCollaborationPolicy(pane, policy) {
    const form = document.createElement('form');
    form.className = 'team-policy';
    teamNote(form, t('chat.collab_scope'));
    const dirty = new Set();
    let enabled = policy.effective.canDelegate;
    const fields = new Map();
    const update = () => {
      for (const input of fields.values()) input.disabled = !enabled;
      save.disabled = !dirty.size || [...fields.values()].some((field) => !field.validity.valid);
    };
    const row = (label, control) => {
      const wrapper = document.createElement('label');
      wrapper.append(document.createTextNode(label), control);
      form.append(wrapper);
    };
    const delegate = createAgentoSwitch(enabled, (next) => {
      enabled = next;
      dirty.add('canDelegate');
      update();
    }, t('chat.collab_delegate'));
    delegate.disabled = !policy.baseCanDelegate;
    row(t('chat.collab_delegate'), delegate);
    if (!policy.baseCanDelegate) teamNote(form, t('chat.collab_delegate_locked'));
    for (const [key, label, min, max] of [['maxConcurrent', 'concurrent', 1, 64], ['maxChildren', 'children', 1, 200], ['maxDepth', 'depth', 0, 8]]) {
      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.required = true;
      input.min = String(min);
      input.max = String(max);
      input.value = String(policy.effective[key]);
      input.addEventListener('input', () => { dirty.add(key); update(); });
      row(t('chat.collab_' + label) + ' · ' + min + '–' + max, input);
      fields.set(key, input);
    }
    async function persist(reset) {
      if (!currentTeamPane(pane) || pane.busy || !form.isConnected) return;
      const override = { ...policy.override };
      for (const key of dirty) {
        if (key !== 'canDelegate') {
          if (enabled) override[key] = fields.get(key).valueAsNumber;
        } else if (enabled) delete override.canDelegate;
        else override.canDelegate = false;
      }
      pane.busy = pane.refresh.disabled = form.inert = true;
      try {
        const result = await teamRequest(pane, reset ? '?expectedRevision=' + policy.revision : '', reset
          ? { method: 'DELETE' }
          : { method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ expectedRevision: policy.revision, override }) });
        if (!result) return;
        if (reset) {
          pane.status.textContent = '';
          renderCollaborationPolicy(pane, result);
        } else closePopover();
      } catch (error) {
        if (currentTeamPane(pane)) pane.status.textContent = error.message;
      } finally {
        pane.busy = pane.refresh.disabled = form.inert = false;
      }
    }
    const save = teamButton(t('chat.collab_save'));
    save.type = 'submit';
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!save.disabled) void persist(false);
    });
    const actions = document.createElement('div');
    actions.append(teamButton(t('chat.collab_reset'), () => persist(true)), save);
    form.append(actions);
    update();
    pane.surface.replaceChildren(form);
  }

  function renderTeamBoard(pane, data) {
    const board = data.board || data.nativeBoard;
    const content = pane.surface;
    content.replaceChildren();
    if (!board) {
      teamNote(content, t('chat.no_board'));
      return;
    }
    const writable = data.mode === 'ragent_swarm' && data.readOnly === false && !board.readOnly && !board.isDone;
    const channels = (board.channels || data.channels || []).filter((channel) => channel?.name);
    const selected = pane.channel || channels.find((channel) => channel.name === 'main')?.name || channels[0]?.name || 'main';
    if (channels.length > 0) {
      const tabs = document.createElement('div');
      tabs.className = 'team-channels';
      for (const { name } of channels) {
        const tab = teamButton('#' + name, () => {
          if (pane.busy || pane.channel === name) return;
          pane.channel = name;
          content.replaceChildren();
          void loadTeamPane(pane);
        });
        tab.setAttribute('aria-pressed', String(name === selected));
        tabs.append(tab);
      }
      content.append(tabs);
    }
    const feed = document.createElement('div');
    feed.className = 'team-feed';
    for (const message of board.messages || []) {
      if ((message.channel || 'main') !== selected) continue;
      const sender = message.senderName || message.sender || message.senderNodeId || message.senderKind;
      const item = document.createElement('article');
      teamNote(item, [sender, message.replyToSeq && '↩ #' + message.replyToSeq].filter(Boolean).join(' · '));
      teamNote(item, message.bodyMarkdown || message.text || '', 'team-answer');
      if (writable && Number.isSafeInteger(message.seq)) {
        item.append(teamButton(t('chat.reply'), () => {
          draft.replyToSeq = message.seq;
          renderReply();
          input.focus();
        }));
      }
      feed.append(item);
    }
    content.append(feed);
    if (!writable) {
      teamNote(content, t('chat.readonly'));
      feed.scrollTop = feed.scrollHeight;
      return;
    }
    const draftKey = JSON.stringify([data.organizationId, selected]);
    const draft = ctx.teamDrafts.get(draftKey) || { text: '', replyToSeq: null, busy: false };
    ctx.teamDrafts.set(draftKey, draft);
    const reply = document.createElement('div');
    const renderReply = () => {
      reply.replaceChildren();
      if (draft.replyToSeq) {
        reply.append(t('chat.reply') + ' #' + draft.replyToSeq, teamButton(t('chat.cancel'), () => {
          draft.replyToSeq = null;
          renderReply();
        }, 'close'));
      }
    };
    renderReply();
    const form = document.createElement('form');
    form.className = 'team-compose';
    const input = document.createElement('textarea');
    input.rows = 2;
    input.value = draft.text;
    input.placeholder = '#' + selected;
    input.setAttribute('aria-label', t('chat.board') + ' #' + selected);
    input.disabled = draft.busy;
    const submit = teamButton(t('chat.send_message'), null, 'arrow-up');
    submit.type = 'submit';
    submit.disabled = draft.busy || !draft.text.trim();
    input.addEventListener('input', () => {
      draft.text = input.value;
      submit.disabled = draft.busy || !draft.text.trim();
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!currentTeamPane(pane) || !form.isConnected || pane.busy || draft.busy || !draft.text.trim()) return;
      const payload = { channel: selected, bodyMarkdown: draft.text.trim(), replyToSeq: draft.replyToSeq };
      const fingerprint = JSON.stringify(payload);
      if (draft.fingerprint !== fingerprint) {
        draft.key = 'board_' + bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
        draft.fingerprint = fingerprint;
      }
      draft.busy = pane.busy = pane.refresh.disabled = input.disabled = submit.disabled = true;
      reply.inert = feed.inert = true;
      try {
        const result = await teamRequest(pane, 'board/messages', {
          method: 'POST', lane: 'fg',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': draft.key },
          body: JSON.stringify({ ...payload, idempotencyKey: draft.key }),
        });
        if (result) {
          ctx.teamDrafts.delete(draftKey);
          content.replaceChildren();
          pane.busy = false;
          await loadTeamPane(pane);
        }
      } catch (error) {
        if (currentTeamPane(pane)) pane.status.textContent = error?.message || t('chat.send_failed');
      } finally {
        draft.busy = pane.busy = pane.refresh.disabled = input.disabled = submit.disabled = false;
        reply.inert = feed.inert = false;
      }
    });
    form.append(input, submit);
    content.append(reply, form);
    feed.scrollTop = feed.scrollHeight;
  }

  function enableTeamGestures(board, graph, scale) {
    const points = new Map();
    let start;
    let moved = false;
    const reset = teamButton(t('chat.reset_graph'), () => {
      scale = 1;
      paint();
      board.scrollTo({ left: (board.scrollWidth - board.clientWidth) / 2, top: 0, behavior: compactMotion() ? 'auto' : 'smooth' });
    }, 'refresh');
    reset.className = 'chat-team-reset';
    const paint = () => {
      board.dataset.scale = String(scale);
      graph.style.transform = 'scale(' + scale + ')';
      reset.hidden = scale === 1;
    };
    const center = () => {
      const [first, second] = points.values();
      if (!second) return { x: first.x, y: first.y, distance: 0 };
      return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
        distance: Math.hypot(first.x - second.x, first.y - second.y) };
    };
    board.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (!points.size) moved = false;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (points.size > 1) moved = true;
      start = center();
    });
    board.addEventListener('pointermove', (event) => {
      if (!points.has(event.pointerId)) return;
      points.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const next = center();
      if (!moved && Math.hypot(next.x - start.x, next.y - start.y) < 6) return;
      moved = true;
      board.setPointerCapture(event.pointerId);
      const bounds = board.getBoundingClientRect();
      const ratio = start.distance && next.distance ? next.distance / start.distance : 1;
      const old = scale;
      scale = Math.min(2.6, Math.max(1, scale * ratio));
      const x = (board.scrollLeft + start.x - bounds.left) * scale / old;
      const y = (board.scrollTop + start.y - bounds.top) * scale / old;
      paint();
      board.scrollLeft = x - next.x + bounds.left;
      board.scrollTop = y - next.y + bounds.top;
      start = next;
    });
    const release = (event) => {
      if (points.delete(event.pointerId) && points.size) start = center();
    };
    board.addEventListener('pointerup', release);
    board.addEventListener('pointercancel', release);
    board.addEventListener('lostpointercapture', (event) => {
      if (event.target === board) release(event);
    });
    board.addEventListener('click', (event) => {
      if (moved && event.detail) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    paint();
    return reset;
  }

  function renderTeam(rootId) {
    if (ctx.team.length < 2) {
      if (ctx.popoverMode === 'team' && ctx.teamPane?.kind !== 'collab_settings') {
        if (ctx.teamPane || !ctx.team.length) closePopover(true);
        else renderPopover();
      }
      team.hidden = true;
      team.replaceChildren();
      delete mountEl.dataset.team;
      return;
    }
    const firstRender = team.hidden;
    team.hidden = false;
    if (firstRender) mountEl.dataset.team = 'graph';
    const bar = document.createElement('div');
    bar.className = 'chat-team-toolbar';
    const members = document.createElement('button');
    members.type = 'button';
    const roster = document.createElement('div');
    roster.className = 'tmRoster';
    const showRoster = (visible) => {
      team.classList.toggle('tmListing', visible);
      members.setAttribute('aria-expanded', String(visible));
      members.replaceChildren(createIconSvg(visible ? 'chevron-left' : 'users', 17),
        document.createTextNode(visible ? t('chat.graph') : t('chat.member_count', { n: ctx.team.length })));
      if (!visible) members.append(createIconSvg('chevron-right', 13));
    };
    showRoster(!firstRender && team.classList.contains('tmListing'));
    members.addEventListener('click', () => showRoster(!team.classList.contains('tmListing')));
    const tasks = teamButton(t('chat.tasks'), () => openTeamPane('tasks', null, tasks), 'list-checks');
    bar.append(members, tasks);
    const board = document.createElement('div');
    board.className = 'chat-team-board';
    const graph = document.createElement('div');
    graph.className = 'chat-team-graph';
    const byId = new Map(ctx.team.map((member) => [member.canonicalId, member]));
    const levels = new Map([[rootId, 0]]);
    const nodes = new Map();
    for (const member of ctx.team) {
      const parents = new Set();
      let node = member;
      while (node && node.canonicalId !== rootId && !parents.has(node.canonicalId)) {
        parents.add(node.canonicalId);
        node = byId.get(node.parentCanonicalId);
      }
      levels.set(member.canonicalId, parents.size);
    }
    const rows = Math.max(...levels.values()) + 1;
    let columns = 1;
    for (let level = 0; level < rows; level++) {
      const row = ctx.team.filter((m) => levels.get(m.canonicalId) === level);
      columns = Math.max(columns, row.length);
      row.forEach((member, i) => nodes.set(member.canonicalId, {
        x: 100 * (i + 1) / (row.length + 1), y: 100 * (level + .5) / rows,
      }));
    }
    // Use the asymmetric layout only for its matching hierarchy. Other team
    // sizes and relationships keep the live projection's level layout.
    const branch = ctx.team.filter((m) => m.parentCanonicalId === rootId);
    const leaves = ctx.team.filter((m) => m.parentCanonicalId === branch[0]?.canonicalId);
    if (ctx.team.length === 5 && branch.length === 1 && leaves.length === 3) {
      const points = [[137,68,48], [128,183.3,37.33], [169.1,287.2,32], [68.6,282.8,32], [315.4,184.5,32]];
      const review = (m) => m.role === 'reviewer' || m.iconKey === 'file-magnifying-glass';
      leaves.sort((a, b) => Number(review(a)) - Number(review(b)));
      [rootId, branch[0].canonicalId, ...leaves.map(m => m.canonicalId)].forEach((id, i) => {
        const [x, y, radius] = points[i];
        nodes.set(id, { x: x / 384 * 100, y: y / 336 * 100, diameter: radius / 192 * 100 });
      });
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    graph.append(svg);
    graph.style.minWidth = (columns + 1) * 78 + 'px';
    graph.style.minHeight = rows * 92 + 'px';
    for (const member of ctx.team) {
      const root = member.canonicalId === rootId;
      const position = nodes.get(member.canonicalId);
      const parent = nodes.get(member.parentCanonicalId) || nodes.get(rootId);
      if (!root && parent) {
        const line = document.createElementNS(svg.namespaceURI, 'line');
        line.setAttribute('x1', parent.x + '%');
        line.setAttribute('y1', parent.y + '%');
        line.setAttribute('x2', position.x + '%');
        line.setAttribute('y2', position.y + '%');
        if (!member.relationKnown || member.role === 'reviewer') line.setAttribute('stroke-dasharray', '4 5');
        svg.append(line);
      }
      const dot = document.createElement('button');
      dot.className = 'chat-team-node';
      dot.type = 'button';
      dot.style.left = position.x + '%';
      dot.style.top = position.y + '%';
      if (position.diameter) {
        dot.style.width = position.diameter + '%';
        dot.style.height = 'auto';
        dot.style.aspectRatio = '1';
      }
      dot.dataset.root = String(root);
      dot.dataset.level = String(levels.get(member.canonicalId));
      dot.title = memberName(member);
      dot.setAttribute('aria-label', dot.title);
      dot.dataset.attention = String(Boolean(member.activity?.actionRequired || member.blocker));
      const glyph = ['file-code', 'file-magnifying-glass', 'brain', 'server', 'smartphone', 'monitor'].includes(member.iconKey)
        ? member.iconKey : member.currentTask ? 'clipboard-check' : 'terminal';
      dot.append(createIconSvg(root ? 'compass' : glyph, root ? 32 : 28));
      dot.addEventListener('click', () => openTeamPane('member', member, dot));
      graph.append(dot);
      const entry = document.createElement('button');
      entry.type = 'button';
      const caption = document.createElement('span');
      caption.textContent = dot.title;
      const status = document.createElement('small');
      status.textContent = memberStatus(member);
      caption.append(status);
      entry.append(createIconSvg(root ? 'compass' : glyph, 21), caption, createIconSvg('chevron-right', 14));
      entry.addEventListener('click', () => openTeamPane('member', member, entry));
      roster.append(entry);
    }
    board.append(graph);
    const previous = team.querySelector('.chat-team-board');
    const x = previous?.scrollLeft, y = previous?.scrollTop;
    const reset = enableTeamGestures(board, graph, Number(previous?.dataset.scale) || 1);
    team.replaceChildren(bar, board, reset, roster);
    board.scrollLeft = x ?? Math.max(0, (board.scrollWidth - board.clientWidth) / 2);
    board.scrollTop = y || 0;
    showMainConversation(mountEl.dataset.team === 'main');
    if (ctx.popoverMode === 'team' && !ctx.teamPane) renderPopover();
  }

  async function refreshTeam(force = false) {
    const id = ctx.sessionId;
    const gen = ctx.openGeneration;
    const transport = getTransport?.();
    if (!id || !transport?.isRealtimeConnected?.() || (!force && Date.now() - ctx.teamUpdatedAt < 12000)) return;
    const revision = ++ctx.teamRevision;
    const current = () => gen === ctx.openGeneration && revision === ctx.teamRevision && id === ctx.sessionId;
    const base = '/api/sessions/' + encodeURIComponent(id) + '/organization/';
    ctx.teamUpdatedAt = Date.now();
    try {
      const res = await transport.fetch(base + 'members', { method: 'GET', lane: 'bg' });
      if (!current()) return;
      if (!res.ok) {
        if ([401, 403, 404].includes(res.status)) {
          ctx.team = [];
          ctx.teamDrafts.clear();
          renderTeam('');
        }
        return;
      }
      const data = await res.json();
      if (!current() || id !== data?.rootSessionId || !data.rootCanonicalId || !Array.isArray(data.members)) return;
      // The members endpoint contains harness delegates only. The primary
      // conversation is identified separately. Formal nodes live in projection.
      const root = data.rootCanonicalId;
      const members = new Map([[root, { canonicalId: root }]]);
      for (const member of data.members) {
        if (!member?.canonicalId || (member.canonicalId !== root && members.has(member.canonicalId))) return;
        members.set(member.canonicalId, member);
      }
      if (root.startsWith('formal:')) {
        const response = await transport.fetch(base + 'projection?version=2', { method: 'GET', lane: 'bg' });
        if (!current()) return;
        if (response.status === 403 || response.status === 401) {
          ctx.team = [];
          ctx.teamDrafts.clear();
          renderTeam('');
          return;
        }
        if (response.ok) {
          const { projection } = await response.json();
          if (!current() || projection?.rootSessionId !== id || projection.rootCanonicalId !== root) return;
          ctx.organizationId = projection.organizationId || '';
          for (const node of projection.nodes || []) {
            const member = node.member;
            if (!member?.canonicalId) continue;
            members.set(member.canonicalId, {
              ...member, role: node.role, displayName: node.displayName, iconKey: node.iconKey,
              currentTask: node.currentTask, currentActivity: node.currentActivity, activity: node.activity,
              status: node.status, blocker: node.blocker, resultPacketSummary: node.resultPacketSummary,
              resultSummary: node.resultSummary,
            });
          }
        }
      }
      const next = [...members.values()];
      if (JSON.stringify(ctx.team) === JSON.stringify(next)) return;
      const activeMember = ctx.teamPane?.member;
      if (activeMember && members.get(activeMember.canonicalId)?.conversation?.ref !== activeMember.conversation?.ref) {
        closePopover(true);
      }
      ctx.team = next;
      ctx.teamRootId = root;
      renderTeam(root);
    } catch (error) {
      if (force && current()) throw error;
    }
  }

  // Like the Android timeline, ask for the latest run and lazily resolve older
  // durations as they enter the viewport. Only one background read at a time.
  const runInfo = new Map();
  const runRows = new Map();
  const pendingRuns = new Set();
  let latestTurnRun = '';
  let latestUserSeq = 0;
  let latestEventMode = '';
  let runRead = null;
  const runObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !timelineInner.contains(entry.target)) continue;
      runObserver.unobserve(entry.target);
      requestRunDetails(entry.target.dataset.runId);
    }
  }, { root: timelineScroll, rootMargin: '120px 0px' });

  function clearRunDetails() {
    runObserver.disconnect();
    pendingRuns.clear();
    runRows.clear();
    runInfo.clear();
    latestTurnRun = '';
    latestUserSeq = 0;
    latestEventMode = '';
    runRead?.abort();
    runRead = null;
  }

  function syncInteractionMode() {
    if (!ctx.sessionId || ctx.optimisticTurns.length) return;
    if (ctx.modeOverride?.untilRun && latestTurnRun && ctx.modeOverride.untilRun !== latestTurnRun) {
      ctx.modeOverride = null;
    }
    const selectedAfterTurn = latestUserSeq > 0 && ctx.sessionMeta?.interactionModeAfterSeq >= latestUserSeq;
    const mode = ctx.modeOverride?.value || (selectedAfterTurn && ctx.sessionMeta?.interactionMode)
      || runInfo.get(latestTurnRun)?.mode || latestEventMode || ctx.sessionMeta?.interactionMode;
    if (mode !== 'agent' && mode !== 'plan') return;
    if (ctx.planMode === (mode === 'plan')) return;
    ctx.planMode = mode === 'plan';
    renderComposerControls();
  }

  function turnRunId(turn) {
    if (turn.userEvent?.runId) return turn.userEvent.runId;
    const related = turn.entries.filter(entry => entry.runId && !isNoticeEvent(entry)
      && (!turn.userRequestId || !entry.requestId || entry.requestId === turn.userRequestId));
    const ids = new Set(related.map(entry => entry.runId));
    return ids.size === 1 ? related[0].runId : '';
  }

  let statusTimerInterval = null;

  function stopStatusTimers() {
    if (statusTimerInterval) {
      clearInterval(statusTimerInterval);
      statusTimerInterval = null;
    }
  }

  function syncStatusTimers() {
    stopStatusTimers();
    if (!ctx.paneVisible || !['running', 'waiting'].includes(ctx.runStatus) || !(ctx.runStartedAt > 0)) return;
    const findTimers = () => Array.from(timelineInner.querySelectorAll('.turn-status-timer[data-live="1"]'));
    const updateAll = () => {
      const timers = findTimers();
      if (!timers.length) {
        stopStatusTimers();
        return;
      }
      const now = Date.now();
      for (const timerEl of timers) {
        const startedAt = Number(timerEl.dataset.startedAt) || 0;
        if (startedAt > 0 && now >= startedAt) {
          timerEl.textContent = formatDurationClock(Math.floor((now - startedAt) / 1000));
          timerEl.hidden = false;
        } else {
          timerEl.hidden = true;
        }
      }
    };
    updateAll();
    if (findTimers().length) {
      statusTimerInterval = setInterval(updateAll, 1000);
    }
  }

  function settledStatusFromTurn(turn, runId) {
    const infoStatus = String(runInfo.get(runId)?.status || '').toLowerCase();
    if (/^(failed|error)$/i.test(infoStatus)) return 'failed';
    if (/^(interrupted|cancelled|canceled|stopped)$/i.test(infoStatus)) return 'stopped';
    if (/^(completed|finished|succeeded|success)$/i.test(infoStatus)) return 'completed';
    const allEntries = Array.isArray(turn?.entries) ? turn.entries : [];
    for (let i = allEntries.length - 1; i >= 0; i -= 1) {
      const ev = allEntries[i];
      const text = extractEventText(ev);
      const notice = terminalNotice(ev, text);
      if (notice?.status === 'failed' || ev?.type === 'error' || String(ev?.status || '').toLowerCase() === 'failed') return 'failed';
      if (notice?.status === 'cancelled') return 'stopped';
    }
    if (runId && runId === latestTurnRun && ctx.terminalNotice === 'failed') return 'failed';
    if (runId && runId === latestTurnRun && ctx.terminalNotice === 'cancelled') return 'stopped';
    return 'completed';
  }

  function focusPendingConfirmationTarget() {
    const approvalBtn = inbox.querySelector('[data-inbox="approval"]');
    if (approvalBtn && !inbox.hidden) {
      approvalBtn.click();
      return;
    }
    const questionCard = timelineInner.querySelector('.async-question-card');
    if (questionCard && typeof questionCard.scrollIntoView === 'function') {
      questionCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    onOpenRunDetails?.();
  }

  function buildTurnStatusHeader({
    active = false,
    waiting = false,
    settledStatus = 'completed',
    elapsedMs = null,
    startedAt = 0,
    runId = '',
  }) {
    const header = document.createElement('button');
    header.type = 'button';
    header.className = `turn-status-header${active ? ' is-active' : ' is-settled'}${waiting ? ' is-waiting' : ''}${!active && settledStatus === 'failed' ? ' is-failed' : ''}`;
    if (runId) header.dataset.runId = runId;

    const main = document.createElement('span');
    main.className = 'turn-status-main';
    const textEl = document.createElement('span');
    textEl.className = 'turn-status-text';

    const timerEl = document.createElement('span');
    timerEl.className = 'turn-status-timer';
    timerEl.setAttribute('aria-hidden', 'true');
    timerEl.hidden = true;

    const updateSettledText = (status, durationMs) => {
      const normalized = status === 'failed' ? 'failed' : (status === 'stopped' ? 'stopped' : 'completed');
      header.classList.toggle('is-failed', normalized === 'failed');
      const statusWord = t(
        normalized === 'failed'
          ? 'chat.status_failed'
          : (normalized === 'stopped' ? 'chat.status_stopped' : 'chat.status_completed'),
      );
      if (Number.isFinite(durationMs) && durationMs >= 0) {
        textEl.textContent = t('chat.status_duration_pair', {
          status: statusWord,
          duration: formatDurationClock(Math.floor(durationMs / 1000)),
        });
      } else {
        textEl.textContent = statusWord;
      }
    };

    if (active) {
      const label = progressLabel();
      const displayLabel = label || t('chat.status_working');
      textEl.textContent = displayLabel;
      const actionKey = [ctx.sessionId, ctx.activeRunId, displayLabel].join('|');
      if (ctx.revealedAction !== actionKey) {
        textEl.classList.add('is-updating');
      }
      ctx.revealedAction = actionKey;
      main.appendChild(textEl);
      if (!label && !waiting) {
        const dots = document.createElement('span');
        dots.className = 'turn-status-dots';
        dots.setAttribute('aria-hidden', 'true');
        dots.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));
        main.appendChild(dots);
      }
      if (startedAt > 0) {
        timerEl.dataset.live = '1';
        timerEl.dataset.startedAt = String(startedAt);
        const now = Date.now();
        if (now >= startedAt) {
          timerEl.textContent = formatDurationClock(Math.floor((now - startedAt) / 1000));
          timerEl.hidden = false;
        }
      }
      header.addEventListener('click', () => {
        if (waiting) focusPendingConfirmationTarget();
        else onOpenRunDetails?.();
      });
    } else {
      updateSettledText(settledStatus, elapsedMs);
      main.appendChild(textEl);
      header.addEventListener('click', () => onOpenRunDetails?.());
    }

    const chevron = document.createElement('span');
    chevron.className = 'turn-status-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.appendChild(createIconSvg('chevron-right', 14));

    header.append(main, timerEl, chevron);
    header._updateSettledStatus = updateSettledText;
    return header;
  }

  function showRunDuration(id) {
    const target = runRows.get(id);
    const info = runInfo.get(id);
    if (!target || !info) return;
    if (typeof target._updateSettledStatus === 'function') {
      const normalized = /^(failed|error)$/i.test(info.status || '')
        ? 'failed'
        : (/^(interrupted|cancelled|canceled|stopped)$/i.test(info.status || '') ? 'stopped' : 'completed');
      if (info.duration != null || info.status) {
        target._updateSettledStatus(normalized, info.duration);
        target.hidden = false;
      }
      return;
    }
    if (info.duration == null) return;
    const seconds = Math.floor(info.duration / 1000);
    target.textContent = t(seconds < 60 ? 'chat.took_seconds' : 'chat.took_minutes',
      { m: Math.floor(seconds / 60), s: seconds % 60 });
    target.hidden = false;
  }

  async function requestRunDetails(id) {
    const transport = getTransport?.();
    if (!id || !transport?.isRealtimeConnected?.() || !/^[a-z0-9_-]+$/i.test(id)) return;
    const known = runInfo.get(id);
    if (known?.duration != null || (known && Date.now() - known.at < 30_000 && known.active === !runRows.has(id))) return;
    pendingRuns.add(id);
    if (runRead) return;
    const controller = new AbortController();
    runRead = controller;
    try {
      while (pendingRuns.size && !controller.signal.aborted) {
        const runId = pendingRuns.values().next().value;
        pendingRuns.delete(runId);
        const info = { at: Date.now(), active: !runRows.has(runId) };
        runInfo.set(runId, info);
        try {
          const response = await transport.fetch('/api/runs/' + encodeURIComponent(runId),
            { method: 'GET', lane: 'bg', signal: controller.signal });
          if (!response.ok) continue;
          const data = await response.json();
          const run = data.run || data;
          if (controller.signal.aborted || (run.sessionId && run.sessionId !== ctx.sessionId)
              || (run.id && run.id !== runId)) continue;
          if (['agent', 'plan'].includes(run.interactionMode)) info.mode = run.interactionMode;
          if (runId === latestTurnRun) syncInteractionMode();
          const runStateStr = String(run.state || run.status || '').trim();
          if (runStateStr) info.status = runStateStr;
          if (!/^(completed|finished|succeeded|success|failed|error|interrupted|cancelled|canceled)$/i.test(runStateStr)) continue;
          const time = value => typeof value === 'number' ? value : Date.parse(value);
          const start = time(run.startedAt || run.createdAt);
          const end = time(run.finishedAt || run.completedAt || run.finalizedAt);
          const elapsed = run.durationMs ?? (end - start);
          if (Number.isFinite(elapsed) && elapsed >= 0) {
            info.duration = elapsed;
          }
          showRunDuration(runId);
          if (ctx.followTail) scrollToBottom(false);
        } catch {
          // Expired runs have no duration. Do not approximate it from message dates.
        }
      }
    } finally {
      if (runRead === controller) runRead = null;
    }
  }

  function renderTimeline() {
    reviewReply = null;
    stopStatusTimers();
    runObserver.disconnect();
    runRows.clear();
    pendingRuns.clear();
    latestTurnRun = '';
    latestUserSeq = 0;
    latestEventMode = '';
    renderInbox();
    updateTeamBar();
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
      syncInteractionMode();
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

    let activeTurnRenderedStream = false;
    const bubbleSequence = [];
    const appendTurnChild = (groupEl, node, meta = { isBreaker: true }) => {
      groupEl.appendChild(node);
      if (meta.isUserBubble) {
        bubbleSequence.push({ row: node, groupEl, runId: meta.runId || '', sender: meta.sender || 'user' });
      } else {
        bubbleSequence.push({ isBreaker: true, groupEl });
      }
    };
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    const isWaitingConfirm = ctx.runStatus === 'waiting' || awaitingReply();
    const turns = projectTurnGroups(ctx.events, isWorking, ctx.asyncQuestionGroups);
    const questionsByEvent = new Map(ctx.asyncQuestionGroups.map((group) => [group.event, group]));

    for (const turn of turns) {
      const groupEl = document.createElement('div');
      groupEl.className = 'turn-group';

      const runId = turnRunId(turn);
      if (turn.userEvent) {
        const sender = String(turn.userEvent.senderId || turn.userEvent.authorId || turn.userEvent.role || 'user');
        appendTurnChild(groupEl, buildUserBubble({
          id: turn.key,
          requestId: turn.userRequestId,
          text: turn.userText,
          attachments: turn.userAttachments,
          event: turn.userEvent,
          deliveryState: normalizeDeliveryState(turn.userEvent.deliveryState),
        }), { isUserBubble: true, runId: turn.userEvent.runId || runId, sender });
      }

      if (turn.isLastTurn) {
        latestTurnRun = runId || '';
        latestUserSeq = turn.userEvent ? eventSeq(turn.userEvent) : 0;
        const mode = turn.userEvent?.interactionMode;
        if (mode === 'agent' || mode === 'plan') latestEventMode = mode;
      }
      if (turn.isTurnActive && isWorking) {
        const activeHeader = buildTurnStatusHeader({
          active: true,
          waiting: isWaitingConfirm,
          startedAt: ctx.runStartedAt,
          runId: ctx.activeRunId || runId,
        });
        appendTurnChild(groupEl, activeHeader, { isBreaker: true });
      } else if (runId && !turn.isTurnActive) {
        const settledHeader = buildTurnStatusHeader({
          active: false,
          settledStatus: settledStatusFromTurn(turn, runId),
          elapsedMs: runInfo.get(runId)?.duration ?? null,
          runId,
        });
        appendTurnChild(groupEl, settledHeader, { isBreaker: true });
        runRows.set(runId, settledHeader);
        groupEl.dataset.runId = runId;
        showRunDuration(runId);
        runObserver.observe(groupEl);
      }

      const segments = Array.isArray(turn.segments) && turn.segments.length
        ? turn.segments
        : [{ index: 0, userEvent: null, outsideEntries: turn.outsideEntries, userText: turn.userText, userRequestId: turn.userRequestId }];
      segments.forEach((seg, segIdx) => {
        if (segIdx > 0 && seg.userEvent) {
          const sender = String(seg.userEvent.senderId || seg.userEvent.authorId || seg.userEvent.role || 'user');
          appendTurnChild(groupEl, buildUserBubble({
            id: seg.key,
            requestId: seg.userRequestId,
            text: seg.userText,
            attachments: seg.userAttachments,
            event: seg.userEvent,
            deliveryState: normalizeDeliveryState(seg.deliveryState),
            isSteerSegment: true,
          }), { isUserBubble: true, runId: seg.userEvent.runId || runId, sender });
        }
        const isLastSegmentInTurn = segIdx === segments.length - 1;
        const segOutside = Array.isArray(seg.outsideEntries) ? seg.outsideEntries : [];
        segOutside.forEach((ev, outIdx) => {
          if (turn.isLastTurn && (isAsyncMessageEvent(ev) || isPlanEvent(ev))) reviewReply = null;
          if (isAsyncMessageEvent(ev)) {
            // Started/completed events share a message id. Only render the latest card.
            const group = questionsByEvent.get(ev);
            if (group) appendTurnChild(groupEl, buildAsyncQuestionsCard(group), { isBreaker: true });
            return;
          }
          if (isPlanEvent(ev)) {
            appendTurnChild(groupEl, buildPlanCard(ev), { isBreaker: true });
            return;
          }
          const text = extractEventText(ev);
          const attachments = Array.isArray(ev?.attachments) ? ev.attachments : [];
          const terminal = terminalNotice(ev, text);
          const brokerFailure = terminal?.status === 'failed';
          if (isNoticeEvent(ev) || terminal) {
            if (!text.trim()) return;
            const notice = document.createElement('div');
            const errLike = brokerFailure || String(ev.level || ev.status || '').includes('err')
              || String(ev.status || '').includes('fail')
              || /^\s*(?:error|failed)\s*[:：]/i.test(text);
            notice.className = `timeline-notice${errLike ? ' is-error' : ''}`;
            const trigger = /^(scheduled trigger fired|event trigger fired|trigger queued): (.+)$/u.exec(text);
            const triggerKey = trigger && ({
              'scheduled trigger fired': 'ws.triggers.scheduled_sent',
              'event trigger fired': 'ws.triggers.event_fired',
              'trigger queued': 'ws.triggers.queued',
            })[trigger[1]];
            notice.textContent = terminal?.label || (triggerKey ? t(triggerKey) + ' · ' + trigger[2] : text);
            if (brokerFailure && turn.isLastTurn) {
              const change = document.createElement('button');
              change.type = 'button';
              change.className = 'pill-btn pill-btn-sm';
              change.textContent = t('chat.provider');
              change.addEventListener('click', () => {
                openPopover('providers', plusBtn, { fromActions: true });
                void loadProviders();
              });
              notice.append(' ', change);
            }
            appendTurnChild(groupEl, notice, { isBreaker: true });
            return;
          }
          if (!text.trim() && !attachments.length) return;
          const isLastOutside = isLastSegmentInTurn && outIdx === segOutside.length - 1;
          const settled = !turn.isTurnActive && !ctx.streamingText;
          const showCopyBar = settled && isLastOutside;
          const segUserText = seg.userText || turn.userText;
          const segUserRequestId = seg.userRequestId || turn.userRequestId;
          const showRegenerate = showCopyBar && turn.isLastTurn && Boolean(segUserText);
          const block = buildAssistantBlock({
            text,
            attachments,
            event: ev,
            isStreaming: Boolean(turn.isTurnActive && isLastOutside),
            showActionBar: showCopyBar,
            showBranch: showCopyBar && turn.isLastTurn && Boolean(ctx.sessionId),
            lastUserTurn: showRegenerate ? { text: segUserText, requestId: segUserRequestId } : null,
          });
          appendTurnChild(groupEl, block, { isBreaker: true });
          if (turn.isLastTurn && settled) {
            if (isCompletedAssistantMessage(ev) && isIndependentReply(ev)) rememberRuntime(turn);
            const node = block.querySelector('.turn-assistant-prose, .msg-attachments-strip');
            reviewReply = node && isCompletedAssistantMessage(ev) ? { node, event: ev } : null;
          }
        });
      });

      if (turn.isTurnActive && ctx.streamingText) {
        appendTurnChild(groupEl, buildAssistantBlock({ text: ctx.streamingText, isStreaming: true, showActionBar: false }), { isBreaker: true });
        activeTurnRenderedStream = true;
      }

      for (const pendingInput of Array.isArray(turn.pendingInputs) ? turn.pendingInputs : []) {
        const sender = String(pendingInput.event?.senderId || pendingInput.event?.authorId || pendingInput.event?.role || 'user');
        appendTurnChild(groupEl, buildUserBubble({
          id: pendingInput.key,
          requestId: pendingInput.requestId,
          text: pendingInput.text,
          attachments: pendingInput.attachments,
          pending: true,
          event: pendingInput.event,
          deliveryState: pendingInput.deliveryState || 'pending_acceptance',
          isSteerSegment: true,
        }), { isUserBubble: true, runId: runId || pendingInput.event?.runId || '', sender });
      }

      timelineInner.appendChild(groupEl);
    }

    syncInteractionMode();
    if (ctx.paneVisible) void requestRunDetails(latestTurnRun);
    if (!turns.length && isWorking) {
      const header = buildTurnStatusHeader({
        active: true,
        waiting: isWaitingConfirm,
        startedAt: ctx.runStartedAt,
        runId: ctx.activeRunId,
      });
      timelineInner.appendChild(header);
      bubbleSequence.push({ isBreaker: true, groupEl: header });
    }
    for (const opt of ctx.optimisticTurns) {
      const groupEl = document.createElement('div');
      groupEl.className = 'turn-group';
      appendTurnChild(groupEl, buildUserBubble({
        id: opt.requestId,
        requestId: opt.requestId,
        text: opt.text,
        attachments: opt.attachments,
        pending: true,
        deliveryState: opt.deliveryState || '',
      }), { isUserBubble: true, runId: '', sender: 'user' });
      timelineInner.appendChild(groupEl);
    }

    if (ctx.streamingText && !activeTurnRenderedStream) {
      const block = buildAssistantBlock({ text: ctx.streamingText, isStreaming: true, showActionBar: false });
      timelineInner.appendChild(block);
      bubbleSequence.push({ isBreaker: true, groupEl: block });
    }

    // Group consecutive same-user bubbles without intervening replies, cards, or new runs.
    let runStartIdx = 0;
    const finalizeRunGroup = (start, end) => {
      const len = end - start;
      if (len < 2) return;
      for (let i = start; i < end; i += 1) {
        const item = bubbleSequence[i];
        const cls = i === start ? 'is-group-first' : (i === end - 1 ? 'is-group-last' : 'is-group-middle');
        item.row.classList.add(cls);
        if (i > start && item.groupEl && bubbleSequence[i - 1].groupEl !== item.groupEl) {
          item.groupEl.classList.add('is-continued-user-group');
        }
      }
    };
    for (let i = 0; i <= bubbleSequence.length; i += 1) {
      const item = bubbleSequence[i];
      const prev = i > runStartIdx ? bubbleSequence[i - 1] : null;
      const canJoin = Boolean(
        item && !item.isBreaker && item.row
        && (!prev || (!prev.isBreaker
          && prev.sender === item.sender
          && (prev.runId === item.runId || (!prev.runId && !item.runId))
          && !(item.groupEl !== prev.groupEl && (prev.runId || item.runId)))),
      );
      if (!canJoin) {
        finalizeRunGroup(runStartIdx, i);
        runStartIdx = item && !item.isBreaker ? i : i + 1;
      }
    }
    syncStatusTimers();

    checkVisibleReply();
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

  function buildUserBubble({
    id,
    requestId,
    text,
    attachments = [],
    pending = false,
    event = null,
    deliveryState = '',
    isSteerSegment = false,
  }) {
    const row = document.createElement('div');
    const normalizedDelivery = normalizeDeliveryState(deliveryState || event?.deliveryState);
    row.className = `turn-user-row${pending ? ' is-pending' : ''}${isSteerSegment ? ' is-steer-segment' : ''}${normalizedDelivery ? ` is-delivery-${normalizedDelivery}` : ''}`;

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

    if (normalizedDelivery === 'pending_acceptance' || normalizedDelivery === 'failed') {
      const badge = document.createElement('div');
      badge.className = `msg-delivery-badge${normalizedDelivery === 'failed' ? ' is-failed' : ''}`;
      badge.textContent = t(normalizedDelivery === 'failed' ? 'chat.delivery_failed' : 'chat.delivery_pending_acceptance');
      row.appendChild(badge);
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
      block.appendChild(buildAttachmentsStrip(attachments, { assistant: true }));
    }

    // Older replies retain only the read-only actions.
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

      if (onReport) bar.appendChild(makeAction('flag', t('library.feedback'), onReport));

      if (lastUserTurn?.text) {
        bar.appendChild(makeAction('refresh', t('chat.regenerate'), () => {
          void regenerateTurn(lastUserTurn);
        }));
      }

      block.appendChild(bar);
    }

    return block;
  }

  function buildAttachmentsStrip(attachments, { assistant = false } = {}) {
    return renderMessageAttachments(attachments, { assistant, transport: getTransport?.(), onToast });
  }

  function buildAsyncQuestionsCard(group) {
    const items = Array.isArray(group?.items) ? group.items : [];
    const allAnswered = items.length > 0 && items.every((q) => q.answered);
    const expanded = ctx.expandedAnsweredQuestions.has(group.key);

    const card = document.createElement('div');
    card.className = 'approval-card async-question-card';
    const text = questionIntro(group);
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
      if (!text && !attachments.length) card.classList.remove('approval-card');
      const chip = document.createElement('div');
      chip.className = 'async-q-answered-card';
      const headBtn = document.createElement('button');
      headBtn.type = 'button';
      headBtn.className = 'async-q-answered-head';
      headBtn.setAttribute('aria-expanded', String(expanded));
      const summary = items.map((q) => {
        const ans = q.isSecret && q.answeredText ? '••••••' : q.answeredText;
        return ans ? `${q.promptText}: ${ans}` : q.promptText;
      }).join(' · ');
      const checkWrap = document.createElement('span');
      checkWrap.className = 'async-q-check-icon';
      checkWrap.appendChild(createIconSvg('check', 15));
      const lbl = document.createElement('span');
      lbl.className = 'async-q-answered-summary';
      lbl.textContent = expanded ? t('chat.question.answered') : `${t('chat.question.answered')} · ${summary}`;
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
      if (q.header && q.header !== q.promptText) {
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
          btn.setAttribute('aria-pressed', String(st.selected.has(opt.value)));
          btn.disabled = submitting;
          btn.textContent = opt.label;
          if (opt.description) btn.title = opt.description;
          btn.addEventListener('click', () => {
            if (q.multiSelect) {
              if (st.selected.has(opt.value)) st.selected.delete(opt.value);
              else st.selected.add(opt.value);
            } else {
              st.selected.clear();
              st.selected.add(opt.value);
              st.custom = '';
              input.value = '';
            }
            Array.from(chipWrap.children).forEach((chip, index) => {
              const selected = st.selected.has(q.options[index].value);
              chip.classList.toggle('is-selected', selected);
              chip.setAttribute('aria-pressed', String(selected));
            });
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
          block.querySelectorAll('.is-selected').forEach((btn) => {
            btn.classList.remove('is-selected');
            btn.setAttribute('aria-pressed', 'false');
          });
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
    const gen = ctx.openGeneration;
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
      if (!await runtimeReadyForSend(gen)) return;
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/plans/${encodeURIComponent(planId)}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify({
          action,
          requestId,
          ...(text ? { text } : {}),
          ...(ctx.sessionMeta?.model ? { model: ctx.sessionMeta.model } : {}),
          ...(ctx.sessionMeta?.effort ? { effort: ctx.sessionMeta.effort } : {}),
          uiLanguage: getLocale(),
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || `${t('chat.plan.action_failed')} (${res.status})`);
      }
      const data = await res.json().catch(() => ({}));
      if (gen !== ctx.openGeneration) return;
      if (action === 'execute') {
        ctx.planMode = false;
        // The originating proposal stays visible after Execute. Its completed
        // plan run must not switch the composer back before the new run arrives.
        ctx.modeOverride = latestTurnRun ? { value: 'agent', untilRun: latestTurnRun } : null;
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
      if (gen === ctx.openGeneration) onToast?.(err?.message || t('chat.plan.action_failed'));
    } finally {
      if (gen === ctx.openGeneration) {
        ctx.submittingPlanIds.delete(planId);
        renderTimeline();
      }
    }
  }

  function buildPlanCard(ev) {
    const planId = String(ev?.planId || ev?.artifactId || ev?.id || '').trim();
    const rawState = String(ev?.state || ev?.status || 'awaiting_decision').trim().toLowerCase();
    const state = ({ ready: 'awaiting_decision', running: 'executing', in_progress: 'executing',
      complete: 'completed', done: 'completed', canceled: 'cancelled' })[rawState] || rawState;
    const intent = String(ev?.planIntent || 'proposal').trim().toLowerCase();
    const rawTitle = String(ev?.title || '').trim();
    const titleText = !rawTitle || /^(?:Codex|Implementation) plan$/i.test(rawTitle) ? t('chat.plan.title') : rawTitle;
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
    const canAct = Boolean(planId && ctx.sessionId && bodyText && intent !== 'progress' && state === 'awaiting_decision');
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
          const generation = ctx.openGeneration;
          onOpenSheet({
            title: t('chat.plan.revise'),
            subtitle: titleText,
            renderBody(container) {
              const form = document.createElement('form');
              form.className = 'plan-revision-form';
              const inp = document.createElement('textarea');
              inp.className = 'text-input';
              // CSS sets the three-line minimum, including the empty hint.
              inp.rows = 1;
              inp.placeholder = t('chat.plan.revise_prompt');
              inp.setAttribute('aria-label', inp.placeholder);
              inp.required = true;
              const btn = document.createElement('button');
              btn.type = 'submit';
              btn.className = 'pill-btn pill-btn-primary rg-action';
              btn.textContent = t('chat.plan.revise');
              btn.disabled = true;
              inp.addEventListener('input', () => {
                btn.disabled = !inp.value.trim();
                inp.style.height = 'auto';
                inp.style.height = (inp.scrollHeight + inp.offsetHeight - inp.clientHeight) + 'px';
              });
              form.append(inp, btn);
              form.addEventListener('submit', (e) => {
                e.preventDefault();
                const feedback = inp.value.trim();
                if (!feedback || generation !== ctx.openGeneration || ctx.runStatus === 'running') return;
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

  function appendBatchControls(card, apr, draft) {
    const group = apr.batchGroup;
    if (apr.handoffOnly || !group) {
      for (const op of group?.operations || []) {
        const description = op?.summary || op?.description || op?.command;
        if (description) teamNote(card, description);
      }
      teamNote(card, t('chat.batch.android'));
      return;
    }
    const selectable = !group.unavailable && !draft.submitting;
    if (!draft.selected) {
      draft.selected = new Set(group.operations.filter((op) => group.defaults.includes(op.opId)).map((op) => op.opId));
    }
    const approve = teamButton(t('chat.batch.approve'), () => void submitApproval(apr, 'approve'));
    const deny = teamButton(t('chat.deny'), () => void submitApproval(apr, 'deny'));
    approve.className = 'pill-btn pill-btn-primary pill-btn-sm';
    deny.className = 'pill-btn pill-btn-danger pill-btn-sm';
    approve.disabled = !selectable || !draft.selected.size;
    deny.disabled = Boolean(draft.submitting);
    for (const op of group.operations) {
      const row = document.createElement('label');
      row.className = 'approval-batch-op';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = draft.selected.has(op.opId);
      box.disabled = !selectable;
      box.addEventListener('change', () => {
        if (box.checked) draft.selected.add(op.opId);
        else draft.selected.delete(op.opId);
        approve.disabled = !selectable || !draft.selected.size;
      });
      const detail = document.createElement('span');
      const summary = op.explanation?.summary || op.description;
      if (summary && summary !== op.command) detail.textContent = summary;
      const command = document.createElement('code');
      command.className = 'approval-card-cmd';
      command.textContent = op.command;
      detail.append(command);
      if (op.cwd) {
        const cwd = document.createElement('small');
        cwd.textContent = op.cwd;
        detail.append(cwd);
      }
      if ((op.risk?.tier || op.risk) === 'danger') detail.prepend(createIconSvg('shield-alert', 16));
      row.append(box, detail);
      card.append(row);
    }
    teamNote(card, t(group.unavailable ? 'chat.batch.unavailable' : 'chat.batch.scope'));
    const actions = document.createElement('div');
    actions.className = 'approval-card-actions';
    if (!group.unavailable) actions.append(approve);
    actions.append(deny);
    card.append(actions);
  }

  function buildApprovalCard(apr) {
    const card = document.createElement('div');
    card.className = 'approval-card';
    const questions = Array.isArray(apr.questions) && apr.questions.length ? apr.questions : null;
    const optional = !isBlockingApproval(apr);

    const title = questions && (apr.title === apr.toolName || /^(?:AskUserQuestion|ask_user_question|request_user_input|item\/tool\/requestUserInput)$/i.test(apr.title))
      ? '' : apr.title;
    if (!questions || optional || title) {
      const head = document.createElement('div');
      head.className = 'approval-card-head';
      head.append(createIconSvg(questions ? 'message-circle-question' : 'shield', 18), document.createTextNode(
        title || t(optional ? 'chat.question.optional' : 'chat.approval_title'),
      ));
      card.appendChild(head);
    }

    if (apr.summary || apr.description || (!questions && apr.reason) || apr.message) {
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.style.margin = '0';
      p.textContent = apr.summary || apr.description || apr.reason || apr.message;
      card.appendChild(p);
    }

    const draftKey = approvalKey(apr.runId, apr.approvalId);
    const existing = ctx.approvalDrafts.get(draftKey);
    const draftBucket = existing && existing.revision === apr.revision ? existing : { revision: apr.revision };
    ctx.approvalDrafts.set(draftKey, draftBucket);
    if (apr.batchGroup || apr.handoffOnly) {
      appendBatchControls(card, apr, draftBucket);
      return card;
    }
    // 1. Multi-question approval (e.g. ask_user_question / request_user_input)
    if (questions) {
      card.classList.add('approval-question');
      if (!Array.isArray(draftBucket.answersState) || draftBucket.answersState.length !== questions.length) {
        draftBucket.answersState = questions.map(() => ({ selected: new Set(), custom: '' }));
      }
      const answersState = draftBucket.answersState;
      const submitBtn = document.createElement('button');
      const hasAnswer = (answer) => answer.selected.size > 0 || Boolean(answer.custom.trim());
      const syncSubmit = () => {
        submitBtn.disabled = Boolean(draftBucket.submitting)
          || !(optional ? answersState.some(hasAnswer) : answersState.every(hasAnswer));
      };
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
        const opts = Array.isArray(q?.options) ? q.options : [];
        if (opts.length) {
          const hint = document.createElement('small');
          hint.textContent = t(isMulti ? 'chat.question.select_multiple' : 'chat.question.select_one');
          block.append(hint);
        }
        const prompt = document.createElement('p');
        prompt.className = 'question-item-prompt';
        prompt.textContent = String(q?.question || q?.prompt || q?.title || '');
        block.appendChild(prompt);

        if (opts.length) {
          const chipWrap = document.createElement('div');
          chipWrap.className = 'question-options-wrap';
          chipWrap.classList.toggle('is-multiple', isMulti);
          opts.forEach((rawOpt, value) => {
            const label = typeof rawOpt === 'string' ? rawOpt : String(rawOpt?.label || rawOpt?.value || '');
            if (!label) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `question-option-chip${st.selected.has(value) ? ' is-selected' : ''}`;
            btn.value = String(value);
            btn.disabled = Boolean(draftBucket.submitting);
            btn.setAttribute('aria-pressed', String(st.selected.has(value)));
            const copy = document.createElement('span');
            copy.textContent = label;
            if (rawOpt?.description && String(rawOpt.description).trim() !== label.trim()) {
              const note = document.createElement('small');
              note.textContent = rawOpt.description;
              copy.append(note);
            }
            const indicator = document.createElement('span');
            indicator.className = 'question-indicator';
            indicator.append(createIconSvg('check', 13));
            btn.append(indicator, copy);
            btn.addEventListener('click', () => {
              if (isMulti) {
                if (st.selected.has(value)) st.selected.delete(value);
                else st.selected.add(value);
              } else {
                st.selected.clear();
                st.selected.add(value);
                st.custom = '';
                input.value = '';
              }
              syncSelection();
            });
            chipWrap.appendChild(btn);
          });
          block.appendChild(chipWrap);
        }

        const input = document.createElement(q?.isSecret ? 'input' : 'textarea');
        if (q?.isSecret) input.type = 'password';
        else input.rows = 1;
        input.className = 'text-input question-custom-input';
        input.dataset.draftFocusKey = `apr:${draftKey}:${qIdx}`;
        input.disabled = Boolean(draftBucket.submitting);
        input.value = st.custom;
        const syncSelection = () => {
          block.querySelectorAll('.question-option-chip').forEach((btn) => {
            const selected = st.selected.has(Number(btn.value));
            btn.classList.toggle('is-selected', selected);
            btn.setAttribute('aria-pressed', String(selected));
          });
          syncSubmit();
        };
        input.addEventListener('input', () => {
          st.custom = input.value;
          if (!isMulti && st.custom.trim()) st.selected.clear();
          syncSelection();
        });
        if (!codex || !opts.length || q.isOther !== false) {
          const label = document.createElement('label');
          label.textContent = t(opts.length ? 'chat.question.additional' : 'chat.question.input_placeholder');
          label.append(input);
          block.append(label);
        }
        card.appendChild(block);
      });

      const actions = document.createElement('div');
      actions.className = 'approval-card-actions';
      submitBtn.type = 'button';
      submitBtn.className = 'rg-action pill-btn pill-btn-primary';
      syncSubmit();
      submitBtn.textContent = t(draftBucket.submitting ? 'chat.question.submitting' : 'chat.question.answer');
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
      denyBtn.className = 'text-action-btn';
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
      acceptBtn.disabled = Boolean(draftBucket.submitting);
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
      declineBtn.disabled = Boolean(draftBucket.submitting);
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

    for (const button of [allowBtn, sessionBtn, denyBtn]) button.disabled = Boolean(draftBucket.submitting);
    actions.append(allowBtn, sessionBtn, denyBtn);
    card.appendChild(actions);
    return card;
  }

  function persistSessionRuntime(patch) {
    if (patch?.interactionMode) ctx.modeOverride = { value: patch.interactionMode };
    notifyOuterState();
    const transport = getTransport?.();
    const sessionId = ctx.sessionId || ctx.pendingCreation?.id;
    if (!sessionId) {
      for (const key of ['effort', 'serviceTier', 'goal']) {
        if (key in patch) ctx.runtimeEdits[key] = patch[key];
      }
      return Promise.resolve();
    }
    const gen = ctx.openGeneration;
    // Keep dirty values separate from the host's last accepted preferences.
    // Only the fields actually acknowledged by a PATCH can become clean.
    Object.assign(ctx.runtimeEdits, patch);
    if (ctx.pendingRuntimePersist) return ctx.pendingRuntimePersist;
    if (ctx.runtimeSaveError) {
      onToast?.(ctx.runtimeSaveError);
      return Promise.resolve();
    }
    const current = () => gen === ctx.openGeneration && sessionId === (ctx.sessionId || ctx.pendingCreation?.id);
    const nextPersist = Promise.resolve().then(async () => {
      while (current() && Object.keys(ctx.runtimeEdits).length) {
        const changes = { ...ctx.runtimeEdits };
        if (!transport?.isRealtimeConnected?.()) throw new Error(t('chat.connect_first'));
        const res = await transport.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(changes),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = res.status === 204 ? {} : await res.json();
        if (!current()) return;
        if (data?.error || data?.ok === false || (data?.session?.id && data.session.id !== sessionId)) {
          throw new Error(t('chat.send_failed'));
        }
        for (const [field, value] of Object.entries(changes)) {
          if (ctx.runtimeEdits[field] === value) delete ctx.runtimeEdits[field];
        }
        ctx.runtimeRevision++;
        const session = data?.session || mergeSessionDelta(ctx.sessionMeta || ctx.pendingCreation, changes);
        if (ctx.sessionId) {
          syncSessionMeta(session, ctx.runtimeRevision);
        }
        else ctx.pendingCreation = session;
      }
    }).catch((error) => {
      if (!current()) return;
      ctx.runtimeSaveError = [t('chat.runtime_settings'), t('chat.member_failed'), error?.message].filter(Boolean).join(' · ');
      onToast?.(ctx.runtimeSaveError);
      if (['runtime', 'inference'].includes(ctx.popoverMode)) renderPopover();
    }).finally(() => {
      if (ctx.pendingRuntimePersist !== nextPersist) return;
      ctx.pendingRuntimePersist = null;
      notifyOuterState();
      renderComposerControls();
    });
    ctx.pendingRuntimePersist = nextPersist;
    return nextPersist;
  }

  async function runtimeReadyForSend(gen) {
    while (gen === ctx.openGeneration && ctx.pendingRuntimePersist) await ctx.pendingRuntimePersist;
    if (gen !== ctx.openGeneration) return false;
    if (!ctx.runtimeSaveError) return true;
    onToast?.(ctx.runtimeSaveError);
    if (ctx.popoverMode !== 'runtime') openPopover('runtime');
    return false;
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
    if (type === 'session_invalidated' && !payload.eventsPushed && !payload.latestSeq) ctx.refreshSessionMeta = true;
    if (type === 'organization_invalidated') {
      if (ctx.organizationId && payload.organizationId && payload.organizationId !== ctx.organizationId) return;
      if (ctx.teamRefreshTimer) return;
      ctx.teamRefreshTimer = setTimeout(() => {
        ctx.teamRefreshTimer = null;
        ctx.teamUpdatedAt = 0;
        const pane = ctx.teamPane;
        if (ctx.popoverMode === 'team' && pane && !pane.busy && pane.kind === 'tasks') {
          void loadTeamPane(pane);
          return;
        }
        void refreshTeam();
        if (ctx.popoverMode === 'team' && pane?.kind === 'board' && !pane.busy &&
            !pane.surface.contains(document.activeElement) && !pane.surface.querySelector('textarea')?.value) {
          void loadTeamPane(pane);
        }
      }, 1200);
      return;
    }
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
        if (hasStreamDelta || ctx.liveProgressText) {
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
        renderTimeline();
        if (ctx.followTail) scrollToBottom(false);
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
    stopIdleWait();
    stopStatusTimers();
    if (ctx.pollTimer) {
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('focus', checkVisibleReply);
  renderComposerControls();

  return {
    openSession,
    checkVisibleReply,
    setPaneVisible(visible) {
      if (ctx.paneVisible === visible) return;
      ctx.paneVisible = visible;
      if (visible) void requestRunDetails(latestTurnRun);
      onVisibilityChange();
    },
    startNewSession(projectId = '', initial = null) {
      void openSession('', projectId, initial);
    },
    resetForDevice() {
      void openSession('', '', null, true);
    },
    dismissOverlay: goBack,
    getDraftSummary() {
      return ctx.draftText.trim().slice(0, 100) || ctx.attachments[0]?.name || '';
    },
    isDraftSession(id, instanceId, latestSeq) {
      const key = candidateKey(instanceId, id);
      if (Number(latestSeq) > 0) provisionalSessions.delete(key);
      return provisionalSessions.has(key);
    },
    openTargetPicker() {
      if (!ctx.sessionId && !ctx.pendingCreation && !ctx.sending) openPopover('target', targetButton);
    },
    openCollaboration() {
      if (ctx.sessionId) openPopover('team', team.querySelector('button') || plusBtn);
    },
    openFind() {
      if (!ctx.sessionId) return;
      openPopover('find', plusBtn);
      popoverEl.querySelector('.chat-search-input')?.focus({ preventScroll: true });
    },
    openEffortPopover(mode = 'runtime') {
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
        if (ctx.selectedTool !== patch.tool.trim()) {
          delete ctx.runtimeEdits.providerProfile;
          ctx.selectedProvider = '';
          ctx.providers = [];
        }
        ctx.selectedTool = patch.tool.trim();
        persistPatch.tool = ctx.selectedTool;
        const cached = getModelsEntryForTool(ctx.selectedTool);
        if (!patch.model) {
          ctx.selectedModel = cached?.defaultModel || cached?.models?.[0]?.id || '';
          persistPatch.model = ctx.selectedModel;
        }
        void loadModelsForTool(ctx.selectedTool);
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
      micBtn.title = t('chat.voice.start');
      micBtn.setAttribute('aria-label', t('chat.voice.start'));
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      renderTimeline();
    },
    refresh() {
      ctx.refreshSessionMeta = true;
      return fetchDelta();
    },
    refreshLinkPreviews() { renderTimeline(); },
    async useConfiguredProvider({ agentType, providerId }) {
      const generation = ctx.openGeneration;
      await loadToolsCatalog({ refresh: true });
      if (generation !== ctx.openGeneration) return;
      const tool = toolForFamily(agentType);
      if (!tool || !providerId) return;
      ctx.selectedTool = tool.id;
      ctx.selectedProvider = providerId;
      ctx.selectedModel = '';
      ctx.providers = [];
      renderComposerControls();
      await persistSessionRuntime({ tool: tool.id, providerProfile: providerId, model: '' });
      if (generation !== ctx.openGeneration || ctx.selectedProvider !== providerId) return;
      void loadProviders();
      void loadModelsForTool(tool.id, { refresh: true });
    },
    refreshRuntimeCatalog() { return loadToolsCatalog({ refresh: true }); },
    cancelRun: cancelCurrentRun,
    compactSession: compactCurrentSession,
    handleRealtimeEvent,
    getRunDetails() {
      const toolMeta = getSelectedToolMeta();
      const modelMeta = getSelectedModelMeta();
      const durationMs = runInfo.get(latestTurnRun)?.duration ?? (ctx.runStartedAt > 0
        ? Math.max(0, (ctx.runEndedAt || Date.now()) - ctx.runStartedAt)
        : 0);
      const toolCallCount = ctx.stepTraces.filter((s) => s.isTool).length;
      return {
        awaitingReply: awaitingReply(),
        sessionId: ctx.sessionId,
        projectId: projectIdForChat(),
        projectName: resolveProjectName(),
        title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || t('chat.new_conversation'),
        runStatus: visibleRunStatus(),
        activeRunId: ctx.activeRunId,
        runStartedAt: ctx.runStartedAt,
        durationMs,
        toolCallCount,
        totalTokens: ctx.totalTokens,
        toolLabel: toolMeta?.label || ctx.selectedTool || '',
        modelLabel: modelMeta?.label || ctx.selectedModel || '',
        liveProgressText: ctx.runStatus === 'running' ? progressLabel() : '',
        stepTraces: [...ctx.stepTraces],
        changedFiles: [...ctx.changedFiles],
        pendingApprovals: [...ctx.pendingApprovals],
      };
    },
    destroy() {
      ctx.openGeneration++;
      clearTimeout(reviewTimer);
      reviewReply = null;
      window.removeEventListener('focus', checkVisibleReply);
      clearRunDetails();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimeout(ctx.teamRefreshTimer);
      endTeamPane();
      ctx.teamDrafts.clear();
      composerObserver.disconnect();
      stopPolling();
      if (ctx.voiceListening) stopVoiceCapture({ commit: false });
      closePopover();
      dismissContextMenu();
    },
  };
}
