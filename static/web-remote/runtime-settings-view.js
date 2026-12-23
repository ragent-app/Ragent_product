// Native Model Providers & Harness Management Settings Subpages for Ragent Cloud Web Remote.
// Mirrors static/chat/model-providers.js and static/chat/harness-management.js over E2E RagentTransport.

import { createIconSvg } from './icons.js';
import { getLocale, t } from './i18n.js';
import { group, control, view, empty } from './workbench-ui.js';

function runtimeTarget(name, select) {
  return group('', [{ icon: 'monitor', title: name, value: t('prefs.connected'), online: true, onClick: select }]);
}

const AGENT_LABELS = {
  codex: 'Codex',
  claude: 'Claude Code',
  agy: 'Antigravity CLI',
  'qwen-code': 'Qwen Code',
  opencode: 'OpenCode',
  'kimi-code': 'Kimi Code',
  goose: 'Goose',
  pi: 'Pi',
  'deepseek-harness': 'DeepSeek',
  openhands: 'OpenHands',
  copilot: 'GitHub Copilot',
  hermes: 'Hermes Agent',
  cline: 'Cline',
  kilo: 'Kilo Code',
};

const OAUTH_AGENT_TYPES = new Set(['codex', 'agy']);
const API_PROTOCOLS = new Map([
  ['openai-responses', 'Responses'],
  ['openai-chat', 'Chat Completions'],
  ['anthropic-messages', 'Anthropic Messages'],
  ['github-copilot', 'GitHub Copilot'],
]);
const NATIVE_PROTOCOLS = {
  codex: ['openai-responses', 'openai-chat'],
  claude: ['anthropic-messages'],
  agy: ['agy'],
};

// These instructions are specific to the credential flow. Use the same locale
// selection and English fallback as the remote shell.
const SETUP_COPY = {
  en: {
    rotate: 'Rotate Antigravity accounts',
    more: 'More tools', addKey: 'Add API key', addToken: 'Add Setup Token', official: 'Official sign-in',
    endpoint: 'Service URL', compatible: '{name} or a compatible service', follow: 'Provider default',
    token: 'On your computer, run {command} to get a token.', install: 'Install and continue',
    local: 'Credentials stay on this computer.', sync: 'API keys can sync across your account.',
    clear: 'Clear', disabled: 'Disabled', enabled: 'Enable provider', help: 'Choose a tool, then a connection method.',
  },
  'zh-CN': {
    rotate: '自动轮换 Antigravity 账号',
    more: '更多运行工具', addKey: '添加 API 密钥', addToken: '添加 Setup Token', official: '官方账号登录',
    endpoint: '服务地址', compatible: '{name} 或兼容的第三方服务', follow: '跟随提供商',
    token: '在电脑上运行 {command} 获取令牌。', install: '安装并继续',
    local: '凭据仅保存在这台电脑上。', sync: 'API 密钥可在同一账号下同步。',
    clear: '清除', disabled: '已停用', enabled: '启用账号', help: '选择一个 AI 工具，再选择连接方式。',
  },
  'zh-TW': {
    rotate: '自動輪替 Antigravity 帳號',
    more: '更多執行工具', addKey: '新增 API 金鑰', addToken: '新增 Setup Token', official: '官方帳號登入',
    endpoint: '服務網址', compatible: '{name} 或相容的第三方服務', follow: '依提供商設定',
    token: '在電腦上執行 {command} 取得權杖。', install: '安裝並繼續',
    local: '憑證只儲存在這台電腦上。', sync: 'API 金鑰可在相同帳號下同步。',
    clear: '清除', disabled: '已停用', enabled: '啟用帳號', help: '選擇 AI 工具，再選擇連線方式。',
  },
  ja: {
    rotate: 'Antigravity アカウントを自動で切り替える',
    more: 'その他のツール', addKey: 'API キーを追加', addToken: 'Setup Token を追加', official: '公式アカウントでログイン',
    endpoint: 'サービス URL', compatible: '{name} または互換サービス', follow: 'プロバイダーの既定値',
    token: 'パソコンで {command} を実行してトークンを取得します。', install: 'インストールして続行',
    local: '認証情報はこのパソコンにのみ保存されます。', sync: 'API キーは同じアカウント内で同期できます。',
    clear: '消去', disabled: '無効', enabled: 'アカウントを有効にする', help: 'AI ツールを選んでから、接続方法を選択します。',
  },
  ko: {
    rotate: 'Antigravity 계정 자동 전환',
    more: '다른 도구', addKey: 'API 키 추가', addToken: 'Setup Token 추가', official: '공식 계정 로그인',
    endpoint: '서비스 URL', compatible: '{name} 또는 호환 서비스', follow: '제공업체 기본값',
    token: '컴퓨터에서 {command} 명령을 실행하여 토큰을 받으세요.', install: '설치 후 계속',
    local: '인증 정보는 이 컴퓨터에만 저장됩니다.', sync: 'API 키는 동일한 계정 내에서 동기화할 수 있습니다.',
    clear: '지우기', disabled: '사용 중지', enabled: '계정 사용', help: 'AI 도구를 선택한 후 연결 방법을 선택하세요.',
  },
  fr: {
    rotate: 'Alterner les comptes Antigravity',
    more: 'Autres outils', addKey: 'Ajouter une clé API', addToken: 'Ajouter un Setup Token', official: 'Connexion officielle',
    endpoint: 'URL du service', compatible: '{name} ou un service compatible', follow: 'Par défaut du fournisseur',
    token: 'Exécutez {command} sur l’ordinateur pour obtenir un jeton.', install: 'Installer et continuer',
    local: 'Les identifiants restent sur cet ordinateur.', sync: 'Les clés API peuvent être synchronisées sur votre compte.',
    clear: 'Effacer', disabled: 'Désactivé', enabled: 'Activer le compte', help: 'Choisissez un outil IA, puis un mode de connexion.',
  },
  es: {
    rotate: 'Alternar cuentas de Antigravity',
    more: 'Más herramientas', addKey: 'Añadir clave API', addToken: 'Añadir Setup Token', official: 'Inicio de sesión oficial',
    endpoint: 'URL del servicio', compatible: '{name} o un servicio compatible', follow: 'Predeterminado del proveedor',
    token: 'Ejecuta {command} en el ordenador para obtener un token.', install: 'Instalar y continuar',
    local: 'Las credenciales se guardan solo en este ordenador.', sync: 'Las claves API pueden sincronizarse en tu cuenta.',
    clear: 'Borrar', disabled: 'Desactivado', enabled: 'Activar cuenta', help: 'Elige una herramienta de IA y luego un método de conexión.',
  },
};

function setupText(key) {
  return SETUP_COPY[getLocale()]?.[key] ?? SETUP_COPY.en[key];
}

export function formatAgentLabel(agentType) {
  const key = String(agentType || '').trim();
  return AGENT_LABELS[key] || key || t('providers.field_agent');
}

export function isHarnessInstalled(harness) {
  return harness?.installed === true || (harness?.installed == null && harness?.available === true);
}

function advertisedProtocols(harness) {
  // An explicitly empty list means unsupported. Only pre-capability servers
  // get Android's native fallback, never an assumed third-party protocol.
  const list = harness?.providerProtocols ?? NATIVE_PROTOCOLS[harness?.id];
  return Array.isArray(list) ? [...new Set(list)] : [];
}

function authMethods(harness) {
  const protocols = advertisedProtocols(harness);
  if (harness.id === 'agy') return protocols.includes('agy') ? ['oauth'] : [];
  if (!protocols.some((id) => API_PROTOCOLS.has(id))) return [];
  if (harness.id === 'claude') return ['api-key', 'oauth-token'];
  if (harness.id === 'codex') return ['api-key', 'oauth'];
  return ['api-key'];
}

export function providerIdentity(provider) {
  const tool = provider.agentType;
  return { tool, toolLabel: formatAgentLabel(tool), providerId: provider.id, providerProfile: provider.id,
    model: provider.modelPolicy?.defaultModel || provider.defaultModel || '',
    providerLabel: methodLabel(provider.authType) };
}

function methodLabel(mode) {
  if (mode === 'oauth') return setupText('official');
  if (mode === 'oauth-token') return t('providers.auth.setup_token');
  return t('providers.auth.api_key');
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(className, label, onClick) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function agentMark(id, size = 24) {
  const mark = element('span', 'runtime-mark');
  mark.setAttribute('aria-hidden', 'true');
  const branded = id === 'codex' || id === 'claude';
  mark.append(createIconSvg(branded ? `mark-${id}` : 'cpu', id === 'codex' ? Math.round(size * 1.25) : size));
  return mark;
}

function choiceRow(icon, label, detail, onClick) {
  const row = button('runtime-choice', '', onClick);
  const copy = element('span', 'runtime-choice-copy');
  copy.append(element('span', 'runtime-choice-label', label));
  if (detail) copy.append(element('span', 'runtime-caption', detail));
  row.append(icon, copy, createIconSvg('chevron-right', 16));
  return row;
}

function createInput(type, value = '', placeholder = '') {
  const input = element('input');
  input.type = type;
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.value = value;
  input.placeholder = placeholder;
  return input;
}

function entryLine(label, input, className = '') {
  const line = element('label', `runtime-line ${className}`);
  line.append(element('span', '', label), input);
  return line;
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
function formatQuotaResetTime(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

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
      const count = Number.isFinite(item.remaining) && item.remaining >= 0 ? item.remaining : null;
      if ((rem === null && count === null) || rem < 0 || rem > 100) return null;
      const group = String(item.group || '').trim();
      const rawLabel = String(item.label || item.id || '').trim();
      const label = group && rawLabel && group.toLowerCase() !== rawLabel.toLowerCase()
        ? `${group} · ${rawLabel}`
        : (rawLabel || group);
      return {
        id: String(item.id || ''),
        label,
        remainingPercent: rem === null ? null : Math.round(rem), remainingCount: count,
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
  const code = rawQuota.error?.code;
  const reason = code === 'auth_failed' ? 'auth'
    : rawQuota.runtimeOnly || rawQuota.source === 'claude-code' || code === 'claude_usage_only' ? 'runtime'
    : code === 'broker_not_running' ? 'firstRun'
    : ['broker_identity_unverified', 'broker_binding_mismatch', 'credential_conflict'].includes(code) ? 'identity'
    : ['account_busy', 'broker_proxy_wait'].includes(code) ? 'busy'
    : ['network', 'timeout'].includes(code) ? 'network'
    : code === 'unsupported_method' ? 'unsupported'
    : code === 'rpc_error' ? 'rpc' : '';
  const errorMessage = reason ? t('providers.quota.' + reason) : '';
  if (reason === 'auth' || reason === 'identity') {
    return { status: 'error', windows: [], balances: [], errorMessage, hideData: true };
  }
  if (!planName && !windows.length && !balances.length && !status) return null;
  return { status, planName, windows, balances, errorMessage };
}

export function renderQuotaBox(quotaRaw) {
  const parsed = parseProviderQuota(quotaRaw);
  if (!parsed) return null;
  const box = document.createElement('div');
  box.className = 'provider-quota-box';
  const info = [quotaRaw.source, quotaRaw.fetchedAt && new Date(quotaRaw.fetchedAt).toLocaleString(),
    quotaRaw.refreshing && t('providers.quota.refreshing')].filter(Boolean).join(' · ');
  if (info) box.append(view('small', 'provider-quota-status', info));
  if (parsed.status === 'ok' && parsed.errorMessage) box.append(view('small', 'provider-quota-status', parsed.errorMessage));
  if (!parsed.hideData && Number.isFinite(quotaRaw.extraUsage?.balance)) {
    box.append(view('span', 'provider-quota-balance', `${t('providers.quota.balance')} ${quotaRaw.extraUsage.balance}`));
  }
  if (parsed.planName) {
    const plan = document.createElement('span');
    plan.className = 'provider-quota-plan';
    plan.textContent = parsed.planName;
    box.appendChild(plan);
  }
  if (parsed.status === 'error' || parsed.status === 'not_configured' || parsed.status === 'unsupported' || parsed.status === 'unavailable') {
    const statusEl = document.createElement('span');
    statusEl.className = `provider-quota-status${parsed.status === 'error' ? ' is-error' : ''}`;
    statusEl.textContent = parsed.errorMessage
      || (parsed.status === 'not_configured' ? t('providers.quota.not_configured') : t('providers.quota.unavailable'));
    box.appendChild(statusEl);
  } else if (parsed.status === 'stale') {
    const staleEl = document.createElement('span');
    staleEl.className = 'provider-quota-status';
    staleEl.textContent = parsed.errorMessage ? `${t('providers.quota.stale')} · ${parsed.errorMessage}` : t('providers.quota.stale');
    box.appendChild(staleEl);
  }
  for (const w of parsed.windows.slice(0, 6)) {
    const row = document.createElement('div');
    row.className = 'provider-quota-row';
    const meta = document.createElement('div');
    meta.className = 'provider-quota-meta';
    const lbl = document.createElement('span');
    lbl.textContent = w.label || t('providers.quota.window');
    const pct = document.createElement('span');
    pct.textContent = [
      w.remainingPercent !== null && t('providers.quota.remaining', { pct: w.remainingPercent }),
      w.remainingCount !== null && t('runtime.count') + ' ' + w.remainingCount.toLocaleString(),
    ].filter(Boolean).join(' · ');
    meta.append(lbl, pct);
    const bar = document.createElement('div');
    bar.className = 'provider-quota-track';
    const fill = document.createElement('div');
    fill.className = `provider-quota-fill${w.remainingPercent <= 15 ? ' is-low' : ''}`;
    fill.style.width = `${Math.max(0, Math.min(100, w.remainingPercent))}%`;
    bar.appendChild(fill);
    row.append(meta);
    if (w.remainingPercent !== null) row.append(bar);
    if (w.resetsAt) {
      const resetEl = document.createElement('span');
      resetEl.className = 'provider-quota-reset';
      resetEl.textContent = t('providers.quota.resets', { time: formatQuotaResetTime(w.resetsAt) });
      row.appendChild(resetEl);
    }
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
  computerName = '',
  initialAgentType = null,
  firstSetup = false,
  allowedTools = null,
  isCurrent = () => true,
  onProviderSaved,
  onRuntimeChanged,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let providers = [];
  let harnesses = [];
  const setupTools = result => Array.isArray(result?.harnesses)
    ? result.harnesses.filter(item => !allowedTools || allowedTools.includes(item.id)) : [];
  const quotaById = new Map();
  const refreshingQuotaIds = new Set();
  let renderSeq = 0;

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'icon-circle-btn';
  addBtn.setAttribute('aria-label', t('prefs.add_provider'));
  addBtn.append(createIconSvg('plus', 21));
  addBtn.addEventListener('click', () => openProviderEditor(null));

  actionsEl.append(addBtn);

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

  let installing = false;
  let harnessLoadFailed = false;
  let rotation = null;
  let updatingRotation = false;
  const rotationPath = '/api/native-providers/agy/rotation';

  function buildRotationGroup(rows) {
    const group = element('div', 'grouped-card runtime-rotation');
    const activeIds = new Set(rotation.providerIds);
    const available = rows.filter((provider) => provider.enabled !== false && provider.credentialOk);
    const selection = available.filter((provider) => activeIds.has(provider.id)).map((provider) => provider.id);
    function toggle(label, checked, change) {
      const control = createInput('checkbox');
      control.role = 'switch';
      control.checked = checked;
      control.disabled = updatingRotation;
      control.addEventListener('change', () => change(control.checked));
      group.append(entryLine(label, control, 'runtime-enabled'));
    }
    async function update(enabled, providerIds) {
      if (updatingRotation || isMountStale()) return;
      updatingRotation = true;
      renderList();
      try {
        const result = await apiJson(transport, rotationPath, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled, providerIds }),
        });
        if (isMountStale()) return;
        rotation = result.rotation;
        onRuntimeChanged?.();
      } catch (err) {
        if (!isMountStale()) showToast(err?.message || t('providers.action_failed'));
      } finally {
        updatingRotation = false;
        if (!isMountStale()) renderList();
      }
    }
    toggle(setupText('rotate'), rotation.enabled, (enabled) => update(enabled, selection));
    if (rotation.enabled) {
      for (const provider of available) {
        toggle(provider.displayName || provider.id, activeIds.has(provider.id), (include) => {
          const ids = include ? [...selection, provider.id] : selection.filter((id) => id !== provider.id);
          void update(true, ids);
        });
      }
    }
    return group;
  }

  function toolChoices(choose, showMore = false) {
    const root = element('div', 'runtime-picker');
    const choices = harnesses.filter((h) =>
      (h.supportedOnPlatform !== false || isHarnessInstalled(h) || h.globallyInstalled)
      && authMethods(h).length);
    const primary = ['codex', 'claude'].map((id) => choices.find((h) => h.id === id)).filter(Boolean);
    const others = choices.filter((h) => !primary.includes(h))
      .sort((a, b) => Number(isHarnessInstalled(b)) - Number(isHarnessInstalled(a)));
    const list = element('div', 'runtime-options');
    const expanded = showMore || !primary.length;
    for (const h of expanded ? [...primary, ...others] : primary) {
      const details = authMethods(h).map(methodLabel);
      list.append(choiceRow(agentMark(h.id), formatAgentLabel(h.id), details.join(' · '), () => choose(h)));
    }
    if (list.childElementCount) root.append(list);
    else root.append(element('p', 'runtime-caption', t(harnessLoadFailed ? 'harnesses.load_failed' : 'harnesses.empty')));
    if (!expanded && others.length) {
      const more = button('runtime-more', setupText('more'), () => {
        openProviderEditor(null, { more: true });
      });
      more.append(createIconSvg('chevron-right', 14));
      root.append(more);
    }
    if (onOpenHarnesses && (expanded || !others.length)) {
      const manage = button('runtime-more', setupText('more'), () => {
        closeSheet();
        onOpenHarnesses();
      });
      manage.append(createIconSvg('chevron-right', 14));
      root.append(manage);
    }
    return root;
  }

  function openProviderEditor(existing = null, { relogin = false, selected = null, more = false } = {}) {
    if (isMountStale()) return;
    if (installing) { showToast(t('harnesses.working')); return; }
    const editing = Boolean(existing?.id);
    const reconnect = relogin;
    const migrate = existing?.agentType === 'claude' && existing.authType === 'oauth';
    const jobPath = '/api/native-provider-oauth/jobs';
    let closed = false;
    let clearStep = null;
    let container;
    let titleEl;

    function chooseMore() {
      const panel = step(setupText('more'), selected || firstSetup ? null : chooseTool);
      const categories = new Map();
      for (const tool of harnesses.filter(h => !['codex','claude'].includes(h.id) &&
        (h.supportedOnPlatform !== false || isHarnessInstalled(h) || h.globallyInstalled) && authMethods(h).length)
        .sort((a, b) => Number(isHarnessInstalled(b)) - Number(isHarnessInstalled(a)))) {
        const label = authMethods(tool).map(methodLabel).join(' · ');
        if (!categories.has(label)) categories.set(label, []);
        categories.get(label).push(tool);
      }
      for (const [label, tools] of categories) {
        const group = element('section', 'runtime-other');
        group.append(element('p', 'runtime-caption', label));
        const options = element('div', 'runtime-options');
        for (const tool of tools) {
          options.append(choiceRow(agentMark(tool.id, 18), formatAgentLabel(tool.id),
            isHarnessInstalled(tool) ? t('harnesses.status.installed') : '', () => chooseMethod(tool, chooseMore)));
        }
        group.append(options);
        panel.append(group);
      }
    }

    // Keep the entire flow in one shell sheet and one history entry. Backing
    // out of a credential page disposes its credentials and its login job.
    function step(title, back = null, full = false) {
      clearStep?.();
      clearStep = null;
      const previous = container.firstElementChild;
      titleEl.replaceChildren();
      if (back) titleEl.append(backButton(back));
      titleEl.append(full ? element('span', 'runtime-a11y-title', title) : title);
      const panel = element('div', full ? 'runtime-credential' : 'runtime-step');
      container.replaceChildren(panel);
      container.scrollTop = 0;
      if (previous && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const entering = full || !previous.classList.contains('runtime-credential');
        panel.animate([
          { opacity: 0, transform: `translateY(${entering ? 20 : -12}px)` },
          { opacity: 1, transform: 'translateY(0)' },
        ], { duration: 270, easing: 'cubic-bezier(.2,.75,.2,1)' });
      }
      return panel;
    }

    function backButton(back) {
      const btn = button('runtime-back', '', back);
      btn.setAttribute('aria-label', t('nav.back'));
      btn.append(createIconSvg('chevron-left', 19));
      return btn;
    }

    const stale = () => closed || isMountStale();
    function chooseTool() {
      const panel = step(t('chat.choose_tool'));
      panel.append(toolChoices((h) => chooseMethod(h, chooseTool)));
    }

    function chooseMethod(harness, back) {
      const methods = authMethods(harness);
      if (methods.length === 1) {
        prepare(harness, methods[0], back);
        return;
      }
      const heading = element('span', 'runtime-heading', t('assistant.link_tool', { name: formatAgentLabel(harness.id) }));
      heading.prepend(agentMark(harness.id, 22));
      const panel = step(heading, back);
      const options = element('div', 'runtime-options');
      for (const mode of methods) {
        if (mode === 'oauth' && !isHarnessInstalled(harness) && harness.supportedOnPlatform === false) continue;
        const vendor = harness.id === 'claude' ? 'Anthropic' : 'OpenAI';
        const detail = mode === 'api-key' ? setupText('compatible').replace('{name}', vendor)
          : mode === 'oauth-token' ? t('assistant.auth_token') : t('assistant.auth_chatgpt');
        const icon = mode === 'api-key' ? 'key-round' : mode === 'oauth-token' ? 'shield-check' : 'user-round';
        options.append(choiceRow(createIconSvg(icon, 20), methodLabel(mode), detail,
          () => prepare(harness, mode, () => chooseMethod(harness, back))));
      }
      panel.append(options);
      if (!isHarnessInstalled(harness)) {
        panel.append(element('p', 'runtime-caption', t('assistant.tool_note', { name: formatAgentLabel(harness.id), host: computerName })));
      }
    }

    function prepare(harness, mode, back) {
      // API profiles may be shared when the tool exists on another linked
      // computer. Official sign-in must always run an installed local binary.
      if (isHarnessInstalled(harness) || (mode !== 'oauth' && harness.globallyInstalled && !onProviderSaved)) {
        showCredential(harness, mode, back);
        return;
      }
      const panel = step(t('assistant.install_tool', { name: formatAgentLabel(harness.id) }), back);
      panel.append(element('p', 'runtime-caption', t('assistant.install_hint', { host: computerName, mode: methodLabel(mode) })));
      if (harness.supportedOnPlatform === false) {
        panel.append(element('p', 'runtime-caption', t('harnesses.status.unsupported')));
        return;
      }
      const error = element('p', 'runtime-error');
      error.role = 'alert';
      const install = button('runtime-primary', setupText('install'), async () => {
        if (installing || stale()) return;
        installing = true;
        install.disabled = true;
        install.textContent = t('harnesses.working');
        error.textContent = '';
        try {
          const res = await apiJson(transport, `/api/harnesses/${encodeURIComponent(harness.id)}/install`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
          });
          if (!isHarnessInstalled(res?.harness) || res.harness.id !== harness.id) throw new Error(t('harnesses.action_failed'));
          if (isMountStale()) return;
          Object.assign(harness, res.harness);
          onRuntimeChanged?.();
          renderList();
          if (!stale() && panel.isConnected) {
            if (authMethods(harness).includes(mode)) showCredential(harness, mode, back);
            else chooseTool();
          }
        } catch (err) {
          if (!stale()) error.textContent = err?.message || t('harnesses.action_failed');
        } finally {
          installing = false;
          install.disabled = false;
          install.textContent = setupText('install');
        }
      });
      panel.append(error, install);
    }

    function showCredential(harness, mode, back) {
      const agentType = harness.id;
      const oauth = mode === 'oauth';
      const token = mode === 'oauth-token';
      const login = oauth && (!editing || reconnect);
      const name = formatAgentLabel(agentType);
      const title = login ? setupText('official') : editing ? t('providers.edit_title') : setupText(token ? 'addToken' : 'addKey');
      const panel = step(title, back, !login);
      const form = element('form', 'runtime-form');
      form.autocomplete = 'off';
      const scroll = element('div', 'runtime-fields');
      const content = element('div', 'runtime-form-inner');
      const intro = element('div', 'runtime-intro');
      intro.append(agentMark(agentType, 52));
      if (!login) intro.append(element('h2', '', title));
      intro.append(element('p', '', [name, computerName].filter(Boolean).join(' · ')));
      content.append(intro);
      const displayName = createInput('text', existing?.displayName || name, name);
      displayName.maxLength = 120;
      const model = createInput('text', existing?.modelPolicy?.defaultModel || existing?.defaultModel, setupText('follow'));
      const keepSecret = editing && !migrate && existing.credentialOk;
      const secret = createInput('password', '', t(keepSecret ? 'providers.secret_keep_placeholder' : 'providers.secret_placeholder'));
      const endpoint = createInput('url', existing?.baseUrl);
      endpoint.pattern = '[hH][tT][tT][pP][sS]?://.+';
      const protocol = element('select');
      const enabled = createInput('checkbox');
      enabled.checked = existing?.enabled !== false;
      enabled.role = 'switch';

      if (!oauth) {
        const credentials = element('div', 'runtime-fields-group');
        const secretBox = element('span', 'runtime-secret');
        const clear = button('runtime-secret-clear', '', () => {
          secret.value = '';
          clear.hidden = true;
          secret.focus();
        });
        clear.append(createIconSvg('circle-x', 18));
        clear.setAttribute('aria-label', setupText('clear'));
        clear.hidden = true;
        secret.addEventListener('input', () => { clear.hidden = !secret.value; });
        secret.required = !keepSecret;
        const label = methodLabel(mode);
        secret.setAttribute('aria-label', label);
        secretBox.append(secret, clear);
        const secretLine = element('div', 'runtime-line');
        secretLine.append(element('span', '', label), secretBox);
        credentials.append(secretLine);
        const hint = element('p', 'runtime-guide');
        if (token) {
          const [before, after] = setupText('token').split('{command}');
          hint.append(before, element('code', '', 'claude setup-token'), after);
        } else {
          const protocols = advertisedProtocols(harness).filter((id) => API_PROTOCOLS.has(id));
          if (editing && existing.protocol && !protocols.includes(existing.protocol)) protocols.unshift(existing.protocol);
          for (const id of protocols) {
            protocol.append(new Option(API_PROTOCOLS.get(id) || id, id, false, existing?.protocol === id));
          }
          const address = entryLine(setupText('endpoint'), endpoint, 'runtime-address');
          credentials.append(address);
          if (protocols.length > 1) {
            const formats = entryLine(t('providers.field_protocol'), protocol, 'runtime-protocol');
            formats.append(createIconSvg('chevron-down', 15));
            credentials.append(formats);
          }
          function syncProtocol() {
            const github = protocol.value === 'github-copilot';
            const anthropic = protocol.value === 'anthropic-messages';
            address.hidden = github;
            endpoint.disabled = github;
            endpoint.placeholder = anthropic ? 'https://api.anthropic.com' : 'https://api.openai.com/v1';
            hint.textContent = github ? 'GitHub Copilot' : setupText('compatible').replace('{name}', anthropic ? 'Anthropic' : 'OpenAI');
          }
          protocol.addEventListener('change', syncProtocol);
          syncProtocol();
        }
        content.append(credentials, hint);
      }

      const details = element('div', 'runtime-fields-group');
      details.append(entryLine(t('providers.field_name'), displayName));
      if (!oauth) details.append(entryLine(t('chat.default_model'), model));
      if (editing && !login) details.append(entryLine(setupText('enabled'), enabled, 'runtime-enabled'));
      content.append(details);
      const status = element('p', 'runtime-error');
      status.role = 'alert';
      const footer = element('div', 'runtime-form-footer');
      const privacy = element('p', 'runtime-caption', setupText(oauth || token ? 'local' : 'sync'));
      privacy.prepend(createIconSvg('lock', 14));
      const willContinue = firstSetup || Boolean(onProviderSaved);
      const action = login ? t(reconnect ? 'providers.relogin' : 'providers.start_oauth')
        : t(editing ? 'providers.save_changes' : willContinue ? 'assistant.save' : 'providers.save');
      const save = element('button', 'runtime-primary', action);
      if (!login && !willContinue && !editing) save.classList.add('rg-compact-action');
      save.type = 'submit';
      footer.append(privacy, status, save);
      scroll.append(content);
      form.append(scroll, footer);
      panel.append(form);

      let disposed = false;
      let jobId = '';
      let timer;
      let pending = false;
      let submittingInput = false;
      const gone = () => disposed || stale();
      const cancel = (id) => {
        if (id) void apiJson(transport, `${jobPath}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
      };
      const authBox = element('div', 'runtime-oauth');
      const code = element('code');
      const codeRow = element('div', 'runtime-code');
      const copy = button('runtime-copy', t('chat.copy'), async () => {
        try {
          await navigator.clipboard.writeText(code.textContent);
          if (!gone()) showToast(t('chat.copied'));
        } catch {
          const range = document.createRange();
          range.selectNodeContents(code);
          window.getSelection()?.removeAllRanges();
          window.getSelection()?.addRange(range);
        }
      });
      codeRow.append(element('span', '', t('providers.device_code')), code, copy);
      const link = element('a', 'runtime-primary', t('providers.open_oauth_page'));
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const paste = createInput('password', '', t('providers.oauth_paste_placeholder'));
      paste.setAttribute('aria-label', t('providers.oauth_paste_placeholder'));
      const send = button('runtime-submit-code', t('providers.oauth_submit_code'), async () => {
        if (submittingInput || !jobId || !paste.value.trim() || gone()) return;
        const current = jobId;
        send.disabled = submittingInput = true;
        status.textContent = '';
        try {
          await apiJson(transport, `${jobPath}/${encodeURIComponent(current)}/input`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential: paste.value.trim() }),
          });
          if (gone() || current !== jobId) return;
          paste.value = '';
          paste.hidden = true;
          send.textContent = t('providers.oauth_code_sent');
        } catch {
          if (gone() || current !== jobId) return;
          send.disabled = submittingInput = false;
          status.textContent = t('providers.action_failed');
        }
      });
      authBox.append(element('p', 'runtime-caption', t('providers.oauth_waiting')), codeRow, link, paste, send);
      authBox.hidden = true;
      if (login) content.append(authBox);

      function dispose() {
        if (disposed) return;
        disposed = true;
        clearTimeout(timer);
        cancel(jobId);
        jobId = '';
        secret.value = '';
        paste.value = '';
        code.textContent = '';
        link.removeAttribute('href');
      }
      clearStep = dispose;

      function finish(providerId) {
        if (gone()) return;
        jobId = '';
        if (providerId) quotaById.delete(providerId);
        closeSheet();
        showToast(t('providers.saved'));
        onRuntimeChanged?.();
        onProviderSaved?.({ providerId, agentType, providerLabel: methodLabel(mode),
          tool: agentType, providerProfile: providerId, model: model.value.trim(), toolLabel: name });
        if (!firstSetup && !isMountStale()) void loadAndRender();
      }

      function fail(message) {
        if (gone()) return;
        pending = false;
        jobId = '';
        submittingInput = false;
        authBox.hidden = true;
        details.hidden = false;
        paste.value = '';
        send.disabled = false;
        send.textContent = t('providers.oauth_submit_code');
        code.textContent = '';
        link.removeAttribute('href');
        save.disabled = save.hidden = false;
        save.textContent = action;
        status.textContent = message;
      }

      async function poll() {
        const current = jobId;
        if (gone()) { dispose(); return; }
        if (!current) return;
        try {
          const result = await apiJson(transport, `${jobPath}/${encodeURIComponent(current)}`, { method: 'GET' });
          if (gone()) { dispose(); return; }
          if (current !== jobId) return;
          if (!result.job) throw new Error(t('providers.oauth_failed'));
          updateJob(result.job);
        } catch {
          if (gone()) { dispose(); return; }
          if (current !== jobId) return;
          cancel(current);
          fail(t('providers.oauth_failed'));
        }
      }

      function updateJob(job) {
        if (job.state === 'completed') { finish(job.providerId); return; }
        if (job.state === 'failed' || job.state === 'cancelled') {
          fail(job.error || t('providers.oauth_failed'));
          return;
        }
        // Update the same nodes: replacing the callback field during a poll
        // loses focus and discards a partially pasted authorization code.
        details.hidden = save.hidden = true;
        authBox.hidden = false;
        codeRow.hidden = !job.code;
        if (code.textContent !== job.code) code.textContent = job.code || '';
        link.hidden = true;
        if (job.url) {
          try {
            const url = new URL(job.url);
            if (url.protocol === 'https:' && !url.username && !url.password) {
              link.href = url.href;
              link.hidden = false;
            }
          } catch {}
        }
        paste.hidden = send.hidden = agentType !== 'agy' || !job.requiresInput || submittingInput;
        timer = setTimeout(poll, 1200);
      }

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (gone()) return;
        if (pending) {
          if (!paste.hidden) send.click();
          return;
        }
        if (!oauth && secret.required && !secret.value.trim()) { secret.focus(); return; }
        save.disabled = pending = true;
        save.textContent = t('providers.saving');
        status.textContent = '';
        const payload = { displayName: displayName.value.trim() || name };
        try {
          if (login) {
            const { job } = await apiJson(transport, jobPath, {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...payload, agentType,
                ...(reconnect ? { providerId: existing.id, replaceExisting: true } : {}),
              }),
            });
            if (gone()) { cancel(job?.id); return; }
            if (!job?.id) throw new Error(t('providers.oauth_failed'));
            jobId = job.id;
            updateJob(job);
            return;
          }
          if (editing) payload.enabled = enabled.checked;
          else payload.agentType = agentType;
          if (!oauth) {
            payload.defaultModel = model.value.trim();
            if (token) {
              payload.authType = 'oauth-token';
              if (secret.value.trim()) payload.oauthToken = secret.value.trim();
            } else {
              payload.protocol = protocol.value;
              payload.baseUrl = endpoint.disabled ? '' : endpoint.value.trim() || endpoint.placeholder;
              if (secret.value.trim()) payload.apiKey = secret.value.trim();
            }
          }
          const result = await apiJson(transport, editing ? `/api/native-providers/${encodeURIComponent(existing.id)}` : '/api/native-providers', {
            method: editing ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          finish(result.provider?.id || existing?.id);
        } catch (err) {
          fail(err?.message || t(login ? 'providers.oauth_failed' : 'providers.action_failed'));
        }
      });
    }

    async function startEditor() {
      container.append(buildSkeletonCard());
      try {
        const result = await apiJson(transport, '/api/harnesses', { method: 'GET' });
        if (stale()) return;
        harnesses = setupTools(result);
        const tool = harnesses.find(h => h.id === initialAgentType && authMethods(h).length);
        if (tool) chooseMethod(tool, chooseTool);
        else chooseTool();
      } catch (error) {
        if (stale()) return;
        const panel = step(t('chat.choose_tool'));
        panel.append(element('p', 'runtime-error', error.message || t('harnesses.load_failed')),
          button('runtime-primary', t('nav.refresh'), () => { container.replaceChildren(); void startEditor(); }));
      }
    }

    openSheet({
      title: t(editing ? 'providers.edit_title' : 'providers.add_title'),
      onClose() { closed = true; clearStep?.(); },
      renderBody(body) {
        container = body;
        titleEl = body.closest('.sheet-surface').querySelector('.sheet-title');
        if (editing) {
          const harness = harnesses.find((h) => h.id === existing.agentType) || { id: existing.agentType };
          if (reconnect) prepare(harness, 'oauth', null);
          else showCredential(harness, migrate ? 'oauth-token' : existing.authType, null);
        } else if (more) chooseMore();
        else if (selected) chooseMethod(selected, null);
        else if (initialAgentType != null) void startEditor();
        else chooseTool();
      },
    });
  }

  function renderList() {
    if (isMountStale()) return;
    mount.replaceChildren();
    if (firstSetup) {
      mount.append(toolChoices(selected => openProviderEditor(null, { selected })));
      return;
    }
    if (computerName) mount.append(runtimeTarget(computerName, onConnectComputer));
    const added = [];
    for (const provider of providers) {
      const agentType = provider.agentType;
      const installed = harnesses.some(h => h.id === agentType && isHarnessInstalled(h));
      const ready = Boolean(provider.credentialOk) && !provider.migrationRequired && provider.enabled !== false && installed;
      const title = provider.displayName || provider.id;
      const subtitle = [formatAgentLabel(agentType), methodLabel(provider.authType)].filter(Boolean).join(' · ');
      const status = provider.enabled === false ? setupText('disabled')
        : harnessLoadFailed ? t('harnesses.load_failed')
        : !installed ? t('harnesses.status.not_installed')
        : provider.migrationRequired ? t('providers.status.migration_required')
        : provider.credentialOk ? t('providers.status.ready') : t('providers.status.missing');

      function details() {
        openSheet({ title, subtitle, renderBody(body) {
          const metadata = [];
          if (provider.authType === 'api-key' && provider.baseUrl && provider.protocol !== 'github-copilot') {
            try {
              const url = new URL(provider.baseUrl);
              metadata.push(url.host + url.pathname.replace(/\/$/, ''));
            } catch { /* A provider can omit its public URL. */ }
          }
          const model = provider.modelPolicy?.defaultModel || provider.defaultModel;
          if (model) metadata.push(model);
          if (Number(provider.modelCount) > 0) metadata.push(t('providers.model_count', { n: provider.modelCount }));
          const summary = view('div', 'runtime-provider-summary', agentMark(agentType, 28),
            view('span', '', status), view('small', '', metadata.join(' · ')));
          const quota = renderQuotaBox(quotaById.get(provider.id) ?? provider.quota);
          if (quota) summary.append(quota);
          const actions = [{ title: t('providers.edit'), icon: 'edit', onClick: () => openProviderEditor(provider) }];
          if (provider.credentialOk && installed && provider.enabled !== false &&
              !(agentType === 'claude' && provider.authType !== 'api-key')) {
            actions.push({ icon: 'refresh', title: t(refreshingQuotaIds.has(provider.id) ? 'providers.quota.refreshing' : 'providers.quota.refresh'),
              disabled: refreshingQuotaIds.has(provider.id), async onClick() {
                if (refreshingQuotaIds.has(provider.id)) return;
                refreshingQuotaIds.add(provider.id);
                closeSheet();
                try {
                const generation = renderSeq;
                let qRes = await apiJson(transport, `/api/native-providers/${encodeURIComponent(provider.id)}/quota/refresh`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: '{}',
                });
                for (let i = 1; qRes?.quota?.refreshing && i <= 8; i++) {
                  await new Promise(resolve => setTimeout(resolve, Math.min(i * 1000, 5000)));
                  if (generation !== renderSeq || isMountStale()) return;
                  qRes = await apiJson(transport, `/api/native-providers/${encodeURIComponent(provider.id)}/quota`, { method: 'GET' });
                }
                if (generation !== renderSeq || isMountStale()) return;
                quotaById.set(provider.id, qRes?.quota || { status: 'unavailable' });
                showToast(parseProviderQuota(qRes?.quota)?.errorMessage || t(qRes?.quota?.status === 'ok' && !qRes.quota.refreshing ? 'providers.quota.updated' : 'providers.quota.unavailable'));
                } catch (err) {
                  showToast(err?.message || t('providers.action_failed'));
                } finally {
                  refreshingQuotaIds.delete(provider.id);
                  renderList();
                }
              },
            });
          }
          if (installed && provider.authType === 'oauth' && OAUTH_AGENT_TYPES.has(agentType)) {
            actions.push({ icon: 'user-round', title: t(agentType === 'agy' ? 'providers.rebind' : 'providers.relogin'),
              onClick: () => openProviderEditor(provider, { relogin: true }) });
          } else if (!installed && onOpenHarnesses) {
            actions.push({ icon: 'cpu', title: t('settings.harnesses_row'), onClick() { closeSheet(); onOpenHarnesses(); } });
          }
          body.append(summary, group('', actions), group('', [{ icon: 'trash', danger: true,
            title: t('providers.delete'), onClick: () => openConfirmDeleteSheet(provider) }]));
        } });
      }
      added.push({ icon: 'layers', title, subtitle, online: ready, value: status, onClick: details });
    }
    if (added.length) mount.append(group(t('prefs.added'), added));
    else mount.append(empty('layers', t('prefs.first_provider'), t('prefs.method')));
    mount.append(control('rg-btn runtime-add', () => openProviderEditor(null), t('prefs.add_provider')));
    const rotating = providers.filter(p => p.agentType === 'agy');
    if (rotating.length && rotation && harnesses.some(h => h.id === 'agy' && isHarnessInstalled(h))) {
      mount.append(buildRotationGroup(rotating));
    }
  }

  const capturedMountToken = mount?.dataset?.detailToken || '';
  const isMountStale = () => !isCurrent() || Boolean(capturedMountToken && mount?.dataset?.detailToken !== capturedMountToken);

  async function loadAndRender() {
    if (isMountStale()) return;
    const seq = ++renderSeq;
    addBtn.disabled = true;
    mount.replaceChildren(buildSkeletonCard());
    try {
      if (firstSetup) {
        const result = await apiJson(transport, '/api/harnesses', { method: 'GET' });
        if (seq !== renderSeq || isMountStale()) return;
        harnesses = setupTools(result);
        renderList();
        return;
      }
      const [provRes, harnRes, quotaRes] = await Promise.all([
        apiJson(transport, '/api/native-providers', { method: 'GET' }),
        apiJson(transport, '/api/harnesses', { method: 'GET' }).catch(() => null),
        apiJson(transport, '/api/native-providers/quotas?auto=1', { method: 'GET' }).catch(() => null),
      ]);
      if (seq !== renderSeq || isMountStale()) return;
      providers = Array.isArray(provRes?.providers) ? provRes.providers : [];
      rotation = null;
      if (providers.some((provider) => provider.agentType === 'agy')) {
        const result = await apiJson(transport, rotationPath, { method: 'GET' }).catch(() => null);
        if (seq !== renderSeq || isMountStale()) return;
        if (Array.isArray(result?.rotation?.providerIds)) rotation = result.rotation;
      }
      harnessLoadFailed = !Array.isArray(harnRes?.harnesses);
      harnesses = harnessLoadFailed ? [] : harnRes.harnesses;
      addBtn.disabled = harnessLoadFailed;
      quotaById.clear();
      const updateQuotas = (values, attempt) => {
        if (seq !== renderSeq || isMountStale() || !values) return;
        for (const [id, quota] of Object.entries(values)) {
          if (!refreshingQuotaIds.has(id)) quotaById.set(id, quota || { status: 'unavailable' });
        }
        if (attempt) renderList();
        if (attempt >= 8 || !Object.values(values).some(q => q?.refreshing)) return;
        setTimeout(async () => {
          if (seq !== renderSeq || isMountStale()) return;
          const next = await apiJson(transport, '/api/native-providers/quotas', { method: 'GET' }).catch(() => null);
          updateQuotas(next?.quotas, attempt + 1);
        }, Math.min(5000, 1000 * (attempt + 1)));
      };
      updateQuotas(quotaRes?.quotas, 0);
      renderList();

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

  if (initialAgentType != null) openProviderEditor();
  else void loadAndRender();
}

// =========================================================================
// 2. Native Harness Management Page (/api/harnesses + install/upgrade/uninstall)
// =========================================================================
export function renderHarnessesPage({
  mount,
  computerName = '',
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

    if (computerName) mount.append(runtimeTarget(computerName, onConnectComputer));
    const installedRows = [], availableRows = [];
    for (const harness of harnesses) {
      const installed = isHarnessInstalled(harness);
      const supported = harness.supportedOnPlatform !== false;
      const packageManaged = harness.upgradeAction === 'package-managed';
      const label = AGENT_LABELS[harness.id] || harness.name || formatAgentLabel(harness.id);

      const detected = String(harness?.detectedVersion || '').trim();
      const target = String(harness?.targetVersion || harness?.harnessVersion || harness?.version || '').trim();
      const detail = [];
      if (detected) detail.push(`v${detected}`);
      else if (installed && harness.versionProbePending) detail.push(t('harnesses.probing'));
      else if (installed) detail.push(t('runtime.unknown'));
      if (harness.versionCheckedAt) detail.push(new Date(harness.versionCheckedAt).toLocaleString());
      if (target && (!detected || target !== detected)) {
        detail.push(target.toLowerCase() === 'latest' ? t('harnesses.channel_latest') : `${t('harnesses.target')} ${target}`);
      }
      if (installed && harness.installationSource === 'bundled') detail.push(t('harnesses.source.bundled'));

      const statePill = document.createElement('span');
      let stateClass = installed ? 'is-ready' : 'is-muted';
      let stateLabel = installed ? t('harnesses.status.installed') : t('harnesses.status.not_installed');
      if (!supported) {
        stateClass = 'is-muted';
        stateLabel = t('harnesses.status.unsupported');
      } else if (!installed || harness.versionProbePending) {
        stateLabel = t(installed ? 'harnesses.status.installed' : 'harnesses.status.not_installed');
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

      const copy = view('div', 'runtime-provider-summary', agentMark(harness.id, 30),
        view('small', '', detail.join(' · ')), statePill);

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
        inBtn.addEventListener('click', () => { closeSheet(); confirmAndMutate(harness, 'install', inBtn); });
        btnWrap.appendChild(inBtn);
      }

      const rows = installed ? installedRows : availableRows;
      const versionBadge = installed ? (detected ? `v${detected}` : (harness.versionProbePending ? t('harnesses.probing') : '')) : '';
      const value = supported ? (versionBadge || t(installed ? 'nav.manage' : 'harnesses.install')) : stateLabel;
      rows.push({ title: label, icon: ['codex','claude'].includes(harness.id) ? 'mark-' + harness.id : 'cpu', value,
        onClick() {
          openSheet({ title: label, renderBody(body) {
            body.append(copy);
            if (btnWrap.childNodes.length) body.append(btnWrap);
          } });
        },
      });
    }
    if (installedRows.length) mount.append(group(t('harnesses.status.installed'), installedRows));
    if (availableRows.length) mount.append(group(t('prefs.installable'), availableRows));
    if (onOpenProviders) mount.append(group('', [{ icon: 'layers', title: t('settings.models_row'), onClick: onOpenProviders }]));
  }

  const capturedMountToken = mount?.dataset?.detailToken || '';
  const isMountStale = () => Boolean(capturedMountToken && mount?.dataset?.detailToken !== capturedMountToken);

  async function loadAndRender({ force = false, attempt = 0 } = {}) {
    if (isMountStale()) return;
    const seq = ++renderSeq;
    if (!attempt) mount.replaceChildren(buildSkeletonCard());
    try {
      const res = await apiJson(transport, force ? '/api/harnesses?refresh=1' : '/api/harnesses', { method: 'GET' });
      if (seq !== renderSeq || isMountStale()) return;
      harnesses = Array.isArray(res?.harnesses) ? res.harnesses : [];
      renderList();
      if (!force && attempt < 8 && harnesses.some(h => isHarnessInstalled(h) && h.versionProbePending)) {
        setTimeout(() => {
          if (seq === renderSeq && !isMountStale()) void loadAndRender({ attempt: attempt + 1 });
        }, Math.min(5000, 1000 * (attempt + 1)));
      }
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
