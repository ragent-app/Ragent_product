// Native Android-Parity ChatSurface (TurnTimeline + TaskComposer + RunDetails + Approvals + Attachments)
// Zero iframe, zero legacy WebUI split — speaks directly to the remote computer over E2E RagentTransport.

import { createIconSvg } from './icons.js';

const LONG_USER_MSG_THRESHOLD = 360;
const PAGE_LIMIT = 50;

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
    const children = [...node.childNodes];
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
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
      // Enhance fenced code blocks with crisp copy button
      for (const pre of container.querySelectorAll('pre')) {
        const wrap = document.createElement('div');
        wrap.className = 'md-code-wrap';
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'md-code-copy';
        copyBtn.title = '复制代码';
        copyBtn.append(createIconSvg('copy', 14), document.createTextNode('复制'));
        const codeText = pre.textContent || '';
        copyBtn.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(codeText);
            onCopy?.('已复制代码');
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

// ---- Event Normalization (matching timeline-projector.js & Android TurnTimeline) ----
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

function formatClockTime(value) {
  if (!value) return '';
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return n > 0 ? `${n} B` : '';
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
  onOpenSheet,
  onCloseSheet,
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

    // Active run / live stream state
    runStatus: 'idle', // idle | running | waiting | failed | completed
    activeRunId: '',
    runStartedAt: 0,
    streamingText: '',
    pendingApprovals: [],
    pendingQuestions: [],
    stepTraces: [],
    changedFiles: [],
    optimisticTurns: [],

    // Composer state
    draftText: '',
    attachments: [], // { localId, file, originalName, mimeType, sizeBytes, assetId, uploading, previewUrl }
    sending: false,
    editingRequestId: '',
    composerExpanded: false,
    toolsCatalog: [],
    selectedTool: '',
    selectedModel: '',
    selectedEffort: '',
    selectedPermissionMode: '',

    // UI state
    followTail: true,
    expandedUserMsgs: new Set(),
    expandedProcessGroups: new Set(),
    pollTimer: null,
    deltaInFlight: false,
  };

  void ensureMarkedLoaded();

  // ---- Build Permanent Native Chat DOM Structure ----
  mountEl.replaceChildren();
  mountEl.className = 'native-chat-root';

  const timelineScroll = document.createElement('div');
  timelineScroll.className = 'chat-timeline-scroll pane-scroll';

  const timelineInner = document.createElement('div');
  timelineInner.className = 'chat-timeline-inner';
  timelineScroll.appendChild(timelineInner);

  const jumpTailBtn = document.createElement('button');
  jumpTailBtn.type = 'button';
  jumpTailBtn.className = 'jump-tail-pill frosted-pill';
  jumpTailBtn.hidden = true;
  jumpTailBtn.append(createIconSvg('chevron-down', 16), document.createTextNode('回到底部'));
  jumpTailBtn.addEventListener('click', () => {
    ctx.followTail = true;
    jumpTailBtn.hidden = true;
    scrollToBottom(true);
  });

  // Android TaskComposer Container
  const composerDock = document.createElement('div');
  composerDock.className = 'task-composer-dock';

  const editBanner = document.createElement('div');
  editBanner.className = 'composer-edit-banner frosted-pill';
  editBanner.hidden = true;
  const editBannerText = document.createElement('span');
  editBannerText.textContent = '正在编辑并重发消息';
  const editCancelBtn = document.createElement('button');
  editCancelBtn.type = 'button';
  editCancelBtn.className = 'text-action-btn';
  editCancelBtn.textContent = '取消';
  editCancelBtn.addEventListener('click', () => {
    ctx.editingRequestId = '';
    ctx.draftText = '';
    textarea.value = '';
    syncComposerHeight();
    renderComposerControls();
  });
  editBanner.append(editBannerText, editCancelBtn);

  const attachStrip = document.createElement('div');
  attachStrip.className = 'composer-attach-strip';
  attachStrip.hidden = true;

  const composerPill = document.createElement('div');
  composerPill.className = 'task-composer-pill';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.multiple = true;
  fileInput.hidden = true;
  fileInput.addEventListener('change', () => {
    const files = [...(fileInput.files || [])];
    fileInput.value = '';
    if (files.length) addAttachmentFiles(files);
  });

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'composer-circle-btn';
  addBtn.title = '添加附件或图片';
  addBtn.setAttribute('aria-label', '添加附件');
  addBtn.appendChild(createIconSvg('new-chat', 20));
  addBtn.addEventListener('click', () => fileInput.click());

  const textarea = document.createElement('textarea');
  textarea.className = 'composer-textarea';
  textarea.rows = 1;
  textarea.placeholder = '给 Ragent 发消息…';
  textarea.setAttribute('aria-label', '输入消息');
  textarea.addEventListener('input', () => {
    ctx.draftText = textarea.value;
    syncComposerHeight();
    renderComposerControls();
  });
  textarea.addEventListener('focus', () => {
    ctx.composerExpanded = true;
    composerPill.classList.add('is-focused');
  });
  textarea.addEventListener('blur', () => {
    composerPill.classList.remove('is-focused');
  });
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.innerWidth >= 768) {
      e.preventDefault();
      void handlePrimaryAction();
    } else if (e.key === 'Escape' && ctx.editingRequestId) {
      ctx.editingRequestId = '';
      renderComposerControls();
    }
  });
  textarea.addEventListener('paste', (e) => {
    const items = [...(e.clipboardData?.items || [])];
    const files = items.filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    if (files.length) addAttachmentFiles(files);
  });

  const settingsChip = document.createElement('button');
  settingsChip.type = 'button';
  settingsChip.className = 'composer-settings-chip';
  settingsChip.title = '模型、思考强度与权限设置';
  settingsChip.addEventListener('click', () => openTaskSettingsSheet());

  const primaryBtn = document.createElement('button');
  primaryBtn.type = 'button';
  primaryBtn.className = 'composer-send-btn';
  primaryBtn.setAttribute('aria-label', '发送');
  primaryBtn.addEventListener('click', () => { void handlePrimaryAction(); });

  const composerMainRow = document.createElement('div');
  composerMainRow.className = 'composer-main-row';
  composerMainRow.append(addBtn, textarea, settingsChip, primaryBtn);

  composerPill.append(attachStrip, composerMainRow, fileInput);
  composerDock.append(editBanner, composerPill);

  mountEl.append(timelineScroll, jumpTailBtn, composerDock);

  // Scroll tracking for smart follow-tail + load-older trigger
  timelineScroll.addEventListener('scroll', () => {
    const distFromBottom = timelineScroll.scrollHeight - timelineScroll.scrollTop - timelineScroll.clientHeight;
    ctx.followTail = distFromBottom < 72;
    jumpTailBtn.hidden = ctx.followTail || timelineScroll.scrollHeight <= timelineScroll.clientHeight + 120;
    if (timelineScroll.scrollTop < 80 && ctx.hasOlder && !ctx.loadingOlder && ctx.sessionId) {
      void loadOlderEvents();
    }
  }, { passive: true });

  function syncComposerHeight() {
    textarea.style.height = 'auto';
    const next = Math.min(144, Math.max(26, textarea.scrollHeight));
    textarea.style.height = `${next}px`;
    composerPill.classList.toggle('is-multiline', next > 36 || ctx.attachments.length > 0);
  }

  function scrollToBottom(smooth = false) {
    requestAnimationFrame(() => {
      timelineScroll.scrollTo({
        top: timelineScroll.scrollHeight,
        behavior: smooth ? 'smooth' : 'auto',
      });
    });
  }

  function notifyOuterState() {
    onSessionStateChange?.({
      sessionId: ctx.sessionId,
      title: ctx.sessionMeta?.title || ctx.sessionMeta?.name || (ctx.sessionId ? '对话' : '新对话'),
      runStatus: ctx.runStatus,
      stepCount: ctx.stepTraces.length,
      fileCount: ctx.changedFiles.length,
      pendingApprovalsCount: ctx.pendingApprovals.length,
      activeRunId: ctx.activeRunId,
    });
  }

  // ---- Tools & Runtime Catalog ----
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
      }
    } catch {}
  }

  function getSelectedToolMeta() {
    return ctx.toolsCatalog.find((t) => t.id === (ctx.selectedTool || ctx.sessionMeta?.tool)) || ctx.toolsCatalog[0] || null;
  }

  function renderComposerControls() {
    editBanner.hidden = !ctx.editingRequestId;
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    // Android parity: force Stop button during waiting approval, or while running with empty draft!
    const showStop = ctx.runStatus === 'waiting' || (isWorking && !hasContent);

    primaryBtn.disabled = ctx.sending || (!showStop && !hasContent);
    primaryBtn.classList.toggle('is-stop', showStop);
    primaryBtn.classList.toggle('is-ready', !showStop && hasContent);
    primaryBtn.replaceChildren();
    if (showStop) {
      const sq = document.createElement('span');
      sq.className = 'stop-square';
      primaryBtn.appendChild(sq);
      primaryBtn.setAttribute('aria-label', '停止运行');
      primaryBtn.title = '停止运行';
    } else {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '19');
      svg.setAttribute('height', '19');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2.3');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p1.setAttribute('d', 'M12 19V5');
      const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p2.setAttribute('d', 'M5 12l7-7 7 7');
      svg.append(p1, p2);
      primaryBtn.appendChild(svg);
      primaryBtn.setAttribute('aria-label', '发送');
      primaryBtn.title = '发送';
    }

    // Settings chip summary
    const toolMeta = getSelectedToolMeta();
    const modelId = ctx.selectedModel || ctx.sessionMeta?.model || '';
    const modelLabel = toolMeta?.models?.find((m) => m.id === modelId)?.label || modelId || toolMeta?.label || '模型';
    settingsChip.replaceChildren();
    settingsChip.appendChild(createIconSvg('sliders', 15));
    const lbl = document.createElement('span');
    lbl.className = 'composer-settings-label';
    lbl.textContent = modelLabel;
    settingsChip.appendChild(lbl);

    // Attachment chips
    attachStrip.replaceChildren();
    attachStrip.hidden = ctx.attachments.length === 0;
    for (const att of ctx.attachments) {
      const chip = document.createElement('div');
      chip.className = 'attach-draft-chip';
      if (att.previewUrl) {
        const img = document.createElement('img');
        img.src = att.previewUrl;
        img.alt = att.originalName;
        img.className = 'attach-draft-thumb';
        chip.appendChild(img);
      }
      const name = document.createElement('span');
      name.className = 'attach-draft-name';
      name.textContent = att.originalName;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'attach-draft-rm';
      rm.appendChild(createIconSvg('close', 12));
      rm.addEventListener('click', () => {
        if (att.previewUrl) try { URL.revokeObjectURL(att.previewUrl); } catch {}
        ctx.attachments = ctx.attachments.filter((a) => a.localId !== att.localId);
        renderComposerControls();
        syncComposerHeight();
      });
      chip.append(name, rm);
      attachStrip.appendChild(chip);
    }
  }

  function addAttachmentFiles(files) {
    for (const file of files) {
      const localId = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const isImage = /^image\//i.test(file.type || '');
      const previewUrl = isImage ? URL.createObjectURL(file) : '';
      ctx.attachments.push({
        localId,
        file,
        originalName: file.name || 'attachment',
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size || 0,
        previewUrl,
        assetId: '',
      });
    }
    renderComposerControls();
    syncComposerHeight();
  }

  // ---- Parse Snapshot & Project Timeline ----
  function applySessionSnapshot(data, { replace = true } = {}) {
    if (data?.session) {
      ctx.sessionMeta = data.session;
      if (!ctx.selectedTool && data.session.tool) ctx.selectedTool = data.session.tool;
      if (!ctx.selectedModel && data.session.model) ctx.selectedModel = data.session.model;
      if (!ctx.selectedEffort && data.session.effort) ctx.selectedEffort = data.session.effort;
      if (!ctx.selectedPermissionMode && (data.session.riskMode || data.session.permissionMode)) {
        ctx.selectedPermissionMode = data.session.riskMode || data.session.permissionMode;
      }
    }

    const incoming = Array.isArray(data?.events) ? data.events : [];
    if (replace) {
      ctx.events = incoming;
    } else if (incoming.length) {
      const map = new Map();
      for (const e of [...ctx.events, ...incoming]) {
        const key = e.id || `seq:${eventSeq(e)}:${e.type}`;
        map.set(key, e);
      }
      ctx.events = [...map.values()].sort((a, b) => eventSeq(a) - eventSeq(b));
    }

    if (Number.isInteger(data?.latestSeq)) {
      ctx.latestSeq = Math.max(ctx.latestSeq, data.latestSeq);
    } else if (ctx.events.length) {
      ctx.latestSeq = Math.max(ctx.latestSeq, eventSeq(ctx.events[ctx.events.length - 1]));
    }
    if (ctx.events.length) {
      ctx.earliestSeq = eventSeq(ctx.events[0]);
      ctx.hasOlder = ctx.earliestSeq > 1;
    }

    // Derive run state, pending approvals, traces, files
    const activityRun = data?.session?.activity?.run || data?.runActivity?.run || data?.activeRun || null;
    const rawState = String(activityRun?.state || data?.session?.status || 'idle').toLowerCase();
    ctx.activeRunId = String(activityRun?.id || activityRun?.runId || '').trim();

    // Pending approvals from snapshot or unresolved approval_request events
    const resolvedIds = new Set();
    const pendingApp = [];
    const traces = [];
    const filesMap = new Map();

    for (const ev of ctx.events) {
      const t = String(ev?.type || '').toLowerCase();
      if (t === 'approval_response' || t === 'approved_action_batch_response' || t === 'privileged_batch_response') {
        if (ev.approvalId) resolvedIds.add(ev.approvalId);
        if (ev.batchId) resolvedIds.add(ev.batchId);
      } else if (t === 'tool_use' || t === 'operation' || t === 'command' || t === 'tool_result') {
        traces.push({
          title: ev.toolName || ev.name || ev.command || ev.title || t,
          detail: extractEventText(ev).slice(0, 160),
          status: ev.status || (t === 'tool_result' ? 'done' : 'running'),
        });
        if (ev.filePath || ev.path) {
          const p = String(ev.filePath || ev.path);
          filesMap.set(p, { path: p, action: ev.toolName || ev.action || 'modified' });
        }
      }
    }
    for (const ev of ctx.events) {
      const t = String(ev?.type || '').toLowerCase();
      if (t === 'approval_request' && ev.approvalId && !resolvedIds.has(ev.approvalId)) {
        pendingApp.push(ev);
      }
    }
    if (Array.isArray(data?.pendingApprovals)) {
      for (const a of data.pendingApprovals) {
        if (a?.approvalId && !pendingApp.some((x) => x.approvalId === a.approvalId)) pendingApp.push(a);
      }
    }

    ctx.pendingApprovals = pendingApp;
    ctx.stepTraces = traces;
    ctx.changedFiles = [...filesMap.values()];

    if (pendingApp.length > 0 || rawState.includes('approval') || rawState === 'waiting_user' || rawState === 'waiting') {
      ctx.runStatus = 'waiting';
    } else if (rawState === 'running' || rawState === 'working' || rawState === 'streaming' || rawState === 'queued') {
      ctx.runStatus = 'running';
    } else if (rawState === 'failed' || rawState === 'error') {
      ctx.runStatus = 'failed';
    } else {
      ctx.runStatus = 'idle';
      ctx.streamingText = '';
    }

    // Drop optimistic turns once their text/requestId appears in durable events
    if (ctx.optimisticTurns.length && ctx.events.length) {
      ctx.optimisticTurns = ctx.optimisticTurns.filter((opt) => !ctx.events.some((ev) => (
        (opt.requestId && ev.requestId === opt.requestId)
        || (String(ev.role || '').toLowerCase() === 'user' && extractEventText(ev).trim() === opt.text.trim())
      )));
    }

    updatePolling();
    notifyOuterState();
    renderComposerControls();
    renderTimeline();
  }

  function updatePolling() {
    if (ctx.pollTimer) {
      clearInterval(ctx.pollTimer);
      ctx.pollTimer = null;
    }
    if (ctx.sessionId && (ctx.runStatus === 'running' || ctx.runStatus === 'waiting')) {
      ctx.pollTimer = setInterval(() => {
        void fetchDelta();
      }, 2200);
    }
  }

  // ---- Network Operations ----
  async function openSession(sessionId) {
    stopPolling();
    ctx.sessionId = String(sessionId || '').trim();
    ctx.sessionMeta = null;
    ctx.events = [];
    ctx.latestSeq = 0;
    ctx.earliestSeq = 0;
    ctx.hasOlder = false;
    ctx.loadError = '';
    ctx.streamingText = '';
    ctx.pendingApprovals = [];
    ctx.stepTraces = [];
    ctx.changedFiles = [];
    ctx.optimisticTurns = [];
    ctx.runStatus = 'idle';
    ctx.activeRunId = '';
    ctx.followTail = true;
    ctx.editingRequestId = '';

    if (!ctx.sessionId) {
      // New blank chat ready state
      ctx.loadingInitial = false;
      notifyOuterState();
      renderComposerControls();
      renderTimeline();
      void loadToolsCatalog();
      return;
    }

    ctx.loadingInitial = true;
    notifyOuterState();
    renderTimeline();
    void loadToolsCatalog();

    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) {
      ctx.loadingInitial = false;
      ctx.loadError = '尚未连接到电脑';
      renderTimeline();
      return;
    }

    const targetId = ctx.sessionId;
    try {
      const res = await transport.fetch(`/api/sessions/${encodeURIComponent(targetId)}/snapshot?limit=${PAGE_LIMIT}`, {
        method: 'GET',
        lane: 'default',
      });
      if (ctx.sessionId !== targetId) return;
      if (!res.ok) throw new Error(`加载会话失败 (${res.status})`);
      const data = await res.json();
      ctx.loadingInitial = false;
      applySessionSnapshot(data, { replace: true });
      scrollToBottom(false);
    } catch (err) {
      if (ctx.sessionId !== targetId) return;
      ctx.loadingInitial = false;
      ctx.loadError = err?.message || '无法加载历史消息';
      renderTimeline();
    }
  }

  async function fetchDelta() {
    if (!ctx.sessionId || ctx.deltaInFlight) return;
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    ctx.deltaInFlight = true;
    const targetId = ctx.sessionId;
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(targetId)}/events/delta?filter=visible&afterSeq=${ctx.latestSeq}`,
        { method: 'GET', lane: 'default' },
      );
      if (ctx.sessionId !== targetId || !res.ok) return;
      const data = await res.json();
      if (data.resetRequired) {
        const snapRes = await transport.fetch(`/api/sessions/${encodeURIComponent(targetId)}/snapshot?limit=${PAGE_LIMIT}`, { method: 'GET' });
        if (snapRes.ok && ctx.sessionId === targetId) {
          applySessionSnapshot(await snapRes.json(), { replace: true });
        }
        return;
      }
      applySessionSnapshot(data, { replace: false });
      if (ctx.followTail) scrollToBottom(false);
    } catch {
    } finally {
      ctx.deltaInFlight = false;
    }
  }

  async function loadOlderEvents() {
    if (!ctx.sessionId || !ctx.hasOlder || ctx.loadingOlder || ctx.earliestSeq <= 1) return;
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) return;
    ctx.loadingOlder = true;
    const prevHeight = timelineScroll.scrollHeight;
    const prevTop = timelineScroll.scrollTop;
    const targetId = ctx.sessionId;
    try {
      const res = await transport.fetch(
        `/api/sessions/${encodeURIComponent(targetId)}/events?filter=visible&direction=before&beforeSeq=${ctx.earliestSeq}&limit=40`,
        { method: 'GET', lane: 'bulk' },
      );
      if (!res.ok || ctx.sessionId !== targetId) return;
      const data = await res.json();
      const older = Array.isArray(data?.events) ? data.events : [];
      if (!older.length) {
        ctx.hasOlder = false;
      } else {
        const merged = [...older, ...ctx.events];
        const map = new Map();
        for (const e of merged) map.set(e.id || `seq:${eventSeq(e)}:${e.type}`, e);
        ctx.events = [...map.values()].sort((a, b) => eventSeq(a) - eventSeq(b));
        ctx.earliestSeq = eventSeq(ctx.events[0]);
        ctx.hasOlder = ctx.earliestSeq > 1 && older.length >= 10;
        renderTimeline();
        requestAnimationFrame(() => {
          const delta = timelineScroll.scrollHeight - prevHeight;
          timelineScroll.scrollTop = prevTop + Math.max(0, delta);
        });
      }
    } finally {
      ctx.loadingOlder = false;
    }
  }

  async function uploadAttachments(sessionId) {
    const transport = getTransport?.();
    const uploaded = [];
    for (const att of ctx.attachments) {
      if (att.assetId) {
        uploaded.push({ assetId: att.assetId, originalName: att.originalName, mimeType: att.mimeType, sizeBytes: att.sizeBytes });
        continue;
      }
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
      if (!intentRes.ok) throw new Error(`附件上传申请失败 (${intentRes.status})`);
      const intent = await intentRes.json();
      const asset = intent?.asset;
      const upload = intent?.upload;
      if (!asset?.id || !upload?.url) throw new Error('附件上传凭证不完整');

      const putRes = await transport.fetch(upload.url, {
        method: upload.method || 'PUT',
        headers: upload.headers || { 'Content-Type': att.mimeType },
        body: att.file,
        lane: 'bulk',
      });
      if (!putRes.ok) throw new Error(`附件上传失败 (${putRes.status})`);

      const finRes = await transport.fetch(`/api/assets/${encodeURIComponent(asset.id)}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sizeBytes: att.sizeBytes, etag: putRes.headers.get('etag') || '' }),
      });
      const finalized = finRes.ok ? (await finRes.json().catch(() => ({})))?.asset || asset : asset;
      uploaded.push({
        assetId: finalized.id,
        originalName: finalized.originalName || att.originalName,
        mimeType: finalized.mimeType || att.mimeType,
        sizeBytes: finalized.sizeBytes || att.sizeBytes,
      });
    }
    return uploaded;
  }

  async function handlePrimaryAction() {
    const hasContent = ctx.draftText.trim().length > 0 || ctx.attachments.length > 0;
    const isWorking = ctx.runStatus === 'running' || ctx.runStatus === 'waiting';
    const shouldStop = ctx.runStatus === 'waiting' || (isWorking && !hasContent);
    if (shouldStop) {
      await cancelCurrentRun();
      return;
    }
    if (!hasContent || ctx.sending) return;
    await sendMessage();
  }

  async function cancelCurrentRun() {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.() || !ctx.sessionId) return;
    try {
      const path = ctx.activeRunId
        ? `/api/runs/${encodeURIComponent(ctx.activeRunId)}/cancel`
        : `/api/sessions/${encodeURIComponent(ctx.sessionId)}/cancel`;
      const res = await transport.fetch(path, { method: 'POST' });
      if (!res.ok && ctx.activeRunId) {
        await transport.fetch(`/api/sessions/${encodeURIComponent(ctx.sessionId)}/cancel`, { method: 'POST' });
      }
      onToast?.('已发送停止指令');
      void fetchDelta();
    } catch (err) {
      onToast?.(err?.message || '停止失败');
    }
  }

  async function sendMessage() {
    const transport = getTransport?.();
    if (!transport?.isRealtimeConnected?.()) {
      onToast?.('尚未连接到电脑');
      return;
    }
    const text = ctx.draftText.trim();
    const hadAttachments = ctx.attachments.length > 0;
    if (!text && !hadAttachments) return;

    ctx.sending = true;
    renderComposerControls();

    try {
      // Auto-create session if starting a brand-new conversation
      if (!ctx.sessionId) {
        const projects = getProjects?.() || [];
        const activeProjId = getActiveProjectId?.() || '';
        const proj = projects.find((p) => p.id === activeProjId) || projects[0] || null;
        const tool = ctx.selectedTool || ctx.toolsCatalog[0]?.id || 'codex';
        const createRes = await transport.fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tool,
            ...(proj?.id ? { projectId: proj.id } : {}),
            folder: proj?.folder || '~',
            ...(ctx.selectedModel ? { model: ctx.selectedModel } : {}),
            ...(ctx.selectedEffort ? { effort: ctx.selectedEffort } : {}),
          }),
        });
        if (!createRes.ok) {
          const err = await createRes.json().catch(() => ({}));
          throw new Error(err?.error || `创建会话失败 (${createRes.status})`);
        }
        const created = await createRes.json();
        const newSess = created?.session || created;
        if (!newSess?.id) throw new Error('未能获取新会话 ID');
        ctx.sessionId = newSess.id;
        ctx.sessionMeta = newSess;
        onCatalogDirty?.();
      }

      const uploadedAttachments = hadAttachments ? await uploadAttachments(ctx.sessionId) : [];
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      // Optimistic user bubble echo
      const editTarget = ctx.editingRequestId;
      ctx.optimisticTurns.push({
        requestId,
        text,
        attachments: uploadedAttachments,
        createdAt: Date.now(),
      });
      ctx.draftText = '';
      ctx.editingRequestId = '';
      textarea.value = '';
      for (const a of ctx.attachments) {
        if (a.previewUrl) try { URL.revokeObjectURL(a.previewUrl); } catch {}
      }
      ctx.attachments = [];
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
        ...(ctx.selectedPermissionMode ? { riskMode: ctx.selectedPermissionMode, permissionMode: ctx.selectedPermissionMode } : {}),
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

  // ---- Render TurnTimeline ----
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
      retry.textContent = '重试加载';
      retry.addEventListener('click', () => { void openSession(ctx.sessionId); });
      errCard.append(p, retry);
      timelineInner.appendChild(errCard);
      return;
    }

    // Blank / New Chat Ready Canvas
    if (!ctx.events.length && !ctx.optimisticTurns.length && !ctx.streamingText) {
      const comp = getActiveComputer?.();
      const empty = document.createElement('div');
      empty.className = 'chat-ready-empty';
      const mark = document.createElement('div');
      mark.className = 'row-icon-badge brand';
      mark.style.width = '52px';
      mark.style.height = '52px';
      mark.style.borderRadius = '18px';
      mark.appendChild(createIconSvg('sparkle', 24));
      const h = document.createElement('h2');
      h.className = 'chat-ready-title';
      h.textContent = ctx.sessionMeta?.title || '开始新对话';
      const sub = document.createElement('p');
      sub.className = 'muted-copy';
      sub.textContent = comp
        ? `当前已端到端加密连接到 ${comp.alias || comp.instanceId}，输入指令即可让 Agent 在你的电脑上工作。`
        : '输入消息开始对话。';
      empty.append(mark, h, sub);
      timelineInner.appendChild(empty);
      return;
    }

    if (ctx.hasOlder) {
      const olderBtn = document.createElement('button');
      olderBtn.type = 'button';
      olderBtn.className = 'load-older-pill text-action-btn';
      olderBtn.textContent = ctx.loadingOlder ? '正在加载更早消息…' : '加载更早消息';
      olderBtn.disabled = ctx.loadingOlder;
      olderBtn.addEventListener('click', () => { void loadOlderEvents(); });
      timelineInner.appendChild(olderBtn);
    }

    // Group events cleanly into user bubbles, collapsible process/thinking blocks, and assistant prose
    let processBuffer = [];
    const flushProcessBuffer = (groupKey) => {
      if (!processBuffer.length) return;
      const items = processBuffer;
      processBuffer = [];
      const expanded = ctx.expandedProcessGroups.has(groupKey);
      const wrap = document.createElement('div');
      wrap.className = 'process-disclosure';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'process-toggle-pill';
      toggle.append(
        createIconSvg('terminal', 14),
        document.createTextNode(`${items.length} 条思考与操作过程`),
        createIconSvg(expanded ? 'chevron-down' : 'chevron-right', 14),
      );
      toggle.addEventListener('click', () => {
        if (expanded) ctx.expandedProcessGroups.delete(groupKey);
        else ctx.expandedProcessGroups.add(groupKey);
        renderTimeline();
      });
      wrap.appendChild(toggle);
      if (expanded) {
        const body = document.createElement('div');
        body.className = 'process-body frosted-card';
        for (const pEv of items) {
          const row = document.createElement('div');
          row.className = 'process-step-row';
          const lbl = document.createElement('strong');
          lbl.textContent = pEv.toolName || pEv.name || (String(pEv.type || '').includes('think') ? '思考' : pEv.type || '步骤');
          const detail = document.createElement('pre');
          detail.className = 'process-step-detail';
          detail.textContent = extractEventText(pEv).slice(0, 1200);
          row.append(lbl, detail);
          body.appendChild(row);
        }
        wrap.appendChild(body);
      }
      timelineInner.appendChild(wrap);
    };

    const hiddenTypes = new Set([
      'approval_request', 'approval_response', 'privileged_batch_request', 'privileged_batch_response',
      'privileged_exec_result', 'approved_action_batch_request', 'approved_action_batch_response',
      'approved_action_state', 'run_regenerate', 'run_terminal', 'context_barrier',
    ]);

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
          timestamp: ev.createdAt || ev.timestamp,
        }));
        return;
      }

      // Assistant message
      if (!text.trim() && !attachments.length) return;
      flushProcessBuffer(`proc-${idx}`);
      timelineInner.appendChild(buildAssistantBlock({
        text,
        attachments,
        timestamp: ev.createdAt || ev.timestamp,
      }));
    });
    flushProcessBuffer('proc-tail');

    // Optimistic outgoing user turns
    for (const opt of ctx.optimisticTurns) {
      timelineInner.appendChild(buildUserBubble({
        id: opt.requestId,
        requestId: opt.requestId,
        text: opt.text,
        attachments: opt.attachments,
        timestamp: opt.createdAt,
        pending: true,
      }));
    }

    // Live streaming assistant reply or working indicator
    if (ctx.streamingText) {
      timelineInner.appendChild(buildAssistantBlock({ text: ctx.streamingText, streaming: true }));
    } else if (ctx.runStatus === 'running') {
      const live = document.createElement('div');
      live.className = 'live-thinking-row';
      const dot = document.createElement('span');
      dot.className = 'status-dot running';
      const txt = document.createElement('span');
      txt.textContent = ctx.stepTraces.length
        ? `正在执行 · ${ctx.stepTraces[ctx.stepTraces.length - 1].title}`
        : 'Ragent 正在思考并执行…';
      live.append(dot, txt);
      timelineInner.appendChild(live);
    }

    // Pending Approvals (Native Android Amber Frosted Cards)
    for (const apr of ctx.pendingApprovals) {
      timelineInner.appendChild(buildApprovalCard(apr));
    }
  }

  function buildUserBubble({ id, requestId, text, attachments = [], timestamp = null, pending = false }) {
    const row = document.createElement('div');
    row.className = `turn-user-row${pending ? ' is-pending' : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'turn-user-bubble';

    if (attachments.length) {
      bubble.appendChild(buildAttachmentsStrip(attachments));
    }

    if (text) {
      const isLong = text.length > LONG_USER_MSG_THRESHOLD;
      const expanded = !isLong || ctx.expandedUserMsgs.has(id);
      const body = document.createElement('div');
      body.className = 'turn-user-text';
      body.textContent = expanded ? text : `${text.slice(0, LONG_USER_MSG_THRESHOLD)}…`;
      bubble.appendChild(body);
      if (isLong) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'bubble-expand-btn';
        toggle.textContent = expanded ? '收起' : '展开全文';
        toggle.addEventListener('click', () => {
          if (expanded) ctx.expandedUserMsgs.delete(id);
          else ctx.expandedUserMsgs.add(id);
          renderTimeline();
        });
        bubble.appendChild(toggle);
      }
    }

    const actions = document.createElement('div');
    actions.className = 'turn-actions-bar right';
    if (timestamp) {
      const ts = document.createElement('span');
      ts.className = 'turn-time';
      ts.textContent = pending ? '发送中…' : formatClockTime(timestamp);
      actions.appendChild(ts);
    }
    if (text) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'turn-mini-btn';
      copyBtn.title = '复制';
      copyBtn.appendChild(createIconSvg('copy', 14));
      copyBtn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text); onToast?.('已复制'); } catch {}
      });
      actions.appendChild(copyBtn);
    }
    if (requestId && !pending && ctx.runStatus !== 'running') {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'turn-mini-btn';
      editBtn.title = '编辑并重发';
      editBtn.appendChild(createIconSvg('edit', 14));
      editBtn.addEventListener('click', () => {
        ctx.editingRequestId = requestId;
        ctx.draftText = text;
        textarea.value = text;
        syncComposerHeight();
        renderComposerControls();
        textarea.focus();
      });
      actions.appendChild(editBtn);
    }

    row.append(bubble, actions);
    return row;
  }

  function buildAssistantBlock({ text, attachments = [], timestamp = null, streaming = false }) {
    const block = document.createElement('div');
    block.className = `turn-assistant-block${streaming ? ' is-streaming' : ''}`;

    if (text) {
      const prose = document.createElement('div');
      prose.className = 'turn-assistant-prose';
      renderMarkdownInto(prose, text, onToast);
      block.appendChild(prose);
    }

    if (attachments.length) {
      block.appendChild(buildAttachmentsStrip(attachments));
    }

    if (!streaming) {
      const actions = document.createElement('div');
      actions.className = 'turn-actions-bar';
      if (timestamp) {
        const ts = document.createElement('span');
        ts.className = 'turn-time';
        ts.textContent = formatClockTime(timestamp);
        actions.appendChild(ts);
      }
      if (text) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'turn-mini-btn';
        copyBtn.title = '复制回复';
        copyBtn.appendChild(createIconSvg('copy', 14));
        copyBtn.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(text); onToast?.('已复制回复'); } catch {}
        });
        actions.appendChild(copyBtn);
      }
      block.appendChild(actions);
    }
    return block;
  }

  function buildAttachmentsStrip(attachments) {
    const transport = getTransport?.();
    const strip = document.createElement('div');
    strip.className = 'turn-attachments-strip';
    for (const att of attachments) {
      const name = att.originalName || att.filename || '附件';
      const url = att.downloadUrl || att.url || (att.assetId ? `/api/assets/${encodeURIComponent(att.assetId)}/download` : '');
      const isImage = /^image\//i.test(att.mimeType || '') || /\.(png|jpe?g|gif|webp)$/i.test(name);

      if (isImage && url && transport?.fetchBlobUrl) {
        const imgWrap = document.createElement('button');
        imgWrap.type = 'button';
        imgWrap.className = 'att-image-tile';
        imgWrap.textContent = `加载图片 ${name}…`;
        void transport.fetchBlobUrl(url).then((blobUrl) => {
          imgWrap.replaceChildren();
          const img = document.createElement('img');
          img.src = blobUrl;
          img.alt = name;
          imgWrap.appendChild(img);
          imgWrap.addEventListener('click', () => {
            onOpenSheet?.({
              title: name,
              renderBody(c) {
                const big = document.createElement('img');
                big.src = blobUrl;
                big.alt = name;
                big.style.width = '100%';
                big.style.borderRadius = '14px';
                const dl = document.createElement('button');
                dl.type = 'button';
                dl.className = 'pill-btn pill-btn-tinted full-width';
                dl.textContent = '下载原图';
                dl.addEventListener('click', () => { void transport.downloadFile(url, name); });
                c.append(big, dl);
              },
            });
          });
        }).catch(() => { imgWrap.textContent = name; });
        strip.appendChild(imgWrap);
      } else {
        const fileBtn = document.createElement('button');
        fileBtn.type = 'button';
        fileBtn.className = 'att-file-pill frosted-pill';
        fileBtn.append(createIconSvg('folder', 15), document.createTextNode(`${name}${att.sizeBytes ? ` (${formatFileSize(att.sizeBytes)})` : ''}`));
        fileBtn.addEventListener('click', () => {
          if (url && transport?.downloadFile) void transport.downloadFile(url, name);
        });
        strip.appendChild(fileBtn);
      }
    }
    return strip;
  }

  function buildApprovalCard(apr) {
    const card = document.createElement('div');
    card.className = 'grouped-card attention-ring approval-inline-card';
    const head = document.createElement('div');
    head.className = 'approval-card-head';
    const badge = document.createElement('span');
    badge.className = 'row-icon-badge attention';
    badge.appendChild(createIconSvg('shield', 18));
    const copy = document.createElement('div');
    copy.className = 'row-copy';
    const title = document.createElement('strong');
    title.className = 'row-title';
    title.textContent = apr.title || apr.toolName || '需要你的批准';
    const sub = document.createElement('span');
    sub.className = 'row-subtitle';
    sub.textContent = apr.summary || apr.reason || '请确认是否允许 Agent 执行此操作';
    copy.append(title, sub);
    head.append(badge, copy);
    card.appendChild(head);

    const detail = apr.command || apr.inputPreview || apr.detail || '';
    if (detail) {
      const pre = document.createElement('pre');
      pre.className = 'approval-command-pre';
      pre.textContent = typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2);
      card.appendChild(pre);
    }

    const row = document.createElement('div');
    row.className = 'approval-btn-row';
    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
    denyBtn.textContent = '拒绝';
    denyBtn.addEventListener('click', () => { void submitApproval(apr, 'deny'); });
    const allowBtn = document.createElement('button');
    allowBtn.type = 'button';
    allowBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    allowBtn.textContent = '允许一次';
    allowBtn.addEventListener('click', () => { void submitApproval(apr, 'allow'); });
    row.append(denyBtn, allowBtn);
    card.appendChild(row);
    return card;
  }

  // ---- Task Settings Frosted Sheet (Android TaskComposer Settings Sheet parity) ----
  function openTaskSettingsSheet() {
    onOpenSheet?.({
      title: '对话运行设置',
      subtitle: ctx.sessionMeta?.title || '新对话默认配置',
      renderBody(container) {
        // 1. Tool / Harness
        if (ctx.toolsCatalog.length > 0) {
          const h = document.createElement('h3');
          h.className = 'section-overline';
          h.textContent = '工具 / Harness';
          const row = document.createElement('div');
          row.className = 'quiet-card-actions';
          row.style.justifyContent = 'flex-start';
          for (const tool of ctx.toolsCatalog) {
            const active = (ctx.selectedTool || ctx.sessionMeta?.tool || ctx.toolsCatalog[0]?.id) === tool.id;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `pill-btn pill-btn-sm ${active ? 'pill-btn-primary' : 'pill-btn-ghost'}`;
            btn.textContent = tool.label || tool.id;
            btn.addEventListener('click', () => {
              ctx.selectedTool = tool.id;
              ctx.selectedModel = tool.models?.[0]?.id || '';
              renderComposerControls();
              onCloseSheet?.();
              openTaskSettingsSheet();
            });
            row.appendChild(btn);
          }
          container.append(h, row);
        }

        // 2. Model
        const toolMeta = getSelectedToolMeta();
        if (toolMeta?.models?.length) {
          const h = document.createElement('h3');
          h.className = 'section-overline';
          h.textContent = '模型';
          const card = document.createElement('div');
          card.className = 'grouped-card';
          toolMeta.models.forEach((m, idx) => {
            const active = (ctx.selectedModel || ctx.sessionMeta?.model) === m.id;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'list-row-btn';
            const c = document.createElement('span');
            c.className = 'row-copy';
            const t = document.createElement('span');
            t.className = 'row-title';
            t.textContent = m.label || m.id;
            c.appendChild(t);
            const tr = document.createElement('span');
            tr.className = 'row-trailing';
            if (active) {
              tr.style.color = 'var(--brand-accent)';
              tr.appendChild(createIconSvg('check', 18));
            }
            btn.append(c, tr);
            btn.addEventListener('click', async () => {
              ctx.selectedModel = m.id;
              await persistSessionRuntime({ model: m.id });
              renderComposerControls();
              onCloseSheet?.();
            });
            card.appendChild(btn);
            if (idx < toolMeta.models.length - 1) {
              const d = document.createElement('div');
              d.className = 'row-divider full';
              card.appendChild(d);
            }
          });
          container.append(h, card);
        }

        // 3. Effort
        const efforts = [
          { id: 'low', label: '快速' },
          { id: 'medium', label: '标准' },
          { id: 'high', label: '深度推理' },
        ];
        const eh = document.createElement('h3');
        eh.className = 'section-overline';
        eh.textContent = '思考强度';
        const erow = document.createElement('div');
        erow.className = 'quiet-card-actions';
        erow.style.justifyContent = 'flex-start';
        for (const e of efforts) {
          const active = (ctx.selectedEffort || 'medium') === e.id;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `pill-btn pill-btn-sm ${active ? 'pill-btn-tinted' : 'pill-btn-ghost'}`;
          btn.textContent = e.label;
          btn.addEventListener('click', async () => {
            ctx.selectedEffort = e.id;
            await persistSessionRuntime({ effort: e.id });
            onToast?.(`思考强度：${e.label}`);
            onCloseSheet?.();
          });
          erow.appendChild(btn);
        }
        container.append(eh, erow);

        // 4. Risk / Permission Mode
        const modes = [
          { id: 'full-auto', label: '自主执行' },
          { id: 'recommended', label: '智能审核' },
          { id: 'safe', label: '严格审批' },
        ];
        const mh = document.createElement('h3');
        mh.className = 'section-overline';
        mh.textContent = '当前会话审核模式';
        const mrow = document.createElement('div');
        mrow.className = 'quiet-card-actions';
        mrow.style.justifyContent = 'flex-start';
        for (const m of modes) {
          const active = (ctx.selectedPermissionMode || 'recommended') === m.id;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `pill-btn pill-btn-sm ${active ? 'pill-btn-tinted' : 'pill-btn-ghost'}`;
          btn.textContent = m.label;
          btn.addEventListener('click', async () => {
            ctx.selectedPermissionMode = m.id;
            await persistSessionRuntime({ riskMode: m.id, permissionMode: m.id });
            onToast?.(`审核模式：${m.label}`);
            onCloseSheet?.();
          });
          mrow.appendChild(btn);
        }
        container.append(mh, mrow);
      },
    });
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
      onToast?.('已触发上下文压缩');
      void fetchDelta();
    } else {
      onToast?.('压缩失败');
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
      requestAnimationFrame(() => textarea.focus());
    },
    refresh() { return fetchDelta(); },
    cancelRun: cancelCurrentRun,
    compactSession: compactCurrentSession,
    handleRealtimeEvent,
    getRunDetails() {
      return {
        sessionId: ctx.sessionId,
        title: ctx.sessionMeta?.title || '新对话',
        runStatus: ctx.runStatus,
        activeRunId: ctx.activeRunId,
        stepTraces: [...ctx.stepTraces],
        changedFiles: [...ctx.changedFiles],
        pendingApprovals: [...ctx.pendingApprovals],
      };
    },
    destroy() { stopPolling(); },
  };
}
