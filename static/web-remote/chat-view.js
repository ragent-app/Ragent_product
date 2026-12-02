// 100% Android ChatSurface Parity (TurnTimelineView + AgentComposer + EffortSliderPopover + ScrollToBottomFab)
// Directly mirrors WorkbenchScreen.kt, TurnTimeline.kt, and AgentUiComponents.kt over E2E RagentTransport.

import { createIconSvg } from './icons.js';
import { t } from './i18n.js';

const PAGE_LIMIT = 50;
const COLLAPSED_USER_HEIGHT_PX = 160;
const FULLSCREEN_LINE_THRESHOLD = 4;

const DEFAULT_EFFORT_KEYS = ['low', 'medium', 'high', 'max'];
const RISK_MODE_IDS = ['recommended', 'safe', 'conservative-auto', 'full-auto'];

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

// ---- Safe Markdown Rendering (reuses bundled ./marked.min.js + strict DOM sanitization) ----
let markedReadyPromise = null;
function ensureMarkedLoaded() {
  if (window.marked?.parse) return Promise.resolve(window.marked);
  if (!markedReadyPromise) {
    markedReadyPromise = new Promise((resolve) => {
      const existing = document.getElementById('ragent-marked-script');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.marked || null), { once: true });
        existing.addEventListener('error', () => resolve(null), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.id = 'ragent-marked-script';
      script.src = './marked.min.js';
      script.async = true;
      script.addEventListener('load', () => resolve(window.marked || null), { once: true });
      script.addEventListener('error', () => resolve(null), { once: true });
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

function renderMarkdownInto(container, markdownText, onCopy) {
  container.replaceChildren();
  const text = String(markdownText || '');
  if (!text.trim()) return;
  if (window.marked?.parse) {
    try {
      const html = window.marked.parse(text, { gfm: true, breaks: true });
      const cleanBody = sanitizeMarkdownHtml(html);
      while (cleanBody.firstChild) container.appendChild(cleanBody.firstChild);
      for (const pre of container.querySelectorAll('pre')) {
        const wrap = document.createElement('div');
        wrap.className = 'md-code-wrap';
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'md-code-copy';
        copyBtn.title = t('chat.copy_code');
        copyBtn.append(createIconSvg('copy', 13), document.createTextNode(t('chat.copy_code')));
        const codeText = pre.textContent || '';
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(codeText);
            onCopy?.(t('chat.copied_code'));
          } catch {}
        });
        pre.replaceWith(wrap);
        wrap.append(copyBtn, pre);
      }
      return;
    } catch {}
  }
  const p = document.createElement('p');
  p.style.whiteSpace = 'pre-wrap';
  p.textContent = text;
  container.appendChild(p);
}

// ---- Event Helpers ----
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

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return n > 0 ? `${n} B` : '';
}

function normalizeEffortLevels(modelMeta) {
  const raw = Array.isArray(modelMeta?.effortLevels) && modelMeta.effortLevels.length
    ? modelMeta.effortLevels
    : null;
  if (!raw) {
    return DEFAULT_EFFORT_KEYS.map((id) => ({ id, label: t(`chat.effort.${id}`) }));
  }
  const keyMap = { low: 'low', medium: 'medium', high: 'high', max: 'max', xhigh: 'max' };
  return raw.map((item) => {
    const id = typeof item === 'string' ? item : String(item?.id || item?.value || 'medium');
    const mapped = keyMap[id.toLowerCase()];
    const lbl = mapped ? t(`chat.effort.${mapped}`) : (typeof item === 'string' ? id : (item?.label || id));
    return { id, label: lbl };
  });
}

export function createNativeChatController({
  mountEl,
  getTransport,
  getActiveComputer,
  getActiveProjectId,
  getProjects,
  onSessionStateChange,
  onCatalogDirty,
  onToast,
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
    streamingText: '',
    pendingApprovals: [],
    stepTraces: [],
    changedFiles: [],
    optimisticTurns: [],

    // Android AgentComposer state
    draftText: '',
    attachments: [],
    sending: false,
    editingRequestId: '',
    composerExpanded: false,
    composerFullscreen: false,
    popoverMode: null, // null | 'effort' | 'tools' | 'models'
    toolsCatalog: [],
    selectedTool: '',
    selectedModel: '',
    selectedEffort: 'medium',
    selectedRiskMode: 'recommended',

    // Timeline UI state
    followTail: true,
    expandedUserMsgs: new Set(),
    expandedProcessGroups: new Set(),
    expandedThinkingRows: new Set(),
    activeContextMenu: null,
    pollTimer: null,
    deltaInFlight: false,
  };

  void ensureMarkedLoaded();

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
  fsToggleBtn.appendChild(createIconSvg('expand', 15));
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
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.innerWidth >= 768 && !ctx.composerFullscreen) {
      e.preventDefault();
      void handlePrimaryAction();
    } else if (e.key === 'Escape') {
      if (ctx.popoverMode) closePopover();
      else if (ctx.composerFullscreen) {
        ctx.composerFullscreen = false;
        renderComposerControls();
      } else if (ctx.editingRequestId) {
        ctx.editingRequestId = '';
        renderComposerControls();
      } else if (!ctx.draftText.trim() && !ctx.attachments.length) {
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

  // Hidden file picker
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.addEventListener('change', () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    if (files.length) addAttachmentFiles(files);
  });

  // Bottom Action Rail (Android composer-action-rail)
  const actionRail = document.createElement('div');
  actionRail.className = 'composer-action-rail';

  const plusBtn = document.createElement('button');
  plusBtn.type = 'button';
  plusBtn.className = 'composer-plus-btn';
  plusBtn.title = t('chat.add_attachment');
  plusBtn.setAttribute('aria-label', t('chat.add_attachment'));
  plusBtn.appendChild(createIconSvg('new-chat', 19));
  plusBtn.addEventListener('click', () => fileInput.click());

  const railSpacer = document.createElement('div');
  railSpacer.className = 'composer-rail-spacer';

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

  const sendHit = document.createElement('button');
  sendHit.type = 'button';
  sendHit.className = 'composer-send-hit';
  sendHit.hidden = true;
  sendHit.setAttribute('aria-label', t('chat.send_message'));
  const sendDisc = document.createElement('span');
  sendDisc.className = 'composer-send-disc';
  sendHit.appendChild(sendDisc);
  sendHit.addEventListener('click', () => { void handlePrimaryAction(); });

  actionRail.append(plusBtn, railSpacer, speedoBtn, sendHit);
  composerBody.append(editorWrap, actionRail);
  composerShell.append(inlineHeader, attachStrip, composerBody, fileInput);
  composerFrame.append(popoverEl, editBanner, composerShell);
  composerHost.appendChild(composerFrame);

  mountEl.append(timelineScroll, bottomGradientMask, scrollBottomFab, popoverBackdrop, composerHost);

  // Clicking on the transcript while composer is empty collapses it smoothly back to 86% idle capsule!
  timelineScroll.addEventListener('pointerdown', () => {
    dismissContextMenu();
    if (ctx.popoverMode) closePopover();
    if (ctx.composerExpanded && !ctx.composerFullscreen && !ctx.draftText.trim() && !ctx.attachments.length && !ctx.editingRequestId) {
      ctx.composerExpanded = false;
      textarea.blur();
      renderComposerControls();
    }
  });

  // Scroll tracking for smart follow-tail + ScrollToBottomFab + load-older
  timelineScroll.addEventListener('scroll', () => {
    const distFromBottom = timelineScroll.scrollHeight - timelineScroll.scrollTop - timelineScroll.clientHeight;
    ctx.followTail = distFromBottom < 72;
    scrollBottomFab.hidden = ctx.followTail || timelineScroll.scrollHeight <= timelineScroll.clientHeight + 120;
    if (timelineScroll.scrollTop < 80 && ctx.hasOlder && !ctx.loadingOlder && ctx.sessionId) {
      void loadOlderEvents();
    }
  }, { passive: true });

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
      title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || (ctx.sessionId ? '对话' : '新会话'),
      runStatus: ctx.runStatus,
      stepCount: ctx.stepTraces.length,
      fileCount: ctx.changedFiles.length,
      pendingApprovalsCount: ctx.pendingApprovals.length,
      activeRunId: ctx.activeRunId,
    });
  }

  // ---- Runtime / Tools Catalog ----
  async function loadToolsCatalog() {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    try {
      const res = await transport.fetch('/api/tools', { method: 'GET', lane: 'bg' });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data?.tools) ? data.tools : [];
      if (list.length) {
        ctx.toolsCatalog = list;
        if (!ctx.selectedTool) ctx.selectedTool = ctx.sessionMeta?.tool || list[0].id || 'codex';
        renderComposerControls();
        if (ctx.popoverMode) renderPopover();
      }
    } catch {}
  }

  function getSelectedToolMeta() {
    return ctx.toolsCatalog.find((t) => t.id === (ctx.selectedTool || ctx.sessionMeta?.tool)) || ctx.toolsCatalog[0] || null;
  }

  function getSelectedModelMeta() {
    const tool = getSelectedToolMeta();
    const models = Array.isArray(tool?.models) ? tool.models : [];
    const targetId = ctx.selectedModel || ctx.sessionMeta?.model;
    return models.find((m) => m.id === targetId) || models[0] || null;
  }

  function getEffortFraction() {
    const levels = normalizeEffortLevels(getSelectedModelMeta());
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
    const expanded = ctx.composerExpanded || ctx.composerFullscreen || hasContent || Boolean(ctx.popoverMode);

    composerShell.dataset.expanded = expanded ? 'true' : 'false';
    composerShell.dataset.fullscreen = ctx.composerFullscreen ? 'true' : 'false';
    composerShell.dataset.hasRightAction = showSendAction ? 'true' : 'false';
    editBanner.hidden = !ctx.editingRequestId;

    // Inline / fullscreen expand button when >= 4 lines or in fullscreen
    const lineCount = ctx.draftText.split('\n').length;
    const showInlineHeader = ctx.composerFullscreen || (expanded && (lineCount >= FULLSCREEN_LINE_THRESHOLD || textarea.scrollHeight >= 110));
    inlineHeader.hidden = !showInlineHeader;
    fsTitle.textContent = ctx.composerFullscreen ? t('chat.edit_message') : '';
    fsToggleBtn.replaceChildren(createIconSvg(ctx.composerFullscreen ? 'compress' : 'expand', 15));

    // Keep dynamic placeholder & aria-labels synced with active locale
    textarea.placeholder = t('chat.composer_prompt');
    editBannerText.textContent = t('chat.editing_banner');
    editCancelBtn.textContent = t('chat.cancel');

    // Speedometer ONLY appears in expanded state (exact Android AgentComposer!)
    speedoBtn.hidden = !expanded || ctx.composerFullscreen;
    if (!speedoBtn.hidden) {
      speedoBtn.replaceChildren(createSpeedometerSvg(getEffortFraction()));
    }

    // Send/Stop button ONLY appears when hasContent || working (exact Android AnimatedVisibility!)
    sendHit.hidden = !showSendAction;
    sendHit.disabled = ctx.sending;
    sendDisc.classList.toggle('is-stop', showStop);
    sendDisc.replaceChildren();
    if (showStop) {
      const sq = document.createElement('span');
      sq.className = 'stop-square';
      sendDisc.appendChild(sq);
      sendHit.setAttribute('aria-label', t('chat.stop_generating'));
      sendHit.title = t('chat.stop_generating');
    } else {
      sendDisc.appendChild(createIconSvg('triangle-send', expanded ? 18 : 16));
      sendHit.setAttribute('aria-label', t('chat.send_message'));
      sendHit.title = t('chat.send_message');
    }

    syncComposerHeight();
    renderAttachmentDrafts();
  }

  function openPopover(mode = 'effort') {
    ctx.composerExpanded = true;
    ctx.popoverMode = mode;
    popoverBackdrop.hidden = false;
    popoverEl.hidden = false;
    if (!ctx.toolsCatalog.length) void loadToolsCatalog();
    renderComposerControls();
    renderPopover();
  }

  function closePopover() {
    if (!ctx.popoverMode) return;
    ctx.popoverMode = null;
    popoverBackdrop.hidden = true;
    popoverEl.hidden = true;
  }

  function renderPopover() {
    popoverEl.replaceChildren();
    if (!ctx.popoverMode) return;

    const toolMeta = getSelectedToolMeta();
    const modelMeta = getSelectedModelMeta();
    const effortLevels = normalizeEffortLevels(modelMeta);

    if (ctx.popoverMode === 'effort') {
      const curIdx = Math.max(0, effortLevels.findIndex((l) => l.id.toLowerCase() === String(ctx.selectedEffort || 'medium').toLowerCase()));
      const curLevel = effortLevels[curIdx] || effortLevels[0];

      // 1. Thinking Effort Header + Stepped Slider (EffortSliderPopover parity)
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
        const sliderWrap = document.createElement('div');
        sliderWrap.className = 'effort-slider-wrap';
        const range = document.createElement('input');
        range.type = 'range';
        range.className = 'effort-range';
        range.min = '0';
        range.max = String(effortLevels.length - 1);
        range.step = '1';
        range.value = String(curIdx);
        range.setAttribute('aria-label', t('chat.thinking_effort'));
        range.addEventListener('input', () => {
          const next = effortLevels[Number(range.value)] || effortLevels[0];
          if (!next) return;
          ctx.selectedEffort = next.id;
          sup.textContent = next.label;
          speedoBtn.replaceChildren(createSpeedometerSvg(getEffortFraction()));
        });
        range.addEventListener('change', () => {
          void persistSessionRuntime({ effort: ctx.selectedEffort });
        });

        const stops = document.createElement('div');
        stops.className = 'effort-stops-row';
        for (const lv of effortLevels) {
          const s = document.createElement('span');
          s.textContent = lv.label;
          stops.appendChild(s);
        }
        sliderWrap.append(range, stops);
        popoverEl.appendChild(sliderWrap);
      }

      // 2. Model Row -> opens Models picker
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
      for (const modeId of RISK_MODE_IDS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `risk-mode-btn${(ctx.selectedRiskMode || 'recommended') === modeId ? ' is-selected' : ''}`;
        btn.textContent = t(`chat.risk.${modeId}`);
        btn.addEventListener('click', () => {
          ctx.selectedRiskMode = modeId;
          void persistSessionRuntime({ riskMode: modeId, permissionMode: modeId });
          renderPopover();
        });
        riskGrid.appendChild(btn);
      }
      popoverEl.appendChild(riskGrid);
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
      backBtn.append(createIconSvg('chevron-left', 14), document.createTextNode(toolMeta?.label || t('chat.choose_model')));
      backBtn.addEventListener('click', () => {
        ctx.popoverMode = ctx.toolsCatalog.length > 1 ? 'tools' : 'effort';
        renderPopover();
      });
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'text-action-btn';
      closeBtn.textContent = t('nav.back');
      closeBtn.addEventListener('click', () => {
        ctx.popoverMode = 'effort';
        renderPopover();
      });
      head.append(backBtn, closeBtn);
      popoverEl.appendChild(head);

      const list = document.createElement('div');
      list.className = 'picker-list';
      const models = Array.isArray(toolMeta?.models) ? toolMeta.models : [];
      if (!models.length) {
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
          if (selected) opt.appendChild(createIconSvg('check', 16));
          opt.addEventListener('click', () => {
            ctx.selectedModel = m.id;
            void persistSessionRuntime({ model: m.id });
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
      back.textContent = t('nav.back');
      back.addEventListener('click', () => { ctx.popoverMode = 'effort'; renderPopover(); });
      head.append(title, back);
      popoverEl.appendChild(head);

      const list = document.createElement('div');
      list.className = 'picker-list';
      for (const t of ctx.toolsCatalog) {
        const selected = (ctx.selectedTool || toolMeta?.id) === t.id;
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.className = `picker-option${selected ? ' is-selected' : ''}`;
        const lbl = document.createElement('span');
        lbl.textContent = t.label || t.id;
        opt.appendChild(lbl);
        if (selected) opt.appendChild(createIconSvg('check', 16));
        opt.addEventListener('click', () => {
          ctx.selectedTool = t.id;
          const firstModel = t.models?.[0]?.id || '';
          ctx.selectedModel = firstModel;
          ctx.popoverMode = 'models';
          renderComposerControls();
          renderPopover();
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
      name.textContent = att.uploading ? `上传中… ${att.originalName}` : att.originalName;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-draft-rm';
      rm.setAttribute('aria-label', '移除附件');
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
        onToast?.('单次最多添加 8 个附件');
        break;
      }
      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : '';
      ctx.attachments.push({
        localId: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        originalName: file.name || 'attachment',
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

  async function uploadAttachments(sessionId) {
    const transport = getTransport?.();
    if (!transport || !ctx.attachments.length) return [];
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
      const intentRes = await transport.fetch('/api/assets/upload-intents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          originalName: att.originalName,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
        }),
      });
      if (!intentRes.ok) throw new Error(`附件上传准备失败 (${intentRes.status})`);
      const intent = await intentRes.json();
      const uploadUrl = intent?.upload?.url || intent?.uploadUrl;
      const assetId = intent?.asset?.id || intent?.assetId;
      if (!uploadUrl || !assetId) throw new Error('附件上传响应无效');

      const putRes = await transport.fetch(uploadUrl, {
        method: intent?.upload?.method || 'PUT',
        headers: { 'Content-Type': att.mimeType || 'application/octet-stream' },
        body: att.file,
      });
      if (!putRes.ok) throw new Error(`附件上传失败 (${putRes.status})`);

      const finRes = await transport.fetch(`/api/assets/${encodeURIComponent(assetId)}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      if (!finRes.ok) throw new Error(`附件校验失败 (${finRes.status})`);
      att.assetId = assetId;
      att.uploading = false;
      uploaded.push({
        assetId,
        originalName: att.originalName,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
      });
    }
    return uploaded;
  }

  // ---- Session Data Loading & Delta Polling ----
  function applySnapshot(data) {
    if (data?.session) ctx.sessionMeta = data.session;
    const rawEvents = Array.isArray(data?.events) ? data.events : [];
    ctx.events = rawEvents;
    ctx.latestSeq = Number(data?.latestSeq) || rawEvents.reduce((m, e) => Math.max(m, eventSeq(e)), 0);
    ctx.earliestSeq = rawEvents.length ? eventSeq(rawEvents[0]) : 0;
    ctx.hasOlder = Boolean(data?.hasOlder || data?.hasMoreBefore);

    const activeRun = data?.activeRun || data?.run || null;
    ctx.activeRunId = activeRun?.id || activeRun?.runId || '';
    ctx.runStartedAt = activeRun?.startedAt ? Date.parse(activeRun.startedAt) || 0 : 0;

    const approvals = [];
    if (Array.isArray(data?.pendingApprovals)) approvals.push(...data.pendingApprovals);
    else if (data?.pendingApproval) approvals.push(data.pendingApproval);
    ctx.pendingApprovals = approvals.filter(Boolean);

    const statusRaw = String(activeRun?.status || data?.session?.status || 'idle').toLowerCase();
    if (ctx.pendingApprovals.length > 0 || statusRaw.includes('approval') || statusRaw === 'waiting' || statusRaw === 'waiting_user') {
      ctx.runStatus = 'waiting';
    } else if (statusRaw === 'running' || statusRaw === 'working' || statusRaw === 'streaming' || statusRaw === 'active' || statusRaw === 'queued') {
      ctx.runStatus = 'running';
    } else if (statusRaw === 'failed' || statusRaw === 'error') {
      ctx.runStatus = 'failed';
    } else {
      ctx.runStatus = 'idle';
      ctx.streamingText = '';
    }

    if (ctx.sessionMeta?.tool) ctx.selectedTool = ctx.sessionMeta.tool;
    if (ctx.sessionMeta?.model) ctx.selectedModel = ctx.sessionMeta.model;
    if (ctx.sessionMeta?.effort) ctx.selectedEffort = ctx.sessionMeta.effort;
    if (ctx.sessionMeta?.riskMode || ctx.sessionMeta?.permissionMode) {
      ctx.selectedRiskMode = ctx.sessionMeta.riskMode || ctx.sessionMeta.permissionMode;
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
    for (const ev of ctx.events) {
      const type = String(ev?.type || '').toLowerCase();
      if (type === 'tool_use' || type === 'operation' || type === 'thinking_block' || type === 'collapsed_block') {
        const title = ev.title || ev.toolName || ev.name || ev.summary || (type.includes('think') ? '思考过程' : '工具调用');
        traces.push({ title: String(title), status: ev.status || 'completed' });
      }
      const fp = ev?.filePath || ev?.path || ev?.file;
      if (typeof fp === 'string' && fp.trim()) files.add(fp.trim());
      if (Array.isArray(ev?.changedFiles)) {
        for (const f of ev.changedFiles) {
          if (typeof f === 'string') files.add(f);
          else if (f?.path) files.add(f.path);
        }
      }
    }
    ctx.stepTraces = traces.slice(-30);
    ctx.changedFiles = [...files].slice(-40);
  }

  function reconcileOptimisticTurns() {
    if (!ctx.optimisticTurns.length) return;
    const confirmedReqs = new Set(ctx.events.map((e) => e.requestId).filter(Boolean));
    const confirmedTexts = new Set(
      ctx.events
        .filter((e) => e.role === 'user' || e.type === 'user_message')
        .map((e) => extractEventText(e).trim()),
    );
    ctx.optimisticTurns = ctx.optimisticTurns.filter((t) =>
      !confirmedReqs.has(t.requestId) && !confirmedTexts.has(t.text.trim()),
    );
  }

  async function openSession(sessionId) {
    const transport = getTransport?.();
    ctx.sessionId = String(sessionId || '');
    ctx.events = [];
    ctx.latestSeq = 0;
    ctx.earliestSeq = 0;
    ctx.hasOlder = false;
    ctx.loadError = '';
    ctx.streamingText = '';
    ctx.pendingApprovals = [];
    ctx.optimisticTurns = [];
    ctx.editingRequestId = '';
    ctx.runStatus = 'idle';
    ctx.followTail = true;
    ctx.composerExpanded = false;
    ctx.composerFullscreen = false;
    closePopover();
    dismissContextMenu();
    stopPolling();

    if (!ctx.sessionId) {
      ctx.sessionMeta = null;
      ctx.loadingInitial = false;
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      void loadToolsCatalog();
      return;
    }

    if (!transport?.isRealtimeConnected?.()) {
      ctx.loadError = '尚未连接到电脑，请先选择在线电脑。';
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
      if (!res.ok) throw new Error(`加载会话失败 (${res.status})`);
      const data = await res.json();
      ctx.loadingInitial = false;
      applySnapshot(data);
      scrollToBottom(false);
    } catch (err) {
      ctx.loadingInitial = false;
      ctx.loadError = err?.message || '无法读取会话记录';
      renderTimeline();
    }
  }

  async function loadOlderEvents() {
    const transport = getTransport?.();
    if (!ctx.sessionId || !ctx.hasOlder || ctx.loadingOlder || !ctx.earliestSeq || !transport?.isRealtimeConnected?.()) return;
    ctx.loadingOlder = true;
    const prevHeight = timelineScroll.scrollHeight;
    const prevTop = timelineScroll.scrollTop;
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(ctx.sessionId)}/events?filter=visible&direction=before&beforeSeq=${ctx.earliestSeq}&limit=40`,
        { method: 'GET', lane: 'bulk' },
      );
      if (!res.ok) return;
      const data = await res.json();
      const older = Array.isArray(data?.events) ? data.events : [];
      if (older.length) {
        const seen = new Set(ctx.events.map((e) => e.id || eventSeq(e)));
        const fresh = older.filter((e) => !seen.has(e.id || eventSeq(e)));
        ctx.events = [...fresh, ...ctx.events];
        ctx.earliestSeq = eventSeq(ctx.events[0]) || ctx.earliestSeq;
      }
      ctx.hasOlder = Boolean(data?.hasMore || data?.hasOlder || older.length >= 40);
      renderTimeline();
      requestAnimationFrame(() => {
        const deltaH = timelineScroll.scrollHeight - prevHeight;
        timelineScroll.scrollTop = prevTop + Math.max(0, deltaH);
      });
    } catch {
    } finally {
      ctx.loadingOlder = false;
    }
  }

  async function fetchDelta() {
    const transport = getTransport?.();
    if (!ctx.sessionId || ctx.deltaInFlight || !transport?.isRealtimeConnected?.()) return;
    ctx.deltaInFlight = true;
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(ctx.sessionId)}/events/delta?filter=visible&afterSeq=${ctx.latestSeq}`,
        { method: 'GET', lane: 'bg' },
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data?.snapshot || data?.resetRequired) {
        applySnapshot(data.snapshot || data);
        return;
      }
      const incoming = Array.isArray(data?.events) ? data.events : [];
      if (incoming.length) {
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
      if (Array.isArray(data?.pendingApprovals)) ctx.pendingApprovals = data.pendingApprovals;
      else if (data?.pendingApproval !== undefined) {
        ctx.pendingApprovals = data.pendingApproval ? [data.pendingApproval] : [];
      }
      const activeRun = data?.activeRun || data?.run || null;
      if (activeRun) ctx.activeRunId = activeRun.id || activeRun.runId || ctx.activeRunId;
      const statusRaw = String(activeRun?.status || data?.status || data?.session?.status || '').toLowerCase();
      if (ctx.pendingApprovals.length > 0 || statusRaw.includes('approval') || statusRaw === 'waiting' || statusRaw === 'waiting_user') {
        ctx.runStatus = 'waiting';
      } else if (statusRaw === 'running' || statusRaw === 'working' || statusRaw === 'streaming' || statusRaw === 'active' || statusRaw === 'queued') {
        ctx.runStatus = 'running';
      } else if (statusRaw === 'failed' || statusRaw === 'error') {
        ctx.runStatus = 'failed';
      } else if (statusRaw === 'completed' || statusRaw === 'idle' || statusRaw === 'cancelled' || activeRun === null) {
        ctx.runStatus = 'idle';
        ctx.streamingText = '';
      }
      deriveRunArtifactsFromEvents();
      reconcileOptimisticTurns();
      updatePolling();
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      if (ctx.followTail) scrollToBottom(false);
    } catch {
    } finally {
      ctx.deltaInFlight = false;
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

  // ---- Send / Cancel / Regenerate / Approval ----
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
        onToast?.('已停止运行');
        void fetchDelta();
      }
    } catch (err) {
      onToast?.(err?.message || '停止失败');
    }
  }

  async function sendCurrentMessage({ overrideText = null, overrideEditTarget = '' } = {}) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) {
      onToast?.('请先连接一台在线电脑');
      return;
    }
    const text = (overrideText !== null ? overrideText : ctx.draftText).trim();
    const hadAttachments = overrideText === null && ctx.attachments.length > 0;
    if (!text && !hadAttachments) return;
    if (ctx.sending) return;

    ctx.sending = true;
    closePopover();
    ctx.composerFullscreen = false;
    ctx.composerExpanded = false;
    renderComposerControls();

    try {
      if (!ctx.sessionId) {
        const projectId = getActiveProjectId?.() || '';
        const createRes = await transport.fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...(projectId ? { projectId } : {}),
            ...(ctx.selectedTool ? { tool: ctx.selectedTool } : {}),
            ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
          }),
        });
        if (!createRes.ok) throw new Error(`新建会话失败 (${createRes.status})`);
        const created = await createRes.json();
        ctx.sessionMeta = created?.session || created;
        ctx.sessionId = ctx.sessionMeta?.id || created?.id || '';
        if (!ctx.sessionId) throw new Error('未能获取新会话 ID');
      }

      const uploadedAttachments = hadAttachments ? await uploadAttachments(ctx.sessionId) : [];
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const editTarget = overrideEditTarget || ctx.editingRequestId;

      ctx.optimisticTurns.push({
        requestId,
        text,
        attachments: uploadedAttachments,
        createdAt: Date.now(),
      });
      if (overrideText === null) {
        ctx.draftText = '';
        ctx.editingRequestId = '';
        textarea.value = '';
        for (const a of ctx.attachments) {
          if (a.previewUrl) try { URL.revokeObjectURL(a.previewUrl); } catch {}
        }
        ctx.attachments = [];
      }
      ctx.runStatus = 'running';
      ctx.followTail = true;
      syncComposerHeight();
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      scrollToBottom(true);

      const endpoint = editTarget
        ? `/api/sessions/${encodeURIComponent(ctx.sessionId)}/resend-edited`
        : `/api/sessions/${encodeURIComponent(ctx.sessionId)}/messages`;

      const payload = {
        text,
        requestId,
        ...(editTarget ? { targetRequestId: editTarget } : {}),
        ...(uploadedAttachments.length ? { attachments: uploadedAttachments } : {}),
        ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
        ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
        ...(ctx.selectedRiskMode ? { riskMode: ctx.selectedRiskMode, permissionMode: ctx.selectedRiskMode } : {}),
      };

      const sendRes = await transport.fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': requestId },
        body: JSON.stringify(payload),
      });
      if (!sendRes.ok) {
        const err = await sendRes.json().catch(() => ({}));
        throw new Error(err?.error || `发送失败 (${sendRes.status})`);
      }
      const respData = await sendRes.json().catch(() => ({}));
      if (respData?.run?.id) ctx.activeRunId = respData.run.id;
      updatePolling();
      setTimeout(() => { void fetchDelta(); }, 450);
      onCatalogDirty?.();
    } catch (err) {
      ctx.optimisticTurns = [];
      ctx.runStatus = 'idle';
      onToast?.(err?.message || '发送失败');
      notifyOuterState();
      renderTimeline();
    } finally {
      ctx.sending = false;
      renderComposerControls();
    }
  }

  async function submitApproval(approval, decision) {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    const runId = approval.runId || ctx.activeRunId;
    if (!runId || !approval.approvalId) return;
    try {
      const res = await transport.fetch(
        `/api/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approval.approvalId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            requestId: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          }),
        },
      );
      if (!res.ok && res.status !== 404 && res.status !== 409) {
        throw new Error(`提交审批失败 (${res.status})`);
      }
      ctx.pendingApprovals = ctx.pendingApprovals.filter((a) => a.approvalId !== approval.approvalId);
      onToast?.(decision === 'deny' ? '已拒绝' : '已批准');
      void fetchDelta();
      onCatalogDirty?.();
    } catch (err) {
      onToast?.(err?.message || '审批提交失败');
    }
  }

  // ---- User Bubble Long-Press / Right-Click Context Menu (AgentoDropdownMenu) ----
  function dismissContextMenu() {
    if (ctx.activeContextMenu) {
      ctx.activeContextMenu.remove();
      ctx.activeContextMenu = null;
    }
  }

  function openUserBubbleContextMenu(anchorRect, { text, requestId }) {
    dismissContextMenu();
    const wrap = document.createElement('div');
    const backdrop = document.createElement('div');
    backdrop.className = 'bubble-context-backdrop';
    backdrop.addEventListener('click', dismissContextMenu);

    const menu = document.createElement('div');
    menu.className = 'bubble-context-menu';
    const menuWidth = 176;
    const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, anchorRect.right - menuWidth));
    const top = Math.max(64, Math.min(window.innerHeight - 130, anchorRect.bottom + 6));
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

  // ---- Render TurnTimelineView ----
  function renderTimeline() {
    timelineInner.replaceChildren();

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
      const comp = getActiveComputer?.();
      const empty = document.createElement('div');
      empty.className = 'chat-ready-empty';
      const h = document.createElement('h2');
      h.className = 'chat-ready-title';
      h.textContent = t('chat.composer_prompt');
      const sub = document.createElement('p');
      sub.className = 'muted-copy';
      sub.textContent = comp
        ? t('chat.empty_sub_connected', { name: comp.alias || comp.instanceId })
        : t('chat.empty_sub_idle');
      empty.append(h, sub);
      timelineInner.appendChild(empty);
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

    const hiddenTypes = new Set([
      'approval_request', 'approval_response', 'privileged_batch_request', 'privileged_batch_response',
      'privileged_exec_result', 'approved_action_batch_request', 'approved_action_batch_response',
      'approved_action_state', 'run_regenerate', 'run_terminal', 'context_barrier',
    ]);

    // Find index of the very last assistant message so only the final reply gets full AgentMessageActionBar
    let lastAssistantIdx = -1;
    let lastUserTurn = null;
    ctx.events.forEach((ev, i) => {
      const type = String(ev?.type || '').toLowerCase();
      if (hiddenTypes.has(type)) return;
      const role = String(ev?.role || (type === 'user_message' ? 'user' : 'assistant')).toLowerCase();
      if (role === 'user' && extractEventText(ev).trim()) {
        lastUserTurn = { text: extractEventText(ev), requestId: ev.requestId || '' };
      } else if (role !== 'system' && type !== 'status' && !['thinking_block', 'collapsed_block', 'thinking', 'reasoning', 'tool_use', 'tool_result', 'operation'].includes(type)) {
        if (extractEventText(ev).trim() || (Array.isArray(ev?.attachments) && ev.attachments.length)) {
          lastAssistantIdx = i;
        }
      }
    });

    let processBuffer = [];
    const flushProcessBuffer = (groupKey) => {
      if (!processBuffer.length) return;
      const items = processBuffer;
      processBuffer = [];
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
          } else {
            const line = document.createElement('div');
            line.className = 'process-op-line';
            const title = pEv.summary || pEv.title || pEv.toolName || pEv.name || detailText.split('\n')[0] || '执行操作';
            line.textContent = String(title).slice(0, 140);
            list.appendChild(line);
          }
        });
        wrap.appendChild(list);
      }
      timelineInner.appendChild(wrap);
    };

    ctx.events.forEach((ev, idx) => {
      const type = String(ev?.type || '').toLowerCase();
      if (hiddenTypes.has(type)) return;
      const role = String(ev?.role || (type === 'user_message' ? 'user' : 'assistant')).toLowerCase();
      const text = extractEventText(ev);
      const attachments = Array.isArray(ev?.attachments) ? ev.attachments : [];

      if (type === 'thinking_block' || type === 'collapsed_block' || type === 'thinking' || type === 'reasoning'
        || type === 'tool_use' || type === 'tool_result' || type === 'operation') {
        processBuffer.push(ev);
        return;
      }

      if (type === 'status' || role === 'system') {
        if (!text.trim()) return;
        flushProcessBuffer(`proc-${idx}`);
        const notice = document.createElement('div');
        notice.className = `timeline-notice${String(ev.level || ev.status || '').includes('err') || String(ev.status || '').includes('fail') ? ' is-error' : ''}`;
        notice.textContent = text;
        timelineInner.appendChild(notice);
        return;
      }

      if (role === 'user') {
        flushProcessBuffer(`proc-${idx}`);
        if (!text.trim() && !attachments.length) return;
        timelineInner.appendChild(buildUserBubble({
          id: ev.id || `u-${idx}`,
          requestId: ev.requestId || '',
          text,
          attachments,
        }));
        return;
      }

      if (!text.trim() && !attachments.length) return;
      flushProcessBuffer(`proc-${idx}`);
      const isFinalReply = idx === lastAssistantIdx && ctx.runStatus !== 'running' && ctx.runStatus !== 'waiting' && !ctx.streamingText;
      timelineInner.appendChild(buildAssistantBlock({
        text,
        attachments,
        showActionBar: isFinalReply,
        lastUserTurn: isFinalReply ? lastUserTurn : null,
      }));
    });
    flushProcessBuffer('proc-tail');

    for (const opt of ctx.optimisticTurns) {
      timelineInner.appendChild(buildUserBubble({
        id: opt.requestId,
        requestId: opt.requestId,
        text: opt.text,
        attachments: opt.attachments,
        pending: true,
      }));
    }

    if (ctx.streamingText) {
      timelineInner.appendChild(buildAssistantBlock({ text: ctx.streamingText, showActionBar: false }));
    } else if (ctx.runStatus === 'running') {
      const live = document.createElement('div');
      live.className = 'live-thinking-row';
      const dot = document.createElement('span');
      dot.className = 'status-dot running';
      const txt = document.createElement('span');
      txt.textContent = ctx.stepTraces.length
        ? ctx.stepTraces[ctx.stepTraces.length - 1].title
        : t('chat.processing');
      live.append(dot, txt);
      timelineInner.appendChild(live);
    }

    for (const apr of ctx.pendingApprovals) {
      timelineInner.appendChild(buildApprovalCard(apr));
    }
  }

  function buildUserBubble({ id, requestId, text, attachments = [], pending = false }) {
    const row = document.createElement('div');
    row.className = `turn-user-row${pending ? ' is-pending' : ''}`;

    if (attachments.length) {
      row.appendChild(buildAttachmentsStrip(attachments));
    }

    if (text || !attachments.length) {
      const bubble = document.createElement('div');
      bubble.className = 'turn-user-bubble';
      bubble.title = '长按或右键可复制 / 编辑重发';

      const body = document.createElement('div');
      body.className = 'turn-user-text';
      body.textContent = text;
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
          openUserBubbleContextMenu(bubble.getBoundingClientRect(), { text, requestId });
        });
        let pressTimer = null;
        bubble.addEventListener('touchstart', () => {
          pressTimer = setTimeout(() => {
            pressTimer = null;
            openUserBubbleContextMenu(bubble.getBoundingClientRect(), { text, requestId });
          }, 480);
        }, { passive: true });
        bubble.addEventListener('touchend', () => { if (pressTimer) clearTimeout(pressTimer); }, { passive: true });
        bubble.addEventListener('touchmove', () => { if (pressTimer) clearTimeout(pressTimer); }, { passive: true });
      }

      row.appendChild(bubble);
    }

    return row;
  }

  function buildAssistantBlock({ text, attachments = [], showActionBar = false, lastUserTurn = null }) {
    const block = document.createElement('div');
    block.className = 'turn-assistant-block';

    if (text) {
      const prose = document.createElement('div');
      prose.className = 'turn-assistant-prose';
      renderMarkdownInto(prose, text, (msg) => onToast?.(msg));
      block.appendChild(prose);
    }

    if (attachments.length) {
      block.appendChild(buildAttachmentsStrip(attachments));
    }

    // Exact Android AgentMessageActionBar: 32px circular tinted discs (Copy + Regenerate)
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

      if (lastUserTurn?.text) {
        bar.appendChild(makeAction('refresh', t('chat.regenerate'), () => {
          void sendCurrentMessage({
            overrideText: lastUserTurn.text,
            overrideEditTarget: lastUserTurn.requestId || '',
          });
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
      const name = att.originalName || att.filename || att.name || '附件';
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
          createIconSvg('folder', 14),
          document.createTextNode(`${name}${att.sizeBytes ? ` (${formatFileSize(att.sizeBytes)})` : ''}`),
        );
        if (url && transport?.downloadFile) {
          chip.addEventListener('click', () => {
            void transport.downloadFile(url, name).catch((err) => onToast?.(err?.message || '下载失败'));
          });
        }
        strip.appendChild(chip);
      }
    }
    return strip;
  }

  function buildApprovalCard(apr) {
    const card = document.createElement('div');
    card.className = 'approval-card';

    const head = document.createElement('div');
    head.className = 'approval-card-head';
    head.append(createIconSvg('shield', 18), document.createTextNode(apr.title || t('chat.approval_title')));
    card.appendChild(head);

    if (apr.summary || apr.description || apr.reason) {
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.style.margin = '0';
      p.textContent = apr.summary || apr.description || apr.reason;
      card.appendChild(p);
    }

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

  async function persistSessionRuntime(patch) {
    const transport = getTransport?.();
    if (!ctx.sessionId || !transport?.isRealtimeConnected?.()) return;
    try {
      await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    } catch {}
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
    openEffortPopover() {
      openPopover('effort');
    },
    rerenderLocale() {
      scrollBottomFab.setAttribute('aria-label', t('chat.scroll_bottom'));
      plusBtn.title = t('chat.add_attachment');
      plusBtn.setAttribute('aria-label', t('chat.add_attachment'));
      speedoBtn.title = t('chat.thinking_effort');
      speedoBtn.setAttribute('aria-label', t('chat.thinking_effort'));
      fsToggleBtn.title = t('chat.fullscreen_edit');
      fsToggleBtn.setAttribute('aria-label', t('chat.fullscreen_edit'));
      renderComposerControls();
      if (ctx.popoverMode) renderPopover();
      renderTimeline();
    },
    refresh() { return fetchDelta(); },
    cancelRun: cancelCurrentRun,
    compactSession: compactCurrentSession,
    handleRealtimeEvent,
    getRunDetails() {
      return {
        sessionId: ctx.sessionId,
        projectId: ctx.sessionMeta?.projectId || getActiveProjectId?.() || '',
        projectName: resolveProjectName(),
        title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || t('chat.new_conversation'),
        runStatus: ctx.runStatus,
        activeRunId: ctx.activeRunId,
        runStartedAt: ctx.runStartedAt,
        stepTraces: [...ctx.stepTraces],
        changedFiles: [...ctx.changedFiles],
        pendingApprovals: [...ctx.pendingApprovals],
      };
    },
    destroy() {
      stopPolling();
      closePopover();
      dismissContextMenu();
    },
  };
}
