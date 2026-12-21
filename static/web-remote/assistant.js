import { t, getLocale } from './i18n.js';
import { createIconSvg } from './icons.js';
import { measureComposer } from './composer-sizing.js';
import { renderModelProvidersPage, providerIdentity } from './runtime-settings-view.js';
import { ASSISTANT_TOOLS, createAssistantRuntime } from './assistant-runtime.js';
import { pearl, startMeter, stopMeter } from './assistant-art.js';

const VOICE = '/api/responsibilities/voice/sessions';
const READ_KEY = 'ragent.assistant.readVoice';
export function assistantUnavailableKey(capabilities) {
  if (!capabilities || !Object.keys(capabilities).length) return 'assistant.lookup_failed';
  return capabilities.assistantHome === false ? 'assistant.offline' : 'assistant.runtime_update';
}
export function speechEnabled() { return localStorage.getItem(READ_KEY) !== 'off'; }
export function toggleSpeech() { localStorage.setItem(READ_KEY, speechEnabled() ? 'off' : 'on'); }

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

export function createAssistant({ mount, state, connect, configure, verifyOwner, openTools, newProject, startChat, openSheet, closeSheet, showToast, pushHistoryLayer }) {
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
  let pending = false, loading, initialized = false, providers, chosen, retryTurn;
  let language, setupKey, accessMode, providerRequest = 0;
  const completed = new Set();
  const body = el('div', 'assistant-thread');
  const intro = el('div', 'assistant-intro');
  const ring = el('div', 'assistant-ring');
  ring.innerHTML = pearl();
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
  const spoken = el('div', 'assistant-spoken');
  spoken.setAttribute('aria-live', 'polite');
  const composer = el('div', 'assistant-form');
  const field = el('textarea', '');
  const mirror = el('span', 'assistant-measure');
  mirror.setAttribute('aria-hidden', 'true');
  field.rows = 1;
  field.maxLength = 4000;
  const primary = action('assistant-primary', () => {
    if (field.value.trim()) void send(field.value.trim(), false);
    else startVoice();
  });
  const expand = action('assistant-expand', () => full(!composer.classList.contains('full')));
  const controls = el('div', 'assistant-controls');
  const keyboard = action('', () => { leave(); field.focus(); });
  const wave = el('div', 'vWave');
  wave.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 13; i++) wave.append(el('i', ''));
  const mic = action('', () => mode === 'paused' ? startVoice() : pause());
  const close = action('', leave);
  controls.append(keyboard, wave, mic, close);
  composer.append(field, expand, primary, controls);
  intro.append(ring, heading, guide, choices, firstModel, firstActions, next, hints, spoken);
  body.append(intro, history);
  mount.append(body, composer, mirror);
  const ready = () => state.connStatus === 'ready' && Boolean(state.activeComputer) && state.capabilities != null;
  const available = () => ready() && state.capabilities.assistantHome === true;
  const supportsRuntime = () => available() && state.capabilities.assistantRuntime === true;
  const current = id => id === epoch && state.activeComputer?.instanceId === host && ready();
  async function request(path, data) {
    const res = await state.transport.fetch(path, data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : { method: 'GET' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || json.error || 'HTTP ' + res.status);
    return json;
  }
  function renderIntro() {
    const voice = mode !== 'text';
    mount.classList.toggle('voice', voice);
    mount.classList.toggle('has-history', history.childElementCount > 0);
    const empty = !history.childElementCount && !state.sessions.length;
    const first = ready() && !voice && !completed.has(host) && empty;
    const choosing = first && providers === false;
    const prepared = first && available() && providers === true && Boolean(chosen);
    const connecting = !state.directoryLoaded || state.connStatus === 'connecting' ||
      (state.connStatus === 'ready' && !state.capabilities);
    mount.classList.toggle('setup', choosing || !available());
    mount.classList.toggle('choosing', choosing);
    mount.classList.toggle('prepared', prepared);
    heading.textContent = t(choosing ? 'assistant.paired' : prepared ? 'assistant.ready' :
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
    primary.disabled = pending;
    field.placeholder = t('assistant.ask');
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
    setPrimary();
  }
  function setPrimary() {
    const typed = Boolean(field.value.trim());
    primary.classList.toggle('send', typed);
    icon(primary, typed ? 'arrow-up' : 'audio-lines', typed ? 'assistant.send' : 'chat.voice.start');
    icon(expand, composer.classList.contains('full') ? 'compress' : 'expand',
      composer.classList.contains('full') ? 'assistant.shrink' : 'assistant.expand');
  }
  function fit() {
    setPrimary();
    if (composer.classList.contains('full') || !mount.clientWidth) return;
    const { width, height, tall } = measureComposer(mirror, field.value, {
      frame: Math.min(780, mount.clientWidth - 28),
      viewport: Math.min(820, mount.clientWidth), controls: 76,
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
      && matchMedia('(pointer:fine)').matches && field.value.trim()) {
      event.preventDefault();
      void send(field.value.trim(), false);
    }
  };
  let width = 0;
  new ResizeObserver(() => {
    if (width !== mount.clientWidth) fit();
    width = mount.clientWidth;
  }).observe(mount);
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

  function appendTurn(turn) {
    if (turn.transcript) history.append(el('p', 'assistant-question', turn.transcript));
    if (turn.responseText) {
      // Historic built-in delivery summaries can include a closing Markdown
      // delimiter. Never rewrite arbitrary model prose or user turns.
      const lines = turn.responseText.split('\n');
      if (lines.length >= 3 && /^(Recent file deliveries|最近交付的文件|最近交付的檔案|最近の納品ファイル|최근 전달된 파일|Fichiers récemment livrés|Archivos entregados recientemente)$/.test(lines[0])) {
        for (let i = 1; i < lines.length - 1; i++) {
          lines[i] = lines[i].replace(/(\.[a-z0-9]{1,12})`{1,3}$/i, '$1');
        }
      }
      history.append(el('p', 'assistant-answer', lines.join('\n')));
    }
    if (turn.approvalCard) {
      const button = action('assistant-review', () => review(turn.approvalCard, button));
      button.disabled = confirmed.has(turn.approvalCard.approvalId);
      button.textContent = t(button.disabled ? 'chat.approved' : 'assistant.review');
      history.append(button);
    }
  }
  async function load(id) {
    try {
      // The singleton summary contains the runtime. Loading conversation history
      // must not block the settings or discard a saved choice on a history error.
      const home = request(VOICE + '?assistantHome=1').then(result =>
        result.sessions?.find(s => s.contextSummary?.assistantHome === true) || null);
      if (supportsRuntime()) void runtime.refresh(null, home);
      const saved = await home;
      if (!current(id)) return;
      const follow = !session || body.scrollHeight - body.clientHeight - body.scrollTop < 64;
      const previousTop = body.scrollTop;
      if (saved) {
        const detail = await request(VOICE + '/' + encodeURIComponent(saved.id) + '?turnLimit=100');
        if (!current(id)) return;
        session = saved.id;
        history.replaceChildren();
        detail.turns?.forEach(appendTurn);
      } else if (session) {
        session = '';
        history.replaceChildren();
      }
      initialized = true;
      renderIntro();
      body.scrollTop = follow ? body.scrollHeight : previousTop;
    } catch (error) {
      if (current(id)) showToast(error.message);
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
  async function send(transcript, voice) {
    if (pending || !available() || !transcript) return;
    const id = epoch, gen = voiceGeneration;
    pending = true;
    if (voice) spoken.textContent = t('assistant.wait');
    else { full(false); field.value = ''; fit(); field.blur(); }
    renderIntro();
    const question = el('p', 'assistant-question', transcript);
    const wait = el('p', 'assistant-wait', t('assistant.wait'));
    try {
      await loading;
      if (!current(id)) throw new Error(t('sessions.connect_prompt'));
      const selected = supportsRuntime() ? await runtime.forTurn() : undefined;
      if (!current(id) || !available() || (selected !== undefined && !supportsRuntime())) throw new Error(t('sessions.connect_prompt'));
      const signature = JSON.stringify([transcript, selected === undefined ? 'saved' : selected]);
      const key = retryTurn?.signature === signature ? retryTurn.key : crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
      retryTurn = { signature, key };
      history.append(question, wait);
      renderIntro();
      body.scrollTop = body.scrollHeight;
      if (!session) {
        const created = await request(VOICE, { assistantHome: true, language: getLocale(), deviceType: 'web' });
        if (!current(id)) throw new Error(t('sessions.connect_prompt'));
        if (!created.session?.contextSummary?.assistantHome) throw new Error(t('providers.action_failed'));
        session = created.session.id;
      }
      const reply = await request(VOICE + '/' + encodeURIComponent(session) + '/turn', {
        transcript, idempotencyKey: key, deviceType: 'web', confidence: 1, language: getLocale(),
        ...(selected === undefined ? {} : { runtime: selected }),
      });
      if (id !== epoch) return;
      if (supportsRuntime()) runtime.accepted(selected, reply.session?.contextSummary?.runtime);
      retryTurn = null;
      wait.remove();
      const follow = body.scrollHeight - body.clientHeight - body.scrollTop < 64;
      const responseText = reply.responseText || reply.clarificationPrompt || reply.turn?.responseText;
      const approvalCard = reply.approvalCard || reply.turn?.approvalCard;
      appendTurn({ responseText, approvalCard });
      if (approvalCard && current(id) && state.tab === 'home' && !state.sheetOpen && !document.hidden) {
        leave();
        review(approvalCard, history.lastElementChild);
      }
      if (follow) body.scrollTop = body.scrollHeight;
      if (voice && mode !== 'text' && gen === voiceGeneration) {
        spoken.textContent = responseText || '';
        mode = 'paused';
        if (responseText && speechEnabled() && window.speechSynthesis) {
          const audio = new SpeechSynthesisUtterance(responseText);
          audio.lang = getLocale();
          speechSynthesis.speak(audio);
        }
      }
    } catch (error) {
      if (id !== epoch) return;
      question.remove(); wait.remove();
      if (!field.value) field.value = transcript;
      if (voice) leave();
      fit(); showToast(error.message);
    } finally {
      if (id === epoch) { pending = false; renderIntro(); }
    }
  }
  function pause(message = '') {
    ++voiceGeneration;
    const rec = recognition;
    recognition = null;
    rec?.abort();
    stopMeter();
    window.speechSynthesis?.cancel();
    mount.classList.remove('vLive');
    ring.innerHTML = pearl();
    mode = 'paused';
    spoken.textContent = message || t('assistant.retry');
    renderIntro();
  }
  function startVoice() {
    const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognizer) return showToast(t('chat.voice.unsupported'));
    if (pending || !available()) return;
    if (mode === 'text') pushHistoryLayer('assistant-voice');
    pause();
    mode = 'voice';
    const gen = voiceGeneration;
    field.blur();
    renderIntro();
    mount.classList.add('vLive');
    spoken.textContent = t('assistant.hear');
    startMeter(mount, status => {
      if (gen !== voiceGeneration || mode !== 'voice') return;
      if (status === 'muted') { spoken.textContent = t('chat.voice.error'); return; }
      if (status !== 'live') return pause(t('chat.voice.error'));
      if (recognition) return;
      const rec = recognition = new Recognizer();
      rec.lang = getLocale();
      rec.interimResults = true;
      rec.onresult = event => {
        if (rec !== recognition) return;
        const result = event.results[event.resultIndex];
        const words = result[0].transcript.trim();
        spoken.textContent = words;
        if (result.isFinal && words) {
          pause();
          void send(words, true);
        }
      };
      rec.onerror = () => { if (rec === recognition) pause(t('chat.voice.error')); };
      rec.onend = () => { if (rec === recognition) pause(); };
      try { rec.start(); } catch { pause(t('chat.voice.error')); }
    });
  }
  function dismiss() {
    if (mode !== 'text') { leave(); return true; }
    if (composer.classList.contains('full')) { full(false); return true; }
    return false;
  }
  function leave() {
    if (mode !== 'text') {
      pause();
      mode = 'text';
      renderIntro();
    }
    if (composer.classList.contains('full')) full(false);
  }
  function reset() {
    ++epoch;
    accessMode = null;
    runtime.reset();
    leave();
    session = host = field.value = '';
    pending = initialized = false;
    if (!state.activeComputer) completed.clear();
    choices.dataset.detailToken = String(++providerRequest);
    choices.replaceChildren();
    providers = chosen = setupKey = undefined;
    loading = retryTurn = null;
    confirmed.clear();
    history.replaceChildren();
    spoken.textContent = mirror.textContent = '';
    composer.style.removeProperty('--assistant-width');
    composer.classList.remove('multi');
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
