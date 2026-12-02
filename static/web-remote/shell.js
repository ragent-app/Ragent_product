// Ragent Cloud Web Control-Plane Shell
// Coordinates Login -> Computer Picker -> E2E WebRTC Connect -> Workbench iframe mount.

import { loadOrCreateBrowserDeviceIdentity } from './device-key-store.js';
import { RagentCloudAuthClient } from './cloud-auth.js';
import { RemoteWebTransportController } from './remote-transport.js';

const LAST_INSTANCE_KEY = 'ragent.webRemote.lastInstanceId';
const STAGES = [
  'creating_rendezvous',
  'authorizing_join',
  'waiting_computer',
  'connecting_webrtc',
  'negotiating_capabilities',
];

const views = {
  loading: document.getElementById('loadingView'),
  login: document.getElementById('loginView'),
  picker: document.getElementById('pickerView'),
  connecting: document.getElementById('connectingView'),
  workbench: document.getElementById('workbenchView'),
};

const els = {
  googleButtonWrap: document.getElementById('googleButtonWrap'),
  passwordDivider: document.getElementById('passwordDivider'),
  passwordLoginForm: document.getElementById('passwordLoginForm'),
  loginUsername: document.getElementById('loginUsername'),
  loginPassword: document.getElementById('loginPassword'),
  passwordLoginBtn: document.getElementById('passwordLoginBtn'),
  loginError: document.getElementById('loginError'),
  accountSummary: document.getElementById('accountSummary'),
  computerList: document.getElementById('computerList'),
  pickerError: document.getElementById('pickerError'),
  refreshComputersBtn: document.getElementById('refreshComputersBtn'),
  pickerLogoutBtn: document.getElementById('pickerLogoutBtn'),
  connectingTitle: document.getElementById('connectingTitle'),
  connectSteps: document.getElementById('connectSteps'),
  cancelConnectBtn: document.getElementById('cancelConnectBtn'),
  connectError: document.getElementById('connectError'),
  topbarDot: document.getElementById('topbarDot'),
  activeComputerName: document.getElementById('activeComputerName'),
  connectionPill: document.getElementById('connectionPill'),
  switchComputerBtn: document.getElementById('switchComputerBtn'),
  topbarLogoutBtn: document.getElementById('topbarLogoutBtn'),
  workbenchFrame: document.getElementById('workbenchFrame'),
};

const accountsBasePath = window.__RAGENT_ACCOUNTS_BASE_PATH__ || '/accounts';
const workbenchUrl = window.__RAGENT_WORKBENCH_URL__ || './workbench.html';
const cloudAuth = new RagentCloudAuthClient({ accountsBasePath });

let deviceIdentity = null;
let transport = null;
let currentChallenge = null;
let connectAbort = null;
let computersCache = [];

function showView(name) {
  for (const [key, node] of Object.entries(views)) {
    if (node) node.hidden = key !== name;
  }
}

function formatLastSeen(iso) {
  if (!iso) return '从未上线';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return '刚刚活跃';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前活跃`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前活跃`;
  return new Date(ms).toLocaleString();
}

function updateConnectStage(stage) {
  const activeIdx = STAGES.indexOf(stage);
  for (const li of els.connectSteps.querySelectorAll('li')) {
    const idx = STAGES.indexOf(li.dataset.stage);
    li.classList.toggle('done', idx >= 0 && idx < activeIdx);
    li.classList.toggle('active', idx === activeIdx);
  }
}

function updateTopbarConnectionState({ status, pathInfo, detail }) {
  const pill = els.connectionPill;
  const dot = els.topbarDot;
  if (!pill || !dot) return;
  pill.classList.remove('ready', 'warn');
  if (status === 'ready') {
    dot.classList.add('online');
    pill.classList.add('ready');
    const modeLabel = pathInfo?.mode === 'direct'
      ? '局域网直连 · E2E'
      : pathInfo?.mode === 'turn'
        ? 'TURN 中继 · E2E'
        : '端到端加密已连接';
    pill.textContent = pathInfo?.rttMs != null ? `${modeLabel} (${pathInfo.rttMs}ms)` : modeLabel;
  } else if (status === 'reconnecting' || status === 'degraded') {
    dot.classList.remove('online');
    pill.classList.add('warn');
    pill.textContent = '正在恢复连接…';
  } else {
    dot.classList.remove('online');
    pill.classList.add('warn');
    pill.textContent = detail ? `连接断开 (${detail})` : '连接已断开';
  }
}

async function ensureTransport() {
  if (!deviceIdentity) {
    deviceIdentity = await loadOrCreateBrowserDeviceIdentity();
  }
  if (!transport) {
    transport = new RemoteWebTransportController({
      cloudAuth,
      deviceIdentity,
      onAuthRequired: () => {
        transport?.disconnect?.({ releaseTurn: true });
        els.workbenchFrame.src = 'about:blank';
        void showLoginView('登录会话或设备授权已失效，请重新登录。');
      },
      onConnectionStateChange: (event) => updateTopbarConnectionState(event),
    });
    transport.installGlobal(window);
  }
  return transport;
}

function loadGoogleScriptOnce({ timeoutMs = 12_000 } = {}) {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    let timeoutTimer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      fn(value);
    };

    const checkReady = () => {
      if (window.google?.accounts?.id) {
        finish(resolve);
        return true;
      }
      return false;
    };

    const attachScript = (forceFresh = false) => {
      let script = document.getElementById('ragent-gsi-script');
      if (forceFresh && script) {
        script.remove();
        script = null;
      }
      if (!script) {
        script = document.createElement('script');
        script.id = 'ragent-gsi-script';
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', () => {
        if (!checkReady()) {
          // Give GSI a brief tick after onload to expose window.google.accounts.id.
          setTimeout(() => {
            if (!checkReady()) finish(reject, new Error('google.accounts.id unavailable after load'));
          }, 500);
        }
      }, { once: true });
      script.addEventListener('error', () => {
        if (!forceFresh) {
          attachScript(true);
          return;
        }
        finish(reject, new Error('gsi/client network or CSP blocked'));
      }, { once: true });
    };

    pollTimer = setInterval(checkReady, 80);
    timeoutTimer = setTimeout(() => {
      if (!checkReady()) finish(reject, new Error('gsi/client load timed out'));
    }, timeoutMs);

    attachScript(false);
    checkReady();
  });
}

async function showLoginView(errorMessage = '') {
  showView('login');
  els.loginError.textContent = errorMessage;
  els.googleButtonWrap.replaceChildren();
  els.passwordDivider.hidden = true;
  els.passwordLoginForm.hidden = true;
  try {
    await ensureTransport();
    currentChallenge = await cloudAuth.beginLoginChallenge();
    if (currentChallenge.googleEnabled && currentChallenge.googleClientId) {
      try {
        await loadGoogleScriptOnce();
        window.google.accounts.id.initialize({
          client_id: currentChallenge.googleClientId,
          nonce: currentChallenge.nonce,
          auto_select: false,
          callback: async (response) => {
            if (!response?.credential) return;
            els.loginError.textContent = '';
            try {
              await cloudAuth.loginWithGoogle({
                challengeId: currentChallenge.challengeId,
                nonce: currentChallenge.nonce,
                csrfToken: currentChallenge.csrfToken,
                idToken: response.credential,
                deviceIdentity,
              });
              await showPickerView();
            } catch (err) {
              els.loginError.textContent = err?.message || 'Google 登录失败';
              currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
            }
          },
        });
        window.google.accounts.id.renderButton(els.googleButtonWrap, {
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          width: 320,
        });
      } catch (gsiError) {
        console.error('[ragent-web-remote] Google Sign-In init failed:', gsiError);
        const detail = gsiError?.message ? `（${gsiError.message}）` : '';
        els.loginError.textContent = `无法加载 Google 登录组件${detail}，请检查浏览器扩展/网络后刷新，或使用 Ragent 账号登录。`;
      }
    }
    if (currentChallenge.passwordEnabled) {
      els.passwordDivider.hidden = !currentChallenge.googleEnabled;
      els.passwordLoginForm.hidden = false;
    }
  } catch (error) {
    els.loginError.textContent = error?.message || '无法连接账号服务，请稍后重试。';
  }
}

function renderComputerList(computers) {
  els.computerList.replaceChildren();
  if (!computers.length) {
    const empty = document.createElement('p');
    empty.className = 'subtitle';
    empty.textContent = '当前账号下还没有绑定电脑。请先在目标电脑安装并登录 Ragent。';
    els.computerList.appendChild(empty);
    return;
  }
  const sorted = [...computers].sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
  for (const computer of sorted) {
    const row = document.createElement('div');
    row.className = 'computer-item';

    const meta = document.createElement('div');
    meta.className = 'computer-meta';

    const title = document.createElement('div');
    title.className = 'computer-name';
    const dot = document.createElement('span');
    dot.className = `dot${computer.online ? ' online' : ''}`;
    const nameSpan = document.createElement('span');
    nameSpan.textContent = computer.alias || computer.instanceId;
    title.append(dot, nameSpan);

    const sub = document.createElement('div');
    sub.className = 'computer-sub';
    const stateText = computer.online ? '在线（可连接）' : '离线';
    const sharedText = computer.accessKind === 'workspace' ? ' · 共享实例' : '';
    sub.textContent = `${stateText}${sharedText} · ${formatLastSeen(computer.lastSeenAt)}`;

    meta.append(title, sub);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn ${computer.online ? 'btn-primary' : ''}`;
    btn.textContent = computer.online ? '连接' : '尝试连接';
    btn.addEventListener('click', () => { void connectToComputer(computer); });

    row.append(meta, btn);
    els.computerList.appendChild(row);
  }
}

async function showPickerView({ autoConnectLast = false } = {}) {
  showView('picker');
  els.pickerError.textContent = '';
  const session = cloudAuth.session;
  const label = session?.account?.email || session?.account?.displayName || session?.account?.accountId || '';
  els.accountSummary.textContent = `${label}${deviceIdentity?.persistent ? '' : '（当前为无痕临时浏览器密钥）'}`;
  try {
    const directory = await cloudAuth.listDevices();
    const computers = (directory?.devices || []).filter((d) => d.deviceKind === 'computer' && !d.unboundAt);
    computersCache = computers;
    renderComputerList(computers);
    if (autoConnectLast) {
      let lastId = '';
      try { lastId = sessionStorage.getItem(LAST_INSTANCE_KEY) || ''; } catch {}
      const match = computers.find((c) => c.instanceId === lastId && c.online);
      if (match) {
        await connectToComputer(match);
      }
    }
  } catch (error) {
    if (error?.status === 401) {
      await showLoginView('登录已过期，请重新登录。');
      return;
    }
    els.pickerError.textContent = error?.message || '拉取电脑列表失败';
  }
}

async function connectToComputer(computer) {
  await ensureTransport();
  connectAbort?.abort();
  connectAbort = new AbortController();

  showView('connecting');
  els.connectingTitle.textContent = `正在连接 ${computer.alias || computer.instanceId}…`;
  els.connectError.textContent = '';
  updateConnectStage('creating_rendezvous');

  try {
    const { pathInfo } = await transport.connectInstance(computer, {
      signal: connectAbort.signal,
      onStage: (stage) => updateConnectStage(stage),
    });
    try { sessionStorage.setItem(LAST_INSTANCE_KEY, computer.instanceId); } catch {}
    els.activeComputerName.textContent = computer.alias || computer.instanceId;
    updateTopbarConnectionState({ status: 'ready', pathInfo });
    showView('workbench');
    // Mount fresh workbench iframe; workbench.html inherits window.parent.RagentTransport at boot.
    els.workbenchFrame.src = `${workbenchUrl}?instance=${encodeURIComponent(computer.instanceId)}&t=${Date.now()}`;
  } catch (error) {
    if (error?.name === 'AbortError') {
      await showPickerView();
      return;
    }
    els.connectError.textContent = error?.message || '连接失败，请确认目标电脑已开机且 Ragent 正在运行。';
  }
}

async function handleLogout() {
  connectAbort?.abort();
  transport?.disconnect?.({ releaseTurn: true });
  els.workbenchFrame.src = 'about:blank';
  try { sessionStorage.removeItem(LAST_INSTANCE_KEY); } catch {}
  await cloudAuth.logout().catch(() => {});
  await showLoginView();
}

els.passwordLoginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!currentChallenge) return;
  els.passwordLoginBtn.disabled = true;
  els.loginError.textContent = '';
  try {
    await cloudAuth.loginWithPassword({
      challengeId: currentChallenge.challengeId,
      nonce: currentChallenge.nonce,
      csrfToken: currentChallenge.csrfToken,
      username: els.loginUsername.value.trim(),
      password: els.loginPassword.value,
      deviceIdentity,
    });
    els.loginPassword.value = '';
    await showPickerView();
  } catch (error) {
    els.loginError.textContent = error?.message || '账号或密码错误';
    currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
  } finally {
    els.passwordLoginBtn.disabled = false;
  }
});

els.refreshComputersBtn.addEventListener('click', () => { void showPickerView(); });
els.pickerLogoutBtn.addEventListener('click', () => { void handleLogout(); });
els.topbarLogoutBtn.addEventListener('click', () => { void handleLogout(); });
els.cancelConnectBtn.addEventListener('click', () => {
  connectAbort?.abort();
  transport?.disconnect?.({ releaseTurn: true });
  void showPickerView();
});
els.switchComputerBtn.addEventListener('click', () => {
  transport?.disconnect?.({ releaseTurn: true });
  els.workbenchFrame.src = 'about:blank';
  void showPickerView();
});

async function bootstrap() {
  showView('loading');
  await ensureTransport();
  const session = await cloudAuth.getSession().catch(() => null);
  if (!session?.authenticated) {
    await showLoginView();
    return;
  }
  await showPickerView({ autoConnectLast: true });
}

void bootstrap();
