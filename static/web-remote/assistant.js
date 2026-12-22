import { t, getLocale } from './i18n.js';
import { createIconSvg } from './icons.js';
import { measureComposer } from './composer-sizing.js';
import {
  appendAttachmentFiles, createAttachmentPicker, renderAttachmentChips,
  renderMessageAttachments, uploadMessageAttachments,
} from './chat-view.js';
import { renderModelProvidersPage, providerIdentity } from './runtime-settings-view.js';
import { ASSISTANT_TOOLS, assistantRuntimeErrorCopy, createAssistantRuntime } from './assistant-runtime.js';
import { pearl, startMeter, stopMeter, takeMeterWav } from './assistant-art.js';
import { projectAssistantTimelineEntries } from './timeline-order.js';

const VOICE = '/api/responsibilities/voice/sessions';
const READ_KEY = 'ragent.assistant.readVoice';
const CLOUD_ASR_POLICY = 'account-asr-openai-transcription-v3';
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
function isTouchVoiceDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || (navigator.maxTouchPoints || 0) > 0;
}
export function assistantUnavailableKey(capabilities) {
  if (!capabilities || !Object.keys(capabilities).length) return 'assistant.lookup_failed';
  return capabilities.assistantHome === false ? 'assistant.offline' : 'assistant.runtime_update';
}
export function speechEnabled() { return localStorage.getItem(READ_KEY) !== 'off'; }
export function toggleSpeech() { localStorage.setItem(READ_KEY, speechEnabled() ? 'off' : 'on'); }

// A released desktop may already have saved its stock answer. Only recognize
// that exact, local response to the current POST, never a history or model row.
function needsModel(reply, selected) {
  if (reply.replayed || reply.approvalCard || reply.turn?.approvalCard) return false;
  if (reply.outcome === 'runtime_setup_required') return true;
  const meta = reply.turn?.diagnostics?.reasonerMeta;
  if (selected || reply.session?.contextSummary?.runtime || meta?.engineId === 'assistant' ||
      meta?.model || reply.outcome !== 'answered') return false;
  const text = reply.responseText || reply.turn?.responseText;
  return text === '我是 Ragent。你可以在「Ragent 助手设置」中选择 Codex 或 Claude Code 来问我问题。需要让电脑执行任务时，请前往「对话」新建会话。'
    || text === 'I’m Ragent. Choose Codex or Claude Code in Ragent assistant settings to ask me a question. To run a task on your computer, start a new chat.';
}

// Only the two visual confirmation paths issued by buildApprovalCard are actionable.
// Derive the path from the reviewed IDs, never forward an arbitrary endpoint or payload.
function confirmationFor(card) {
  const endpoint = card?.confirmationEndpoint;
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id);
  if (!validId(card?.approvalId) || !validId(card.responsibilityId)
    || card.status !== 'pending_visual_confirmation' || card.requiresExplicitConfirm !== true
    || card.executableViaVoice !== false || endpoint?.method !== 'POST'
    || !Number.isSafeInteger(card.expectedVersion) || endpoint.bodyTemplate?.expectedVersion !== card.expectedVersion) return;
  const base = '/api/responsibilities/' + card.responsibilityId + '/';
  const payload = { expectedVersion: card.expectedVersion, confirmed: true, idempotencyKey: card.approvalId };
  if (card.kind === 'plan_approval' && validId(card.planId) && card.proposalDigest
      && endpoint.bodyTemplate.proposalDigest === card.proposalDigest
      && endpoint.path === base + 'plans/' + card.planId + '/approve') {
    payload.proposalDigest = card.proposalDigest;
  } else if (card.kind === 'responsibility_lifecycle') {
    const action = ['pause', 'resume', 'wake', 'complete', 'cancel', 'archive'].find(id => endpoint.path === base + id);
    if (!action) return;
    if (action === 'pause' || action === 'cancel') payload.stopExisting = false;
  } else return;
  if (card.actionDigest) payload.actionDigest = card.actionDigest;
  return { path: endpoint.path, payload };
}

export function createAssistant({ mount, state, cloudAuth = null, connect, configure, verifyOwner, openTools, newProject, startChat, openSheet, closeSheet, showToast, pushHistoryLayer }) {
  const el = (tag, cls, content = '') => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = content;
    return node;
  };
  const action = (cls, fn) => {
    const button = el('button', cls);
    button.type = 'button';
    button.onclick = fn;
    return button;
  };
  const icon = (button, glyph, key) => {
    button.replaceChildren(createIconSvg(glyph, 21));
    button.setAttribute('aria-label', t(key));
    button.title = t(key);
  };
  let host = '', epoch = 0, session = '', recognition, mode = 'text', voiceGeneration = 0;
  let pending = false, loading, initialized = false, providers, chosen, activeTurn, readiness = null, lookupFailed = false;
  let capabilities = null, agentSessionId = '', pendingAgentApprovals = [];
  let asrUsage = null, asrAccountId = '', asrUsagePromise = null, preferBrowserVoice = false;
  let voiceEngine = '', voiceFinalizing = false, cloudSpeechMs = 0;
  const failedTurns = new Set();
  let language, setupKey, accessMode, providerRequest = 0;
  const completed = new Set();
  const body = el('div', 'assistant-thread');
  const intro = el('div', 'assistant-intro');
  const ring = el('div', 'assistant-ring');
  const portrait = el('div', 'assistant-portrait');
  const dock = el('div', 'assistant-ring-dock');
  const nav = mount.parentElement?.querySelector('.assistant-nav');
  const status = el('div', 'assistant-presence');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  const glass = el('span', 'assistant-presence-glass');
  status.setAttribute('aria-hidden', 'true');
  status.append(glass);
  portrait.innerHTML = pearl();
  ring.append(portrait);
  nav?.append(dock, status);
  let voiceHint = '', dictation = '', glassMotion, contentMotion, content;

  function statusContent(kind, text) {
    const node = el('span', 'assistant-presence-content');
    node.dataset.kind = kind;
    if (kind === 'dots') {
      const dots = el('span', 'assistant-beats');
      dots.setAttribute('aria-hidden', 'true');
      dots.append(el('i', ''), el('i', ''), el('i', ''));
      node.append(dots);
    }
    node.append(el('span', 'assistant-presence-label', text));
    return node;
  }

  function showStatus(kind, text) {
    const shown = status.classList.contains('visible');
    const same = content && content.dataset.kind === kind && content.textContent === text;
    if (kind ? shown && same : !shown) return;

    // Sample the displayed capsule before retargeting a motion in progress.
    // Its centre is pinned to the ring, independent of the message list.
    const animate = glass.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const before = animate && glass.getBoundingClientRect();
    const opacity = animate && Number(getComputedStyle(glass).opacity);
    const ink = opacity && content ? Number(getComputedStyle(content).opacity) : 0;
    if (glassMotion) {
      glassMotion.onfinish = null;
      glassMotion.cancel();
    }
    contentMotion?.cancel();
    if (kind && !same) {
      const old = content;
      content = statusContent(kind, text);
      glass.append(content);
      if (old && ink) {
        old.setAttribute('aria-hidden', 'true');
        old.classList.add('outgoing');
        old.animate([{opacity:ink},{opacity:0}], {duration:78, fill:'forwards'}).onfinish = () => old.remove();
      } else old?.remove();
    }
    status.classList.toggle('visible', Boolean(kind));
    status.setAttribute('aria-hidden', String(!kind));
    const discard = () => {
      glass.replaceChildren();
      content = null;
    };
    if (!animate || (!opacity && !kind)) {
      if (!kind) discard();
      return;
    }

    // Animate real dimensions, keeping both end caps circular. Only the
    // background stretches. Text stays at its intrinsic size behind the clip.
    const {width:w, height:h} = content.getBoundingClientRect();
    if (!w || !h) {
      if (!kind) discard();
      return;
    }
    const pose = (width, height, y, alpha, offset, easing = 'ease-in-out') => ({
      width: width + 'px', height: height + 'px', transform: 'translateY(' + y + 'px)',
      opacity:alpha, offset, easing,
    });
    const bounds = status.getBoundingClientRect();
    const dy = before.top + before.height / 2 - bounds.top - bounds.height / 2;
    const start = pose(before.width, before.height, dy, opacity, 0);
    const end = pose(w, h, 0, 1, 1);
    const bead = pose(12, 11, -10, 0, 1);
    const delay = opacity ? 0 : dock.classList.contains('arriving') ? 280 : kind === 'dots' ? 120 : 0;
    let frames, duration;
    if (!kind) {
      // A quick cancellation must not finish opening before it can retreat.
      const open = before.width >= w - 1 && opacity > .95;
      duration = open ? 230 : 155;
      frames = open ? [start, pose(before.width + 1.5,h - .5,.5,1,.18,'cubic-bezier(.5,0,.58,.95)'),
        pose(26,27,-1,.88,.68,'cubic-bezier(.28,.2,.48,1)'), bead] : [start,bead];
    } else if (!opacity) {
      duration = 380;
      frames = [{...bead, offset:0, easing:'cubic-bezier(.25,.05,.45,1)'},
        pose(26,29,-2,.92,.23,'cubic-bezier(.24,.25,.28,1)'),
        pose(w + 3,28,1,1,.56), pose(w - 1,30.5,0,1,.78), end];
    } else {
      duration = 260;
      const overshoot = Math.max(-2.5, Math.min(2.5, (w - before.width) * .05));
      frames = [start, pose(w + overshoot,h - overshoot * .45,.4,1,.67), end];
    }
    glassMotion = glass.animate(frames, {duration, delay, fill:'backwards'});
    if (!kind) glassMotion.onfinish = discard;
    // Fade the outgoing ink before the shell contracts. Wait until the
    // expanding shell has room for a full line before revealing its new label.
    const revealing = kind && !same;
    const wait = !revealing ? 0 : !opacity ? 145 : w > before.width ? 108 : 66;
    contentMotion = content.animate([
      {opacity:revealing ? 0 : ink, transform:revealing ? 'translateY(1.5px)' : 'none'},
      {opacity:kind ? 1 : 0, transform:kind ? 'none' : 'translateY(-1px)'},
    ], {duration:kind ? 138 : 78, delay: delay + wait, easing:'ease-out', fill:kind ? 'backwards' : 'both'});
  }
  function updatePresence() {
    const docked = portrait.parentNode === dock;
    const listening = mode === 'voice';
    const thinking = pending && activeTurn?.lastRole !== 'assistant';
    dock.dataset.phase = !pending ? 'idle' : thinking ? 'thinking' : 'answering';
    // Status and dictation have separate homes. A hint must never be mistaken
    // for the user's words, even during microphone restart or history reload.
    const caption = dictation || (docked ? '' : voiceHint);
    if (spoken.textContent !== caption) {
      spoken.textContent = caption;
      if (docked && caption) spoken.scrollLeft = spoken.scrollWidth;
    }
    const hint = pending ? (thinking ? activeTurn?.activity : '') :
      voiceHint || (listening && recognition ? t('chat.voice.listening') : '');
    const kind = docked && hint ? 'label' : docked && thinking ? 'dots' : '';
    showStatus(kind, hint || t('assistant.wait'));
  }
  let portraitFlight;
  // Keep a single piece of artwork. The two slots own layout, so neither
  // the scroll mask nor a long device name can move the docked portrait.
  function movePortrait(destination, from) {
    portraitFlight?.cancel();
    if (destination.moveBefore && portrait.isConnected && destination.isConnected) destination.moveBefore(portrait, null);
    else destination.append(portrait);
    if (!from?.width || !portrait.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const to = portrait.getBoundingClientRect();
    if (!to.width) return;
    const x = from.left - to.left + (from.width - to.width) / 2;
    const y = from.top - to.top + (from.height - to.height) / 2;
    const scale = from.width / to.width;
    const inward = destination === dock;
    dock.classList.toggle('arriving', inward);
    const bend = Math.min(10, Math.abs(y) * .038);
    portraitFlight = portrait.animate([
      { transform: `translate(${x}px,${y}px) scale(${scale})` },
      { offset: .55, transform: `translate(${x * .45 - bend}px,${y * .45}px) scale(${1 + (scale - 1) * .36}) rotate(${inward ? -7 : 5}deg)` },
      { transform: 'translate(0,0) scale(1) rotate(0deg)' },
    ], { duration: inward ? 360 : 410, easing: 'cubic-bezier(.18,.74,.23,1)' });
    const flight = portraitFlight;
    flight.onfinish = flight.oncancel = () => {
      if (flight === portraitFlight) dock.classList.remove('arriving');
    };
  }
  const heading = el('h1', '');
  const hints = el('div', 'assistant-hints');
  const guide = el('p', 'assistant-guide');
  const needsOwner = () => verifyOwner && ready() && state.capabilities.assistantHome === false;
  const next = action('assistant-setup', () => !ready() ? connect() : needsOwner() ? verifyOwner() : startChat(chosen));
  const choices = el('section', 'assistant-tools');
  const firstModel = action('assistant-first-model', configure);
  const firstActions = el('div', 'assistant-first-actions');
  const help = action('', () => askOrStart(t('assistant.help')));
  const task = action('', () => { completed.add(host); startChat(chosen); });
  firstActions.append(help, task);
  function askOrStart(text) {
    completed.add(host);
    if (available()) void send(text, false);
    else showToast(t(assistantUnavailableKey(state.capabilities)));
  }
  const runtime = createAssistantRuntime({ state, request, openSheet, closeSheet, showToast,
    changed(identity, hasChoice) {
      if (!supportsRuntime()) return;
      chosen = identity;
      providers = Boolean(identity || hasChoice);
      renderIntro();
    },
  });
  function configured(saved) {
    if (saved) chosen = saved;
    providers = true;
    choices.dataset.detailToken = String(++providerRequest);
    choices.replaceChildren();
    setupKey = null;
    if (saved && supportsRuntime()) void runtime.refresh(saved);
    renderIntro();
  }
  function mountChoices() {
    const key = [host, getLocale(), epoch].join(':');
    if (key === setupKey) return;
    setupKey = key;
    const id = epoch;
    const token = choices.dataset.detailToken = String(++providerRequest);
    renderModelProvidersPage({
      mount: choices, firstSetup: true, actionsEl: document.createDocumentFragment(),
      allowedTools: supportsRuntime() ? ASSISTANT_TOOLS : null,
      transport: state.transport, connected: ready(), onConnectComputer: connect,
      computerName: state.activeComputer?.alias || host, openSheet, closeSheet, showToast,
      onOpenHarnesses: openTools, onProviderSaved(saved) {
        if (current(id) && choices.dataset.detailToken === token) configured(saved);
      },
    });
  }
  const history = el('div', 'assistant-history');
  history.setAttribute('role', 'log');
  // A deliberate scroll by even a few pixels is a reading position. Only
  // reaching the true bottom or submitting a new question opts back in.
  let reading = false;
  const atTail = () => body.scrollHeight - body.clientHeight - body.scrollTop <= 1;
  const followsTail = () => !reading && !stopFlight && atTail();
  function takeOver() {
    reading = true;
    stopFlight?.();
  }
  body.addEventListener('wheel', takeOver, { passive: true });
  body.addEventListener('touchmove', takeOver, { passive: true });
  body.addEventListener('scroll', () => {
    if (atTail() && !stopFlight) reading = false;
  }, { passive: true });
  const spoken = el('div', 'assistant-spoken');
  spoken.setAttribute('aria-live', 'polite');
  const composer = el('div', 'assistant-form');
  const field = el('textarea', '');
  const mirror = el('span', 'assistant-measure');
  mirror.setAttribute('aria-hidden', 'true');
  field.rows = 1;
  field.maxLength = 4000;
  let drafts = [], pickerEpoch;
  const displayedPreviews = new Map();
  const strip = el('div', 'composer-attach-strip');
  strip.hidden = true;
  const picker = createAttachmentPicker(files => {
    if (current(pickerEpoch) && supportsFiles()) addFiles(files);
  }, closeSheet);
  const add = action('assistant-add', () => {
    if (!supportsFiles()) return;
    pickerEpoch = epoch;
    openSheet({ title: t('chat.add_attachment'), renderBody(container) {
      container.append(picker.tiles());
    } });
  });
  function preview(src, name) {
    openSheet({ title: name, renderBody(container) {
      const image = el('img', 'assistant-image-preview');
      image.alt = name;
      image.src = src;
      container.append(image);
    } });
  }
  function renderDrafts() {
    composer.classList.toggle('with-files', drafts.length > 0);
    renderAttachmentChips(strip, drafts, file => {
      drafts = drafts.filter(item => item !== file);
      renderDrafts();
    }, preview);
    fit();
  }
  function addFiles(files) {
    appendAttachmentFiles(drafts, files, showToast);
    renderDrafts();
    strip.scrollLeft = strip.scrollWidth;
  }
  field.addEventListener('paste', event => {
    if (!supportsFiles()) return;
    const files = [...(event.clipboardData?.files || [])];
    if (files.length) addFiles(files);
  });
  function release(files) {
    for (const file of files || []) if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
  }
  function releaseDetachedPreviews() {
    for (const [url, node] of displayedPreviews) {
      if (history.contains(node)) continue;
      URL.revokeObjectURL(url);
      displayedPreviews.delete(url);
    }
  }
  function keepLocal(node, files, confirmed) {
    if (!files.length || files.length !== confirmed.length ||
        !files.every((file, i) => file.assetId && file.assetId === confirmed[i]?.assetId)) return false;
    // Keep the decoded local thumbnails (including their full-size viewer)
    // until the corresponding row leaves history. No second download on ACK.
    for (const file of files) {
      if (file.previewUrl) displayedPreviews.set(file.previewUrl, node);
      file.file = null;
    }
    return true;
  }
  function clearDraft() {
    drafts = [];
    field.value = '';
    full(false);
    renderDrafts();
  }
  const primary = action('assistant-primary', () => {
    if (field.value.trim() || drafts.length) void send(field.value.trim(), false);
    else startVoice();
  });
  const expand = action('assistant-expand', () => full(!composer.classList.contains('full')));
  const controls = el('div', 'assistant-controls');
  const keyboard = action('', () => { leave(); field.focus(); });
  const wave = el('div', 'vWave');
  wave.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 13; i++) wave.append(el('i', ''));
  const signal = el('div', 'assistant-signal');
  signal.append(wave);
  const mic = action('', () => {
    if (mode === 'voice' && voiceEngine === 'cloud' && cloudSpeechMs >= 200 && !voiceFinalizing) {
      void finishCloudVoice();
    } else if (mode === 'paused') {
      startVoice();
    } else {
      pause();
    }
  });
  const close = action('', leave);
  controls.append(keyboard, signal, mic, close);
  const runtimeBanner = el('div', 'assistant-runtime-banner');
  runtimeBanner.hidden = true;
  composer.append(strip, add, field, expand, primary, controls, picker.imageInput, picker.fileInput, picker.captureInput);
  intro.append(ring, heading, guide, choices, firstModel, firstActions, next, hints, spoken);
  body.append(intro, history);
  mount.append(body, runtimeBanner, composer, mirror);
  const ready = () => state.connStatus === 'ready' && Boolean(state.activeComputer) && state.capabilities != null;
  const available = () => ready() && state.capabilities.assistantHome === true;
  const supportsRuntime = () => available() && state.capabilities.assistantRuntime === true;
  const supportsFiles = () => available() && state.capabilities.assistantAttachments === true;
  const canSteer = () => pending && activeTurn && supportsRuntime() && state.capabilities.assistantTurnSteer === true;
  const supportsAgentSession = () => available() && state.capabilities.assistantAgentSession === true;
  function syncAssistantConfig(res) {
    if (res?.readiness) readiness = res.readiness;
    const caps = res?.readiness?.capabilities || res?.capabilities;
    if (caps) capabilities = caps;
  }
  const current = id => id === epoch && state.activeComputer?.instanceId === host && ready();
  async function request(path, data) {
    const res = await state.transport.fetch(path, data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : { method: 'GET' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(json.message || json.error || 'HTTP ' + res.status);
      Object.assign(err, {
        status: res.status,
        code: json.code || '',
        failureStage: json.failureStage || null,
        reasonCode: json.reasonCode || null,
        invalidField: json.invalidField || null,
        retryable: Boolean(json.retryable),
        nextAction: json.nextAction || null,
        requestId: json.requestId || null,
      });
      throw err;
    }
    return json;
  }
  function renderIntro(portraitOrigin) {
    const voice = mode !== 'text';
    const hasHistory = history.childElementCount > 0;
    const destination = nav && hasHistory ? dock : ring;
    const moving = destination !== portrait.parentNode;
    // Loading an existing conversation should already look settled.
    const from = moving && (pending || mount.classList.contains('voice') !== voice)
      ? portraitOrigin ?? portrait.getBoundingClientRect() : null;
    mount.classList.toggle('voice', voice);
    mount.classList.toggle('has-history', hasHistory);
    dock.classList.toggle('in-voice', voice);
    // Keep the transcript mounted and put only interim speech or an input
    // error in the voice controls. Completed turns already have a text row.
    const captionHost = hasHistory ? signal : intro;
    if (spoken.parentNode !== captionHost) captionHost.append(spoken);
    signal.classList.toggle('listening', mode === 'voice');
    if (moving) movePortrait(destination, from);
    updatePresence();
    const empty = !history.childElementCount;
    const explicitBuiltin = readiness?.mode === 'builtin';
    const first = ready() && !voice && !completed.has(host) && empty && !explicitBuiltin;
    const choosing = first && providers === false;
    const prepared = first && available() && providers === true && Boolean(chosen);
    const connecting = !state.directoryLoaded || state.connStatus === 'connecting' ||
      (state.connStatus === 'ready' && !state.capabilities);
    mount.classList.toggle('setup', choosing || !available());
    mount.classList.toggle('choosing', choosing);
    mount.classList.toggle('prepared', prepared);
    heading.textContent = t(voice && !hasHistory ? 'assistant.hear' : choosing ? 'assistant.paired' : prepared ? 'assistant.ready' :
      !ready() && !state.computers.length ? 'assistant.connect' : 'assistant.title');
    choices.hidden = !choosing;
    if (choosing) mountChoices();
    firstModel.hidden = firstActions.hidden = !prepared;
    if (prepared) {
      firstModel.replaceChildren([chosen.toolLabel, chosen.modelLabel || chosen.model || chosen.providerLabel].filter(Boolean).join(' · '),
        createIconSvg('chevron-right', 14));
      help.hidden = !available();
      help.replaceChildren(t('assistant.help'), createIconSvg('corner-down-left', 16));
      task.replaceChildren(t('assistant.task'), createIconSvg('arrow-right', 16));
    }
    next.hidden = connecting || voice || choosing || prepared || available();
    next.classList.toggle('new-chat', ready() && !available());
    next.textContent = t(needsOwner() ? 'assistant.verify_owner' : ready() ? 'nav.new_chat' : 'assistant.connect');
    guide.hidden = !choosing && next.hidden;
    guide.textContent = t(choosing ? 'assistant.setup' : ready() ? assistantUnavailableKey(state.capabilities)
      : state.computers.length ? 'sessions.connect_prompt' : 'assistant.next');
    composer.hidden = choosing || !available();
    const showPendingApprovals = available() && !voice && !choosing && pendingAgentApprovals.length > 0 && Boolean(agentSessionId);
    const showRuntimeIssue = available() && !voice && !choosing && readiness?.mode === 'model' && readiness?.ready === false;
    const showBuiltinHint = available() && !voice && !choosing && (explicitBuiltin || capabilities?.mode === 'builtin') && !showRuntimeIssue && !showPendingApprovals;
    const showLookupRetry = available() && !voice && lookupFailed && !showRuntimeIssue && !showPendingApprovals;
    runtimeBanner.hidden = !showPendingApprovals && !showRuntimeIssue && !showBuiltinHint && !showLookupRetry;
    runtimeBanner.classList.toggle('is-error', showRuntimeIssue || showLookupRetry);
    if (showPendingApprovals) {
      const reviewBtn = action('assistant-banner-btn', () => reviewAgentApprovals());
      reviewBtn.textContent = t('assistant.pending_approval_action');
      const summary = pendingAgentApprovals[0]?.title || t('assistant.pending_approval_action');
      runtimeBanner.replaceChildren(el('span', 'assistant-banner-text', summary), reviewBtn);
    } else if (showRuntimeIssue) {
      const fixBtn = action('assistant-banner-btn', () => {
        void runtime.openAtFailure(readiness, {
          openTools,
          onSelected: () => { initialized = false; update(); },
          onConfigSaved(res) { syncAssistantConfig(res); },
        });
      });
      fixBtn.textContent = t(readiness.retryable && readiness.nextAction === 'retry_catalog' ? 'devices.retry' : 'assistant.fix_runtime');
      runtimeBanner.replaceChildren(
        el('span', 'assistant-banner-text', assistantRuntimeErrorCopy(readiness) || t('assistant.err_provider')),
        fixBtn,
      );
    } else if (showLookupRetry) {
      const retryBtn = action('assistant-banner-btn', () => { lookupFailed = false; initialized = false; update(); });
      retryBtn.textContent = t('devices.retry');
      runtimeBanner.replaceChildren(el('span', 'assistant-banner-text', t('assistant.lookup_failed')), retryBtn);
    } else if (showBuiltinHint) {
      const upgradeBtn = action('assistant-banner-btn', () => {
        runtime.choose({
          openTools,
          onSelected: () => { initialized = false; update(); },
          onConfigSaved(res) { syncAssistantConfig(res); },
        });
      });
      upgradeBtn.textContent = t('assistant.upgrade_model');
      runtimeBanner.replaceChildren(el('span', 'assistant-banner-text', t('assistant.builtin_banner')), upgradeBtn);
    } else {
      runtimeBanner.replaceChildren();
    }
    field.placeholder = t(canSteer() ? 'assistant.add_instruction' : 'assistant.ask');
    field.setAttribute('aria-label', field.placeholder);
    const hintKey = getLocale() + ':' + Boolean(state.projects.length);
    if (language !== hintKey) {
      language = hintKey;
      hints.replaceChildren();
      const entries = state.projects.length
        ? ['assistant.prompt1', 'assistant.prompt2', 'assistant.prompt3']
        : ['assistant.help', 'assistant.project'];
      for (const key of entries) {
        const label = t(key);
        const prompt = action('', () => key === 'assistant.project' ? newProject() : askOrStart(label));
        prompt.replaceChildren(label, createIconSvg('corner-down-left', 16));
        hints.append(prompt);
      }
      icon(keyboard, 'keyboard', 'assistant.type');
      icon(close, 'close', 'chat.voice.cancel');
    }
    icon(mic, mode === 'paused' ? 'mic' : 'mic-off', mode === 'paused' ? 'assistant.retry' : 'assistant.stop');
    mic.disabled = pending;
    icon(add, 'plus', 'chat.add_attachment');
    const changed = add.hidden === supportsFiles();
    add.hidden = !supportsFiles();
    if (changed) fit();
    else setPrimary();
  }
  function setPrimary() {
    const typed = Boolean(field.value.trim() || drafts.length);
    primary.disabled = pending && (!typed || !canSteer());
    primary.classList.toggle('send', typed);
    icon(primary, typed ? 'arrow-up' : 'audio-lines',
      typed ? (canSteer() ? 'chat.steer' : 'assistant.send') : 'chat.voice.start');
    icon(expand, composer.classList.contains('full') ? 'compress' : 'expand',
      composer.classList.contains('full') ? 'assistant.shrink' : 'assistant.expand');
  }
  function fit() {
    setPrimary();
    if (composer.classList.contains('full') || !mount.clientWidth) return;
    const { width, height, tall } = measureComposer(mirror, field.value, {
      frame: Math.min(780, mount.clientWidth - 28),
      viewport: Math.min(820, mount.clientWidth), controls: add.hidden ? 76 : 112,
    });
    composer.style.setProperty('--assistant-width', width + 'px');
    composer.classList.toggle('multi', tall);
    field.style.height = (tall ? Math.max(74, height) : 24) + 'px';
  }
  function full(on) {
    composer.classList.toggle('full', on);
    mount.closest('.app-shell').classList.toggle('assistant-editing', on);
    if (on) pushHistoryLayer('assistant-editor');
    field.removeAttribute('style');
    fit();
    if (on) field.focus();
  }
  field.oninput = fit;
  field.onkeydown = event => {
    if (event.key === 'Escape') { if (!dismiss()) field.blur(); return; }
    if (event.key === 'Enter' && !event.isComposing && !event.shiftKey && !composer.classList.contains('full')
      && matchMedia('(pointer:fine)').matches && (field.value.trim() || drafts.length)) {
      event.preventDefault();
      void send(field.value.trim(), false);
    }
  };
  let width = 0;
  const layoutObserver = new ResizeObserver(() => {
    if (width !== mount.clientWidth) fit();
    width = mount.clientWidth;
    if (!width) return;
    mount.style.setProperty('--assistant-nav-height', (nav?.offsetHeight || 0) + 'px');
    mount.style.setProperty('--assistant-form-height', composer.offsetHeight + 'px');
  });
  layoutObserver.observe(mount);
  layoutObserver.observe(composer);
  if (nav) layoutObserver.observe(nav);
  const confirmed = new Set();
  function review(card, trigger) {
    const id = epoch;
    const confirmation = confirmationFor(card);
    const computer = state.activeComputer?.alias || host;
    openSheet({
      title: card.title || t('chat.approval_title'), subtitle: computer,
      renderBody(container) {
        const details = el('div', 'assistant-request');
        for (const line of [card.target, card.impactSummary, card.diffSummary]) {
          if (line) details.append(el('p', '', line));
        }
        container.append(details);
        if (!confirmation || confirmed.has(card.approvalId)) return;
        const submit = action('pill-btn pill-btn-primary rg-action', async () => {
          if (!current(id) || !available() || confirmed.has(card.approvalId) || submit.disabled) return;
          submit.disabled = true;
          try {
            const { path, payload } = confirmation;
            const result = await state.transport.fetch(path, {
              method: 'POST', body: JSON.stringify(payload),
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': payload.idempotencyKey },
            });
            if (!result.ok) throw new Error(t('chat.approval_failed') + ' (' + result.status + ')');
            if (!current(id)) return;
            confirmed.add(card.approvalId);
            trigger.textContent = t('chat.approved');
            trigger.disabled = true;
            if (submit.isConnected && state.sheetOpen) closeSheet();
            showToast(t('chat.approved'));
          } catch (error) {
            if (current(id)) showToast(error.message);
            submit.disabled = false;
          }
        });
        submit.textContent = t('chat.approve');
        container.append(submit);
      },
    });
  }

  function reviewAgentApprovals() {
    const id = epoch;
    const computer = state.activeComputer?.alias || host;
    openSheet({
      title: t('assistant.pending_approval_action'), subtitle: computer,
      renderBody(container) {
        const list = el('div', '');
        const renderList = () => {
          list.replaceChildren();
          for (const item of pendingAgentApprovals) {
            const details = el('div', 'assistant-request');
            if (item.title) details.append(el('p', '', item.title));
            if (item.command) details.append(el('p', '', item.command));
            if (item.reason) details.append(el('p', '', item.reason));
            const actionsRow = el('div', '');
            actionsRow.style.display = 'flex';
            actionsRow.style.gap = '8px';
            const approveBtn = action('pill-btn pill-btn-primary rg-action', () => decide('approve'));
            approveBtn.textContent = t('chat.approve');
            const denyBtn = action('pill-btn rg-action', () => decide('deny'));
            denyBtn.textContent = t('chat.deny');
            async function decide(decision) {
              if (!current(id) || !available() || !agentSessionId || approveBtn.disabled || denyBtn.disabled) return;
              approveBtn.disabled = denyBtn.disabled = true;
              try {
                const path = '/api/sessions/' + encodeURIComponent(agentSessionId) +
                  '/approvals/' + encodeURIComponent(item.approvalId);
                const res = await state.transport.fetch(path, {
                  method: 'POST',
                  body: JSON.stringify({ decision }),
                  headers: { 'Content-Type': 'application/json' },
                });
                if (!res.ok) throw new Error(t('chat.approval_failed') + ' (' + res.status + ')');
                if (!current(id)) return;
                pendingAgentApprovals = pendingAgentApprovals.filter(entry => entry.approvalId !== item.approvalId);
                renderIntro();
                if (!pendingAgentApprovals.length && state.sheetOpen) closeSheet();
                else renderList();
                if (decision === 'approve') showToast(t('chat.approved'));
              } catch (error) {
                if (current(id)) showToast(error.message);
                approveBtn.disabled = denyBtn.disabled = false;
              }
            }
            actionsRow.append(approveBtn, denyBtn);
            details.append(actionsRow);
            list.append(details);
          }
        };
        renderList();
        container.append(list);
      },
    });
  }

  function renderAnswer(node, responseText, streaming = false) {
    // Only historic built-in summaries can contain an unmatched closing delimiter.
    const lines = responseText.split('\n');
    if (lines.length >= 3 && /^(Recent file deliveries|最近交付的文件|最近交付的檔案|最近の納品ファイル|최근 전달된 파일|Fichiers récemment livrés|Archivos entregados recientemente)$/.test(lines[0])) {
      for (let i = 1; i < lines.length - 1; i++) {
        lines[i] = lines[i].replace(/(\.[a-z0-9]{1,12})`{1,3}$/i, '$1');
      }
    }
    // Keep replies selectable plain text with only emphasis and list markers.
    // Never parse HTML, fetch images or reformat examples inside code.
    const content = document.createDocumentFragment();
    let fence = '';
    for (const [index, line] of lines.entries()) {
      if (index) content.append('\n');
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (fence || marker) {
        if (!fence) fence = marker;
        else if (marker?.startsWith(fence)) fence = '';
        content.append(line);
        continue;
      }
      if (line.includes('`') || /^(?: {4}|\t)/.test(line)) {
        content.append(line);
        continue;
      }
      const prose = line.replace(/^( {0,3})[-*] /, '$1• ');
      let offset = 0;
      for (const match of prose.matchAll(/\*\*([^*\n]+)\*\*/g)) {
        content.append(prose.slice(offset, match.index), el('strong', '', match[1]));
        offset = match.index + match[0].length;
      }
      const tail = prose.slice(offset);
      content.append(streaming && index === lines.length - 1 ? tail.replace(/\*\*([^*]*)\*?$/, '$1') : tail);
    }
    node.replaceChildren(content);
    return node;
  }
  function reviewButton(card) {
    const button = action('assistant-review', () => review(card, button));
    button.disabled = confirmed.has(card.approvalId);
    button.textContent = t(button.disabled ? 'chat.approved' : 'assistant.review');
    return button;
  }
  // One projection for the stream, the final POST and durable history. Old
  // hosts did not preserve the boundaries between responses and additions.
  function messagesOf(source, text = source.responseText) {
    if (Array.isArray(source.timeline)) return source.timeline;
    const legacy = source.diagnostics?.steering;
    const items = Array.isArray(legacy)
      ? legacy.map((text, i) => ({ role: 'user', id: String(i), text })) : [];
    if (text) items.push({ role: 'assistant', id: 'reply', text });
    return items;
  }
  function questionContents(node, text, attachments) {
    node.replaceChildren();
    if (attachments?.length) {
      // History can name an asset on this computer, never an arbitrary URL.
      const files = attachments.map(file => file.file instanceof Blob ? file : {
        assetId: file.assetId, originalName: file.originalName, mimeType: file.mimeType, sizeBytes: file.sizeBytes,
      });
      node.append(renderMessageAttachments(files, { transport: state.transport, onToast: showToast, preview }));
    }
    if (text) node.append(el('span', 'assistant-question-text', text));
    return node;
  }
  function questionNode(text, attachments) {
    return questionContents(el('div', 'assistant-question'), text, attachments);
  }
  function renderTimeline(turn, messages, streaming = false) {
    const follow = turn === activeTurn && followsTail();
    const previous = turn.rows || new Map();
    const rows = new Map();
    turn.native = messages;
    // Pending follow-ups sit below the native rows. New snapshots can grow
    // the current reply above them without clearing the user's next draft.
    const timeline = projectAssistantTimelineEntries(messages, turn.deliveries);
    let cursor = turn.question;
    for (const item of timeline) {
      const user = item.role === 'user';
      if (!user && item.role !== 'assistant') continue;
      const text = typeof item.text === 'string' ? item.text : '';
      const files = user && Array.isArray(item.attachments) ? item.attachments : [];
      if (!text && !files.length) continue;
      const key = item.role + ':' + item.id;
      if (rows.has(key)) continue;
      const row = previous.get(key) || { node: user ? el('div', 'assistant-question') : el('p', 'assistant-answer') };
      const { node } = row;
      if (!cursor) turn.group.append(node);
      else if (cursor.nextSibling !== node) cursor.after(node);
      cursor = node;
      rows.set(key, row);
      const live = streaming && !user && item === messages.at(-1);
      if (user) {
        const delivery = turn.deliveries?.get(item.id);
        const fileKey = files.map(file => file.localId || file.assetId).join(',');
        if (row.text !== text || row.fileKey !== fileKey) {
          if (!delivery || item.local || row.text !== text || !keepLocal(node, delivery.files, files)) {
            questionContents(node, text, files);
            if (delivery && !item.local) release(delivery.files);
          }
          row.fileKey = fileKey;
        }
        if (delivery && !item.local) {
          turn.deliveries.delete(item.id);
          delivery.retry?.remove();
        }
      } else if (row.text !== text || row.live !== live) {
        renderAnswer(node, text, live);
        if (live) row.reveal ??= smoothReply(node);
        row.reveal?.(!live);
        row.live = live;
      }
      row.text = text;
    }
    for (const [key, row] of previous) if (!rows.has(key)) {
      row.node.remove();
      releaseDetachedPreviews();
    }
    turn.lastRole = messages.at(-1)?.role;
    turn.rows = rows;
    if (follow) body.scrollTop = body.scrollHeight;
  }
  function appendTurn(turn, target = history) {
    const question = turn.transcript || turn.attachments?.length ? questionNode(turn.transcript, turn.attachments) : null;
    if (question) target.append(question);
    renderTimeline({ group: target, question }, messagesOf(turn));
    if (turn.approvalCard) target.append(reviewButton(turn.approvalCard));
  }
  async function load(id) {
    try {
      lookupFailed = false;
      // The singleton summary contains the runtime. Loading conversation history
      // must not block the settings or discard a saved choice on a history error.
      const homeResult = request(VOICE + '?assistantHome=1');
      const home = homeResult.then(result =>
        result.sessions?.find(s => s.contextSummary?.assistantHome === true) || null);
      if (supportsRuntime()) void runtime.refresh(null, home);
      const result = await homeResult;
      if (!current(id)) return;
      readiness = result.readiness || null;
      capabilities = result.readiness?.capabilities || result.capabilities || null;
      const saved = result.sessions?.find(s => s.contextSummary?.assistantHome === true) || null;
      agentSessionId = saved?.contextSummary?.agentSessionId || '';
      if (saved || session) {
        const detail = saved ? await request(VOICE + '/' + encodeURIComponent(saved.id) + '?turnLimit=100') : {};
        if (!current(id)) return;
        if (detail.readiness) readiness = detail.readiness;
        capabilities = detail.readiness?.capabilities || detail.capabilities || capabilities;
        if (detail.session?.contextSummary?.agentSessionId) agentSessionId = detail.session.contextSummary.agentSessionId;
        const follow = !session || followsTail();
        const previousTop = body.scrollTop;
        session = saved?.id || '';
        // On resume keep the current exchange's landing space. Flattening
        // that last row would clamp the reader back down for a short answer.
        const lastId = history.lastElementChild?.dataset.turnId;
        const keep = new Set([...failedTurns].map(turn => turn.group));
        if (activeTurn?.id === id) keep.add(activeTurn.group);
        for (const node of [...history.children]) if (!keep.has(node)) node.remove();
        const restored = document.createDocumentFragment();
        detail.turns?.forEach(turn => {
          if (lastId && turn.id === lastId) {
            const group = el('div', 'assistant-turn restored');
            group.dataset.turnId = lastId;
            appendTurn(turn, group);
            restored.append(group);
          } else appendTurn(turn, restored);
        });
        history.prepend(restored);
        releaseDetachedPreviews();
        renderIntro();
        if (!reading && activeTurn && history.contains(activeTurn.group)) {
          // A first question may already be in flight when history arrives.
          stopFlight?.();
          body.scrollTop = activeTurn.group.getBoundingClientRect().top - history.getBoundingClientRect().top;
        } else body.scrollTop = follow && !reading ? body.scrollHeight : previousTop;
      } else renderIntro();
      initialized = true;
    } catch (error) {
      if (current(id)) {
        lookupFailed = true;
        renderIntro();
        showToast(error.message);
      }
    } finally {
      if (id === epoch) loading = null;
    }
  }
  function update() {
    const instance = state.activeComputer?.instanceId || '';
    const access = !ready() ? null : supportsRuntime() ? 'runtime' : available() ? 'builtin' : 'chat';
    // Keep the conversation through a transient reconnect, but discard the old
    // history and provider selection if the owner or runtime grant changed.
    if (host !== instance || (access && accessMode && accessMode !== access)) {
      reset();
      host = instance;
    }
    if (access) accessMode = access;
    if (!ready()) initialized = false;
    if (!available() && mode !== 'text') leave();
    renderIntro();
    const accountId = currentCloudAccountId();
    if (accountId && accountId !== asrAccountId && !asrUsagePromise) {
      asrUsage = null;
      void refreshAsrUsage();
    }
    if (!ready() || loading || initialized || pending) return;
    const id = epoch;
    if (available()) loading = load(id);
    else initialized = true;
    if (supportsRuntime()) return;
    const requestId = ++providerRequest;
    void request('/api/native-providers').then(result => {
      if (!current(id) || requestId !== providerRequest) return;
      const list = Array.isArray(result.providers) ? result.providers : [];
      const preferred = list.find(item => item.enabled !== false && item.credentialOk !== false &&
        item.id === chosen?.providerId) || list.find(item => item.enabled !== false && item.credentialOk !== false);
      providers = Boolean(preferred);
      chosen = preferred ? (chosen?.providerId === preferred.id ? chosen : providerIdentity(preferred)) : null;
      renderIntro();
    }).catch(() => {
      if (!current(id) || requestId !== providerRequest) return;
      providers = true;
      renderIntro();
    });
  }
  let stopFlight;
  function placeQuestion(group, question, origin) {
    stopFlight?.();
    reading = false;
    // Move the actual scroll position and the new bubble on the same clock.
    // The bubble's offset only bridges the gap from the composer to its row.
    const from = body.scrollTop;
    const to = group.getBoundingClientRect().top - history.getBoundingClientRect().top;
    const row = question.getBoundingClientRect();
    if (!origin?.width || !row.width || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      body.scrollTop = to;
      return;
    }
    const dx = origin.left + 4 - row.left;
    const dy = Math.max(0, origin.bottom - Math.min(27, origin.height / 2) - row.top - row.height / 2);
    const duration = group.previousElementSibling ? 430 : 300;
    let frame, started;
    const listeners = new AbortController();
    const finish = stopFlight = () => {
      cancelAnimationFrame(frame);
      listeners.abort();
      question.style.transform = question.style.opacity = '';
      group.classList.remove('arriving');
      stopFlight = null;
    };
    for (const type of ['pointerdown', 'keydown']) {
      body.addEventListener(type, takeOver, { passive: true, signal: listeners.signal });
    }
    group.classList.add('arriving');
    const advance = now => {
      started ??= now;
      const t = Math.max(0, Math.min(1, (now - started) / duration));
      const remaining = (1 - t) ** 3 * (1 + 2.3 * t);
      body.scrollTop = to + (from - to) * remaining;
      if (t === 1 || !group.isConnected) return finish();
      question.style.transform = `translate(${dx * remaining}px,${dy * remaining}px)`;
      question.style.opacity = String(Math.min(1, .62 + t));
      frame = requestAnimationFrame(advance);
    };
    advance(performance.now());
  }
  // The transport supplies cumulative snapshots at irregular intervals. Lay
  // out each snapshot once, then move a soft edge over the actual text lines.
  // No per-character elements, timers or rewriting of the text on each frame.
  function smoothReply(node) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let rows = [], frame = 0, arrived = 0, previous = 0, cadence = 460;
    let edge = 0, parked = 0, total = 0, velocity = 0, height = 0, width = 0;
    let rowHeight, rtl;
    function finish() {
      cancelAnimationFrame(frame);
      frame = 0;
      parked = edge = total;
      node.style.mask = node.style.maxHeight = node.style.overflow = '';
      height = 0;
    }
    function paint(now) {
      edge += Math.max(0, now - previous) * velocity;
      previous = now;
      if (!node.isConnected || edge >= total || reduced.matches || document.hidden) return finish();
      const masks = [];
      // Grow the feather from zero when a new packet follows a network pause.
      const feather = Math.min(width, Math.max(78, velocity * 60), (edge - parked) * 1.5);
      let top = 0, bottom = 0;
      for (const row of rows) {
        if (row.start >= edge + feather) break;
        bottom = Math.ceil(row.top + rowHeight);
        if (row.end <= edge) { top = bottom; continue; }
        const stop = row.inset + edge - row.start;
        const gradient = 'linear-gradient(to ' + (rtl ? 'left' : 'right') + ',#000 ' +
          stop + 'px,transparent ' + (stop + feather) + 'px)';
        masks.push(gradient + ' 0 ' + row.top + 'px / 100% ' + rowHeight + 'px no-repeat');
      }
      if (top) masks.push('linear-gradient(#000,#000) 0 0 / 100% ' + top + 'px no-repeat');
      node.style.mask = masks.join(',') || 'linear-gradient(transparent,transparent)';
      if (height !== bottom) {
        const follow = followsTail();
        height = bottom;
        node.style.maxHeight = Math.max(rowHeight, height) + 'px';
        if (follow) body.scrollTop = body.scrollHeight;
      }
      frame = requestAnimationFrame(paint);
    }
    return final => {
      if (reduced.matches || document.hidden || !CSS.supports('mask-image', 'linear-gradient(#000,transparent)')) return finish();
      const box = node.getBoundingClientRect();
      if (!box.width || (width && width !== box.width)) return finish();
      width = box.width;
      const style = getComputedStyle(node);
      rowHeight = parseFloat(style.lineHeight);
      rtl = style.direction === 'rtl';
      const range = document.createRange();
      range.selectNodeContents(node);
      rows = [];
      // Bold runs and inline text produce separate rectangles on the same line.
      for (const rect of range.getClientRects()) {
        if (!rect.width) continue;
        const top = Math.floor((rect.top + rect.height / 2 - box.top) / rowHeight) * rowHeight;
        const inset = rtl ? box.right - rect.right : rect.left - box.left;
        let row = rows.at(-1);
        if (!row || row.top !== top) rows.push(row = { top, inset, far: inset + rect.width });
        row.inset = Math.min(row.inset, inset);
        row.far = Math.max(row.far, inset + rect.width);
      }
      total = 0;
      for (const row of rows) {
        row.start = total;
        row.end = total += row.far - row.inset;
      }
      if (!total || total <= edge) return finish();
      const now = performance.now();
      if (arrived) cadence = .55 * cadence + .45 * Math.min(710, now - arrived);
      arrived = previous = now;
      velocity = Math.max(.38, (total - edge) / (final ? 190 : Math.max(160, cadence * 1.18)));
      node.style.overflow = 'clip';
      cancelAnimationFrame(frame);
      paint(now);
    };
  }
  function offerModel(turn, transcript) {
    stopFlight?.();
    leave();
    if (!field.value && !drafts.length) {
      turn.group.remove();
      field.value = transcript;
      drafts = turn.files;
      turn.files = [];
      renderDrafts();
    } else {
      // A second draft can already be in the editor. Keep this one available
      // as a manual retry with a fresh key and the newly selected runtime.
      turn.prepared = false;
      turn.key = null;
      turn.retry = action('assistant-retry', () => void send(transcript, false, turn));
      turn.retry.textContent = t('devices.retry');
      turn.question.after(turn.retry);
      failedTurns.add(turn);
    }
    completed.add(host);
    renderIntro();
    fit();
    if (!current(turn.id) || state.tab !== 'home' || state.sheetOpen || document.hidden) return;
    field.blur();
    openSheet({
      title: t('assistant.model_prompt'),
      renderBody(container) {
        const prompt = el('div', 'assistant-runtime-prompt');
        const choose = action('rg-btn rg-compact-action', () => {
          if (!current(turn.id) || !supportsRuntime()) return closeSheet();
          runtime.choose({ openTools, onSelected: () => showToast(t('assistant.model_ready')) });
        });
        choose.textContent = t('chat.choose_model');
        const later = action('rg-btn text', closeSheet);
        later.textContent = t('assistant.model_later');
        prompt.append(el('p', '', t('assistant.model_explanation')), choose, later);
        container.append(prompt);
      },
    });
  }
  const requestKey = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  async function upload(turn, sid, key, files, question) {
    if (!files.length) return [];
    const transport = state.transport;
    function check() {
      if (!current(turn.id) || activeTurn !== turn || session !== sid || !supportsFiles()
          || transport !== state.transport) throw new Error(t('sessions.connect_prompt'));
    }
    check();
    question.setAttribute('aria-busy', 'true');
    const progress = el('span', 'assistant-uploading', t('chat.uploading'));
    progress.setAttribute('role', 'status');
    question.append(progress);
    try {
      const uploaded = await uploadMessageAttachments({
        fetch(path, options) { check(); return transport.fetch(path, options); },
      }, files, sid, key);
      check();
      return uploaded;
    } finally {
      progress.remove();
      question.removeAttribute('aria-busy');
    }
  }
  async function steer(turn, transcript, retry = null) {
    if (!canSteer() || turn !== activeTurn || retry?.waiting) return;
    const delivery = retry || { id: requestKey(), text: transcript, files: drafts };
    turn.deliveries.set(delivery.id, delivery);
    delivery.waiting = true;
    delivery.retry?.remove();
    if (!retry) clearDraft();
    // Appends follow the same scroll policy as the stream. A reader who
    // scrolled into history keeps that position when sending a correction.
    renderTimeline(turn, turn.native || [], true);
    const node = turn.rows.get('user:' + delivery.id).node;
    try {
      // A second tap during session creation still refers to this exact POST.
      // Never promote a late instruction to a fresh turn on another runtime.
      const sid = await turn.readyToSteer;
      if (!sid || !current(turn.id) || activeTurn !== turn || !canSteer()) throw new Error();
      const attachments = await upload(turn, sid, delivery.id, delivery.files, node);
      if (!current(turn.id) || activeTurn !== turn || !canSteer()) throw new Error();
      const receipt = await request(VOICE + '/' + encodeURIComponent(sid) + '/turn', {
        steerFor: turn.key, transcript, idempotencyKey: delivery.id,
        ...(attachments.length ? { attachments } : {}),
      });
      if (receipt.steered !== true) throw new Error();
      delivery.accepted = true;
    } catch {
      if (turn.id !== epoch || !turn.deliveries.has(delivery.id) || activeTurn !== turn) return;
      delivery.waiting = false;
      delivery.retry = action('assistant-retry', () => void steer(turn, transcript, delivery));
      delivery.retry.textContent = t('devices.retry');
      node.append(delivery.retry);
      showToast(t('assistant.append_failed'));
    }
  }
  function finishDeliveries(turn) {
    // A closed native turn cannot take more input. Keep unaccepted messages
    // independently retryable, even if the user is already typing again.
    let cursor = turn.group.isConnected ? turn.group : null;
    for (const delivery of turn.deliveries.values()) {
      const key = 'user:' + delivery.id;
      const question = turn.rows.get(key)?.node;
      if (!question) continue;
      delivery.retry?.remove();
      if (delivery.accepted) {
        keepLocal(question, delivery.files, delivery.files);
        continue;
      }
      turn.rows.delete(key);
      const group = el('div', 'assistant-turn assistant-undelivered');
      const failed = { id: turn.id, group, question, files: delivery.files };
      failed.retry = action('assistant-retry', () => void send(delivery.text, false, failed));
      failed.retry.textContent = t('devices.retry');
      group.append(question, failed.retry);
      if (cursor) cursor.after(group);
      else history.append(group);
      cursor = group;
      failedTurns.add(failed);
    }
    turn.deliveries.clear();
  }
  async function send(transcript, voice, retry = null) {
    const files = retry?.files || (voice ? [] : drafts);
    if (!available() || (!transcript && !files.length)) return;
    if (files.length && !supportsFiles()) return showToast(t('assistant.runtime_update'));
    if (transcript.length > field.maxLength) {
      showToast(transcript.length + ' / ' + field.maxLength);
      return;
    }
    if (pending) {
      if (!voice && !retry && canSteer()) await steer(activeTurn, transcript);
      return;
    }
    const id = epoch, gen = voiceGeneration;
    pending = true;
    // Adding the first full-height exchange displaces the welcome layout.
    // Capture the visible ring before clearing the composer or inserting it.
    const portraitOrigin = !history.childElementCount ? portrait.getBoundingClientRect() : null;
    const origin = !retry ? composer.getBoundingClientRect() : null;
    if (voice) voiceHint = dictation = '';
    else if (!retry) clearDraft();
    const question = retry?.question || questionNode(transcript, files);
    const follow = followsTail();
    const group = retry?.group || el('div', 'assistant-turn');
    const turn = activeTurn = retry || { id, question, group, files };
    let signalReady;
    turn.readyToSteer = new Promise(resolve => { signalReady = resolve; });
    Object.assign(turn, { id, lastRole: null, activity: '', deliveries: new Map() });
    if (retry) { failedTurns.delete(turn); turn.retry?.remove(); }
    else { group.append(question); history.append(group); }
    renderIntro(portraitOrigin);
    if (!retry) placeQuestion(group, question, origin);
    else if (follow) body.scrollTop = body.scrollHeight;
    let previewing = false;
    try {
      await loading;
      if (!current(id)) throw new Error(t('sessions.connect_prompt'));
      const selected = retry?.prepared ? retry.selected : supportsRuntime() ? await runtime.forTurn() : undefined;
      if (!current(id) || !available() || (selected !== undefined && !supportsRuntime())) throw new Error(t('sessions.connect_prompt'));
      const key = turn.key || requestKey();
      Object.assign(turn, { key, selected, prepared: true });
      if (!session) {
        const created = await request(VOICE, { assistantHome: true, language: getLocale(), deviceType: 'web' });
        if (!current(id)) throw new Error(t('sessions.connect_prompt'));
        if (!created.session?.contextSummary?.assistantHome) throw new Error(t('providers.action_failed'));
        session = created.session.id;
      }
      const sessionId = session;
      const transport = state.transport;
      const attachments = await upload(turn, sessionId, key, files, question);
      if (!current(id) || activeTurn !== turn) throw new Error(t('sessions.connect_prompt'));
      const useAgentSession = supportsAgentSession() && capabilities?.executionSession === true;
      const post = request(VOICE + '/' + encodeURIComponent(sessionId) + '/turn', {
        transcript, idempotencyKey: key, deviceType: 'web', confidence: 1, language: getLocale(),
        ...(attachments.length ? { attachments } : {}),
        ...(supportsRuntime() ? { promptForRuntime: true } : {}),
        ...(useAgentSession ? { useAgentSession: true } : {}),
        ...(selected === undefined ? {} : { runtime: selected }),
      });
      if (state.capabilities.assistantTurnPreview === true) {
        // The first POST can still be authenticating when a second one is
        // sent. Release early appends once this exact turn is visible.
        previewing = true;
        void (async () => {
          let revision = 0;
          await new Promise(resolve => setTimeout(resolve, 200));
          while (previewing && current(id) && activeTurn === turn) {
            try {
              const url = VOICE + '/' + encodeURIComponent(sessionId) + '?previewKey=' + encodeURIComponent(key) + '&after=' + revision;
              const res = await transport.fetch(url, { method: 'GET', lane: 'bg' });
              if (!res.ok) { signalReady(sessionId); break; }
              const data = await res.json();
              if (!previewing || !current(id) || activeTurn !== turn) break;
              if (data.schemaVersion === 1 && Number.isSafeInteger(data.revision) && data.revision > revision) {
                signalReady(sessionId);
                revision = data.revision;
                turn.activity = ['overview','sessions','runtime','approval'].includes(data.activity)
                  ? t('assistant.activity.' + data.activity) : '';
                if (Array.isArray(data.timeline) || data.responseText) renderTimeline(turn, messagesOf(data), true);
                updatePresence();
              }
            } catch { signalReady(sessionId); break; }
            await new Promise(resolve => setTimeout(resolve, revision ? 60 : 150));
          }
        })();
      } else signalReady(sessionId);
      const reply = await post;
      previewing = false;
      if (id !== epoch) return;
      if (reply.agentSessionId) agentSessionId = reply.agentSessionId;
      else if (reply.session?.contextSummary?.agentSessionId) agentSessionId = reply.session.contextSummary.agentSessionId;
      if (reply.capabilities) capabilities = reply.capabilities;
      pendingAgentApprovals = Array.isArray(reply.pendingApprovals) ? reply.pendingApprovals : [];
      if (supportsRuntime()) runtime.accepted(selected, reply.session?.contextSummary?.runtime);
      if (supportsRuntime() && needsModel(reply, selected)) {
        offerModel(turn, transcript);
        return;
      }
      if (reply.turn?.id) group.dataset.turnId = reply.turn.id;
      if (attachments.length) {
        if (!keepLocal(question, files, attachments)) {
          questionContents(question, transcript, attachments);
          release(files);
        }
        turn.files = [];
      }
      const responseText = reply.responseText || reply.clarificationPrompt || reply.turn?.responseText;
      const approvalCard = reply.approvalCard || reply.turn?.approvalCard;
      const messages = messagesOf(reply.turn || reply, responseText);
      renderTimeline(turn, messages);
      if (approvalCard) {
        const button = reviewButton(approvalCard);
        group.append(button);
        if (current(id) && state.tab === 'home' && !state.sheetOpen && !document.hidden) {
          leave();
          review(approvalCard, button);
        }
      }
      if (voice && mode !== 'text' && gen === voiceGeneration) {
        mode = 'paused';
        if (responseText && speechEnabled() && window.speechSynthesis) {
          const audio = new SpeechSynthesisUtterance([...turn.rows.values()]
            .filter(row => row.node.classList.contains('assistant-answer')).map(row => row.node.textContent).join('\n'));
          audio.lang = getLocale();
          const speaking = live => {
            if (gen !== voiceGeneration || id !== epoch || mode !== 'paused') return;
            voiceHint = live ? t('assistant.speaking') : '';
            updatePresence();
          };
          audio.onstart = () => speaking(true);
          audio.onend = audio.onerror = () => speaking(false);
          speechSynthesis.speak(audio);
        }
      }
    } catch (error) {
      if (id !== epoch) return;
      const msg = assistantRuntimeErrorCopy(error) || error.message;
      const isRuntimeError = ['ASSISTANT_RUNTIME_UNAVAILABLE', 'ASSISTANT_RUNTIME_INVALID'].includes(error?.code) || Boolean(error?.nextAction);
      if (isRuntimeError && error?.nextAction && error.nextAction !== 'retry_turn' && supportsRuntime()) {
        // Update readiness banner and offer direct jump to the failing step while keeping the turn retryable.
        readiness = {
          ...(readiness || { mode: 'model' }),
          mode: 'model',
          ready: false,
          failureStage: error.failureStage || null,
          reasonCode: error.reasonCode || error.code || null,
          invalidField: error.invalidField || null,
          retryable: Boolean(error.retryable),
          nextAction: error.nextAction,
          requestId: error.requestId || null,
        };
        const fix = action('assistant-retry', () => {
          void runtime.openAtFailure(error, {
            openTools,
            onSelected: () => showToast(t('assistant.model_ready')),
            onConfigSaved(res) { syncAssistantConfig(res); },
          });
        });
        fix.textContent = t('assistant.fix_runtime');
        group.append(fix);
      }
      // Keep already visible messages in order even if the transport drops.
      turn.retry = action('assistant-retry', () => void send(transcript, voice, turn));
      turn.retry.textContent = t('devices.retry');
      group.append(turn.retry);
      failedTurns.add(turn);
      if (voice) leave();
      fit(); showToast(msg);
    } finally {
      signalReady(null);
      previewing = false;
      if (id === epoch) finishDeliveries(turn);
      if (activeTurn === turn) activeTurn = null;
      if (id === epoch) { pending = false; renderIntro(); }
    }
  }
  function currentCloudAccountId() {
    return cloudAuth?.session?.authenticated === true ? String(cloudAuth.session?.account?.accountId || 'signed-in') : '';
  }
  function refreshAsrUsage({ force = false } = {}) {
    const accountId = currentCloudAccountId();
    if (!accountId || typeof cloudAuth?.getAsrUsage !== 'function') {
      asrUsage = null;
      asrAccountId = '';
      asrUsagePromise = null;
      return Promise.resolve(null);
    }
    if (!force && asrAccountId === accountId && asrUsage) return Promise.resolve(asrUsage);
    if (!force && asrAccountId === accountId && asrUsagePromise) return asrUsagePromise;
    asrAccountId = accountId;
    const reqAccount = accountId;
    const promise = cloudAuth.getAsrUsage().then(data => {
      if (currentCloudAccountId() !== reqAccount) return null;
      asrUsage = data || null;
      return asrUsage;
    }).catch(() => {
      if (currentCloudAccountId() === reqAccount && !asrUsage) asrUsage = null;
      return asrUsage;
    }).finally(() => {
      if (asrUsagePromise === promise) asrUsagePromise = null;
    });
    asrUsagePromise = promise;
    return promise;
  }
  function pause(message = t('assistant.paused'), toText = false) {
    ++voiceGeneration;
    const rec = recognition;
    recognition = null;
    rec?.abort();
    stopMeter();
    window.speechSynthesis?.cancel();
    mount.classList.remove('vLive');
    // Only a live meter changes the SVG paths. Restarting after a permission
    // error must not reset the resting ring's animation or duplicate it.
    if (portrait.firstElementChild?.style.getPropertyValue('--power')) portrait.innerHTML = pearl();
    for (const bar of wave.children) bar.removeAttribute('style');
    voiceEngine = '';
    voiceFinalizing = false;
    cloudSpeechMs = 0;
    mode = toText ? 'text' : 'paused';
    dictation = '';
    voiceHint = toText ? '' : message;
    renderIntro();
  }
  function openCloudVoiceConsentSheet(onBrowserFallback) {
    const accountId = currentCloudAccountId();
    openSheet({
      title: t('assistant.cloud_voice_title'),
      renderBody(container) {
        const note = el('p', 'rg-field-note', t('assistant.cloud_voice_body'));
        const actions = el('div', 'assistant-consent-actions');
        actions.style.cssText = 'display:flex;flex-direction:column;gap:8px;margin-top:16px;';
        const enableBtn = action('btn btn-primary', async () => {
          enableBtn.disabled = true;
          try {
            const res = await cloudAuth.setAsrConsent('accept', CLOUD_ASR_POLICY);
            if (currentCloudAccountId() === accountId) {
              asrUsage = { ...(asrUsage || { available: true }), consent: res?.consent || { granted: true, policyVersion: CLOUD_ASR_POLICY } };
            }
            closeSheet();
            startCloudVoice();
          } catch (err) {
            enableBtn.disabled = false;
            showToast(err?.message || t('chat.voice.error'));
          }
        });
        enableBtn.textContent = t('assistant.cloud_voice_enable');
        actions.append(enableBtn);
        if (onBrowserFallback) {
          const browserBtn = action('btn btn-secondary', () => {
            preferBrowserVoice = true;
            closeSheet();
            onBrowserFallback();
          });
          browserBtn.textContent = t('assistant.cloud_voice_browser');
          actions.append(browserBtn);
        }
        const cancelBtn = action('btn btn-ghost', () => closeSheet());
        cancelBtn.textContent = t('common.cancel') || 'Cancel';
        actions.append(cancelBtn);
        container.append(note, actions);
      },
    });
  }
  async function finishCloudVoice() {
    if (voiceFinalizing || voiceEngine !== 'cloud' || mode !== 'voice') return;
    voiceFinalizing = true;
    const gen = voiceGeneration;
    const id = epoch;
    const captured = takeMeterWav();
    stopMeter();
    mount.classList.remove('vLive');
    if (portrait.firstElementChild?.style.getPropertyValue('--power')) portrait.innerHTML = pearl();
    for (const bar of wave.children) bar.removeAttribute('style');
    if (!captured || captured.durationMs < 500 || captured.speechMs < 150) {
      pause(t('chat.voice.no_speech'));
      return;
    }
    voiceEngine = '';
    mode = 'paused';
    dictation = '';
    voiceHint = t('assistant.transcribing');
    renderIntro();
    try {
      const result = await cloudAuth.transcribeAudioWav(captured.wav);
      if (gen !== voiceGeneration || id !== epoch) return;
      voiceFinalizing = false;
      const words = String(result?.text || '').trim();
      if (!words) {
        pause(t('chat.voice.no_speech'));
        return;
      }
      dictation = words;
      updatePresence();
      pause('');
      void send(words, true);
    } catch (err) {
      if (gen !== voiceGeneration || id !== epoch) return;
      voiceFinalizing = false;
      if (err?.code === 'asr_consent_required') {
        void refreshAsrUsage({ force: true });
        pause(t('chat.voice.error'));
        return;
      }
      if (err?.code === 'asr_unavailable') {
        if (asrUsage) asrUsage.available = false;
        pause(t('chat.voice.error'));
        showToast(t('chat.voice.error'));
        return;
      }
      pause(err?.message || t('chat.voice.error'));
    }
  }
  function startCloudVoice() {
    if (pending || !available() || voiceFinalizing) return;
    if (mode === 'text') pushHistoryLayer('assistant-voice');
    pause('');
    mode = 'voice';
    voiceEngine = 'cloud';
    cloudSpeechMs = 0;
    const gen = voiceGeneration;
    field.blur();
    renderIntro();
    mount.classList.add('vLive');
    if (!history.childElementCount) body.scrollTop = 0;
    startMeter(mount, portrait, wave, status => {
      if (gen !== voiceGeneration || mode !== 'voice' || voiceEngine !== 'cloud') return;
      if (status === 'muted') { voiceHint = t('assistant.paused'); dictation = ''; updatePresence(); return; }
      if (status === 'denied') return pause(t('assistant.mic_denied'));
      if (status === 'unavailable') return pause(t('assistant.mic_unavailable'));
      if (status !== 'live') return pause(t('chat.voice.error'));
      voiceHint = '';
      updatePresence();
    }, {
      capturePcm: true,
      onVad({ speechMs, silenceMs, totalMs }) {
        if (gen !== voiceGeneration || mode !== 'voice' || voiceEngine !== 'cloud' || voiceFinalizing) return;
        cloudSpeechMs = speechMs;
        if ((speechMs >= 250 && silenceMs >= 1300) || totalMs >= 19000) {
          void finishCloudVoice();
        }
      },
    });
  }
  function startBrowserVoice(Recognizer, { disableMeter = false } = {}) {
    if (pending || !available() || voiceFinalizing) return;
    if (mode === 'text') pushHistoryLayer('assistant-voice');
    pause(mode === 'paused' ? voiceHint : '');
    mode = 'voice';
    voiceEngine = 'browser';
    const gen = voiceGeneration;
    field.blur();
    renderIntro();
    mount.classList.add('vLive');
    if (!history.childElementCount) body.scrollTop = 0;
    const rec = recognition = new Recognizer();
    rec.lang = resolveSpeechLang(getLocale());
    rec.interimResults = true;
    let committed = false;
    let meterActive = false;
    let meterRetryDone = false;
    const useMeter = !disableMeter && !isTouchVoiceDevice();
    rec.onstart = () => {
      if (rec !== recognition || gen !== voiceGeneration || mode !== 'voice') return;
      voiceHint = '';
      updatePresence();
      if (useMeter) {
        meterActive = true;
        startMeter(mount, portrait, wave, status => {
          if (rec !== recognition || gen !== voiceGeneration || mode !== 'voice') return;
          if (status === 'muted') { voiceHint = t('assistant.paused'); dictation = ''; updatePresence(); return; }
          if (status === 'live') { voiceHint = ''; updatePresence(); return; }
          // Do not abort browser SpeechRecognition if the secondary visual meter cannot open the mic.
          meterActive = false;
          stopMeter();
        });
      }
    };
    rec.onresult = event => {
      if (rec !== recognition || gen !== voiceGeneration) return;
      let combined = '';
      for (let i = 0; i < event.results.length; i += 1) {
        combined += event.results[i]?.[0]?.transcript || '';
      }
      const words = combined.trim();
      dictation = words;
      updatePresence();
      const latest = event.results[event.results.length - 1];
      if (latest?.isFinal && words && !committed) {
        committed = true;
        pause('');
        void send(words, true);
      }
    };
    rec.onerror = event => {
      if (rec !== recognition || gen !== voiceGeneration) return;
      if (event.error === 'audio-capture' && meterActive && !meterRetryDone) {
        meterRetryDone = true;
        stopMeter();
        recognition = null;
        startBrowserVoice(Recognizer, { disableMeter: true });
        return;
      }
      const key = event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'assistant.mic_denied'
        : event.error === 'audio-capture'
          ? 'assistant.mic_unavailable'
          : event.error === 'no-speech'
            ? 'chat.voice.no_speech'
            : event.error === 'network'
              ? 'chat.voice.network_error'
              : 'chat.voice.error';
      pause(t(key));
    };
    rec.onend = () => {
      if (rec !== recognition || gen !== voiceGeneration) return;
      const finalWords = dictation.trim();
      if (!committed && finalWords) {
        committed = true;
        pause('');
        void send(finalWords, true);
        return;
      }
      pause();
    };
    try {
      rec.start();
    } catch {
      pause(t('chat.voice.error'));
    }
  }
  function startVoice() {
    if (pending || !available() || voiceFinalizing) return;
    const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;
    const accountId = currentCloudAccountId();
    if (accountId && asrAccountId !== accountId) {
      asrUsage = null;
      asrAccountId = accountId;
    }
    const cloudAvailable = Boolean(accountId && !preferBrowserVoice && asrUsage?.available === true);
    if (cloudAvailable) {
      if (asrUsage.consent?.granted === true) {
        startCloudVoice();
        return;
      }
      openCloudVoiceConsentSheet(Recognizer ? () => startBrowserVoice(Recognizer) : null);
      return;
    }
    if (accountId && !preferBrowserVoice && !asrUsage) {
      void refreshAsrUsage();
      if (!Recognizer) {
        void refreshAsrUsage().then(data => {
          if (data?.available === true) {
            if (data.consent?.granted === true) startCloudVoice();
            else openCloudVoiceConsentSheet(null);
          } else {
            showToast(t('chat.voice.unsupported'));
          }
        });
        return;
      }
    }
    if (!Recognizer) return showToast(t('chat.voice.unsupported'));
    startBrowserVoice(Recognizer);
  }
  function dismiss() {
    if (mode !== 'text') { leave(); return true; }
    if (composer.classList.contains('full')) { full(false); return true; }
    return false;
  }
  function leave() {
    if (mode !== 'text') pause('', true);
    if (composer.classList.contains('full')) full(false);
  }
  function reset() {
    stopFlight?.();
    reading = false;
    ++epoch;
    accessMode = null;
    runtime.reset();
    leave();
    session = host = field.value = '';
    pending = initialized = false;
    if (!state.activeComputer) completed.clear();
    choices.dataset.detailToken = String(++providerRequest);
    choices.replaceChildren();
    providers = chosen = setupKey = readiness = undefined;
    capabilities = null;
    agentSessionId = '';
    pendingAgentApprovals = [];
    lookupFailed = false;
    release(drafts);
    drafts = [];
    for (const turn of [...failedTurns, activeTurn]) {
      release(turn?.files);
      for (const entry of turn?.deliveries?.values() || []) release(entry.files);
    }
    strip.replaceChildren();
    strip.hidden = true;
    loading = activeTurn = null;
    failedTurns.clear();
    confirmed.clear();
    history.replaceChildren();
    releaseDetachedPreviews();
    spoken.textContent = mirror.textContent = '';
    composer.style.removeProperty('--assistant-width');
    composer.classList.remove('multi', 'with-files');
    field.removeAttribute('style');
  }
  // A turn may have been added on the phone while this view was in the background.
  function resume() {
    if (state.tab !== 'home' || !ready() || pending || loading || mode !== 'text') return;
    initialized = false;
    update();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) leave();
    else resume();
  });
  window.addEventListener('pagehide', leave);
  function settings(target, options) {
    update();
    // Providers and installed tools may have changed on another settings page.
    if (initialized && !loading && !pending && supportsRuntime()) void runtime.refresh();
    runtime.settings(target, { ...options, connect, openTools, first: !session && !completed.has(host),
      onConfigSaved(res) { syncAssistantConfig(res); renderIntro(); },
      home() {
        // An explicit start with the built-in assistant needs no AI provider.
        completed.add(host);
        options.home();
      },
    });
  }
  return { update, resume, leave, dismiss, reset, settings,
    needsSetup: () => providers === false && !completed.has(host) && !history.childElementCount };
}
