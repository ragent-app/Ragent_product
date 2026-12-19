// Native Model Providers & Harness Management Settings Subpages for Ragent Cloud Web Remote.
// Mirrors static/chat/model-providers.js and static/chat/harness-management.js over E2E RagentTransport.

import { createIconSvg } from './icons.js';
import { t } from './i18n.js';

const AGENT_DISPLAY_ORDER = [
  'codex',
  'claude',
  'agy',
  'qwen-code',
  'opencode',
  'kimi-code',
  'goose',
  'pi',
  'deepseek-harness',
  'openhands',
  'copilot',
  'hermes',
  'cline',
  'kilo',
];

const AGENT_LABELS = {
  codex: 'Codex',
  claude: 'Claude',
  agy: 'Antigravity (agy)',
  'qwen-code': 'Qwen Code',
  opencode: 'OpenCode',
  'kimi-code': 'Kimi Code',
  goose: 'Goose',
  pi: 'Pi',
  'deepseek-harness': 'DeepSeek',
  openhands: 'OpenHands',
  copilot: 'GitHub Copilot',
  hermes: 'Hermes',
  cline: 'Cline',
  kilo: 'Kilo',
};

const OAUTH_AGENT_TYPES = new Set(['codex', 'agy', 'copilot']);

function formatAgentLabel(agentType) {
  const key = String(agentType || '').trim();
  return AGENT_LABELS[key] || key || 'Provider';
}

function isHarnessInstalled(harness) {
  return harness?.installed === true || harness?.available === true;
}

async function apiJson(transport, path, options = {}) {
  const res = await transport.fetch(path, options);
  let payload = {};
  try { payload = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(payload?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = payload?.code || '';
    throw err;
  }
  return payload;
}

function buildDisconnectedCard(onConnectComputer) {
  const card = document.createElement('div');
  card.className = 'grouped-card quiet-card-body';
  const p = document.createElement('p');
  p.className = 'muted-copy';
  p.textContent = t('sessions.connect_prompt');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  btn.textContent = t('sessions.select_computer');
  btn.addEventListener('click', () => onConnectComputer?.());
  card.append(p, btn);
  return card;
}

function buildSkeletonCard() {
  const card = document.createElement('div');
  card.className = 'grouped-card quiet-card-body';
  for (let i = 0; i < 3; i += 1) {
    const line = document.createElement('div');
    line.className = 'skeleton-line';
    line.style.width = `${84 - i * 14}%`;
    card.appendChild(line);
  }
  return card;
}

function createFormField(labelText, inputEl) {
  const lbl = document.createElement('label');
  lbl.className = 'field-group';
  const sp = document.createElement('span');
  sp.textContent = labelText;
  lbl.append(sp, inputEl);
  return lbl;
}

// =========================================================================
// 1. Native Model Providers Page (/api/native-providers + OAuth jobs)
// =========================================================================
function parseProviderQuota(rawQuota) {
  if (!rawQuota || typeof rawQuota !== 'object') return null;
  const windows = (Array.isArray(rawQuota.windows) ? rawQuota.windows : [])
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const rem = typeof item.remainingPercent === 'number' && Number.isFinite(item.remainingPercent)
        ? item.remainingPercent
        : (typeof item.usedPercent === 'number' && Number.isFinite(item.usedPercent)
          ? 100 - item.usedPercent
          : null);
      if (rem === null || rem < 0 || rem > 100) return null;
      return {
        id: String(item.id || ''),
        label: String(item.label || item.group || item.id || '').trim(),
        remainingPercent: Math.round(rem),
        resetsAt: String(item.resetsAt || '').trim(),
      };
    })
    .filter(Boolean);
  const rawBalances = Array.isArray(rawQuota.balances)
    ? rawQuota.balances
    : (rawQuota.balance && typeof rawQuota.balance === 'object' ? [rawQuota.balance] : []);
  const balances = rawBalances
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const rem = Number(item.remaining);
      if (!Number.isFinite(rem)) return null;
      return { remaining: rem, currency: String(item.currency || item.unit || '').trim() };
    })
    .filter(Boolean);
  const planName = String(rawQuota.planName || '').trim();
  const status = String(rawQuota.status || '').trim();
  if (!planName && !windows.length && !balances.length && !status) return null;
  return { status, planName, windows, balances };
}

function renderQuotaBox(quotaRaw) {
  const parsed = parseProviderQuota(quotaRaw);
  if (!parsed) return null;
  const box = document.createElement('div');
  box.className = 'provider-quota-box';
  if (parsed.planName) {
    const plan = document.createElement('span');
    plan.className = 'provider-quota-plan';
    plan.textContent = parsed.planName;
    box.appendChild(plan);
  }
  for (const w of parsed.windows.slice(0, 4)) {
    const row = document.createElement('div');
    row.className = 'provider-quota-row';
    const meta = document.createElement('div');
    meta.className = 'provider-quota-meta';
    const lbl = document.createElement('span');
    lbl.textContent = w.label || t('providers.quota.window');
    const pct = document.createElement('span');
    pct.textContent = t('providers.quota.remaining', { pct: w.remainingPercent });
    meta.append(lbl, pct);
    const bar = document.createElement('div');
    bar.className = 'provider-quota-track';
    const fill = document.createElement('div');
    fill.className = `provider-quota-fill${w.remainingPercent <= 15 ? ' is-low' : ''}`;
    fill.style.width = `${Math.max(0, Math.min(100, w.remainingPercent))}%`;
    bar.appendChild(fill);
    row.append(meta, bar);
    box.appendChild(row);
  }
  for (const b of parsed.balances.slice(0, 2)) {
    const bal = document.createElement('span');
    bal.className = 'provider-quota-balance';
    bal.textContent = `${t('providers.quota.balance')}: ${b.currency ? `${b.currency} ` : ''}${b.remaining.toFixed(2)}`;
    box.appendChild(bal);
  }
  return box.childElementCount ? box : null;
}

export function renderModelProvidersPage({
  mount,
  actionsEl,
  transport,
  connected,
  onConnectComputer,
  openSheet,
  closeSheet,
  showToast,
  onOpenHarnesses,
  onRuntimeChanged,
  getSessionRuntimeState,
  onUpdateSessionRuntime,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let providers = [];
  let harnesses = [];
  let toolsList = [];
  const modelsCache = new Map();
  const quotaById = new Map();
  const refreshingQuotaIds = new Set();
  let renderSeq = 0;

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  addBtn.textContent = t('providers.add');
  addBtn.addEventListener('click', () => openProviderEditor(null));

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadAndRender(); });

  actionsEl.append(addBtn, refBtn);

  function openConfirmDeleteSheet(provider) {
    openSheet({
      title: t('providers.delete_title'),
      subtitle: provider.displayName || provider.id,
      renderBody(body) {
        const p = document.createElement('p');
        p.className = 'muted-copy';
        p.textContent = t('providers.delete_confirm', { name: provider.displayName || provider.id });
        const row = document.createElement('div');
        row.className = 'sheet-actions-row';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'pill-btn pill-btn-ghost';
        cancelBtn.textContent = t('connect.cancel');
        cancelBtn.addEventListener('click', closeSheet);
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pill-btn pill-btn-danger';
        delBtn.textContent = t('providers.delete');
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            await apiJson(transport, `/api/native-providers/${encodeURIComponent(provider.id)}`, { method: 'DELETE' });
            closeSheet();
            showToast(t('providers.deleted'));
            onRuntimeChanged?.();
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            delBtn.disabled = false;
          }
        });
        row.append(cancelBtn, delBtn);
        body.append(p, row);
      },
    });
  }

  function openProviderEditor(existingProvider = null, { relogin = false } = {}) {
    const isEditing = Boolean(existingProvider?.id);
    const isAgyRelink = isEditing && existingProvider?.agentType === 'agy';
    let activeJobId = '';
    let pollTimer = null;
    let closed = false;

    const cleanupJob = () => {
      closed = true;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (activeJobId) {
        const jid = activeJobId;
        activeJobId = '';
        void apiJson(transport, `/api/native-provider-oauth/jobs/${encodeURIComponent(jid)}`, { method: 'DELETE' }).catch(() => {});
      }
    };

    const installedHarnessIds = harnesses
      .filter((h) => isHarnessInstalled(h))
      .map((h) => String(h.id || '').trim())
      .filter(Boolean);
    const selectableAgents = [...new Set([
      'codex',
      'claude',
      'agy',
      ...installedHarnessIds,
      ...(existingProvider?.agentType ? [existingProvider.agentType] : []),
    ])];

    openSheet({
      title: isAgyRelink
        ? t('providers.rebind')
        : relogin
          ? t('providers.relogin')
          : isEditing
            ? t('providers.edit_title')
            : t('providers.add_title'),
      subtitle: existingProvider?.displayName || t('settings.models_sub'),
      onClose: cleanupJob,
      renderBody(body) {
        const form = document.createElement('div');
        form.className = 'sheet-form-stack';

        const agentSelect = document.createElement('select');
        for (const aid of selectableAgents) {
          const opt = document.createElement('option');
          opt.value = aid;
          opt.textContent = formatAgentLabel(aid);
          agentSelect.appendChild(opt);
        }
        agentSelect.value = existingProvider?.agentType || 'codex';
        agentSelect.disabled = isEditing;

        const modeSelect = document.createElement('select');
        const initialMode = isEditing
          ? (existingProvider.authType || 'api-key')
          : (agentSelect.value === 'claude' ? 'oauth-token' : OAUTH_AGENT_TYPES.has(agentSelect.value) ? 'oauth' : 'api-key');

        const nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.maxLength = 120;
        nameInput.placeholder = t('providers.name_placeholder');
        nameInput.value = existingProvider?.displayName || '';

        const baseUrlInput = document.createElement('input');
        baseUrlInput.type = 'url';
        baseUrlInput.placeholder = 'https://api.openai.com/v1';
        baseUrlInput.value = existingProvider?.baseUrl || '';
        let baseUrlEdited = Boolean(existingProvider?.baseUrl);
        baseUrlInput.addEventListener('input', () => { baseUrlEdited = true; });

        const protocolSelect = document.createElement('select');
        for (const proto of [
          { id: 'openai-responses', label: 'OpenAI Responses (/responses)' },
          { id: 'openai-chat', label: 'OpenAI Chat (/chat/completions)' },
          { id: 'anthropic-messages', label: 'Anthropic Messages (/v1/messages)' },
        ]) {
          const opt = document.createElement('option');
          opt.value = proto.id;
          opt.textContent = proto.label;
          protocolSelect.appendChild(opt);
        }
        protocolSelect.value = existingProvider?.protocol || (agentSelect.value === 'claude' ? 'anthropic-messages' : 'openai-responses');

        const apiKeyInput = document.createElement('input');
        apiKeyInput.type = 'password';
        apiKeyInput.autocomplete = 'off';
        apiKeyInput.placeholder = isEditing ? t('providers.secret_keep_placeholder') : t('providers.secret_placeholder');

        const modelInput = document.createElement('input');
        modelInput.type = 'text';
        modelInput.placeholder = t('providers.default_model_placeholder');
        modelInput.value = existingProvider?.defaultModel || '';

        const agentGroup = createFormField(t('providers.field_agent'), agentSelect);
        const modeGroup = createFormField(t('providers.field_auth_mode'), modeSelect);
        const nameGroup = createFormField(t('providers.field_name'), nameInput);
        const baseUrlGroup = createFormField(t('providers.field_base_url'), baseUrlInput);
        const protocolGroup = createFormField(t('providers.field_protocol'), protocolSelect);
        const apiKeyGroup = createFormField(t('providers.field_api_key'), apiKeyInput);
        const modelGroup = createFormField(t('providers.field_default_model'), modelInput);

        const oauthBox = document.createElement('div');
        oauthBox.className = 'grouped-card quiet-card-body';
        oauthBox.hidden = true;

        const statusBanner = document.createElement('p');
        statusBanner.className = 'status-banner';

        const actionsRow = document.createElement('div');
        actionsRow.className = 'sheet-actions-row';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'pill-btn pill-btn-ghost';
        cancelBtn.textContent = t('connect.cancel');
        cancelBtn.addEventListener('click', () => {
          cleanupJob();
          closeSheet();
        });
        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'pill-btn pill-btn-primary';
        actionsRow.append(cancelBtn, submitBtn);

        const populateModeOptions = (agentId, desiredMode = '') => {
          modeSelect.replaceChildren();
          const modes = [];
          if (OAUTH_AGENT_TYPES.has(agentId)) {
            modes.push({ id: 'oauth', label: t('providers.auth.oauth') });
          }
          if (agentId === 'claude') {
            modes.push({ id: 'oauth-token', label: t('providers.auth.setup_token') });
          }
          if (agentId !== 'agy') {
            modes.push({ id: 'api-key', label: t('providers.auth.api_key') });
          }
          for (const m of modes) {
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = m.label;
            modeSelect.appendChild(opt);
          }
          if (desiredMode && modes.some((m) => m.id === desiredMode)) {
            modeSelect.value = desiredMode;
          } else if (modes.length) {
            modeSelect.value = modes[0].id;
          }
          modeSelect.disabled = isEditing && !relogin;
        };

        const syncVisibility = () => {
          const ag = agentSelect.value;
          const md = modeSelect.value;
          const isOAuth = md === 'oauth';
          const isSetupToken = md === 'oauth-token';
          const isApiKey = md === 'api-key';

          baseUrlGroup.hidden = !isApiKey || ag === 'copilot';
          protocolGroup.hidden = !isApiKey || ag === 'claude' || ag === 'copilot';
          apiKeyGroup.hidden = isOAuth;
          apiKeyGroup.querySelector('span').textContent = isSetupToken
            ? t('providers.field_setup_token')
            : t('providers.field_api_key');
          modelGroup.hidden = isOAuth;
          if (!isEditing && !baseUrlEdited) {
            baseUrlInput.value = ag === 'copilot' ? '' : ag === 'claude' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1';
          }
          if (isOAuth && (!isEditing || relogin || isAgyRelink)) {
            submitBtn.textContent = isAgyRelink
              ? t('providers.rebind')
              : relogin
                ? t('providers.relogin')
                : t('providers.start_oauth');
          } else {
            submitBtn.textContent = isEditing ? t('providers.save_changes') : t('providers.save');
          }
        };

        populateModeOptions(agentSelect.value, initialMode);
        syncVisibility();

        agentSelect.addEventListener('change', () => {
          const ag = agentSelect.value;
          const preferred = ag === 'claude' ? 'oauth-token' : OAUTH_AGENT_TYPES.has(ag) ? 'oauth' : 'api-key';
          populateModeOptions(ag, preferred);
          if (ag === 'claude') protocolSelect.value = 'anthropic-messages';
          else if (protocolSelect.value === 'anthropic-messages') protocolSelect.value = 'openai-responses';
          syncVisibility();
        });
        modeSelect.addEventListener('change', syncVisibility);

        const renderOAuthJobState = (job) => {
          oauthBox.hidden = false;
          oauthBox.replaceChildren();
          if (job.url) {
            const link = document.createElement('a');
            link.href = job.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.className = 'pill-btn pill-btn-tinted pill-btn-sm';
            link.textContent = t('providers.open_oauth_page');
            oauthBox.appendChild(link);
          }
          if (job.userCode) {
            const codeP = document.createElement('p');
            codeP.className = 'row-title';
            codeP.style.userSelect = 'all';
            codeP.textContent = `${t('providers.device_code')}: ${job.userCode}`;
            oauthBox.appendChild(codeP);
          }
          if (job.message) {
            const msgP = document.createElement('p');
            msgP.className = 'muted-copy';
            msgP.textContent = job.message;
            oauthBox.appendChild(msgP);
          }
          if (job.requiresInput) {
            const ta = document.createElement('textarea');
            ta.rows = 3;
            ta.className = 'sheet-textarea';
            ta.placeholder = t('providers.oauth_paste_placeholder');
            const sendBtn = document.createElement('button');
            sendBtn.type = 'button';
            sendBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
            sendBtn.textContent = t('providers.oauth_submit_code');
            sendBtn.addEventListener('click', async () => {
              const credential = ta.value.trim();
              if (!credential || !activeJobId) return;
              sendBtn.disabled = true;
              try {
                await apiJson(transport, `/api/native-provider-oauth/jobs/${encodeURIComponent(activeJobId)}/input`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ credential }),
                });
                sendBtn.textContent = t('providers.oauth_code_sent');
              } catch (err) {
                sendBtn.disabled = false;
                statusBanner.textContent = err?.message || t('providers.action_failed');
              }
            });
            oauthBox.append(ta, sendBtn);
          }
        };

        const pollOAuth = async () => {
          if (closed || !activeJobId) return;
          try {
            const res = await apiJson(transport, `/api/native-provider-oauth/jobs/${encodeURIComponent(activeJobId)}`, { method: 'GET' });
            const job = res?.job;
            if (!job || closed) return;
            renderOAuthJobState(job);
            if (job.status === 'completed' || job.status === 'succeeded') {
              activeJobId = '';
              closed = true;
              showToast(t('providers.saved'));
              closeSheet();
              onRuntimeChanged?.();
              await loadAndRender();
              return;
            }
            if (job.status === 'failed' || job.status === 'error' || job.status === 'cancelled') {
              activeJobId = '';
              submitBtn.disabled = false;
              statusBanner.textContent = job.error || t('providers.oauth_failed');
              return;
            }
            pollTimer = setTimeout(() => { void pollOAuth(); }, 1_200);
          } catch (err) {
            if (!closed) {
              activeJobId = '';
              submitBtn.disabled = false;
              statusBanner.textContent = err?.message || t('providers.oauth_failed');
            }
          }
        };

        submitBtn.addEventListener('click', async () => {
          if (activeJobId) return;
          submitBtn.disabled = true;
          statusBanner.textContent = t('providers.saving');
          try {
            const ag = agentSelect.value;
            const md = modeSelect.value;
            if (isEditing && !relogin && !isAgyRelink) {
              await apiJson(transport, `/api/native-providers/${encodeURIComponent(existingProvider.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  displayName: nameInput.value.trim(),
                  ...(md === 'api-key' ? {
                    baseUrl: baseUrlInput.value.trim(),
                    ...(apiKeyInput.value.trim() ? { apiKey: apiKeyInput.value.trim() } : {}),
                    ...(ag !== 'claude' && ag !== 'copilot' ? { protocol: protocolSelect.value } : {}),
                    defaultModel: modelInput.value.trim(),
                  } : md === 'oauth-token' ? {
                    ...(apiKeyInput.value.trim() ? { oauthToken: apiKeyInput.value.trim() } : {}),
                    defaultModel: modelInput.value.trim(),
                  } : {}),
                }),
              });
              showToast(t('providers.saved'));
              closeSheet();
              onRuntimeChanged?.();
              await loadAndRender();
              return;
            }

            if (md === 'oauth') {
              const res = await apiJson(transport, '/api/native-provider-oauth/jobs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  agentType: ag,
                  displayName: nameInput.value.trim(),
                  ...((relogin || isAgyRelink) && existingProvider?.id ? {
                    providerId: existingProvider.id,
                    replaceExisting: true,
                  } : {}),
                }),
              });
              activeJobId = res?.job?.id || '';
              if (!activeJobId) throw new Error(t('providers.oauth_failed'));
              statusBanner.textContent = t('providers.oauth_waiting');
              if (res.job) renderOAuthJobState(res.job);
              pollTimer = setTimeout(() => { void pollOAuth(); }, 1_000);
              return;
            }

            if (md === 'oauth-token') {
              await apiJson(transport, '/api/native-providers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  agentType: 'claude',
                  authType: 'oauth-token',
                  displayName: nameInput.value.trim(),
                  oauthToken: apiKeyInput.value.trim(),
                  defaultModel: modelInput.value.trim(),
                }),
              });
            } else {
              await apiJson(transport, '/api/native-providers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  agentType: ag,
                  displayName: nameInput.value.trim(),
                  baseUrl: baseUrlInput.value.trim(),
                  apiKey: apiKeyInput.value.trim(),
                  ...(ag !== 'claude' && ag !== 'copilot' ? { protocol: protocolSelect.value } : {}),
                  defaultModel: modelInput.value.trim(),
                }),
              });
            }
            showToast(t('providers.saved'));
            closeSheet();
            onRuntimeChanged?.();
            await loadAndRender();
          } catch (err) {
            submitBtn.disabled = false;
            statusBanner.textContent = err?.message || t('providers.action_failed');
          }
        });

        form.append(
          agentGroup,
          modeGroup,
          nameGroup,
          baseUrlGroup,
          protocolGroup,
          apiKeyGroup,
          modelGroup,
          oauthBox,
          statusBanner,
          actionsRow,
        );
        body.appendChild(form);
      },
    });
  }

  function buildSessionRuntimeSection() {
    const rt = getSessionRuntimeState?.() || {};
    const availableTools = toolsList.length
      ? toolsList
      : (Array.isArray(rt.toolsCatalog) ? rt.toolsCatalog : []);
    if (!availableTools.length && !rt.tool) return null;

    const sec = document.createElement('section');
    sec.className = 'settings-group';
    const h = document.createElement('h3');
    h.className = 'section-overline';
    h.textContent = t('providers.session_runtime_title');

    const card = document.createElement('div');
    card.className = 'grouped-card quiet-card-body';

    const sub = document.createElement('p');
    sub.className = 'muted-copy';
    sub.textContent = rt.sessionId
      ? t('providers.session_runtime_sub')
      : `${t('providers.session_new_label')} · ${t('providers.session_runtime_sub')}`;

    const grid = document.createElement('div');
    grid.className = 'runtime-session-grid';

    const activeToolId = rt.tool || availableTools[0]?.id || '';
    const toolEntry = availableTools.find((item) => item.id === activeToolId) || null;
    const cachedToolInfo = modelsCache.get(activeToolId) || null;
    const models = (Array.isArray(cachedToolInfo?.models) && cachedToolInfo.models.length)
      ? cachedToolInfo.models
      : (Array.isArray(rt.models) && rt.models.length
        ? rt.models
        : (Array.isArray(toolEntry?.models) ? toolEntry.models : []));

    const toolSelect = document.createElement('select');
    toolSelect.className = 'runtime-select';
    toolSelect.id = 'settingsSessionToolSelect';
    for (const tl of availableTools) {
      const opt = document.createElement('option');
      opt.value = tl.id;
      opt.textContent = tl.label || tl.name || tl.id;
      if (tl.id === activeToolId) opt.selected = true;
      toolSelect.appendChild(opt);
    }

    const activeModelId = rt.model || cachedToolInfo?.defaultModel || (typeof models[0] === 'string' ? models[0] : models[0]?.id) || '';
    const modelSelect = document.createElement('select');
    modelSelect.className = 'runtime-select';
    modelSelect.id = 'settingsSessionModelSelect';
    if (!models.length) {
      const opt = document.createElement('option');
      opt.value = activeModelId;
      opt.textContent = rt.modelLabel || activeModelId || t('chat.default_model');
      modelSelect.appendChild(opt);
    } else {
      for (const m of models) {
        const mId = typeof m === 'string' ? m : String(m?.id || '');
        if (!mId) continue;
        const opt = document.createElement('option');
        opt.value = mId;
        opt.textContent = (typeof m === 'object' ? (m.label || m.id) : m) || mId;
        if (mId === activeModelId) opt.selected = true;
        modelSelect.appendChild(opt);
      }
    }

    const selectedModel = models.find((m) => m?.id === activeModelId);
    const modelLevels = selectedModel?.effortLevels || selectedModel?.capabilities?.effort?.levels;
    const rawEfforts = (Array.isArray(modelLevels) && modelLevels.length) ? modelLevels
      : (Array.isArray(cachedToolInfo?.effortLevels) && cachedToolInfo.effortLevels.length)
      ? cachedToolInfo.effortLevels
      : (Array.isArray(rt.effortLevels) && rt.effortLevels.length ? rt.effortLevels : null);
    const effortLevels = rawEfforts
      ? rawEfforts.map((lvl) => (typeof lvl === 'string'
        ? { id: lvl, label: t(`chat.effort.${lvl}`) !== `chat.effort.${lvl}` ? t(`chat.effort.${lvl}`) : lvl }
        : { id: String(lvl?.id || ''), label: String(lvl?.label || lvl?.id || '') })).filter((lvl) => lvl.id)
      : ['low', 'medium', 'high', 'max'].map((id) => ({ id, label: t(`chat.effort.${id}`) }));
    const effortSelect = document.createElement('select');
    effortSelect.className = 'runtime-select';
    effortSelect.id = 'settingsSessionEffortSelect';
    const activeEffort = effortLevels.some((lvl) => lvl.id === rt.effort) ? rt.effort : (effortLevels[0]?.id || 'medium');
    for (const lvl of effortLevels) {
      const opt = document.createElement('option');
      opt.value = lvl.id;
      opt.textContent = lvl.label || lvl.id;
      if (lvl.id === activeEffort) opt.selected = true;
      effortSelect.appendChild(opt);
    }

    const riskSelect = document.createElement('select');
    riskSelect.className = 'runtime-select';
    riskSelect.id = 'settingsSessionRiskSelect';
    for (const modeId of ['recommended', 'safe', 'conservative-auto', 'full-auto']) {
      const opt = document.createElement('option');
      opt.value = modeId;
      opt.textContent = t(`chat.risk.${modeId}`);
      if (modeId === (rt.riskMode || rt.accountDefaultRiskMode || 'full-auto')) opt.selected = true;
      riskSelect.appendChild(opt);
    }

    const fetchToolModels = async (toolId) => {
      if (!toolId || modelsCache.has(toolId)) return modelsCache.get(toolId) || null;
      try {
        const mRes = await apiJson(transport, `/api/models?tool=${encodeURIComponent(toolId)}`, { method: 'GET' });
        const nextModels = Array.isArray(mRes?.models) ? mRes.models : (Array.isArray(mRes?.catalog?.models) ? mRes.catalog.models : []);
        const defaultModel = String(mRes?.defaultModel || mRes?.catalog?.defaultModel || '').trim();
        const nextEfforts = Array.isArray(mRes?.effortLevels)
          ? mRes.effortLevels
          : (Array.isArray(mRes?.catalog?.effortLevels) ? mRes.catalog.effortLevels : null);
        const info = { models: nextModels, defaultModel, effortLevels: nextEfforts };
        if (nextModels.length || nextEfforts?.length) modelsCache.set(toolId, info);
        return info;
      } catch {
        return null;
      }
    };

    toolSelect.addEventListener('change', async () => {
      const nextTool = toolSelect.value;
      const info = await fetchToolModels(nextTool);
      const nextDefaultModel = info?.defaultModel
        || (typeof info?.models?.[0] === 'string' ? info.models[0] : info?.models?.[0]?.id)
        || '';
      await onUpdateSessionRuntime?.({
        tool: nextTool,
        ...(nextDefaultModel ? { model: nextDefaultModel } : {}),
      });
      renderList();
    });
    modelSelect.addEventListener('change', async () => {
      const next = models.find((m) => m?.id === modelSelect.value);
      const levels = next?.effortLevels || next?.capabilities?.effort?.levels;
      await onUpdateSessionRuntime?.({
        ...(activeToolId ? { tool: activeToolId } : {}),
        model: modelSelect.value,
        ...(rt.effort === 'persistent' && !levels?.includes('persistent')
          ? { effort: next?.defaultEffort || levels?.[0] || '' } : {}),
      });
      renderList();
    });
    effortSelect.addEventListener('change', async () => {
      await onUpdateSessionRuntime?.({
        ...(!rt.tool && activeToolId ? { tool: activeToolId } : {}),
        effort: effortSelect.value,
      });
    });
    riskSelect.addEventListener('change', async () => {
      await onUpdateSessionRuntime?.({
        ...(!rt.tool && activeToolId ? { tool: activeToolId } : {}),
        riskMode: riskSelect.value,
      });
    });

    grid.append(
      createFormField(t('chat.tool'), toolSelect),
      createFormField(t('chat.model'), modelSelect),
      createFormField(t('chat.thinking_effort'), effortSelect),
      createFormField(t('chat.approval_mode'), riskSelect),
    );
    card.append(sub, grid);
    sec.append(h, card);
    return sec;
  }

  function renderList() {
    mount.replaceChildren();
    const runtimeSec = buildSessionRuntimeSection();
    if (runtimeSec) mount.appendChild(runtimeSec);
    if (!providers.length) {
      const emptyCard = document.createElement('div');
      emptyCard.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('providers.empty');
      const row = document.createElement('div');
      row.className = 'quiet-card-actions';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      btn.textContent = t('providers.add');
      btn.addEventListener('click', () => openProviderEditor(null));
      row.appendChild(btn);
      if (onOpenHarnesses) {
        const hBtn = document.createElement('button');
        hBtn.type = 'button';
        hBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
        hBtn.textContent = t('settings.harnesses_row');
        hBtn.addEventListener('click', () => onOpenHarnesses());
        row.appendChild(hBtn);
      }
      emptyCard.append(p, row);
      mount.appendChild(emptyCard);
      return;
    }

    const extraAgentTypes = [...new Set(providers.map((p) => p.agentType).filter(Boolean))]
      .filter((id) => !AGENT_DISPLAY_ORDER.includes(id));
    const orderedTypes = [...AGENT_DISPLAY_ORDER, ...extraAgentTypes];

    for (const agentType of orderedTypes) {
      const rows = providers.filter((p) => p.agentType === agentType);
      if (!rows.length) continue;

      const sec = document.createElement('section');
      sec.className = 'settings-group';
      const h = document.createElement('h3');
      h.className = 'section-overline';
      h.textContent = `${formatAgentLabel(agentType)} (${rows.length})`;
      const card = document.createElement('div');
      card.className = 'grouped-card';

      rows.forEach((provider, idx) => {
        const row = document.createElement('div');
        row.className = 'list-row-static runtime-card-row';

        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = provider.displayName || provider.id;

        const detailParts = [
          provider.authType === 'oauth'
            ? t('providers.auth.oauth')
            : provider.authType === 'oauth-token'
              ? t('providers.auth.setup_token')
              : t('providers.auth.api_key'),
        ];
        if (provider.baseUrl) detailParts.push(provider.baseUrl);
        if (provider.defaultModel) detailParts.push(provider.defaultModel);
        if (Number(provider.modelCount) > 0) {
          detailParts.push(t('providers.model_count', { n: provider.modelCount }));
        }
        const subEl = document.createElement('span');
        subEl.className = 'row-subtitle';
        subEl.textContent = detailParts.join(' · ');

        const statePill = document.createElement('span');
        const isReady = Boolean(provider.credentialOk) && !provider.migrationRequired;
        statePill.className = `runtime-status-pill ${isReady ? 'is-ready' : 'is-error'}`;
        statePill.textContent = provider.migrationRequired === 'claude-setup-token'
          ? t('providers.status.migration_required')
          : provider.credentialOk
            ? (provider.authType === 'oauth' && provider.hasRefreshToken
              ? t('providers.status.refresh_ready')
              : t('providers.status.ready'))
            : t('providers.status.missing');

        copy.append(titleEl, subEl, statePill);

        const quotaNode = renderQuotaBox(quotaById.get(provider.id) ?? provider.quota);
        if (quotaNode) copy.appendChild(quotaNode);

        const btnWrap = document.createElement('div');
        btnWrap.className = 'runtime-card-actions';

        if (provider.credentialOk) {
          const qBtn = document.createElement('button');
          qBtn.type = 'button';
          qBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
          qBtn.disabled = refreshingQuotaIds.has(provider.id);
          qBtn.textContent = refreshingQuotaIds.has(provider.id) ? t('providers.quota.refreshing') : t('providers.quota.refresh');
          qBtn.addEventListener('click', async () => {
            if (refreshingQuotaIds.has(provider.id)) return;
            refreshingQuotaIds.add(provider.id);
            renderList();
            try {
              const qRes = await apiJson(transport, `/api/native-providers/${encodeURIComponent(provider.id)}/quota/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
              });
              if (qRes?.quota) quotaById.set(provider.id, qRes.quota);
              showToast(t('providers.quota.updated'));
            } catch (err) {
              showToast(err?.message || t('providers.action_failed'));
            } finally {
              refreshingQuotaIds.delete(provider.id);
              renderList();
            }
          });
          btnWrap.appendChild(qBtn);
        }

        if (provider.agentType === 'agy') {
          const rebindBtn = document.createElement('button');
          rebindBtn.type = 'button';
          rebindBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
          rebindBtn.textContent = t('providers.rebind');
          rebindBtn.addEventListener('click', () => openProviderEditor(provider));
          btnWrap.appendChild(rebindBtn);
        } else {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
          editBtn.textContent = t('providers.edit');
          editBtn.addEventListener('click', () => openProviderEditor(provider));
          btnWrap.appendChild(editBtn);

          if (provider.authType === 'oauth' && provider.agentType !== 'claude') {
            const relogBtn = document.createElement('button');
            relogBtn.type = 'button';
            relogBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
            relogBtn.textContent = t('providers.relogin');
            relogBtn.addEventListener('click', () => openProviderEditor(provider, { relogin: true }));
            btnWrap.appendChild(relogBtn);
          }
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
        delBtn.textContent = t('providers.delete');
        delBtn.addEventListener('click', () => openConfirmDeleteSheet(provider));
        btnWrap.appendChild(delBtn);

        row.append(copy, btnWrap);
        card.appendChild(row);
        if (idx < rows.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider full';
          card.appendChild(div);
        }
      });

      sec.append(h, card);
      mount.appendChild(sec);
    }

    if (onOpenHarnesses) {
      const foot = document.createElement('div');
      foot.className = 'quiet-card-actions';
      foot.style.justifyContent = 'flex-start';
      const hBtn = document.createElement('button');
      hBtn.type = 'button';
      hBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      hBtn.textContent = t('settings.harnesses_row');
      hBtn.addEventListener('click', () => onOpenHarnesses());
      foot.appendChild(hBtn);
      mount.appendChild(foot);
    }
  }

  const capturedMountToken = mount?.dataset?.detailToken || '';
  const isMountStale = () => Boolean(capturedMountToken && mount?.dataset?.detailToken !== capturedMountToken);

  async function loadAndRender() {
    if (isMountStale()) return;
    const seq = ++renderSeq;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const [provRes, harnRes, toolsRes] = await Promise.all([
        apiJson(transport, '/api/native-providers', { method: 'GET' }),
        apiJson(transport, '/api/harnesses', { method: 'GET' }).catch(() => ({ harnesses: [] })),
        apiJson(transport, '/api/tools', { method: 'GET' }).catch(() => ({ tools: [] })),
      ]);
      if (seq !== renderSeq || isMountStale()) return;
      providers = Array.isArray(provRes?.providers) ? provRes.providers : [];
      harnesses = Array.isArray(harnRes?.harnesses) ? harnRes.harnesses : [];
      toolsList = Array.isArray(toolsRes?.tools) ? toolsRes.tools : [];
      const rtTool = getSessionRuntimeState?.()?.tool || toolsList[0]?.id || '';
      if (rtTool && !modelsCache.has(rtTool)) {
        try {
          const mRes = await apiJson(transport, `/api/models?tool=${encodeURIComponent(rtTool)}`, { method: 'GET' });
          const nextModels = Array.isArray(mRes?.models) ? mRes.models : (Array.isArray(mRes?.catalog?.models) ? mRes.catalog.models : []);
          const defaultModel = String(mRes?.defaultModel || mRes?.catalog?.defaultModel || '').trim();
          const nextEfforts = Array.isArray(mRes?.effortLevels)
            ? mRes.effortLevels
            : (Array.isArray(mRes?.catalog?.effortLevels) ? mRes.catalog.effortLevels : null);
          if (nextModels.length || nextEfforts?.length) {
            modelsCache.set(rtTool, { models: nextModels, defaultModel, effortLevels: nextEfforts });
          }
        } catch {}
        if (seq !== renderSeq || isMountStale()) return;
      }
      for (const p of providers) {
        if (p?.id && p?.quota && typeof p.quota === 'object') {
          quotaById.set(p.id, p.quota);
        }
      }
      renderList();

      // Hydrate cached quotas asynchronously in background matching Android WebParityViewModel.kt:893
      const needQuota = providers.filter((p) => p?.id && p?.credentialOk && !quotaById.has(p.id));
      if (needQuota.length) {
        void Promise.all(needQuota.map(async (p) => {
          if (seq !== renderSeq || isMountStale()) return;
          try {
            const qRes = await apiJson(transport, `/api/native-providers/${encodeURIComponent(p.id)}/quota`, { method: 'GET' });
            if (qRes?.quota) quotaById.set(p.id, qRes.quota);
          } catch {}
        })).then(() => {
          if (seq === renderSeq && !isMountStale()) renderList();
        });
      }
    } catch (err) {
      if (seq !== renderSeq || isMountStale()) return;
      mount.replaceChildren();
      const errCard = document.createElement('div');
      errCard.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = err?.message || t('providers.load_failed');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      retryBtn.textContent = t('nav.refresh');
      retryBtn.addEventListener('click', () => { void loadAndRender(); });
      errCard.append(p, retryBtn);
      mount.appendChild(errCard);
    }
  }

  void loadAndRender();
}

// =========================================================================
// 2. Native Harness Management Page (/api/harnesses + install/upgrade/uninstall)
// =========================================================================
export function renderHarnessesPage({
  mount,
  actionsEl,
  transport,
  connected,
  onConnectComputer,
  openSheet,
  closeSheet,
  showToast,
  onOpenProviders,
  onRuntimeChanged,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let harnesses = [];
  let renderSeq = 0;

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadAndRender({ force: true }); });
  actionsEl.appendChild(refBtn);

  async function executeMutation(harness, operation, btn) {
    const name = harness.name || harness.id || 'Harness';
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = t('harnesses.working');
    try {
      const payload = operation === 'upgrade'
        ? { version: harness.harnessVersion || harness.version || '' }
        : {};
      const res = await apiJson(transport, `/api/harnesses/${encodeURIComponent(harness.id)}/${operation}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const next = res?.harness || harness;
      showToast(next.cleanupPending ? t('harnesses.cleanup_pending') : t('harnesses.action_done', { name }));
      onRuntimeChanged?.();
      await loadAndRender({ force: true });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = origText;
      const msg = err?.code === 'HARNESS_IN_USE'
        ? t('harnesses.in_use', { name })
        : (err?.message || t('harnesses.action_failed'));
      showToast(msg);
    }
  }

  function confirmAndMutate(harness, operation, btn) {
    const name = harness.name || harness.id || 'Harness';
    if (operation === 'install') {
      void executeMutation(harness, operation, btn);
      return;
    }
    openSheet({
      title: operation === 'upgrade' ? t('harnesses.upgrade_title', { name }) : t('harnesses.uninstall_title', { name }),
      subtitle: name,
      renderBody(body) {
        const p = document.createElement('p');
        p.className = 'muted-copy';
        p.textContent = operation === 'upgrade'
          ? t('harnesses.upgrade_confirm', { name })
          : t('harnesses.uninstall_confirm', { name });
        const row = document.createElement('div');
        row.className = 'sheet-actions-row';
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'pill-btn pill-btn-ghost';
        cancelBtn.textContent = t('connect.cancel');
        cancelBtn.addEventListener('click', closeSheet);
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = `pill-btn ${operation === 'uninstall' ? 'pill-btn-danger' : 'pill-btn-primary'}`;
        okBtn.textContent = operation === 'upgrade' ? t('harnesses.upgrade') : t('harnesses.uninstall');
        okBtn.addEventListener('click', () => {
          closeSheet();
          void executeMutation(harness, operation, btn);
        });
        row.append(cancelBtn, okBtn);
        body.append(p, row);
      },
    });
  }

  function renderList() {
    mount.replaceChildren();
    if (!harnesses.length) {
      const emptyCard = document.createElement('div');
      emptyCard.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('harnesses.empty');
      emptyCard.appendChild(p);
      mount.appendChild(emptyCard);
      return;
    }

    const installedCount = harnesses.filter((h) => isHarnessInstalled(h)).length;
    const sec = document.createElement('section');
    sec.className = 'settings-group';
    const h = document.createElement('h3');
    h.className = 'section-overline';
    h.textContent = t('harnesses.summary_heading', { installed: installedCount, total: harnesses.length });

    const card = document.createElement('div');
    card.className = 'grouped-card';

    harnesses.forEach((harness, idx) => {
      const installed = isHarnessInstalled(harness);
      const supported = harness?.supportedOnPlatform !== false;
      const packageManaged = harness?.upgradeAction === 'package-managed';

      const row = document.createElement('div');
      row.className = 'list-row-static runtime-card-row';
      row.dataset.harnessId = harness.id || '';

      const copy = document.createElement('div');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = harness.name || formatAgentLabel(harness.id);

      const detected = String(harness?.detectedVersion || '').trim();
      const target = String(harness?.targetVersion || harness?.harnessVersion || harness?.version || '').trim();
      const detail = [];
      if (detected) detail.push(`v${detected}`);
      if (target) detail.push(target.toLowerCase() === 'latest' ? t('harnesses.channel_latest') : `${t('harnesses.target')} ${target}`);
      if (!supported) {
        detail.push(t('harnesses.status.unsupported'));
      } else if (installed) {
        detail.push(harness.installationSource === 'bundled' ? t('harnesses.source.bundled') : t('harnesses.status.installed'));
      } else {
        detail.push(t('harnesses.status.not_installed'));
      }

      const subEl = document.createElement('span');
      subEl.className = 'row-subtitle';
      subEl.textContent = detail.join(' · ');

      const statePill = document.createElement('span');
      let stateClass = installed ? 'is-ready' : 'is-muted';
      let stateLabel = installed ? t('harnesses.status.installed') : t('harnesses.status.not_installed');
      if (!supported) {
        stateClass = 'is-muted';
        stateLabel = t('harnesses.status.unsupported');
      } else if (harness?.compatibilityStatus === 'compatible') {
        stateClass = 'is-ready';
        stateLabel = t('harnesses.status.compatible');
      } else if (harness?.compatibilityStatus === 'incompatible') {
        stateClass = 'is-warn';
        stateLabel = t('harnesses.status.incompatible');
      } else if (harness?.compatibilityStatus === 'unknown' || harness?.compatibilityStatus === 'unverified') {
        stateClass = 'is-warn';
        stateLabel = t('harnesses.status.unverified');
      }
      statePill.className = `runtime-status-pill ${stateClass}`;
      statePill.textContent = stateLabel;

      copy.append(titleEl, subEl, statePill);

      const btnWrap = document.createElement('div');
      btnWrap.className = 'runtime-card-actions';

      if (installed) {
        if (harness?.upgradeAction !== 'manual' && !packageManaged && supported) {
          const upBtn = document.createElement('button');
          upBtn.type = 'button';
          upBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
          upBtn.textContent = t('harnesses.upgrade');
          upBtn.addEventListener('click', () => confirmAndMutate(harness, 'upgrade', upBtn));
          btnWrap.appendChild(upBtn);
        }
        if (!packageManaged && supported) {
          const unBtn = document.createElement('button');
          unBtn.type = 'button';
          unBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
          unBtn.textContent = t('harnesses.uninstall');
          unBtn.addEventListener('click', () => confirmAndMutate(harness, 'uninstall', unBtn));
          btnWrap.appendChild(unBtn);
        }
      } else if (supported) {
        const inBtn = document.createElement('button');
        inBtn.type = 'button';
        inBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
        inBtn.textContent = t('harnesses.install');
        inBtn.addEventListener('click', () => confirmAndMutate(harness, 'install', inBtn));
        btnWrap.appendChild(inBtn);
      }

      row.append(copy, btnWrap);
      card.appendChild(row);
      if (idx < harnesses.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider full';
        card.appendChild(div);
      }
    });

    sec.append(h, card);
    mount.appendChild(sec);

    if (onOpenProviders) {
      const foot = document.createElement('div');
      foot.className = 'quiet-card-actions';
      foot.style.justifyContent = 'flex-start';
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      pBtn.textContent = t('settings.models_row');
      pBtn.addEventListener('click', () => onOpenProviders());
      foot.appendChild(pBtn);
      mount.appendChild(foot);
    }
  }

  const capturedMountToken = mount?.dataset?.detailToken || '';
  const isMountStale = () => Boolean(capturedMountToken && mount?.dataset?.detailToken !== capturedMountToken);

  async function loadAndRender({ force = false } = {}) {
    if (isMountStale()) return;
    const seq = ++renderSeq;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const res = await apiJson(transport, force ? '/api/harnesses?refresh=1' : '/api/harnesses', { method: 'GET' });
      if (seq !== renderSeq || isMountStale()) return;
      harnesses = Array.isArray(res?.harnesses) ? res.harnesses : [];
      renderList();
    } catch (err) {
      if (seq !== renderSeq || isMountStale()) return;
      mount.replaceChildren();
      const errCard = document.createElement('div');
      errCard.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = err?.message || t('harnesses.load_failed');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      retryBtn.textContent = t('nav.refresh');
      retryBtn.addEventListener('click', () => { void loadAndRender({ force: true }); });
      errCard.append(p, retryBtn);
      mount.appendChild(errCard);
    }
  }

  void loadAndRender({ force: false });
}
