// Ragent Cloud Adaptive App Shell — Mobile Android 100% Parity + Desktop Master-Detail
// Coordinates:
// - Welcome & Auth (Google GSI + Ragent password)
// - 3-Destination Navigation (Sessions / Home / Settings) + Drag-to-Scrub Floating Glass Lens Dock + Desktop Rail
// - Browser History Back-Stack (sheet -> chat -> subpage -> home)
// - Realtime E2E WebRTC Hub (Home Needs Attention, Active Tasks, Projects, Sessions, Horizon Aura, RunDetailsIsland)
// - Full Settings Overview + Native Subpages (Account, Permission Policy, Computers/Devices, Theme Swatches, Language, Usage Stats, Diagnostics)
// - Desktop Command Palette (Ctrl/Cmd+K) & Keyboard Shortcuts

import { loadOrCreateBrowserDeviceIdentity } from './device-key-store.js';
import { RagentCloudAuthClient } from './cloud-auth.js';
import { RemoteWebTransportController } from './remote-transport.js';
import { LocalHostAuthClient, LocalWebTransportController } from './local-transport.js';
import { createIconSvg, hydrateIcons } from './icons.js';
import {
  LANGUAGE_OPTIONS,
  LANGUAGE_STORAGE_KEY,
  THEME_PRESETS,
  THEME_STORAGE_KEY,
  applyShellLanguage,
  applyShellTheme,
  getLanguageLabel,
  getThemeLabel,
  readLinkPreviewEnabled,
  readStoredLanguage,
  readStoredTheme,
  writeLinkPreviewEnabled,
} from './theme.js';
import { bindPullToRefresh, createFloatingDockController } from './dock.js';
import { renderUsageStatsPage } from './usage-view.js';
import { renderHarnessesPage, renderModelProvidersPage } from './runtime-settings-view.js';
import {
  renderAgentsPage,
  renderConnectorsMcpPage,
  renderTriggersPage,
  renderWorkspaceFilesPage,
} from './workspace-tools-view.js';
import { createNativeChatController } from './chat-view.js';
import { mountHorizonAura } from './horizon-aura.js';
import { applyStaticI18n, setLocale, t } from './i18n.js';

const LAST_INSTANCE_KEY = 'ragent.webRemote.lastInstanceId';
const DESKTOP_BREAKPOINT = 1140;
const STAGES = [
  'creating_rendezvous',
  'authorizing_join',
  'waiting_computer',
  'connecting_webrtc',
  'negotiating_capabilities',
];

const isLocalHostMode = Boolean(window.__RAGENT_LOCAL_HOST__);
const accountsBasePath = window.__RAGENT_ACCOUNTS_BASE_PATH__ || '/accounts';
const cloudAuth = isLocalHostMode
  ? new LocalHostAuthClient()
  : new RagentCloudAuthClient({ accountsBasePath });

// ---- DOM References ----
const els = {
  horizonAura: document.getElementById('horizonAura'),
  loadingView: document.getElementById('loadingView'),
  loadingSubtitle: document.getElementById('loadingSubtitle'),
  loginView: document.getElementById('loginView'),
  googleButtonWrap: document.getElementById('googleButtonWrap'),
  togglePasswordLoginBtn: document.getElementById('togglePasswordLoginBtn'),
  passwordDivider: document.getElementById('passwordDivider'),
  ragentAuthPanel: document.getElementById('ragentAuthPanel'),
  ragentAuthTabs: document.getElementById('ragentAuthTabs'),
  registerModeTab: document.getElementById('registerModeTab'),
  resetModeTab: document.getElementById('resetModeTab'),
  passwordLoginForm: document.getElementById('passwordLoginForm'),
  loginUsername: document.getElementById('loginUsername'),
  loginPassword: document.getElementById('loginPassword'),
  passwordLoginBtn: document.getElementById('passwordLoginBtn'),
  registerForm: document.getElementById('registerForm'),
  registerEmail: document.getElementById('registerEmail'),
  registerCode: document.getElementById('registerCode'),
  sendRegisterCodeBtn: document.getElementById('sendRegisterCodeBtn'),
  registerPassword: document.getElementById('registerPassword'),
  registerDisplayName: document.getElementById('registerDisplayName'),
  registerSubmitBtn: document.getElementById('registerSubmitBtn'),
  resetPasswordForm: document.getElementById('resetPasswordForm'),
  resetEmail: document.getElementById('resetEmail'),
  resetCode: document.getElementById('resetCode'),
  sendResetCodeBtn: document.getElementById('sendResetCodeBtn'),
  resetNewPassword: document.getElementById('resetNewPassword'),
  resetPasswordSubmitBtn: document.getElementById('resetPasswordSubmitBtn'),
  loginError: document.getElementById('loginError'),

  appShell: document.getElementById('appShell'),
  desktopRail: document.getElementById('desktopRail'),
  railStatusDot: document.getElementById('railStatusDot'),
  railSearchBtn: document.getElementById('railSearchBtn'),
  railUsageBtn: document.getElementById('railUsageBtn'),
  railComputerBtn: document.getElementById('railComputerBtn'),

  tabSessions: document.getElementById('tabSessions'),
  tabHome: document.getElementById('tabHome'),
  tabSettings: document.getElementById('tabSettings'),

  // Home
  homeCollapsedBar: document.getElementById('homeCollapsedBar'),
  homeCollapsedConnPill: document.getElementById('homeCollapsedConnPill'),
  homeCollapsedUsageBtn: document.getElementById('homeCollapsedUsageBtn'),
  homeScrollArea: document.getElementById('homeScrollArea'),
  homePullIndicator: document.getElementById('homePullIndicator'),
  homeLargeHeader: document.getElementById('homeLargeHeader'),
  homeGreetingSub: document.getElementById('homeGreetingSub'),
  homeConnPill: document.getElementById('homeConnPill'),
  homeRefreshBtn: document.getElementById('homeRefreshBtn'),
  homeUsageBtn: document.getElementById('homeUsageBtn'),
  homeBodyMount: document.getElementById('homeBodyMount'),

  // Sessions & Chat
  sessionsListPane: document.getElementById('sessionsListPane'),
  projectsHeaderRow: document.getElementById('projectsHeaderRow'),
  sessionsComputerPill: document.getElementById('sessionsComputerPill'),
  desktopNewChatBtn: document.getElementById('desktopNewChatBtn'),
  projectDrillHeaderRow: document.getElementById('projectDrillHeaderRow'),
  projectBackBtn: document.getElementById('projectBackBtn'),
  projectDrillTitle: document.getElementById('projectDrillTitle'),
  projectDrillSubtitle: document.getElementById('projectDrillSubtitle'),
  projectSettingsBtn: document.getElementById('projectSettingsBtn'),
  sessionsSearchInput: document.getElementById('sessionsSearchInput'),
  sessionsSearchClearBtn: document.getElementById('sessionsSearchClearBtn'),
  sessionsScrollArea: document.getElementById('sessionsScrollArea'),
  sessionsPullIndicator: document.getElementById('sessionsPullIndicator'),
  sessionsContentMount: document.getElementById('sessionsContentMount'),

  chatPane: document.getElementById('chatPane'),
  chatHorizonAura: document.getElementById('chatHorizonAura'),
  chatBackBtn: document.getElementById('chatBackBtn'),
  chatMenuBackdrop: document.getElementById('chatMenuBackdrop'),
  chatFrostedMenu: document.getElementById('chatFrostedMenu'),
  runIslandBackdrop: document.getElementById('runIslandBackdrop'),
  runIslandShell: document.getElementById('runIslandShell'),
  runIslandPill: document.getElementById('runIslandPill'),
  runIslandBody: document.getElementById('runIslandBody'),
  islandDot: document.getElementById('islandDot'),
  islandTitle: document.getElementById('islandTitle'),
  islandSubtitle: document.getElementById('islandSubtitle'),
  chatQuickActionsBtn: document.getElementById('chatQuickActionsBtn'),
  chatEmptyState: document.getElementById('chatEmptyState'),
  chatEmptyTitle: document.getElementById('chatEmptyTitle'),
  chatEmptyDesc: document.getElementById('chatEmptyDesc'),
  chatEmptyPrimaryBtn: document.getElementById('chatEmptyPrimaryBtn'),
  chatEmptySecondaryBtn: document.getElementById('chatEmptySecondaryBtn'),
  nativeChatMount: document.getElementById('nativeChatMount'),

  // Settings
  settingsOverviewPane: document.getElementById('settingsOverviewPane'),
  settingsOverviewMount: document.getElementById('settingsOverviewMount'),
  settingsDetailPane: document.getElementById('settingsDetailPane'),
  settingsSubpageBackBtn: document.getElementById('settingsSubpageBackBtn'),
  settingsSubpageTitle: document.getElementById('settingsSubpageTitle'),
  settingsSubpageSubtitle: document.getElementById('settingsSubpageSubtitle'),
  settingsSubpageActions: document.getElementById('settingsSubpageActions'),
  settingsDetailMount: document.getElementById('settingsDetailMount'),

  // Bottom Dock
  bottomDockHost: document.getElementById('bottomDockHost'),
  bottomDockNav: document.getElementById('bottomDockNav'),
  dockLens: document.getElementById('dockLens'),
  dockContextActionBtn: document.getElementById('dockContextActionBtn'),
  dockContextActionIcon: document.getElementById('dockContextActionIcon'),

  // Overlays
  sheetOverlay: document.getElementById('sheetOverlay'),
  sheetBackdrop: document.getElementById('sheetBackdrop'),
  sheetTitle: document.getElementById('sheetTitle'),
  sheetSubtitle: document.getElementById('sheetSubtitle'),
  sheetCloseBtn: document.getElementById('sheetCloseBtn'),
  sheetBody: document.getElementById('sheetBody'),

  connectingOverlay: document.getElementById('connectingOverlay'),
  connectingTitle: document.getElementById('connectingTitle'),
  connectSteps: document.getElementById('connectSteps'),
  connectError: document.getElementById('connectError'),
  cancelConnectBtn: document.getElementById('cancelConnectBtn'),

  cmdPaletteOverlay: document.getElementById('cmdPaletteOverlay'),
  cmdPaletteBackdrop: document.getElementById('cmdPaletteBackdrop'),
  cmdPaletteInput: document.getElementById('cmdPaletteInput'),
  cmdPaletteResults: document.getElementById('cmdPaletteResults'),

  toastHost: document.getElementById('toastHost'),
};

// ---- App State ----
const state = {
  deviceIdentity: null,
  transport: null,
  currentChallenge: null,
  connectAbort: null,
  realtimeUnsub: null,

  // Cloud directory
  allDevices: [],
  computers: [],
  clientDevices: [],
  directoryLoaded: false,

  // Active remote computer state
  activeComputer: null,
  hasConnectedChatInstanceId: '',
  connStatus: 'disconnected', // disconnected | connecting | ready | reconnecting | error
  connPathInfo: null,
  connDetail: '',
  connOffline: false,
  connReconnectAttempt: 0,
  capabilities: null,

  // Remote workspace catalog
  projects: [],
  sessions: [],
  catalogLoading: false,
  attentionExpanded: false,
  accountPolicy: null,
  accountPolicyMcpRules: [],
  accountPolicyLoaded: false,

  // Navigation
  tab: 'home', // sessions | home | settings
  selectedProjectId: null, // null = Projects list; string = Project Sessions
  activeSessionId: '',
  activeSessionTitle: '',
  activeProjectName: '',
  activeRunStatus: 'idle',
  chatOpen: false, // mobile fullscreen chat overlay
  islandExpanded: false,
  islandDetailsExpanded: false,
  islandActiveTab: 'metrics', // metrics | files | trace
  chatMenuOpen: false,
  voiceListening: false,
  settingsPage: null, // null | 'account' | 'permission' | 'computers' | 'workspace' | 'theme' | 'language' | 'usage' | 'diagnostics' | 'version'
  searchQuery: '',

  // Preferences
  theme: readStoredTheme(),
  language: readStoredLanguage(),

  // Overlays & Async Guards
  sheetOpen: false,
  sheetOnClose: null,
  cmdOpen: false,
  settingsDetailToken: 0,
  catalogGeneration: 0,
  connectGeneration: 0,
  explicitNewChat: false,
};

let refreshCatalogTimer = null;
let dockController = null;
let chatAuraController = null;

function isDesktop() {
  return window.innerWidth >= DESKTOP_BREAKPOINT;
}

// ---- Helpers ----
function showToast(message) {
  if (!message) return;
  const pill = document.createElement('div');
  pill.className = 'toast-pill';
  pill.textContent = message;
  els.toastHost.appendChild(pill);
  setTimeout(() => {
    pill.style.opacity = '0';
    pill.style.transform = 'translateY(-6px)';
    setTimeout(() => pill.remove(), 180);
  }, 2400);
}

function formatRelativeTime(value) {
  if (!value) return t('time.never');
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return String(value);
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return t('time.just_now');
  if (diffSec < 3600) return t('time.mins_ago', { n: Math.floor(diffSec / 60) });
  if (diffSec < 86400) return t('time.hours_ago', { n: Math.floor(diffSec / 3600) });
  if (diffSec < 86400 * 7) return t('time.days_ago', { n: Math.floor(diffSec / 86400) });
  return new Date(ms).toLocaleDateString();
}

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 6) return t('greet.night');
  if (hour < 12) return t('greet.morning');
  if (hour < 14) return t('greet.noon');
  if (hour < 18) return t('greet.afternoon');
  return t('greet.evening');
}

function getAccountDisplay() {
  const acct = cloudAuth.session?.account || {};
  const name = acct.displayName || acct.username || acct.email || 'Ragent 用户';
  const sub = acct.email || acct.accountId || '';
  const initial = (name.trim()[0] || 'R').toUpperCase();
  return { name, sub, initial };
}

function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.sessionId || '').trim();
  if (!id) return null;
  const runState = String(raw.activity?.run?.state || raw.activity?.state || '').trim().toLowerCase();
  const statusRaw = String(runState || raw.status || raw.runStatus || raw.state || 'idle').trim().toLowerCase();
  const workflowState = String(raw.workflowState || '').trim().toLowerCase();
  const attentionKind = String(raw.attentionKind || '').trim().toLowerCase();
  const hasApproval = Boolean(
    raw.pendingApproval
    || Number(raw.pendingApprovals) > 0
    || raw.waitingAction
    || attentionKind === 'approval'
    || attentionKind === 'question'
    || attentionKind === 'waiting_user'
    || workflowState === 'waiting_user'
    || statusRaw.includes('approval')
    || statusRaw === 'waiting_user'
    || statusRaw === 'waiting',
  );
  const isRunning = !hasApproval && ['running', 'working', 'streaming', 'active', 'queued', 'starting', 'preparing'].includes(statusRaw);
  const isFailed = statusRaw === 'failed' || statusRaw === 'error' || attentionKind === 'failed' || attentionKind === 'error';
  const rawUpdated = raw.updatedAt || raw.lastActivityAt || raw.lastEventAt || raw.lastMessageAt || raw.createdAt || raw.created || '';
  const updatedMs = typeof rawUpdated === 'number'
    ? rawUpdated
    : (Date.parse(rawUpdated) || 0);
  const reviewedMs = typeof raw.lastReviewedAt === 'number'
    ? raw.lastReviewedAt
    : (Date.parse(raw.lastReviewedAt || '') || 0);
  return {
    id,
    title: String(raw.title || raw.name || t('chat.untitled')).trim() || t('chat.untitled'),
    projectId: String(raw.projectId || '').trim(),
    folder: String(raw.folder || raw.rootPath || raw.cwd || '').trim(),
    pinned: Boolean(raw.pinned),
    status: hasApproval ? 'waiting' : isRunning ? 'running' : isFailed ? 'failed' : 'completed',
    updatedMs,
    reviewedMs,
    unreadAttention: hasApproval || (isFailed && (!reviewedMs || reviewedMs < updatedMs)),
    tool: String(raw.tool || ''),
    model: String(raw.model || ''),
  };
}

function normalizeProject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.projectId || '').trim();
  if (!id) return null;
  const folder = String(raw.rootPath || raw.folder || raw.path || '').trim();
  return {
    id,
    name: String(raw.name || raw.title || folder || t('chat.default_workspace')).trim(),
    folder,
    archived: Boolean(raw.archived),
    pinned: Boolean(raw.pinned),
  };
}

function summarizeHomeSessions() {
  const sorted = [...state.sessions].sort((a, b) => b.updatedMs - a.updatedMs);
  const focus = sorted.filter((s) => s.unreadAttention);
  const running = sorted.filter((s) => s.status === 'running');
  const continueItem = sorted.find((s) => s.status !== 'running' && s.status !== 'waiting');
  return { focus, running, continueItem, sorted };
}

function updateHorizonAura() {
  let phase = 'idle';
  if (state.voiceListening) {
    phase = 'listening';
  } else if (state.connStatus === 'connecting' || state.connStatus === 'reconnecting') {
    phase = 'connecting';
  } else if (state.connStatus === 'error') {
    phase = 'error';
  } else {
    const { focus, running } = summarizeHomeSessions();
    if (focus.some((s) => s.status === 'waiting') || state.activeRunStatus === 'waiting') {
      phase = 'waiting';
    } else if (running.length > 0 || state.activeRunStatus === 'running') {
      phase = 'running';
    } else if (state.connStatus === 'ready') {
      phase = 'idle';
    }
  }
  els.horizonAura.dataset.phase = phase;
  chatAuraController?.setPhase(phase);
}

// ---- Native Chat Controller ----
let chatController = null;
let activeQrStream = null;
let qrStreamToken = 0;

function stopActiveQrStream() {
  qrStreamToken += 1;
  if (activeQrStream) {
    for (const track of activeQrStream.getTracks()) {
      try { track.stop(); } catch {}
    }
    activeQrStream = null;
  }
}

function syncUrlSessionState(sessionId = '') {
  try {
    const url = new URL(window.location.href);
    const normalized = String(sessionId || '').trim();
    if (normalized) {
      url.searchParams.set('session', normalized);
      url.searchParams.delete('intent');
    } else {
      url.searchParams.delete('session');
    }
    const nextSearch = url.search;
    if (nextSearch !== window.location.search) {
      window.history.replaceState(window.history.state, '', `${url.pathname}${nextSearch}${url.hash}`);
    }
  } catch {
  }
}

function ensureChatController() {
  if (chatController) return chatController;
  chatController = createNativeChatController({
    mountEl: els.nativeChatMount,
    getTransport: () => state.transport,
    getActiveComputer: () => state.activeComputer,
    getActiveProjectId: () => state.selectedProjectId || '',
    getProjects: () => state.projects,
    getAccountPolicy: () => state.accountPolicy || 'full-auto',
    getLinkPreviewEnabled: () => readLinkPreviewEnabled(),
    onSessionStateChange: (info) => {
      if (info.sessionId !== undefined) {
        state.activeSessionId = info.sessionId;
        if (state.chatOpen || isDesktop()) {
          syncUrlSessionState(info.sessionId || '');
        }
      }
      if (info.title) state.activeSessionTitle = info.title;
      if (info.projectName !== undefined) state.activeProjectName = info.projectName;
      if (info.runStatus) state.activeRunStatus = info.runStatus;
      updateConnectionIndicators();
      updateHorizonAura();
      if (state.islandExpanded) renderRunIslandBody();
      if (state.tab === 'sessions') renderSessionsSurface();
    },
    onSessionError: ({ sessionId, status } = {}) => {
      if (status === 404 || status === 403) {
        if (!sessionId || state.activeSessionId === sessionId) {
          state.activeSessionId = '';
        }
        syncUrlSessionState('');
      }
    },
    onCatalogDirty: () => scheduleRemoteCatalogRefresh(),
    onToast: (msg) => showToast(msg),
    onOpenSheet: (cfg) => openSheet(cfg),
    onCloseSheet: () => closeSheet(),
    onOpenWorkspacePage: () => {
      exitChatOverlay();
      openSettingsSubpage('workspace');
    },
    onOpenAgentsPage: () => {
      exitChatOverlay();
      openSettingsSubpage('agents');
    },
    onOpenConnectorsPage: () => {
      exitChatOverlay();
      openSettingsSubpage('connectors');
    },
    onVoiceListeningChange: (listening) => {
      state.voiceListening = Boolean(listening);
      updateHorizonAura();
    },
    onOpenSessionId: (newSessionId, newTitle) => {
      openChatOverlay({ sessionId: newSessionId, sessionTitle: newTitle || t('chat.new_conversation') });
    },
  });
  return chatController;
}

function formatDurationCompact(ms) {
  const n = Math.max(0, Number(ms) || 0);
  if (!n) return '—';
  const totalSec = Math.round(n / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
}

function formatCompactCount(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

// ---- In-Place Morphing RunDetailsIsland (Android RunDetailsIsland.kt + RunSheetTabs.kt Parity) ----
function openRunIsland({ expandDetails = false } = {}) {
  closeChatFrostedMenu();
  if (state.islandExpanded && !expandDetails) {
    closeRunIsland();
    return;
  }
  state.islandExpanded = true;
  if (expandDetails) state.islandDetailsExpanded = true;
  els.chatPane.dataset.islandExpanded = 'true';
  els.runIslandShell.dataset.expanded = 'true';
  els.runIslandPill.setAttribute('aria-expanded', 'true');
  els.runIslandBackdrop.hidden = false;
  els.runIslandBody.hidden = false;
  updateConnectionIndicators();
  renderRunIslandBody();
  pushHistoryLayer('island');
}

function closeRunIsland() {
  if (!state.islandExpanded && els.runIslandBackdrop.hidden && els.runIslandBody.hidden) return;
  state.islandExpanded = false;
  state.islandDetailsExpanded = false;
  els.chatPane.dataset.islandExpanded = 'false';
  els.runIslandShell.dataset.expanded = 'false';
  els.runIslandPill.setAttribute('aria-expanded', 'false');
  els.runIslandBackdrop.hidden = true;
  els.runIslandBody.hidden = true;
  updateConnectionIndicators();
}

function renderRunIslandBody() {
  const mount = els.runIslandBody;
  if (!mount) return;
  mount.replaceChildren();

  const comp = state.activeComputer;
  const runDetails = chatController?.getRunDetails?.() || {
    runStatus: state.activeRunStatus || 'idle',
    durationMs: 0,
    toolCallCount: 0,
    totalTokens: 0,
    toolLabel: '',
    modelLabel: '',
    stepTraces: [],
    changedFiles: [],
    pendingApprovals: [],
  };
  const rs = runDetails.runStatus || 'idle';
  const hasHistory = runDetails.stepTraces.length > 0 || runDetails.changedFiles.length > 0 || Boolean(state.activeSessionId);

  let dotClass = 'idle';
  let statusText = t('island.ready');
  let detailCopy = hasHistory ? t('island.detail.completed') : t('island.detail.idle');
  if (rs === 'waiting' || runDetails.pendingApprovals.length > 0) {
    dotClass = 'waiting';
    statusText = t('island.waiting_approval');
    detailCopy = t('island.detail.approval');
  } else if (rs === 'running') {
    dotClass = 'running';
    statusText = t('island.processing');
    detailCopy = runDetails.liveProgressText
      || (runDetails.stepTraces.length ? runDetails.stepTraces[runDetails.stepTraces.length - 1].title : '')
      || t('island.detail.working');
  } else if (rs === 'failed') {
    dotClass = 'error';
    statusText = t('island.failed');
    detailCopy = t('island.detail.failed');
  }

  // Row 1: Status dot + Status label + Right-aligned Connection Carrier Pill (exact Android RunIslandCardContent!)
  const statusBar = document.createElement('div');
  statusBar.className = 'island-status-bar';
  const dot = document.createElement('span');
  dot.className = `status-dot ${dotClass}`;
  const lbl = document.createElement('span');
  lbl.className = 'island-status-label';
  lbl.textContent = statusText;
  statusBar.append(dot, lbl);

  const carrierPill = document.createElement('button');
  carrierPill.type = 'button';
  carrierPill.className = 'island-carrier-pill';
  const normalizedConn = state.connStatus === 'failed' ? 'error' : state.connStatus;
  const isConnReconnecting = normalizedConn === 'reconnecting' || normalizedConn === 'degraded' || normalizedConn === 'connecting';
  const cDot = document.createElement('span');
  cDot.className = `status-dot ${
    normalizedConn === 'ready'
      ? 'ready'
      : isConnReconnecting
        ? 'reconnecting'
        : normalizedConn === 'error'
          ? 'error'
          : 'idle'
  }`;
  cDot.style.width = '5px';
  cDot.style.height = '5px';
  const carrierMode = state.connPathInfo?.mode === 'local'
    ? (state.connPathInfo.label || 'localhost')
    : state.connPathInfo?.mode === 'direct'
      ? t('connect.mode.direct')
      : state.connPathInfo?.mode === 'turn'
        ? t('connect.mode.turn')
        : t('connect.mode.e2e');
  const carrierText = normalizedConn === 'ready'
    ? `${t('connect.connected')} · ${carrierMode}`
    : isConnReconnecting
      ? (state.connOffline ? t('connect.status.offline_waiting') : t('connect.status.reconnecting'))
      : t('connect.status.disconnected');
  carrierPill.append(cDot, document.createTextNode(carrierText));
  carrierPill.addEventListener('click', () => {
    closeRunIsland();
    openComputerSwitcherSheet();
  });
  statusBar.appendChild(carrierPill);
  mount.appendChild(statusBar);

  // Row 2: Exact Android 18sp / 26sp Medium Summary Headline
  const sum = document.createElement('p');
  sum.className = 'island-summary-copy';
  sum.textContent = detailCopy;
  mount.appendChild(sum);

  // Optional Stop Button if active
  if (rs === 'running' || rs === 'waiting') {
    const actRow = document.createElement('div');
    actRow.className = 'quiet-card-actions';
    actRow.style.justifyContent = 'flex-start';
    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
    stopBtn.textContent = t('island.stop_run');
    stopBtn.addEventListener('click', () => {
      closeRunIsland();
      void chatController?.cancelRun?.();
    });
    actRow.appendChild(stopBtn);
    mount.appendChild(actRow);
  }

  // Expanded Details Section: Exact Android RunSheetTabs (3-tab segmented pill + Metrics / Files / Steps)
  if (state.islandDetailsExpanded) {
    const det = document.createElement('div');
    det.className = 'island-details-section';

    const tabs = [
      { id: 'metrics', label: t('island.tab.metrics') },
      {
        id: 'files',
        label: runDetails.changedFiles.length > 0
          ? `${t('island.tab.files')} (${runDetails.changedFiles.length})`
          : t('island.tab.files'),
      },
      {
        id: 'trace',
        label: runDetails.stepTraces.length > 0
          ? `${t('island.tab.trace')} (${runDetails.stepTraces.length})`
          : t('island.tab.trace'),
      },
    ];
    const activeTabIdx = Math.max(0, tabs.findIndex((tb) => tb.id === state.islandActiveTab));

    const segBar = document.createElement('div');
    segBar.className = 'island-segmented-tabs';
    segBar.setAttribute('role', 'tablist');

    const indicator = document.createElement('div');
    indicator.className = 'island-tab-indicator';
    indicator.style.transform = `translateX(${activeTabIdx * 100}%)`;
    segBar.appendChild(indicator);

    tabs.forEach((tb) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      const active = tb.id === state.islandActiveTab;
      btn.className = `island-tab-btn${active ? ' is-active' : ''}`;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.textContent = tb.label;
      btn.addEventListener('click', () => {
        state.islandActiveTab = tb.id;
        renderRunIslandBody();
      });
      segBar.appendChild(btn);
    });
    det.appendChild(segBar);

    const panel = document.createElement('div');
    panel.className = 'island-tab-panel';

    if (state.islandActiveTab === 'metrics') {
      const grid = document.createElement('div');
      grid.className = 'island-metrics-grid';
      const metrics = [
        { label: t('island.metric.duration'), value: formatDurationCompact(runDetails.durationMs) },
        { label: t('island.metric.tools'), value: String(runDetails.toolCallCount || 0) },
        { label: t('island.metric.files'), value: String(runDetails.changedFiles.length) },
        { label: t('island.metric.tokens'), value: runDetails.totalTokens > 0 ? formatCompactCount(runDetails.totalTokens) : '—' },
      ];
      for (const m of metrics) {
        const cell = document.createElement('div');
        cell.className = 'island-metric-cell';
        const val = document.createElement('span');
        val.className = 'island-metric-value';
        val.textContent = m.value;
        const cap = document.createElement('span');
        cap.className = 'island-metric-label';
        cap.textContent = m.label;
        cell.append(val, cap);
        grid.appendChild(cell);
      }
      panel.appendChild(grid);

      if (runDetails.modelLabel || runDetails.toolLabel) {
        const metaLine = document.createElement('div');
        metaLine.className = 'island-meta-caption';
        metaLine.textContent = [runDetails.toolLabel, runDetails.modelLabel].filter(Boolean).join(' · ');
        panel.appendChild(metaLine);
      }

      const qRow = document.createElement('div');
      qRow.className = 'quiet-card-actions';
      qRow.style.justifyContent = 'flex-start';
      const rtBtn = document.createElement('button');
      rtBtn.type = 'button';
      rtBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      rtBtn.textContent = t('chat.runtime_settings');
      rtBtn.addEventListener('click', () => { closeRunIsland(); openNativeTaskSettingsFromMenu(); });
      qRow.appendChild(rtBtn);
      const swBtn = document.createElement('button');
      swBtn.type = 'button';
      swBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      swBtn.textContent = t('island.switch_computer');
      swBtn.addEventListener('click', () => { closeRunIsland(); openComputerSwitcherSheet(); });
      const reBtn = document.createElement('button');
      reBtn.type = 'button';
      reBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      reBtn.textContent = t('home.reconnect');
      reBtn.addEventListener('click', () => {
        closeRunIsland();
        if (!comp) return;
        if (state.hasConnectedChatInstanceId === comp.instanceId && state.transport?.reconnectNow) {
          void state.transport.reconnectNow();
        } else {
          void connectToComputer(comp);
        }
      });
      const bindBtn = document.createElement('button');
      bindBtn.type = 'button';
      bindBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      bindBtn.textContent = t('island.bind_new');
      bindBtn.addEventListener('click', () => { closeRunIsland(); openBindNewComputerSheet(); });
      qRow.append(swBtn, reBtn, bindBtn);
      panel.appendChild(qRow);
    } else if (state.islandActiveTab === 'files') {
      if (!runDetails.changedFiles.length) {
        const empty = document.createElement('p');
        empty.className = 'island-tab-empty';
        empty.textContent = t('island.no_files');
        panel.appendChild(empty);
      } else {
        const list = document.createElement('div');
        list.className = 'island-trace-list';
        for (const fp of runDetails.changedFiles.slice(-12)) {
          const row = document.createElement('div');
          row.className = 'island-file-row';
          row.append(createIconSvg('file', 14), document.createTextNode(fp));
          list.appendChild(row);
        }
        panel.appendChild(list);
      }
    } else {
      if (!runDetails.stepTraces.length) {
        const empty = document.createElement('p');
        empty.className = 'island-tab-empty';
        empty.textContent = t('island.no_trace');
        panel.appendChild(empty);
      } else {
        const list = document.createElement('div');
        list.className = 'island-trace-list';
        for (const step of runDetails.stepTraces.slice(-12)) {
          const row = document.createElement('div');
          row.className = 'island-trace-row';
          const sDot = document.createElement('span');
          sDot.className = `status-dot ${step.status === 'failed' ? 'error' : step.status === 'running' ? 'running' : 'ready'}`;
          sDot.style.width = '6px';
          sDot.style.height = '6px';
          const txt = document.createElement('span');
          txt.textContent = step.title;
          row.append(sDot, txt);
          list.appendChild(row);
        }
        panel.appendChild(list);
      }
    }

    det.appendChild(panel);
    mount.appendChild(det);
  }

  // Exact Android RunIslandExpansionHandle: centered 48dp hit row with 32dp circular pill & 20dp accent ChevronDown (no text!)
  const handleBtn = document.createElement('button');
  handleBtn.type = 'button';
  handleBtn.className = 'island-handle-hit';
  const handleLabel = state.islandDetailsExpanded ? t('island.collapse_details') : t('island.expand_details');
  handleBtn.setAttribute('aria-label', handleLabel);
  handleBtn.title = handleLabel;
  const handlePill = document.createElement('span');
  handlePill.className = `island-handle-pill${state.islandDetailsExpanded ? ' is-expanded' : ''}`;
  handlePill.appendChild(createIconSvg('chevron-down', 20));
  handleBtn.appendChild(handlePill);
  handleBtn.addEventListener('click', () => {
    if (state.islandDetailsExpanded) {
      state.islandDetailsExpanded = false;
      closeRunIsland();
      return;
    }
    state.islandDetailsExpanded = true;
    renderRunIslandBody();
  });
  mount.appendChild(handleBtn);
}

// ---- Connection Indicators & ConversationCapsuleLabel (Android Parity) ----
function updateConnectionIndicators() {
  const comp = state.activeComputer;
  const rawStatus = state.connStatus;
  const status = rawStatus === 'failed' ? 'error' : rawStatus;
  const isReconnecting = status === 'reconnecting' || status === 'degraded';
  let dotClass = 'idle';
  let shortLabel = t('connect.status.disconnected');

  if (status === 'ready' && comp) {
    dotClass = state.activeRunStatus === 'waiting'
      ? 'waiting'
      : state.activeRunStatus === 'running'
        ? 'running'
        : 'ready';
    shortLabel = comp.alias || comp.instanceId;
  } else if (isReconnecting) {
    dotClass = 'reconnecting';
    shortLabel = state.connOffline
      ? t('connect.status.offline_waiting')
      : comp
        ? t('connect.status.reconnecting_name', { name: comp.alias || comp.instanceId })
        : t('connect.status.reconnecting');
  } else if (status === 'connecting') {
    dotClass = 'reconnecting';
    shortLabel = comp ? t('connect.status.connecting_name', { name: comp.alias || comp.instanceId }) : t('connect.status.connecting');
  } else if (status === 'error') {
    dotClass = 'error';
    shortLabel = comp ? t('connect.status.disconnected_name', { name: comp.alias || comp.instanceId }) : t('connect.status.disconnected');
  }

  for (const dot of document.querySelectorAll('[data-role="conn-dot"]')) {
    dot.className = `status-dot ${dotClass}`;
  }
  for (const lbl of document.querySelectorAll('[data-role="conn-label"]')) {
    lbl.textContent = shortLabel;
  }
  if (els.railStatusDot) {
    els.railStatusDot.className = `status-dot ${dotClass}`;
  }

  // Exact Android ConversationCapsuleLabel:
  // Row 1: Title + optional right-side dot ONLY when Working / Waiting / Reconnecting / Error (NEVER when Idle, NEVER when island expanded!)
  // Row 2: "<projectName> · <computerAlias>" (or subtle reconnecting status while recovering)
  const rawTitle = (state.activeSessionTitle || '').trim();
  const isNewTitle = !rawTitle || rawTitle === 'New session' || rawTitle === 'Session';
  els.islandTitle.textContent = isNewTitle ? t('chat.new_conversation') : rawTitle;

  const showActiveDot = !state.islandExpanded && (
    isReconnecting
    || state.activeRunStatus === 'running'
    || state.activeRunStatus === 'waiting'
    || state.activeRunStatus === 'failed'
    || status === 'error'
  );
  els.islandDot.hidden = !showActiveDot;
  if (showActiveDot) {
    els.islandDot.className = `island-status-dot ${
      isReconnecting
        ? 'reconnecting'
        : state.activeRunStatus === 'running'
          ? 'working'
          : state.activeRunStatus === 'waiting'
            ? 'waiting'
            : 'error'
    }`;
  }

  const activeSess = state.sessions.find((s) => s.id === state.activeSessionId);
  const projId = activeSess?.projectId || state.selectedProjectId || '';
  const projName = state.activeProjectName || state.projects.find((p) => p.id === projId)?.name || '';
  const hostName = comp ? (comp.alias || comp.instanceId) : '';
  const statusSubtitle = isReconnecting
    ? (state.connOffline ? t('connect.status.offline_waiting') : t('connect.status.reconnecting'))
    : hostName;
  const subtitleParts = [projName, statusSubtitle].filter(Boolean);
  const subtitleText = subtitleParts.join(' · ');
  els.islandSubtitle.textContent = subtitleText;
  els.islandSubtitle.hidden = !subtitleText;

  // Keep native chat mounted & visible across transient reconnects so the empty connect card never flashes!
  const hasConnectedChat = Boolean(comp)
    && state.hasConnectedChatInstanceId === comp.instanceId
    && (status === 'ready' || isReconnecting || status === 'connecting' || status === 'error');
  const showChat = (status === 'ready' && Boolean(comp)) || hasConnectedChat;
  els.nativeChatMount.hidden = !showChat;
  els.chatEmptyState.hidden = showChat;
  if (!showChat) {
    const onlineCount = state.computers.filter((c) => c.online).length;
    els.chatEmptyTitle.textContent = onlineCount > 0 ? t('chat.empty_connect_title') : t('chat.empty_none_title');
    els.chatEmptyDesc.textContent = onlineCount > 0
      ? t('chat.empty_connect_desc', { n: onlineCount })
      : t('chat.empty_none_desc');
    els.chatEmptyPrimaryBtn.hidden = onlineCount === 0;
  }
}

// ---- Browser History Stack (Android Back Layer Parity) ----
function pushHistoryLayer(layer) {
  try {
    window.history.pushState({ ragentLayer: layer, t: Date.now() }, '');
  } catch {}
}

window.addEventListener('popstate', () => {
  if (state.cmdOpen) {
    closeCommandPalette();
    return;
  }
  if (state.chatMenuOpen) {
    closeChatFrostedMenu();
    return;
  }
  if (state.islandExpanded) {
    closeRunIsland();
    return;
  }
  if (state.sheetOpen) {
    closeSheet();
    return;
  }
  if (state.chatOpen && !isDesktop()) {
    exitChatOverlay({ fromPopstate: true });
    return;
  }
  if (state.tab === 'sessions' && state.selectedProjectId) {
    state.selectedProjectId = null;
    renderSessionsSurface();
    updateDockContextAction();
    return;
  }
  if (state.tab === 'settings' && state.settingsPage && !isDesktop()) {
    state.settingsPage = null;
    renderSettingsSurface();
    syncAppShellAttributes();
    return;
  }
  if (state.tab !== 'home') {
    selectTab('home', { pushHistory: false });
  }
});

// ---- Navigation & Surface Coordination ----
const TAB_RANK = { sessions: 0, home: 1, settings: 2 };

function syncAppShellAttributes() {
  const desktop = isDesktop();
  const chatOpenMobile = state.chatOpen && !desktop;
  const hasMobileSubpage = !desktop && state.tab === 'settings' && Boolean(state.settingsPage);
  const modalBlocking = Boolean(
    state.sheetOpen
    || state.cmdOpen
    || (els.connectingOverlay && !els.connectingOverlay.hidden),
  );

  els.appShell.dataset.tab = state.tab;
  els.appShell.dataset.chatOpen = chatOpenMobile ? 'true' : 'false';
  els.appShell.dataset.subpage = hasMobileSubpage ? 'true' : 'false';
  els.appShell.inert = modalBlocking;
  els.appShell.setAttribute('aria-hidden', modalBlocking ? 'true' : 'false');

  const tabPanes = {
    sessions: els.tabSessions,
    home: els.tabHome,
    settings: els.tabSettings,
  };
  for (const [name, pane] of Object.entries(tabPanes)) {
    if (!pane) continue;
    const occluded = pane.hidden || state.tab !== name;
    pane.inert = occluded;
    pane.setAttribute('aria-hidden', occluded ? 'true' : 'false');
  }

  if (els.sessionsListPane) {
    const listOccluded = state.tab !== 'sessions' || chatOpenMobile;
    els.sessionsListPane.inert = listOccluded;
    els.sessionsListPane.setAttribute('aria-hidden', listOccluded ? 'true' : 'false');
  }
  if (els.chatPane) {
    const chatOccluded = state.tab !== 'sessions' || (!desktop && !state.chatOpen);
    els.chatPane.inert = chatOccluded;
    els.chatPane.setAttribute('aria-hidden', chatOccluded ? 'true' : 'false');
  }
  if (els.settingsOverviewPane) {
    const overviewOccluded = state.tab !== 'settings' || hasMobileSubpage;
    els.settingsOverviewPane.inert = overviewOccluded;
    els.settingsOverviewPane.setAttribute('aria-hidden', overviewOccluded ? 'true' : 'false');
  }
  if (els.settingsDetailPane) {
    const detailOccluded = state.tab !== 'settings' || els.settingsDetailPane.hidden || (!desktop && !hasMobileSubpage);
    els.settingsDetailPane.inert = detailOccluded;
    els.settingsDetailPane.setAttribute('aria-hidden', detailOccluded ? 'true' : 'false');
  }
  if (els.bottomDockHost) {
    const dockOccluded = desktop || chatOpenMobile || hasMobileSubpage || els.bottomDockHost.dataset.visible === 'false';
    els.bottomDockHost.inert = dockOccluded;
    els.bottomDockHost.setAttribute('aria-hidden', dockOccluded ? 'true' : 'false');
  }

  dockController?.setActiveTab(state.tab);
  updateDockContextAction();
}

function updateDockContextAction() {
  if (isDesktop() || state.tab !== 'sessions' || state.chatOpen || state.connStatus !== 'ready') {
    dockController?.setContextAction(null);
    return;
  }
  if (state.selectedProjectId) {
    dockController?.setContextAction({ icon: 'new-chat', label: t('nav.new_chat') });
  } else {
    dockController?.setContextAction({ icon: 'folder-plus', label: t('home.new_project') });
  }
}

function selectTab(nextTab, { pushHistory = true } = {}) {
  const prevRank = TAB_RANK[state.tab] ?? 1;
  const nextRank = TAB_RANK[nextTab] ?? 1;
  const enterOffset = nextRank >= prevRank ? '18px' : '-18px';
  state.tab = nextTab;

  const map = { sessions: els.tabSessions, home: els.tabHome, settings: els.tabSettings };
  for (const [key, pane] of Object.entries(map)) {
    if (!pane) continue;
    if (key === nextTab) {
      pane.style.setProperty('--pane-enter-x', enterOffset);
      pane.hidden = false;
    } else {
      pane.hidden = true;
    }
  }

  // Update desktop rail active state
  for (const item of els.desktopRail.querySelectorAll('.rail-item')) {
    const active = item.dataset.navTarget === nextTab;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', active ? 'true' : 'false');
  }

  if (nextTab === 'home') renderHomeSurface();
  else if (nextTab === 'sessions') renderSessionsSurface();
  else if (nextTab === 'settings') {
    if (isDesktop() && !state.settingsPage) state.settingsPage = 'account';
    renderSettingsSurface();
  }

  syncAppShellAttributes();
  if (pushHistory) pushHistoryLayer(`tab:${nextTab}`);
}

function openChatOverlay({ sessionId = '', sessionTitle = '', startNew = false, projectId = '' } = {}) {
  const ctrl = ensureChatController();
  if (state.tab !== 'sessions') selectTab('sessions', { pushHistory: false });
  if (projectId) state.selectedProjectId = projectId;
  if (sessionId) {
    state.explicitNewChat = false;
    state.activeSessionId = sessionId;
    if (sessionTitle) state.activeSessionTitle = sessionTitle;
    syncUrlSessionState(sessionId);
    void ctrl.openSession(sessionId);
  } else if (startNew) {
    state.explicitNewChat = true;
    state.activeSessionId = '';
    state.activeSessionTitle = t('chat.new_conversation');
    syncUrlSessionState('');
    ctrl.startNewSession();
  } else if (!state.activeSessionId && !state.explicitNewChat && state.sessions.length > 0) {
    const latest = [...state.sessions].sort((a, b) => b.updatedMs - a.updatedMs)[0];
    if (latest) {
      state.activeSessionId = latest.id;
      state.activeSessionTitle = latest.title;
      syncUrlSessionState(latest.id);
      void ctrl.openSession(latest.id);
    }
  }
  if (!isDesktop()) {
    const wasOpen = state.chatOpen;
    state.chatOpen = true;
    if (!wasOpen) pushHistoryLayer('chat');
  }
  updateConnectionIndicators();
  renderSessionsSurface();
  syncAppShellAttributes();
}

function exitChatOverlay({ fromPopstate = false } = {}) {
  if (!state.chatOpen) return;
  state.chatOpen = false;
  syncUrlSessionState('');
  syncAppShellAttributes();
  if (!fromPopstate && state.connStatus === 'ready') {
    void refreshRemoteCatalog({ silent: true });
  }
}

function openSettingsSubpage(pageId, { pushHistory = true } = {}) {
  if (state.tab !== 'settings') selectTab('settings', { pushHistory: false });
  state.settingsPage = pageId;
  renderSettingsSurface();
  syncAppShellAttributes();
  if (pushHistory && !isDesktop()) pushHistoryLayer(`settings:${pageId}`);
}

// ---- Sheet / Modal Helper ----
function openSheet({ title, subtitle = '', renderBody, onClose = null }) {
  if (state.sheetOpen && typeof state.sheetOnClose === 'function') {
    const prevOnClose = state.sheetOnClose;
    state.sheetOnClose = null;
    try { prevOnClose(); } catch {}
  }
  stopActiveQrStream();
  els.sheetTitle.textContent = title || '';
  els.sheetSubtitle.textContent = subtitle || '';
  els.sheetSubtitle.hidden = !subtitle;
  els.sheetBody.replaceChildren();
  state.sheetOnClose = typeof onClose === 'function' ? onClose : null;
  if (typeof renderBody === 'function') renderBody(els.sheetBody);
  hydrateIcons(els.sheetBody);
  els.sheetOverlay.hidden = false;
  state.sheetOpen = true;
  syncAppShellAttributes();
  pushHistoryLayer('sheet');
}

function closeSheet() {
  stopActiveQrStream();
  const onClose = state.sheetOnClose;
  state.sheetOnClose = null;
  if (typeof onClose === 'function') {
    try { onClose(); } catch {}
  }
  if (!state.sheetOpen) return;
  els.sheetOverlay.hidden = true;
  state.sheetOpen = false;
  syncAppShellAttributes();
}

// ---- Remote Catalog & Policy Fetching ----
async function refreshDirectory({ silent = false } = {}) {
  try {
    const dir = await cloudAuth.listDevices();
    const all = Array.isArray(dir?.devices) ? dir.devices : [];
    state.allDevices = all;
    state.computers = all
      .filter((d) => d.deviceKind === 'computer' && !d.unboundAt)
      .sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
    state.clientDevices = all.filter((d) => d.deviceKind !== 'computer' && !d.unboundAt);
    state.directoryLoaded = true;
    if (state.activeComputer) {
      const updated = state.computers.find((c) => c.instanceId === state.activeComputer.instanceId);
      if (updated) state.activeComputer = updated;
    }
    updateConnectionIndicators();
    renderCurrentTab();
  } catch (err) {
    if (err?.status === 401) {
      await showLoginView(t('login.expired'));
      return;
    }
    if (!silent) showToast(err?.message || t('devices.refresh_failed'));
  }
}

async function refreshRemoteCatalog({ silent = false } = {}) {
  if (!state.transport?.isRealtimeConnected?.()) return;
  const gen = ++state.catalogGeneration;
  const targetInstanceId = state.activeComputer?.instanceId || '';
  if (!silent) {
    state.catalogLoading = true;
    renderCurrentTab();
  }
  try {
    const [projRes, sessRes] = await Promise.all([
      state.transport.fetch('/api/projects', { method: 'GET', lane: 'bulk' }).catch(() => null),
      state.transport.fetch('/api/sessions?limit=80', { method: 'GET', lane: 'bulk' }).catch(() => null),
    ]);
    if (gen !== state.catalogGeneration || (state.activeComputer?.instanceId || '') !== targetInstanceId) return;
    if (projRes?.ok) {
      const data = await projRes.json().catch(() => ({}));
      const list = Array.isArray(data?.projects) ? data.projects : (Array.isArray(data) ? data : []);
      state.projects = list.map(normalizeProject).filter((p) => p && !p.archived);
    }
    if (sessRes?.ok) {
      const data = await sessRes.json().catch(() => ({}));
      const list = Array.isArray(data?.sessions) ? data.sessions : (Array.isArray(data) ? data : []);
      state.sessions = list.map(normalizeSession).filter(Boolean);
    }
  } catch (err) {
    if (gen !== state.catalogGeneration) return;
    if (!silent) showToast(err?.message || t('sessions.sync_failed'));
  } finally {
    if (gen === state.catalogGeneration) {
      state.catalogLoading = false;
      updateHorizonAura();
      renderCurrentTab();
    }
  }
}

function scheduleRemoteCatalogRefresh() {
  if (refreshCatalogTimer) clearTimeout(refreshCatalogTimer);
  refreshCatalogTimer = setTimeout(() => {
    refreshCatalogTimer = null;
    void refreshRemoteCatalog({ silent: true });
  }, 650);
}

async function loadAccountPolicy() {
  if (!state.transport?.isRealtimeConnected?.()) return;
  try {
    const [polRes, rulesRes] = await Promise.all([
      state.transport.fetch('/api/account-policy', { method: 'GET', lane: 'bg' }).catch(() => null),
      state.transport.fetch('/api/account-policy/mcp-rules', { method: 'GET', lane: 'bg' }).catch(() => null),
    ]);
    if (polRes?.ok) {
      const data = await polRes.json().catch(() => ({}));
      state.accountPolicy = data?.policy?.permissionPolicy || 'full-auto';
    }
    if (rulesRes?.ok) {
      const data = await rulesRes.json().catch(() => ({}));
      state.accountPolicyMcpRules = Array.isArray(data?.rules) ? data.rules : [];
    }
    state.accountPolicyLoaded = true;
    chatController?.onAccountPolicyChanged?.();
    if (state.tab === 'settings') renderSettingsOverview();
  } catch {}
}

function renderCurrentTab() {
  if (state.tab === 'home') renderHomeSurface();
  else if (state.tab === 'sessions') renderSessionsSurface();
  else if (state.tab === 'settings') renderSettingsSurface();
}

// ---- Connection Lifecycle ----
function updateConnectStage(stage) {
  const activeIdx = STAGES.indexOf(stage);
  for (const li of els.connectSteps.querySelectorAll('li')) {
    const idx = STAGES.indexOf(li.dataset.stage);
    li.classList.toggle('done', idx >= 0 && idx < activeIdx);
    li.classList.toggle('active', idx === activeIdx);
  }
}

async function ensureTransport() {
  if (!state.deviceIdentity && !isLocalHostMode) {
    state.deviceIdentity = await loadOrCreateBrowserDeviceIdentity();
  }
  if (!state.transport) {
    const onAuthRequired = () => {
      state.transport?.disconnect?.({ releaseTurn: true, silent: true });
      chatController?.destroy?.();
      chatController = null;
      els.nativeChatMount.replaceChildren();
      void showLoginView(t('login.auth_invalid'));
    };
    const onConnectionStateChange = (event) => {
      const nextStatus = event.status === 'failed' ? 'error' : (event.status || 'disconnected');
      state.connStatus = nextStatus;
      if (event.pathInfo) state.connPathInfo = event.pathInfo;
      state.connDetail = event.detail || '';
      state.connOffline = Boolean(event.offline);
      state.connReconnectAttempt = Number(event.attempt || 0);
      if (nextStatus === 'ready' && state.activeComputer?.instanceId) {
        state.hasConnectedChatInstanceId = state.activeComputer.instanceId;
        state.connOffline = false;
        state.connReconnectAttempt = 0;
        if (event.recovered) {
          void chatController?.refresh?.();
          scheduleRemoteCatalogRefresh();
        }
      }
      updateConnectionIndicators();
      updateHorizonAura();
      if (state.islandExpanded) renderRunIslandBody();
      if (state.tab === 'home' || state.tab === 'sessions' || state.tab === 'settings') renderCurrentTab();
    };
    state.transport = isLocalHostMode
      ? new LocalWebTransportController({ onAuthRequired, onConnectionStateChange })
      : new RemoteWebTransportController({
          cloudAuth,
          deviceIdentity: state.deviceIdentity,
          onAuthRequired,
          onConnectionStateChange,
        });
    state.transport.installGlobal(window);
    state.realtimeUnsub?.();
    state.realtimeUnsub = state.transport.subscribeRealtime((payload) => {
      chatController?.handleRealtimeEvent?.(payload);
      const type = String(payload?.type || '').toLowerCase();
      const evSessionId = String(payload?.sessionId || payload?.session?.id || '').trim();
      const isCurrentSession = !evSessionId || !state.activeSessionId || evSessionId === state.activeSessionId;
      if ((type === 'approval_request' || type === 'async_question' || type === 'request_user_input_async' || ((type.includes('approval') || type.includes('question')) && !type.includes('response') && !type.includes('resolved'))) && isCurrentSession) {
        state.activeRunStatus = 'waiting';
        updateHorizonAura();
        scheduleRemoteCatalogRefresh();
      } else if (type.includes('run') || type.includes('session') || type.includes('status') || type.includes('project')) {
        scheduleRemoteCatalogRefresh();
      }
    });
  }
  return state.transport;
}

async function connectToComputer(computer, { silent = false, openChatAfter = false, startNew = false, initialSessionId = '' } = {}) {
  if (!computer?.instanceId) return;
  state.connectAbort?.abort();
  const connGen = ++state.connectGeneration;
  state.connectAbort = new AbortController();
  const connectSignal = state.connectAbort.signal;
  await ensureTransport();
  if (connGen !== state.connectGeneration || connectSignal.aborted) return;

  const prevInstanceId = state.activeComputer?.instanceId || '';
  const switchingInstance = Boolean(prevInstanceId && prevInstanceId !== computer.instanceId);
  if (switchingInstance) {
    state.hasConnectedChatInstanceId = '';
    state.projects = [];
    state.sessions = [];
    state.selectedProjectId = null;
    state.activeProjectName = '';
    state.activeSessionId = '';
    state.activeSessionTitle = '';
    state.explicitNewChat = Boolean(startNew);
    chatController?.startNewSession?.();
  } else if (startNew) {
    state.explicitNewChat = true;
  }

  state.activeComputer = computer;
  state.connStatus = 'connecting';
  state.connDetail = '';
  updateConnectionIndicators();
  updateHorizonAura();

  if (!silent) {
    els.connectingTitle.textContent = t('connect.title', { name: computer.alias || computer.instanceId });
    els.connectError.textContent = '';
    updateConnectStage('creating_rendezvous');
    els.connectingOverlay.hidden = false;
    syncAppShellAttributes();
  }

  try {
    const { capabilities, pathInfo } = await state.transport.connectInstance(computer, {
      signal: connectSignal,
      onStage: (stage) => {
        if (!silent && connGen === state.connectGeneration) updateConnectStage(stage);
      },
    });
    if (connGen !== state.connectGeneration || connectSignal.aborted) return;
    state.capabilities = capabilities || null;
    state.connPathInfo = pathInfo || null;
    state.connStatus = 'ready';
    state.connOffline = false;
    state.connReconnectAttempt = 0;
    state.hasConnectedChatInstanceId = computer.instanceId;
    try { sessionStorage.setItem(LAST_INSTANCE_KEY, computer.instanceId); } catch {}
    els.connectingOverlay.hidden = true;

    // Mount native Android-parity ChatSurface (zero iframe!)
    const ctrl = ensureChatController();
    if (switchingInstance) {
      state.activeSessionId = '';
      state.activeSessionTitle = '';
    }

    updateConnectionIndicators();
    updateHorizonAura();
    syncAppShellAttributes();

    const explicitInitialSessionId = !startNew ? String(initialSessionId || '').trim() : '';

    void refreshRemoteCatalog({ silent: false }).then(() => {
      if (connGen !== state.connectGeneration) return;
      if (explicitInitialSessionId) return;
      if (!state.activeSessionId && !state.explicitNewChat && state.sessions.length > 0) {
        const latest = [...state.sessions].sort((a, b) => b.updatedMs - a.updatedMs)[0];
        if (latest) {
          state.activeSessionId = latest.id;
          state.activeSessionTitle = latest.title;
          void ctrl.openSession(latest.id);
          updateConnectionIndicators();
        }
      } else if ((!state.activeSessionId && !state.sessions.length) || state.explicitNewChat) {
        ctrl.startNewSession();
      }
    });
    void loadAccountPolicy();

    if (!silent) showToast(t('connect.connected_toast', { name: computer.alias || computer.instanceId }));
    if (openChatAfter) {
      openChatOverlay({
        sessionId: explicitInitialSessionId || state.activeSessionId,
        sessionTitle: explicitInitialSessionId ? '' : state.activeSessionTitle,
        startNew: Boolean(startNew),
      });
    }
  } catch (error) {
    if (connGen !== state.connectGeneration) return;
    els.connectingOverlay.hidden = true;
    syncAppShellAttributes();
    if (error?.name === 'AbortError') {
      state.connStatus = 'disconnected';
      updateConnectionIndicators();
      updateHorizonAura();
      return;
    }
    state.connStatus = 'error';
    state.connDetail = error?.message || t('connect.failed_toast');
    updateConnectionIndicators();
    updateHorizonAura();
    if (!silent) {
      showToast(error?.message || t('connect.failed_toast'));
    }
  }
}

// ---- HomeSurface Renderer (HomeSurface.kt Parity + 2-Col Desktop) ----
function renderHomeSurface() {
  const { name } = getAccountDisplay();
  els.homeGreetingSub.textContent = t('greet.line', { greeting: getTimeGreeting(), name });
  els.homeBodyMount.replaceChildren();

  // Loading Skeleton
  if (!state.directoryLoaded || (state.catalogLoading && !state.sessions.length && !state.projects.length)) {
    const skelCard = document.createElement('div');
    skelCard.className = 'grouped-card quiet-card-body';
    for (let i = 0; i < 4; i += 1) {
      const line = document.createElement('div');
      line.className = 'skeleton-line';
      line.style.width = `${82 - i * 11}%`;
      skelCard.appendChild(line);
    }
    els.homeBodyMount.appendChild(skelCard);
    return;
  }

  const leftCol = document.createElement('div');
  leftCol.className = 'home-col';
  const rightCol = document.createElement('div');
  rightCol.className = 'home-col';

  const { focus, running, continueItem } = summarizeHomeSessions();

  // 1. Recoverable Connection Notice Banner
  if (state.connStatus === 'error' && state.activeComputer) {
    const banner = document.createElement('div');
    banner.className = 'grouped-card attention-ring quiet-card-body';
    const msg = document.createElement('p');
    msg.className = 'muted-copy';
    msg.textContent = t('home.reconnect_banner', {
      name: state.activeComputer.alias || state.activeComputer.instanceId,
      detail: state.connDetail || t('connect.path.retry'),
    });
    const act = document.createElement('div');
    act.className = 'quiet-card-actions';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    btn.textContent = t('home.reconnect');
    btn.addEventListener('click', () => {
      if (state.hasConnectedChatInstanceId === state.activeComputer?.instanceId && state.transport?.reconnectNow) {
        void state.transport.reconnectNow();
      } else {
        void connectToComputer(state.activeComputer);
      }
    });
    act.appendChild(btn);
    banner.append(msg, act);
    leftCol.appendChild(banner);
  }

  // 2. Needs Attention OR Quiet Hero Card
  if (focus.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-header-row';
    const h = document.createElement('h2');
    h.className = 'section-heading';
    h.textContent = t('home.needs_attention', { n: focus.length });
    head.appendChild(h);
    if (focus.length > 2) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'text-action-btn';
      toggle.textContent = state.attentionExpanded ? t('home.collapse') : t('home.show_all');
      toggle.addEventListener('click', () => {
        state.attentionExpanded = !state.attentionExpanded;
        renderHomeSurface();
      });
      head.appendChild(toggle);
    }
    const card = document.createElement('div');
    card.className = 'grouped-card attention-ring';
    const visible = state.attentionExpanded ? focus : focus.slice(0, 2);
    visible.forEach((sess, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'session-row-wrap';
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'list-row-btn';
      const badge = document.createElement('span');
      badge.className = 'row-icon-badge attention';
      badge.appendChild(createIconSvg('bell', 18));
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const tEl = document.createElement('span');
      tEl.className = 'row-title';
      tEl.textContent = sess.title;
      const sub = document.createElement('span');
      sub.className = 'row-subtitle';
      sub.textContent = `${sess.status === 'waiting' ? t('home.waiting_approval') : t('home.failed_task')} · ${formatRelativeTime(sess.updatedMs)}`;
      copy.append(tEl, sub);
      row.append(badge, copy);
      row.addEventListener('click', () => openChatOverlay({ sessionId: sess.id, sessionTitle: sess.title }));
      wrap.appendChild(row);

      if (sess.status !== 'waiting') {
        const readBtn = document.createElement('button');
        readBtn.type = 'button';
        readBtn.className = 'session-row-more';
        readBtn.title = t('home.mark_read');
        readBtn.setAttribute('aria-label', t('home.mark_read'));
        readBtn.appendChild(createIconSvg('check', 17));
        readBtn.addEventListener('click', () => { void markSessionReviewed(sess.id); });
        wrap.appendChild(readBtn);
      }
      card.appendChild(wrap);
      if (idx < visible.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider';
        card.appendChild(div);
      }
    });
    sec.append(head, card);
    leftCol.appendChild(sec);
  } else {
    const quietCard = document.createElement('div');
    quietCard.className = 'grouped-card quiet-card-body';
    const p = document.createElement('p');
    p.className = 'muted-copy';
    p.textContent = state.connStatus === 'ready'
      ? t('home.quiet_ready', { name: state.activeComputer?.alias || state.activeComputer?.instanceId || '' })
      : (state.computers.some((c) => c.online) ? t('home.quiet_choose') : t('home.quiet_none'));
    const actions = document.createElement('div');
    actions.className = 'quiet-card-actions';
    if (state.connStatus === 'ready') {
      const newBtn = document.createElement('button');
      newBtn.type = 'button';
      newBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      newBtn.append(createIconSvg('chat', 15), document.createTextNode(t('home.start_chat')));
      newBtn.addEventListener('click', () => openChatOverlay({ startNew: true }));
      const enterBtn = document.createElement('button');
      enterBtn.type = 'button';
      enterBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      enterBtn.textContent = t('home.open_workspace');
      enterBtn.addEventListener('click', () => openChatOverlay());
      actions.append(enterBtn, newBtn);
    } else if (state.computers.some((c) => c.online)) {
      const firstOnline = state.computers.find((c) => c.online);
      const connBtn = document.createElement('button');
      connBtn.type = 'button';
      connBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      connBtn.textContent = t('home.connect_name', { name: firstOnline.alias || firstOnline.instanceId });
      connBtn.addEventListener('click', () => { void connectToComputer(firstOnline, { openChatAfter: false }); });
      actions.appendChild(connBtn);
    }
    quietCard.append(p, actions);
    leftCol.appendChild(quietCard);
  }

  // 3. Active Tasks (Running)
  if (running.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-header-row';
    const h = document.createElement('h2');
    h.className = 'section-heading';
    h.textContent = t('home.running', { n: running.length });
    head.appendChild(h);
    const card = document.createElement('div');
    card.className = 'grouped-card';
    running.slice(0, 4).forEach((sess, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'list-row-btn';
      const badge = document.createElement('span');
      badge.className = 'row-icon-badge active';
      const dot = document.createElement('span');
      dot.className = 'status-dot running';
      badge.appendChild(dot);
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const tEl = document.createElement('span');
      tEl.className = 'row-title';
      tEl.textContent = sess.title;
      const sub = document.createElement('span');
      sub.className = 'row-subtitle';
      sub.textContent = t('home.running_sub', { time: formatRelativeTime(sess.updatedMs) });
      copy.append(tEl, sub);
      const chev = document.createElement('span');
      chev.className = 'row-trailing';
      chev.appendChild(createIconSvg('chevron-right', 18));
      row.append(badge, copy, chev);
      row.addEventListener('click', () => openChatOverlay({ sessionId: sess.id, sessionTitle: sess.title }));
      card.appendChild(row);
      if (idx < Math.min(4, running.length) - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider';
        card.appendChild(div);
      }
    });
    sec.append(head, card);
    leftCol.appendChild(sec);
  }

  // 4. Continue Work
  if (continueItem) {
    const sec = document.createElement('div');
    sec.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-header-row';
    const h = document.createElement('h2');
    h.className = 'section-heading';
    h.textContent = t('home.continue');
    head.appendChild(h);
    const card = document.createElement('div');
    card.className = 'grouped-card';
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'list-row-btn';
    const badge = document.createElement('span');
    badge.className = 'row-icon-badge brand';
    badge.appendChild(createIconSvg('chat', 18));
    const copy = document.createElement('span');
    copy.className = 'row-copy';
    const tEl = document.createElement('span');
    tEl.className = 'row-title';
    tEl.textContent = continueItem.title;
    const sub = document.createElement('span');
    sub.className = 'row-subtitle';
    sub.textContent = t('home.last_active', { time: formatRelativeTime(continueItem.updatedMs) });
    copy.append(tEl, sub);
    const chev = document.createElement('span');
    chev.className = 'row-trailing';
    chev.appendChild(createIconSvg('chevron-right', 18));
    row.append(badge, copy, chev);
    row.addEventListener('click', () => openChatOverlay({ sessionId: continueItem.id, sessionTitle: continueItem.title }));
    card.appendChild(row);
    sec.append(head, card);
    leftCol.appendChild(sec);
  }

  // 5. Recent Projects (2-Col Tiles, up to 4)
  if (state.connStatus === 'ready') {
    const sec = document.createElement('div');
    sec.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-header-row';
    const h = document.createElement('h2');
    h.className = 'section-heading';
    h.textContent = t('home.recent_projects');
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'text-action-btn';
    allBtn.textContent = t('home.all_projects');
    allBtn.addEventListener('click', () => {
      state.selectedProjectId = null;
      selectTab('sessions');
    });
    head.append(h, allBtn);

    const rankedProjects = [...state.projects].sort((a, b) => {
      const aMax = state.sessions.filter((s) => s.projectId === a.id).reduce((m, s) => Math.max(m, s.updatedMs), 0);
      const bMax = state.sessions.filter((s) => s.projectId === b.id).reduce((m, s) => Math.max(m, s.updatedMs), 0);
      return bMax - aMax || a.name.localeCompare(b.name);
    }).slice(0, 4);

    if (rankedProjects.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'tile-grid-2';
      for (const proj of rankedProjects) {
        const projSessions = state.sessions.filter((s) => s.projectId === proj.id);
        const attnCount = projSessions.filter((s) => s.unreadAttention).length;
        const tile = document.createElement('button');
        tile.type = 'button';
        tile.className = 'tile-card';
        const top = document.createElement('div');
        top.className = 'tile-top-row';
        const icon = document.createElement('span');
        icon.className = 'row-icon-badge brand';
        icon.appendChild(createIconSvg('folder', 17));
        top.appendChild(icon);
        if (attnCount > 0) {
          const b = document.createElement('span');
          b.className = 'mini-badge attention';
          b.textContent = t('home.pending_count', { n: attnCount });
          top.appendChild(b);
        }
        const title = document.createElement('span');
        title.className = 'tile-title';
        title.textContent = proj.name;
        const meta = document.createElement('span');
        meta.className = 'tile-meta';
        meta.textContent = t('home.chat_count', { n: projSessions.length });
        tile.append(top, title, meta);
        tile.addEventListener('click', () => {
          state.selectedProjectId = proj.id;
          selectTab('sessions');
        });
        grid.appendChild(tile);
      }
      sec.append(head, grid);
    } else if (!state.catalogLoading) {
      const emptyCard = document.createElement('div');
      emptyCard.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('home.no_projects');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      btn.textContent = t('home.new_project');
      btn.addEventListener('click', () => openCreateProjectSheet());
      emptyCard.append(p, btn);
      sec.append(head, emptyCard);
    }
    rightCol.appendChild(sec);
  }

  // 6. My Computers (2-Col Tile Matrix)
  const compSec = document.createElement('div');
  compSec.className = 'section-block';
  const compHead = document.createElement('div');
  compHead.className = 'section-header-row';
  const compTitle = document.createElement('h2');
  compTitle.className = 'section-heading';
  compTitle.textContent = t('home.my_computers', { n: state.computers.length });
  const compActions = document.createElement('div');
  compActions.style.display = 'flex';
  compActions.style.gap = '4px';
  const bindBtn = document.createElement('button');
  bindBtn.type = 'button';
  bindBtn.className = 'text-action-btn';
  bindBtn.textContent = t('home.bind_computer');
  bindBtn.addEventListener('click', () => openBindNewComputerSheet());
  const manageBtn = document.createElement('button');
  manageBtn.type = 'button';
  manageBtn.className = 'text-action-btn';
  manageBtn.textContent = t('nav.manage');
  manageBtn.addEventListener('click', () => openSettingsSubpage('computers'));
  compActions.append(bindBtn, manageBtn);
  compHead.append(compTitle, compActions);

  if (!state.computers.length) {
    const empty = document.createElement('div');
    empty.className = 'grouped-card quiet-card-body';
    const p = document.createElement('p');
    p.className = 'muted-copy';
    p.textContent = t('home.no_computers');
    empty.appendChild(p);
    compSec.append(compHead, empty);
  } else {
    const grid = document.createElement('div');
    grid.className = 'tile-grid-2';
    for (const comp of state.computers) {
      const isActive = state.activeComputer?.instanceId === comp.instanceId && state.connStatus === 'ready';
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `tile-card${isActive ? ' active-target' : ''}`;
      const top = document.createElement('div');
      top.className = 'tile-top-row';
      const dot = document.createElement('span');
      dot.className = `status-dot ${isActive ? 'ready' : comp.online ? 'online' : 'idle'}`;
      const badge = document.createElement('span');
      badge.className = `mini-badge ${isActive ? 'brand' : comp.online ? 'online' : ''}`;
      badge.textContent = isActive ? t('home.badge.active') : comp.online ? t('home.badge.online') : t('home.badge.offline');
      top.append(dot, badge);

      const title = document.createElement('span');
      title.className = 'tile-title';
      title.textContent = comp.alias || comp.instanceId;
      const meta = document.createElement('span');
      meta.className = 'tile-meta';
      meta.textContent = `${comp.accessKind === 'workspace' ? 'Shared · ' : ''}${formatRelativeTime(comp.lastSeenAt)}`;
      tile.append(top, title, meta);
      tile.addEventListener('click', () => {
        if (isActive) {
          selectTab('sessions');
        } else {
          void connectToComputer(comp, { openChatAfter: false });
        }
      });
      grid.appendChild(tile);
    }
    compSec.append(compHead, grid);
  }
  rightCol.appendChild(compSec);

  els.homeBodyMount.append(leftCol, rightCol);
}

// ---- SessionsSurface Renderer (Two-Level Projects -> Project Sessions + Search) ----
function renderSessionsSurface() {
  const query = state.searchQuery.trim().toLowerCase();
  els.sessionsSearchClearBtn.hidden = !query;
  els.sessionsContentMount.replaceChildren();

  const selectedProject = state.selectedProjectId
    ? state.projects.find((p) => p.id === state.selectedProjectId) || null
    : null;
  if (state.selectedProjectId && !selectedProject) {
    state.selectedProjectId = null;
  }

  // Header mode: Level 1 Projects vs Level 2 Project Sessions
  els.projectsHeaderRow.hidden = Boolean(selectedProject);
  els.projectDrillHeaderRow.hidden = !selectedProject;
  if (selectedProject) {
    els.projectDrillTitle.textContent = selectedProject.name;
    els.projectDrillSubtitle.textContent = selectedProject.folder || `${state.activeComputer?.alias || ''}`;
  }
  updateDockContextAction();

  // Disconnected state
  if (state.connStatus !== 'ready') {
    const card = document.createElement('div');
    card.className = 'grouped-card quiet-card-body';
    const p = document.createElement('p');
    p.className = 'muted-copy';
    p.textContent = state.connStatus === 'connecting'
      ? t('connect.path.negotiating')
      : t('sessions.connect_prompt');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    btn.textContent = t('sessions.select_computer');
    btn.addEventListener('click', () => openComputerSwitcherSheet());
    card.append(p, btn);
    els.sessionsContentMount.appendChild(card);
    return;
  }

  // Unified Search Mode
  if (query) {
    const matchedProjects = state.projects.filter((p) =>
      p.name.toLowerCase().includes(query) || p.folder.toLowerCase().includes(query),
    );
    const matchedSessions = state.sessions.filter((s) =>
      s.title.toLowerCase().includes(query),
    );
    if (!matchedProjects.length && !matchedSessions.length) {
      const empty = document.createElement('p');
      empty.className = 'muted-copy';
      empty.style.textAlign = 'center';
      empty.style.padding = '28px 0';
      empty.textContent = t('sessions.no_match', { q: state.searchQuery });
      els.sessionsContentMount.appendChild(empty);
      return;
    }
    if (matchedProjects.length) {
      els.sessionsContentMount.appendChild(buildProjectsGroup(t('sessions.matched_projects'), matchedProjects));
    }
    if (matchedSessions.length) {
      els.sessionsContentMount.appendChild(buildSessionsGroup(t('sessions.matched_chats'), matchedSessions));
    }
    return;
  }

  // Level 2: Inside a specific Project -> Sessions List
  if (selectedProject) {
    const projectSessions = state.sessions
      .filter((s) => s.projectId === selectedProject.id)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedMs - a.updatedMs);

    if (!projectSessions.length) {
      const empty = document.createElement('div');
      empty.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('sessions.empty_project', { name: selectedProject.name });
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      btn.textContent = t('sessions.start_in_project');
      btn.addEventListener('click', () => openChatOverlay({ startNew: true, projectId: selectedProject.id }));
      empty.append(p, btn);
      els.sessionsContentMount.appendChild(empty);
      return;
    }

    const pinned = projectSessions.filter((s) => s.pinned);
    const regular = projectSessions.filter((s) => !s.pinned);
    if (pinned.length) els.sessionsContentMount.appendChild(buildSessionsGroup(t('sessions.pinned'), pinned));
    if (regular.length) els.sessionsContentMount.appendChild(buildSessionsGroup(t('sessions.all_chats'), regular));
    return;
  }

  // Level 1: Projects Overview + Unassigned / Recent Sessions
  if (state.projects.length > 0) {
    els.sessionsContentMount.appendChild(buildProjectsGroup(t('sessions.projects_count', { n: state.projects.length }), state.projects));
  }
  const recentSessions = [...state.sessions]
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedMs - a.updatedMs)
    .slice(0, 15);
  if (recentSessions.length > 0) {
    els.sessionsContentMount.appendChild(buildSessionsGroup(t('sessions.recent_chats'), recentSessions));
  } else if (!state.projects.length) {
    const empty = document.createElement('div');
    empty.className = 'grouped-card quiet-card-body';
    const p = document.createElement('p');
    p.className = 'muted-copy';
    p.textContent = t('sessions.empty_all');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
    btn.textContent = t('home.start_chat');
    btn.addEventListener('click', () => openChatOverlay({ startNew: true }));
    empty.append(p, btn);
    els.sessionsContentMount.appendChild(empty);
  }
}

function buildProjectsGroup(titleText, projects) {
  const sec = document.createElement('div');
  sec.className = 'section-block';
  const head = document.createElement('div');
  head.className = 'section-header-row';
  const h = document.createElement('h3');
  h.className = 'section-overline';
  h.textContent = titleText;
  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.className = 'text-action-btn';
  createBtn.textContent = t('sessions.new_project_inline');
  createBtn.addEventListener('click', () => openCreateProjectSheet());
  head.append(h, createBtn);

  const card = document.createElement('div');
  card.className = 'grouped-card';
  projects.forEach((proj, idx) => {
    const count = state.sessions.filter((s) => s.projectId === proj.id).length;
    const attn = state.sessions.filter((s) => s.projectId === proj.id && s.unreadAttention).length;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'list-row-btn';
    const badge = document.createElement('span');
    badge.className = 'row-icon-badge brand';
    badge.appendChild(createIconSvg('folder', 18));
    const copy = document.createElement('span');
    copy.className = 'row-copy';
    const tEl = document.createElement('span');
    tEl.className = 'row-title';
    tEl.textContent = proj.name;
    const sub = document.createElement('span');
    sub.className = 'row-subtitle';
    sub.textContent = `${t('home.chat_count', { n: count })}${proj.folder ? ` · ${proj.folder}` : ''}`;
    copy.append(tEl, sub);
    const trail = document.createElement('span');
    trail.className = 'row-trailing';
    if (attn > 0) {
      const b = document.createElement('span');
      b.className = 'mini-badge attention';
      b.textContent = String(attn);
      trail.appendChild(b);
    }
    trail.appendChild(createIconSvg('chevron-right', 17));
    row.append(badge, copy, trail);
    row.addEventListener('click', () => {
      state.selectedProjectId = proj.id;
      pushHistoryLayer(`project:${proj.id}`);
      renderSessionsSurface();
    });
    card.appendChild(row);
    if (idx < projects.length - 1) {
      const div = document.createElement('div');
      div.className = 'row-divider';
      card.appendChild(div);
    }
  });
  sec.append(head, card);
  return sec;
}

function buildSessionsGroup(titleText, sessions) {
  const sec = document.createElement('div');
  sec.className = 'section-block';
  const h = document.createElement('h3');
  h.className = 'section-overline';
  h.textContent = titleText;
  const card = document.createElement('div');
  card.className = 'grouped-card';

  sessions.forEach((sess, idx) => {
    const wrap = document.createElement('div');
    wrap.className = `session-row-wrap${sess.id === state.activeSessionId ? ' active-session' : ''}`;

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'list-row-btn';
    const badge = document.createElement('span');
    badge.className = `row-icon-badge${sess.status === 'waiting' ? ' attention' : sess.status === 'running' ? ' active' : ''}`;
    if (sess.status === 'running') {
      const dot = document.createElement('span');
      dot.className = 'status-dot running';
      badge.appendChild(dot);
    } else if (sess.status === 'waiting') {
      badge.appendChild(createIconSvg('bell', 17));
    } else if (sess.pinned) {
      badge.appendChild(createIconSvg('pin', 16));
    } else {
      badge.appendChild(createIconSvg('chat', 17));
    }
    const copy = document.createElement('span');
    copy.className = 'row-copy';
    const titleEl = document.createElement('span');
    titleEl.className = 'row-title';
    titleEl.textContent = sess.title;
    const sub = document.createElement('span');
    sub.className = 'row-subtitle';
    const statusText = sess.status === 'waiting'
      ? t('sessions.status.waiting')
      : sess.status === 'running'
        ? t('sessions.status.running')
        : sess.status === 'failed'
          ? t('sessions.status.failed')
          : '';
    sub.textContent = `${statusText}${formatRelativeTime(sess.updatedMs)}`;
    copy.append(titleEl, sub);
    row.append(badge, copy);
    row.addEventListener('click', () => openChatOverlay({ sessionId: sess.id, sessionTitle: sess.title }));

    // Long-press on mobile triggers Session Action Sheet
    let holdTimer = null;
    row.addEventListener('touchstart', () => {
      holdTimer = setTimeout(() => {
        holdTimer = null;
        openSessionActionsSheet(sess);
      }, 520);
    }, { passive: true });
    row.addEventListener('touchend', () => { if (holdTimer) clearTimeout(holdTimer); }, { passive: true });
    row.addEventListener('touchcancel', () => { if (holdTimer) clearTimeout(holdTimer); }, { passive: true });
    row.addEventListener('touchmove', () => { if (holdTimer) clearTimeout(holdTimer); }, { passive: true });

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'session-row-more';
    moreBtn.title = t('quick.more_actions');
    moreBtn.setAttribute('aria-label', t('quick.title'));
    moreBtn.appendChild(createIconSvg('more', 18));
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSessionActionsSheet(sess);
    });

    wrap.append(row, moreBtn);
    card.appendChild(wrap);
    if (idx < sessions.length - 1) {
      const div = document.createElement('div');
      div.className = 'row-divider';
      card.appendChild(div);
    }
  });
  sec.append(h, card);
  return sec;
}

// ---- Session Mutations ----
async function markSessionReviewed(sessionId) {
  try {
    const res = await state.transport.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastReviewedAt: new Date().toISOString() }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    showToast(t('home.marked_read'));
    await refreshRemoteCatalog({ silent: true });
  } catch (err) {
    showToast(err?.message || 'Error');
  }
}

async function deleteSessionById(sessionId) {
  if (!sessionId || !state.transport?.isRealtimeConnected?.()) return;
  const res = await state.transport.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  if (res.ok) {
    showToast(t('sessions.deleted'));
    if (state.activeSessionId === sessionId) {
      state.activeSessionId = '';
      state.activeSessionTitle = '';
      chatController?.startNewSession?.();
    }
    void refreshRemoteCatalog({ silent: true });
  } else {
    showToast(`HTTP ${res.status}`);
  }
}

function openSessionActionsSheet(sess) {
  openSheet({
    title: sess.title,
    subtitle: t('home.last_active', { time: formatRelativeTime(sess.updatedMs) }),
    renderBody(container) {
      const card = document.createElement('div');
      card.className = 'grouped-card';
      const items = [
        {
          icon: 'pin',
          label: sess.pinned ? t('sessions.action.unpin') : t('sessions.action.pin'),
          action: async () => {
            closeSheet();
            const res = await state.transport.fetch(`/api/sessions/${encodeURIComponent(sess.id)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ pinned: !sess.pinned }),
            });
            if (res.ok) {
              showToast(sess.pinned ? t('sessions.action.unpin') : t('sessions.action.pin'));
              void refreshRemoteCatalog({ silent: true });
            }
          },
        },
        {
          icon: 'edit',
          label: t('sessions.action.rename'),
          action: () => {
            closeSheet();
            openRenameSessionSheet(sess);
          },
        },
        {
          icon: 'copy',
          label: t('sessions.action.copy_id'),
          action: async () => {
            closeSheet();
            try { await navigator.clipboard.writeText(sess.id); showToast(t('sessions.copied_id')); } catch {}
          },
        },
        {
          icon: 'trash',
          label: t('sessions.action.delete'),
          danger: true,
          action: async () => {
            closeSheet();
            await deleteSessionById(sess.id);
          },
        },
      ];
      items.forEach((item, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'list-row-btn';
        const badge = document.createElement('span');
        badge.className = 'row-icon-badge';
        if (item.danger) badge.style.color = 'var(--destructive)';
        badge.appendChild(createIconSvg(item.icon, 18));
        const copy = document.createElement('span');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        if (item.danger) titleEl.style.color = 'var(--destructive)';
        titleEl.textContent = item.label;
        copy.appendChild(titleEl);
        row.append(badge, copy);
        row.addEventListener('click', () => { void item.action(); });
        card.appendChild(row);
        if (idx < items.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider';
          card.appendChild(div);
        }
      });
      container.appendChild(card);
    },
  });
}

function openRenameSessionSheet(sess) {
  openSheet({
    title: t('sessions.rename_title'),
    renderBody(container) {
      const form = document.createElement('form');
      form.className = 'login-form';
      const input = document.createElement('input');
      input.className = 'text-input';
      input.value = sess.title;
      input.maxLength = 120;
      input.required = true;
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'pill-btn pill-btn-primary full-width';
      btn.textContent = t('sessions.save_name');
      form.append(input, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        btn.disabled = true;
        try {
          const res = await state.transport.fetch(`/api/sessions/${encodeURIComponent(sess.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
          });
          if (!res.ok) {
            const errBody = await res.json().catch(() => ({}));
            throw new Error(errBody?.error || `HTTP ${res.status}`);
          }
          if (state.activeSessionId === sess.id) {
            state.activeSessionTitle = name;
            updateConnectionIndicators();
          }
          closeSheet();
          showToast(t('sessions.renamed'));
          void refreshRemoteCatalog({ silent: true });
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          btn.disabled = false;
        }
      });
      container.appendChild(form);
      requestAnimationFrame(() => input.focus());
    },
  });
}

function openProjectSettingsSheet(proj) {
  if (!proj?.id) return;
  openSheet({
    title: proj.name,
    subtitle: proj.folder || '',
    renderBody(container) {
      const card = document.createElement('div');
      card.className = 'grouped-card';
      const items = [
        {
          icon: 'new-chat',
          label: t('sessions.start_in_project'),
          action: () => {
            closeSheet();
            openChatOverlay({ startNew: true, projectId: proj.id });
          },
        },
        {
          icon: 'sliders',
          label: t('chat.runtime_settings'),
          action: () => {
            closeSheet();
            openNativeTaskSettingsFromMenu();
          },
        },
        ...(proj.folder ? [{
          icon: 'file',
          label: t('ws.files.title'),
          action: () => {
            closeSheet();
            state.filesInitialWorkspace = proj.folder;
            openSettingsSubpage('files');
          },
        }] : []),
        {
          icon: 'edit',
          label: t('projects.action.rename'),
          action: () => {
            closeSheet();
            openRenameProjectSheet(proj);
          },
        },
        {
          icon: 'folder',
          label: t('projects.action.archive'),
          action: async () => {
            closeSheet();
            try {
              const res = await state.transport.fetch(`/api/projects/${encodeURIComponent(proj.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ archived: true }),
              });
              if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err?.error || `HTTP ${res.status}`);
              }
              if (state.selectedProjectId === proj.id) state.selectedProjectId = null;
              showToast(t('projects.archived'));
              await refreshRemoteCatalog({ silent: true });
            } catch (err) {
              showToast(err?.message || t('providers.action_failed'));
            }
          },
        },
        {
          icon: 'trash',
          label: t('projects.action.delete'),
          danger: true,
          action: () => {
            closeSheet();
            confirmDeleteProjectSheet(proj);
          },
        },
      ];
      items.forEach((item, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'list-row-btn';
        const badge = document.createElement('span');
        badge.className = 'row-icon-badge';
        if (item.danger) badge.style.color = 'var(--destructive)';
        badge.appendChild(createIconSvg(item.icon, 18));
        const copy = document.createElement('span');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        if (item.danger) titleEl.style.color = 'var(--destructive)';
        titleEl.textContent = item.label;
        copy.appendChild(titleEl);
        row.append(badge, copy);
        row.addEventListener('click', () => { void item.action(); });
        card.appendChild(row);
        if (idx < items.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider';
          card.appendChild(div);
        }
      });
      container.appendChild(card);
    },
  });
}

function openRenameProjectSheet(proj) {
  openSheet({
    title: t('projects.action.rename'),
    subtitle: proj.folder || '',
    renderBody(container) {
      const form = document.createElement('form');
      form.className = 'login-form';
      const input = document.createElement('input');
      input.className = 'text-input';
      input.value = proj.name || '';
      input.maxLength = 80;
      input.required = true;
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'pill-btn pill-btn-primary full-width';
      btn.textContent = t('sessions.save_name');
      form.append(input, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) return;
        btn.disabled = true;
        try {
          const res = await state.transport.fetch(`/api/projects/${encodeURIComponent(proj.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err?.error || `HTTP ${res.status}`);
          }
          closeSheet();
          showToast(t('projects.renamed'));
          await refreshRemoteCatalog({ silent: true });
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          btn.disabled = false;
        }
      });
      container.appendChild(form);
      requestAnimationFrame(() => input.focus());
    },
  });
}

function confirmDeleteProjectSheet(proj) {
  openSheet({
    title: t('projects.delete_title'),
    subtitle: proj.name,
    renderBody(container) {
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('projects.delete_confirm', { name: proj.name });
      const row = document.createElement('div');
      row.className = 'sheet-actions-row';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'pill-btn pill-btn-ghost full-width';
      cancelBtn.textContent = t('chat.cancel');
      cancelBtn.addEventListener('click', closeSheet);
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pill-btn pill-btn-danger full-width';
      delBtn.textContent = t('projects.action.delete');
      delBtn.addEventListener('click', async () => {
        delBtn.disabled = true;
        try {
          const res = await state.transport.fetch(`/api/projects/${encodeURIComponent(proj.id)}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deleteSessions: false }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err?.error || `HTTP ${res.status}`);
          }
          if (state.selectedProjectId === proj.id) state.selectedProjectId = null;
          closeSheet();
          showToast(t('projects.deleted'));
          await refreshRemoteCatalog({ silent: true });
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          delBtn.disabled = false;
        }
      });
      row.append(cancelBtn, delBtn);
      container.append(p, row);
    },
  });
}

function openCreateProjectSheet() {
  if (state.connStatus !== 'ready') {
    showToast(t('chat.connect_first'));
    return;
  }
  let currentPath = '';
  openSheet({
    title: t('home.new_project'),
    subtitle: state.activeComputer?.alias || '',
    renderBody(container) {
      const form = document.createElement('form');
      form.className = 'login-form';

      const nameField = document.createElement('label');
      nameField.className = 'field-group';
      const nameLbl = document.createElement('span');
      nameLbl.textContent = t('projects.create.name');
      const nameInput = document.createElement('input');
      nameInput.className = 'text-input';
      nameInput.placeholder = 'My App';
      nameInput.maxLength = 80;
      nameField.append(nameLbl, nameInput);

      const pathField = document.createElement('label');
      pathField.className = 'field-group';
      const pathLbl = document.createElement('span');
      pathLbl.textContent = t('projects.create.path');
      const pathInput = document.createElement('input');
      pathInput.className = 'text-input';
      pathInput.placeholder = t('ws.loading');
      pathInput.required = true;
      pathField.append(pathLbl, pathInput);

      const rootsRow = document.createElement('div');
      rootsRow.className = 'folder-roots-row';

      const browserList = document.createElement('div');
      browserList.className = 'folder-browser-list';

      async function loadRoots() {
        try {
          const res = await state.transport.fetch('/api/browse?roots=1', { method: 'GET' });
          if (!res.ok) return;
          const data = await res.json();
          const roots = Array.isArray(data?.roots) ? data.roots : [];
          if (!roots.length) return;
          rootsRow.replaceChildren();
          for (const rt of roots) {
            const p = String(rt?.path || rt?.name || '').trim();
            if (!p) continue;
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'pill-btn pill-btn-ghost pill-btn-sm';
            chip.textContent = rt.name || p;
            chip.addEventListener('click', () => { void loadBrowse(p); });
            rootsRow.appendChild(chip);
          }
        } catch {}
      }

      async function loadBrowse(targetPath = '') {
        browserList.replaceChildren();
        const loading = document.createElement('div');
        loading.className = 'quiet-card-body muted-copy';
        loading.textContent = t('ws.loading');
        browserList.appendChild(loading);
        try {
          const qs = targetPath ? `?path=${encodeURIComponent(targetPath)}` : '';
          const res = await state.transport.fetch(`/api/browse${qs}`, { method: 'GET' });
          if (!res.ok) throw new Error('Browse unavailable');
          const data = await res.json();
          currentPath = data.path || data.currentPath || targetPath;
          pathInput.value = currentPath;
          if (!nameInput.value.trim() && currentPath) {
            const parts = currentPath.split(/[\\/]/).filter(Boolean);
            nameInput.placeholder = parts[parts.length - 1] || 'My Project';
          }
          browserList.replaceChildren();
          if (data.parent && data.parent !== currentPath) {
            const up = document.createElement('button');
            up.type = 'button';
            up.className = 'list-row-btn';
            up.style.minHeight = '44px';
            up.append(createIconSvg('chevron-left', 16), document.createTextNode(t('ws.files.parent')));
            up.addEventListener('click', () => { void loadBrowse(data.parent); });
            browserList.appendChild(up);
          }
          const rawList = Array.isArray(data.children)
            ? data.children
            : (Array.isArray(data.entries) ? data.entries : (Array.isArray(data.dirs) ? data.dirs : []));
          const dirs = rawList.filter((e) => e && e.isDirectory !== false && e.type !== 'file');
          for (const d of dirs.slice(0, 80)) {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'list-row-btn';
            row.style.minHeight = '44px';
            row.append(createIconSvg('folder', 16), document.createTextNode(d.name || d.path));
            row.addEventListener('click', () => {
              const next = d.path || `${currentPath.replace(/[\\/]$/, '')}/${d.name}`;
              void loadBrowse(next);
            });
            browserList.appendChild(row);
          }
        } catch {
          browserList.replaceChildren();
          const note = document.createElement('div');
          note.className = 'quiet-card-body muted-copy';
          note.textContent = t('projects.create.manual_hint');
          browserList.appendChild(note);
        }
      }

      const submitBtn = document.createElement('button');
      submitBtn.type = 'submit';
      submitBtn.className = 'pill-btn pill-btn-primary full-width';
      submitBtn.textContent = t('projects.create.submit');

      form.append(nameField, pathField, rootsRow, browserList, submitBtn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const rootPath = pathInput.value.trim();
        const name = nameInput.value.trim() || rootPath.split(/[\\/]/).filter(Boolean).pop() || 'New Project';
        if (!rootPath) return;
        submitBtn.disabled = true;
        try {
          const res = await state.transport.fetch('/api/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, rootPath }),
          });
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || `HTTP ${res.status}`);
          }
          const created = await res.json().catch(() => ({}));
          closeSheet();
          showToast(t('projects.created', { name }));
          await refreshRemoteCatalog({ silent: true });
          const newId = created?.project?.id || created?.id;
          if (newId) {
            state.selectedProjectId = newId;
            selectTab('sessions');
          }
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          submitBtn.disabled = false;
        }
      });

      container.appendChild(form);
      void loadRoots();
      void loadBrowse('');
    },
  });
}

// ---- Settings Surface (SettingsOverviewContent 4 Groups + All Subpages) ----
const PERMISSION_MODE_LABELS = {
  'full-auto': '自主执行（默认）',
  approval: '请求审批',
  'conservative-auto': '审慎自主',
};

function renderSettingsSurface() {
  renderSettingsOverview();
  const hasDetail = Boolean(state.settingsPage);
  els.settingsDetailPane.hidden = !hasDetail && !isDesktop();
  if (hasDetail) {
    renderSettingsDetail(state.settingsPage);
  } else if (isDesktop()) {
    state.settingsPage = 'account';
    renderSettingsDetail('account');
  }
  syncAppShellAttributes();
}

function renderSettingsOverview() {
  els.settingsOverviewMount.replaceChildren();
  const acct = getAccountDisplay();

  // Group 1: Account & Security
  const g1 = createSettingsGroup(t('settings.group.account'), [
    {
      id: 'account',
      customHero: true,
      title: acct.name,
      subtitle: acct.sub || t('settings.account_sub'),
    },
    {
      id: 'permission',
      icon: 'shield',
      title: t('settings.permission'),
      value: state.accountPolicy
        ? t(`settings.perm.${state.accountPolicy}`)
        : (state.connStatus === 'ready' ? t('settings.permission_loading') : t('settings.permission_need_conn')),
    },
  ]);

  // Group 2: Devices & Workspace
  const compSub = state.activeComputer
    ? `${state.activeComputer.alias || state.activeComputer.instanceId} · ${state.connStatus === 'ready' ? t('connect.connected') : t('connect.status.disconnected')}`
    : t('devices.bound_computers', { n: state.computers.length });
  const g2 = createSettingsGroup(t('settings.group.devices'), [
    {
      id: 'computers',
      icon: 'monitor',
      title: t('settings.computers'),
      subtitle: t('settings.computers_sub', { c: state.computers.length, d: state.clientDevices.length }),
    },
    {
      id: 'workspace',
      icon: 'sliders',
      title: t('settings.workspace'),
      subtitle: compSub,
    },
    {
      id: 'diagnostics',
      icon: 'globe',
      title: t('settings.diagnostics'),
      value: state.connPathInfo?.mode === 'direct' ? t('connect.mode.direct') : state.connPathInfo?.mode === 'turn' ? t('connect.mode.turn') : '',
    },
  ]);

  // Group 3: Models & Runtime
  const g3 = createSettingsGroup(t('settings.group.models'), [
    {
      id: 'providers',
      icon: 'sparkle',
      title: t('settings.models_row'),
      subtitle: t('settings.models_sub'),
    },
    {
      id: 'harnesses',
      icon: 'terminal',
      title: t('settings.harnesses_row'),
      subtitle: t('settings.harnesses_sub'),
    },
  ]);

  // Group 4: Appearance & System
  const g4 = createSettingsGroup(t('settings.group.appearance'), [
    {
      id: 'theme',
      icon: 'palette',
      title: t('settings.theme'),
      value: t(`theme.${state.theme}`),
    },
    {
      id: 'language',
      icon: 'language',
      title: t('settings.language'),
      value: state.language === 'auto' ? t('settings.language_auto') : getLanguageLabel(state.language),
    },
    {
      id: 'usage',
      icon: 'usage',
      title: t('settings.usage'),
      subtitle: t('settings.usage_sub'),
    },
    {
      id: 'version',
      icon: 'info',
      title: t('settings.about'),
      value: isLocalHostMode ? 'Local Web UI' : 'Web Remote',
    },
  ]);

  els.settingsOverviewMount.append(g1, g2, g3, g4);
}

function createSettingsGroup(title, rows) {
  const sec = document.createElement('section');
  sec.className = 'settings-group';
  const h = document.createElement('h2');
  h.className = 'section-overline';
  h.textContent = title;
  const card = document.createElement('div');
  card.className = 'grouped-card';

  rows.forEach((item, idx) => {
    const selected = isDesktop() && state.settingsPage === item.id;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `list-row-btn${selected ? ' settings-row-selected' : ''}`;

    if (item.customHero) {
      const acct = getAccountDisplay();
      const avatar = document.createElement('span');
      avatar.className = 'avatar-badge';
      avatar.textContent = acct.initial;
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = item.title;
      const s = document.createElement('span');
      s.className = 'row-subtitle';
      s.textContent = item.subtitle;
      copy.append(titleEl, s);
      const trail = document.createElement('span');
      trail.className = 'row-trailing';
      trail.appendChild(createIconSvg('chevron-right', 17));
      btn.append(avatar, copy, trail);
    } else {
      const badge = document.createElement('span');
      badge.className = 'row-icon-badge';
      badge.appendChild(createIconSvg(item.icon, 18));
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = item.title;
      copy.appendChild(titleEl);
      if (item.subtitle) {
        const s = document.createElement('span');
        s.className = 'row-subtitle';
        s.textContent = item.subtitle;
        copy.appendChild(s);
      }
      const trail = document.createElement('span');
      trail.className = 'row-trailing';
      if (item.value) {
        const v = document.createElement('span');
        v.className = 'row-trailing-val';
        v.textContent = item.value;
        trail.appendChild(v);
      }
      trail.appendChild(createIconSvg('chevron-right', 17));
      btn.append(badge, copy, trail);
    }

    btn.addEventListener('click', () => {
      if (item.onClick) item.onClick();
      else openSettingsSubpage(item.id);
    });
    card.appendChild(btn);
    if (idx < rows.length - 1) {
      const div = document.createElement('div');
      div.className = 'row-divider';
      card.appendChild(div);
    }
  });

  sec.append(h, card);
  return sec;
}

function openNativeTaskSettingsFromMenu() {
  if (state.connStatus !== 'ready') {
    showToast(t('sessions.connect_prompt'));
    openComputerSwitcherSheet();
    return;
  }
  openChatOverlay();
  chatController?.openEffortPopover?.();
}

function openRenameDeviceSheet(deviceId, currentAlias, isComputer = true) {
  openSheet({
    title: isComputer ? t('devices.rename_computer') : t('devices.rename_client'),
    subtitle: currentAlias || deviceId,
    renderBody(container) {
      const form = document.createElement('form');
      form.className = 'login-form';
      const input = document.createElement('input');
      input.className = 'text-input';
      input.value = currentAlias || '';
      input.maxLength = 80;
      input.required = true;
      const btn = document.createElement('button');
      btn.type = 'submit';
      btn.className = 'pill-btn pill-btn-primary full-width';
      btn.textContent = t('sessions.save_name');
      form.append(input, btn);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const alias = input.value.trim();
        if (!alias) return;
        btn.disabled = true;
        try {
          await cloudAuth.renameDevice(deviceId, alias);
          closeSheet();
          showToast(t('devices.renamed', { name: alias }));
          await refreshDirectory({ silent: true });
        } catch (err) {
          showToast(err?.message || 'Error');
          btn.disabled = false;
        }
      });
      container.appendChild(form);
      requestAnimationFrame(() => input.focus());
    },
  });
}

function confirmUnbindComputerSheet(comp) {
  const name = comp.alias || comp.instanceId;
  openSheet({
    title: t('devices.unbind_title'),
    subtitle: name,
    renderBody(container) {
      const card = document.createElement('div');
      card.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('devices.unbind_desc', { name });
      card.appendChild(p);

      const actions = document.createElement('div');
      actions.className = 'sheet-actions-row';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'pill-btn pill-btn-ghost full-width';
      cancelBtn.textContent = t('chat.cancel');
      cancelBtn.addEventListener('click', () => closeSheet());

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'pill-btn pill-btn-danger full-width';
      confirmBtn.textContent = t('devices.unbind_confirm');
      confirmBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        try {
          await cloudAuth.revokeDevice(comp.instanceId);
          if (state.activeComputer?.instanceId === comp.instanceId) {
            state.transport?.disconnect?.({ releaseTurn: true, silent: true });
            chatController?.destroy?.();
            chatController = null;
            els.nativeChatMount.replaceChildren();
            state.activeComputer = null;
            state.hasConnectedChatInstanceId = '';
            state.connStatus = 'disconnected';
            state.projects = [];
            state.sessions = [];
            state.activeSessionId = '';
            state.activeSessionTitle = '';
            try { sessionStorage.removeItem(LAST_INSTANCE_KEY); } catch {}
          }
          closeSheet();
          showToast(t('devices.unbound', { name }));
          await refreshDirectory({ silent: true });
          updateConnectionIndicators();
          updateHorizonAura();
        } catch (err) {
          showToast(err?.message || 'Error');
          confirmBtn.disabled = false;
        }
      });
      actions.append(cancelBtn, confirmBtn);
      container.append(card, actions);
    },
  });
}

function parseTrustedBindUrl(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    const allowedHosts = new Set([
      'ragent.agentoncloud.com',
      'app.agentoncloud.com',
      'www.agentoncloud.com',
      window.location.hostname,
    ]);
    if (parsed.protocol === 'https:' && allowedHosts.has(parsed.hostname)) {
      return parsed.toString();
    }
  } catch {}
  return null;
}

function openBindNewComputerSheet() {
  openSheet({
    title: t('devices.bind_title'),
    subtitle: t('devices.bind_sub'),
    renderBody(container) {
      let scanning = false;

      const handleDetectedPayload = (raw) => {
        const safeUrl = parseTrustedBindUrl(raw);
        if (!safeUrl) {
          showToast(t('devices.qr_invalid'));
          return false;
        }
        stopActiveQrStream();
        scanning = false;
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
        showToast(t('devices.qr_opened'));
        return true;
      };

      const camCard = document.createElement('div');
      camCard.className = 'grouped-card quiet-card-body';

      const camPreviewWrap = document.createElement('div');
      camPreviewWrap.className = 'qr-video-wrap';
      camPreviewWrap.hidden = true;
      const videoEl = document.createElement('video');
      videoEl.playsInline = true;
      videoEl.muted = true;
      const reticle = document.createElement('div');
      reticle.className = 'qr-reticle';
      camPreviewWrap.append(videoEl, reticle);

      const camStatus = document.createElement('p');
      camStatus.className = 'muted-copy';
      camStatus.textContent = t('devices.bind_hint');

      const camBtnRow = document.createElement('div');
      camBtnRow.className = 'quiet-card-actions';
      camBtnRow.style.justifyContent = 'flex-start';

      const startCamBtn = document.createElement('button');
      startCamBtn.type = 'button';
      startCamBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      startCamBtn.append(createIconSvg('qr', 16), document.createTextNode(t('devices.scan_camera')));

      const uploadBtn = document.createElement('button');
      uploadBtn.type = 'button';
      uploadBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      uploadBtn.textContent = t('devices.upload_qr');

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.hidden = true;

      const hasDetector = typeof window.BarcodeDetector === 'function';

      startCamBtn.addEventListener('click', async () => {
        if (scanning) {
          stopActiveQrStream();
          scanning = false;
          camPreviewWrap.hidden = true;
          startCamBtn.replaceChildren(createIconSvg('qr', 16), document.createTextNode(t('devices.scan_camera')));
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia || !hasDetector) {
          camStatus.textContent = t('devices.qr_no_detector');
          return;
        }
        const scanToken = ++qrStreamToken;
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
          if (scanToken !== qrStreamToken || !camPreviewWrap.isConnected) {
            for (const track of stream.getTracks()) {
              try { track.stop(); } catch {}
            }
            return;
          }
          activeQrStream = stream;
          scanning = true;
          videoEl.srcObject = stream;
          await videoEl.play();
          camPreviewWrap.hidden = false;
          startCamBtn.textContent = t('devices.stop_camera');
          camStatus.textContent = t('devices.qr_scanning');

          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const tick = async () => {
            if (!scanning || !activeQrStream) return;
            try {
              const codes = await detector.detect(videoEl);
              if (codes && codes.length > 0 && codes[0]?.rawValue) {
                if (handleDetectedPayload(codes[0].rawValue)) {
                  camPreviewWrap.hidden = true;
                  startCamBtn.replaceChildren(createIconSvg('qr', 16), document.createTextNode(t('devices.scan_camera')));
                  return;
                }
              }
            } catch {}
            if (scanning) setTimeout(() => { void tick(); }, 260);
          };
          void tick();
        } catch (err) {
          stopActiveQrStream();
          scanning = false;
          camStatus.textContent = err?.message || t('devices.qr_no_detector');
        }
      });

      uploadBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        if (!hasDetector) {
          showToast(t('devices.qr_no_detector'));
          return;
        }
        try {
          const bmp = await createImageBitmap(file);
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          const codes = await detector.detect(bmp);
          bmp.close?.();
          if (codes?.[0]?.rawValue) {
            handleDetectedPayload(codes[0].rawValue);
          } else {
            showToast(t('devices.qr_not_found'));
          }
        } catch {
          showToast(t('devices.qr_not_found'));
        }
      });

      camBtnRow.append(startCamBtn, uploadBtn, fileInput);
      camCard.append(camPreviewWrap, camStatus, camBtnRow);

      const form = document.createElement('form');
      form.className = 'login-form';
      const field = document.createElement('label');
      field.className = 'field-group';
      const span = document.createElement('span');
      span.textContent = t('devices.paste_label');
      const urlInput = document.createElement('input');
      urlInput.type = 'url';
      urlInput.placeholder = 'https://ragent.agentoncloud.com/accounts/owner/google?...';
      urlInput.required = true;
      field.append(span, urlInput);

      const submitBtn = document.createElement('button');
      submitBtn.type = 'submit';
      submitBtn.className = 'pill-btn pill-btn-tinted full-width';
      submitBtn.textContent = t('devices.open_auth');
      form.append(field, submitBtn);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        handleDetectedPayload(urlInput.value);
      });

      const refreshDoneBtn = document.createElement('button');
      refreshDoneBtn.type = 'button';
      refreshDoneBtn.className = 'pill-btn pill-btn-ghost full-width';
      refreshDoneBtn.textContent = t('devices.done_refresh');
      refreshDoneBtn.addEventListener('click', async () => {
        refreshDoneBtn.disabled = true;
        await refreshDirectory({ silent: false });
        closeSheet();
        showToast(t('nav.refreshed'));
      });

      container.append(camCard, form, refreshDoneBtn);
    },
  });
}

function renderSettingsDetail(pageId) {
  const mount = els.settingsDetailMount;
  mount.dataset.detailToken = String(++state.settingsDetailToken);
  mount.replaceChildren();
  els.settingsSubpageActions.replaceChildren();
  els.settingsSubpageSubtitle.textContent = '';

  if (pageId === 'account') {
    const acct = getAccountDisplay();
    els.settingsSubpageTitle.textContent = t('settings.group.account');
    els.settingsSubpageSubtitle.textContent = acct.sub;

    const hero = document.createElement('div');
    hero.className = 'grouped-card account-hero-row';
    const av = document.createElement('span');
    av.className = 'avatar-badge';
    av.textContent = acct.initial;
    const copy = document.createElement('div');
    copy.className = 'row-copy';
    const titleEl = document.createElement('strong');
    titleEl.className = 'row-title';
    titleEl.textContent = acct.name;
    const s = document.createElement('span');
    s.className = 'row-subtitle';
    s.textContent = acct.sub || t('settings.account_sub');
    copy.append(titleEl, s);
    hero.append(av, copy);

    const logoutBtn = document.createElement('button');
    logoutBtn.type = 'button';
    logoutBtn.className = 'pill-btn pill-btn-danger full-width';
    logoutBtn.append(createIconSvg('sign-out', 18), document.createTextNode(t('settings.sign_out')));
    logoutBtn.addEventListener('click', () => { void handleLogout(); });

    if (state.deviceIdentity) {
      const keyCard = document.createElement('div');
      keyCard.className = 'grouped-card';
      const fp = state.deviceIdentity?.publicKeyFingerprint || '';
      const keyRows = [
        [t('settings.browser_device'), state.deviceIdentity?.alias || 'Web Browser'],
        [t('settings.key_storage'), state.deviceIdentity?.persistent ? t('settings.key_persistent') : t('settings.key_ephemeral')],
        [t('settings.key_fp'), fp ? `${fp.slice(0, 14)}…${fp.slice(-8)}` : '—'],
      ];
      keyRows.forEach(([k, v], idx) => {
        const row = document.createElement('div');
        row.className = 'list-row-static';
        const c = document.createElement('div');
        c.className = 'row-copy';
        const kt = document.createElement('span');
        kt.className = 'row-subtitle';
        kt.textContent = k;
        const vt = document.createElement('span');
        vt.className = 'row-title';
        vt.textContent = v;
        c.append(kt, vt);
        row.appendChild(c);
        keyCard.appendChild(row);
        if (idx < keyRows.length - 1) {
          const d = document.createElement('div');
          d.className = 'row-divider full';
          keyCard.appendChild(d);
        }
      });
      mount.append(hero, keyCard, logoutBtn);
    } else {
      mount.append(hero, logoutBtn);
    }
    return;
  }

  if (pageId === 'permission') {
    els.settingsSubpageTitle.textContent = t('settings.permission');
    els.settingsSubpageSubtitle.textContent = t('settings.permission_sub');
    if (state.connStatus !== 'ready') {
      const c = document.createElement('div');
      c.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('settings.permission_need_conn');
      c.appendChild(p);
      mount.appendChild(c);
      return;
    }
    if (!state.accountPolicyLoaded) {
      void loadAccountPolicy().then(() => {
        if (state.settingsPage === 'permission') renderSettingsDetail('permission');
      });
    }
    const opts = ['full-auto', 'approval', 'conservative-auto'].map((id) => ({
      id,
      title: t(`settings.perm.${id}`),
      desc: t(`settings.perm.${id}.desc`),
    }));
    const card = document.createElement('div');
    card.className = 'grouped-card';
    opts.forEach((opt, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'list-row-btn';
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = opt.title;
      const d = document.createElement('span');
      d.className = 'row-subtitle';
      d.style.whiteSpace = 'normal';
      d.textContent = opt.desc;
      copy.append(titleEl, d);
      const trail = document.createElement('span');
      trail.className = 'row-trailing';
      if ((state.accountPolicy || 'full-auto') === opt.id) {
        trail.style.color = 'var(--brand-accent)';
        trail.appendChild(createIconSvg('check', 20));
      }
      row.append(copy, trail);
      row.addEventListener('click', async () => {
        try {
          const res = await state.transport.fetch('/api/account-policy', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': crypto.randomUUID?.() || `pol-${Date.now()}`,
            },
            body: JSON.stringify({ permissionPolicy: opt.id }),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          state.accountPolicy = opt.id;
          chatController?.onAccountPolicyChanged?.();
          showToast(opt.title);
          renderSettingsSurface();
        } catch (err) {
          showToast(err?.message || 'Error');
        }
      });
      card.appendChild(row);
      if (idx < opts.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider full';
        card.appendChild(div);
      }
    });

    const note = document.createElement('p');
    note.className = 'muted-copy';
    note.textContent = t('settings.perm.note');
    mount.append(card, note);

    if (state.accountPolicyMcpRules.length > 0) {
      const ruleHead = document.createElement('h3');
      ruleHead.className = 'section-overline';
      ruleHead.textContent = t('settings.perm.mcp_rules');
      const ruleCard = document.createElement('div');
      ruleCard.className = 'grouped-card';
      state.accountPolicyMcpRules.forEach((rule, idx) => {
        const row = document.createElement('div');
        row.className = 'list-row-static';
        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = rule.toolName || rule.approvalKey || rule.id;
        const s = document.createElement('span');
        s.className = 'row-subtitle';
        s.textContent = rule.serverName || rule.scope || 'MCP';
        copy.append(titleEl, s);
        const revBtn = document.createElement('button');
        revBtn.type = 'button';
        revBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
        revBtn.textContent = t('settings.revoke');
        revBtn.addEventListener('click', async () => {
          const id = rule.id || rule.approvalKey;
          const res = await state.transport.fetch(`/api/account-policy/mcp-rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
          if (res.ok) {
            state.accountPolicyMcpRules = state.accountPolicyMcpRules.filter((r) => (r.id || r.approvalKey) !== id);
            showToast(t('devices.revoked'));
            renderSettingsDetail('permission');
          }
        });
        row.append(copy, revBtn);
        ruleCard.appendChild(row);
        if (idx < state.accountPolicyMcpRules.length - 1) {
          const d = document.createElement('div');
          d.className = 'row-divider full';
          ruleCard.appendChild(d);
        }
      });
      mount.append(ruleHead, ruleCard);
    }
    return;
  }

  if (pageId === 'computers') {
    els.settingsSubpageTitle.textContent = t('settings.computers');
    const bindBtn = document.createElement('button');
    bindBtn.type = 'button';
    bindBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
    bindBtn.append(createIconSvg('qr', 15), document.createTextNode(t('devices.bind_btn')));
    bindBtn.addEventListener('click', () => openBindNewComputerSheet());
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'icon-circle-btn';
    refBtn.title = t('nav.refresh');
    refBtn.appendChild(createIconSvg('refresh', 18));
    refBtn.addEventListener('click', () => { void refreshDirectory(); });
    els.settingsSubpageActions.append(bindBtn, refBtn);

    const compHead = document.createElement('h3');
    compHead.className = 'section-overline';
    compHead.textContent = t('devices.bound_computers', { n: state.computers.length });
    const compCard = document.createElement('div');
    compCard.className = 'grouped-card';
    if (!state.computers.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body muted-copy';
      empty.textContent = t('home.no_computers');
      compCard.appendChild(empty);
    } else {
      state.computers.forEach((comp, idx) => {
        const isCurrent = state.activeComputer?.instanceId === comp.instanceId && state.connStatus === 'ready';
        const row = document.createElement('div');
        row.className = 'list-row-static';
        row.style.flexWrap = 'wrap';
        row.style.gap = '10px';
        const dot = document.createElement('span');
        dot.className = `status-dot ${isCurrent ? 'ready' : comp.online ? 'online' : 'idle'}`;
        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = comp.alias || comp.instanceId;
        const s = document.createElement('span');
        s.className = 'row-subtitle';
        s.textContent = `${comp.online ? t('home.badge.online') : t('home.badge.offline')} · ${formatRelativeTime(comp.lastSeenAt)}`;
        copy.append(titleEl, s);

        const btnWrap = document.createElement('div');
        btnWrap.style.display = 'flex';
        btnWrap.style.alignItems = 'center';
        btnWrap.style.gap = '6px';
        btnWrap.style.flexWrap = 'wrap';

        const connBtn = document.createElement('button');
        connBtn.type = 'button';
        connBtn.className = `pill-btn pill-btn-sm ${isCurrent ? 'pill-btn-tinted' : comp.online ? 'pill-btn-primary' : 'pill-btn-ghost'}`;
        connBtn.textContent = isCurrent ? t('devices.enter') : comp.online ? t('devices.connect') : t('devices.retry');
        connBtn.addEventListener('click', () => {
          if (isCurrent) openChatOverlay();
          else void connectToComputer(comp, { openChatAfter: true });
        });

        btnWrap.append(connBtn);
        if (!comp.local) {
          const renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
          renameBtn.textContent = t('devices.rename');
          renameBtn.addEventListener('click', () => openRenameDeviceSheet(comp.instanceId, comp.alias || comp.instanceId, true));

          const unbindBtn = document.createElement('button');
          unbindBtn.type = 'button';
          unbindBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
          unbindBtn.textContent = t('devices.unbind');
          unbindBtn.addEventListener('click', () => confirmUnbindComputerSheet(comp));
          btnWrap.append(renameBtn, unbindBtn);
        }
        row.append(dot, copy, btnWrap);
        compCard.appendChild(row);
        if (idx < state.computers.length - 1) {
          const d = document.createElement('div');
          d.className = 'row-divider full';
          compCard.appendChild(d);
        }
      });
    }

    const cliHead = document.createElement('h3');
    cliHead.className = 'section-overline';
    cliHead.textContent = t('devices.authorized_clients', { n: state.clientDevices.length });
    const cliCard = document.createElement('div');
    cliCard.className = 'grouped-card';
    if (!state.clientDevices.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body muted-copy';
      empty.textContent = '—';
      cliCard.appendChild(empty);
    } else {
      state.clientDevices.forEach((dev, idx) => {
        const isSelf = dev.deviceId === state.deviceIdentity?.deviceId;
        const row = document.createElement('div');
        row.className = 'list-row-static';
        row.style.flexWrap = 'wrap';
        row.style.gap = '10px';
        const badge = document.createElement('span');
        badge.className = `row-icon-badge${isSelf ? ' brand' : ''}`;
        badge.appendChild(createIconSvg(dev.clientSurface === 'browser' || dev.platform === 'web' ? 'globe' : 'phone', 18));
        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = `${dev.alias || dev.deviceId}${isSelf ? t('devices.this_browser') : ''}`;
        const s = document.createElement('span');
        s.className = 'row-subtitle';
        s.textContent = `${dev.platform || dev.clientSurface || 'client'} · ${formatRelativeTime(dev.lastSeenAt || dev.createdAt)}`;
        copy.append(titleEl, s);
        const btnWrap = document.createElement('div');
        btnWrap.style.display = 'flex';
        btnWrap.style.gap = '6px';
        if (dev.deviceId) {
          const renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
          renameBtn.textContent = t('devices.rename');
          renameBtn.addEventListener('click', () => openRenameDeviceSheet(dev.deviceId, dev.alias || dev.deviceId, false));
          btnWrap.appendChild(renameBtn);
        }
        if (!isSelf && dev.deviceId) {
          const revBtn = document.createElement('button');
          revBtn.type = 'button';
          revBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
          revBtn.textContent = t('settings.revoke');
          revBtn.addEventListener('click', async () => {
            revBtn.disabled = true;
            try {
              await cloudAuth.revokeDevice(dev.deviceId);
              showToast(t('devices.revoked'));
              await refreshDirectory();
            } catch (err) {
              showToast(err?.message || 'Error');
              revBtn.disabled = false;
            }
          });
          btnWrap.appendChild(revBtn);
        }
        row.append(badge, copy, btnWrap);
        cliCard.appendChild(row);
        if (idx < state.clientDevices.length - 1) {
          const d = document.createElement('div');
          d.className = 'row-divider full';
          cliCard.appendChild(d);
        }
      });
    }

    mount.append(compHead, compCard, cliHead, cliCard);
    return;
  }

  if (pageId === 'workspace') {
    els.settingsSubpageTitle.textContent = t('settings.workspace');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    if (state.connStatus !== 'ready') {
      const card = document.createElement('div');
      card.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('sessions.connect_prompt');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      btn.textContent = t('sessions.select_computer');
      btn.addEventListener('click', () => openComputerSwitcherSheet());
      card.append(p, btn);
      mount.appendChild(card);
      return;
    }

    const summaryCard = document.createElement('div');
    summaryCard.className = 'grouped-card quiet-card-body';
    const info = document.createElement('p');
    info.className = 'muted-copy';
    info.textContent = `${state.activeComputer?.alias || state.activeComputer?.instanceId} · ${t('sessions.projects_count', { n: state.projects.length })} · ${t('home.chat_count', { n: state.sessions.length })}`;
    const quickActions = document.createElement('div');
    quickActions.className = 'quiet-card-actions';
    const newProjBtn = document.createElement('button');
    newProjBtn.type = 'button';
    newProjBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
    newProjBtn.textContent = t('home.new_project');
    newProjBtn.addEventListener('click', () => openCreateProjectSheet());
    quickActions.appendChild(newProjBtn);
    summaryCard.append(info, quickActions);
    if (state.capabilities?.version) {
      const ver = document.createElement('p');
      ver.className = 'row-subtitle';
      ver.textContent = `Protocol ${state.capabilities.version}`;
      summaryCard.appendChild(ver);
    }

    const toolsGroup = createSettingsGroup(t('ws.section.integrations'), [
      { id: 'connectors', icon: 'share', title: t('ws.connectors.title'), subtitle: t('ws.connectors.sub') },
      { id: 'agents', icon: 'sparkle', title: t('ws.agents.title'), subtitle: t('ws.agents.subtitle') },
    ]);
    const opsGroup = createSettingsGroup(t('ws.section.operations'), [
      { id: 'files', icon: 'folder', title: t('ws.files.title'), subtitle: t('ws.files.sub') },
      { id: 'triggers', icon: 'clock', title: t('ws.triggers.title'), subtitle: t('ws.triggers.subtitle') },
      { id: 'usage', icon: 'usage', title: t('settings.usage'), subtitle: t('settings.usage_sub') },
    ]);
    mount.append(summaryCard, toolsGroup, opsGroup);
    return;
  }

  if (pageId === 'agents') {
    els.settingsSubpageTitle.textContent = t('ws.agents.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderAgentsPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
    });
    return;
  }

  if (pageId === 'connectors') {
    els.settingsSubpageTitle.textContent = t('ws.connectors.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderConnectorsMcpPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
    });
    return;
  }

  if (pageId === 'files') {
    els.settingsSubpageTitle.textContent = t('ws.files.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    const initialWorkspace = state.filesInitialWorkspace || '';
    state.filesInitialWorkspace = '';
    renderWorkspaceFilesPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      projects: state.projects,
      initialWorkspace,
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      showToast,
    });
    return;
  }

  if (pageId === 'triggers') {
    els.settingsSubpageTitle.textContent = t('ws.triggers.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderTriggersPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      sessions: state.sessions,
      activeSessionId: state.activeSessionId,
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
    });
    return;
  }

  if (pageId === 'providers') {
    els.settingsSubpageTitle.textContent = t('settings.models_row');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderModelProvidersPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
      onOpenHarnesses: () => openSettingsSubpage('harnesses'),
      onRuntimeChanged: () => { void chatController?.refreshRuntimeCatalog?.(); },
      getSessionRuntimeState: () => ensureChatController().getRuntimeState(),
      onUpdateSessionRuntime: (patch) => ensureChatController().setRuntimeState(patch),
    });
    return;
  }

  if (pageId === 'harnesses') {
    els.settingsSubpageTitle.textContent = t('settings.harnesses_row');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderHarnessesPage({
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
      onOpenProviders: () => openSettingsSubpage('providers'),
      onRuntimeChanged: () => { void chatController?.refreshRuntimeCatalog?.(); },
    });
    return;
  }

  if (pageId === 'theme') {
    els.settingsSubpageTitle.textContent = t('settings.theme');
    els.settingsSubpageSubtitle.textContent = t('settings.theme_sub');
    const grid = document.createElement('div');
    grid.className = 'theme-swatch-grid';
    for (const preset of THEME_PRESETS) {
      const card = document.createElement('button');
      card.type = 'button';
      const selected = state.theme === preset.id;
      card.className = `theme-swatch-card${selected ? ' selected' : ''}`;

      const preview = document.createElement('div');
      preview.className = `swatch-preview${preset.splitPreview ? ' split' : ''}`;
      if (!preset.splitPreview) {
        preview.style.background = preset.canvas;
      }
      const bar = document.createElement('div');
      bar.className = 'swatch-bar';
      bar.style.background = preset.splitPreview ? 'rgba(140,148,164,0.45)' : preset.surface;
      const pill = document.createElement('div');
      pill.className = 'swatch-pill';
      pill.style.background = preset.splitPreview ? preset.accentLight : preset.accent;
      preview.append(bar, pill);

      const meta = document.createElement('div');
      meta.className = 'swatch-meta';
      const lbl = document.createElement('span');
      lbl.textContent = t(`theme.${preset.id}`);
      meta.appendChild(lbl);
      if (selected) {
        const chk = document.createElement('span');
        chk.style.color = 'var(--brand-accent)';
        chk.appendChild(createIconSvg('check', 16));
        meta.appendChild(chk);
      }
      card.append(preview, meta);
      card.addEventListener('click', () => {
        state.theme = applyShellTheme(preset.id, { persist: true });
        renderSettingsSurface();
      });
      grid.appendChild(card);
    }
    mount.appendChild(grid);

    const linkPreviewGroup = document.createElement('section');
    linkPreviewGroup.className = 'settings-group';
    linkPreviewGroup.style.marginTop = '18px';
    const linkCard = document.createElement('div');
    linkCard.className = 'grouped-card';
    const linkRow = document.createElement('div');
    linkRow.className = 'list-row-btn';
    linkRow.style.cursor = 'pointer';
    const badge = document.createElement('span');
    badge.className = 'row-icon-badge';
    badge.appendChild(createIconSvg('globe', 18));
    const copy = document.createElement('span');
    copy.className = 'row-copy';
    const titleEl = document.createElement('span');
    titleEl.className = 'row-title';
    titleEl.textContent = t('settings.link_preview');
    const subEl = document.createElement('span');
    subEl.className = 'row-subtitle';
    subEl.textContent = t('settings.link_preview_sub');
    copy.append(titleEl, subEl);
    let enabled = readLinkPreviewEnabled();
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.role = 'switch';
    toggleBtn.className = `agento-switch${enabled ? ' is-checked' : ''}`;
    toggleBtn.setAttribute('aria-checked', enabled ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', t('settings.link_preview'));
    const thumb = document.createElement('span');
    thumb.className = 'agento-switch-thumb';
    toggleBtn.appendChild(thumb);
    const flip = (e) => {
      e?.stopPropagation?.();
      enabled = writeLinkPreviewEnabled(!enabled);
      toggleBtn.classList.toggle('is-checked', enabled);
      toggleBtn.setAttribute('aria-checked', enabled ? 'true' : 'false');
      chatController?.refreshLinkPreviews?.();
    };
    toggleBtn.addEventListener('click', flip);
    linkRow.addEventListener('click', flip);
    linkRow.append(badge, copy, toggleBtn);
    linkCard.appendChild(linkRow);
    linkPreviewGroup.appendChild(linkCard);
    mount.appendChild(linkPreviewGroup);
    return;
  }

  if (pageId === 'language') {
    els.settingsSubpageTitle.textContent = t('settings.language');
    els.settingsSubpageSubtitle.textContent = t('settings.language_sub');
    const card = document.createElement('div');
    card.className = 'grouped-card';
    LANGUAGE_OPTIONS.forEach((opt, idx) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'list-row-btn';
      const copy = document.createElement('span');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = opt.id === 'auto' ? t('settings.language_auto') : opt.label;
      const s = document.createElement('span');
      s.className = 'row-subtitle';
      s.textContent = opt.native;
      copy.append(titleEl, s);
      const trail = document.createElement('span');
      trail.className = 'row-trailing';
      if (state.language === opt.id) {
        trail.style.color = 'var(--brand-accent)';
        trail.appendChild(createIconSvg('check', 19));
      }
      row.append(copy, trail);
      row.addEventListener('click', () => {
        state.language = applyShellLanguage(opt.id, { persist: true });
        applyLocaleRefresh();
        showToast(opt.id === 'auto' ? t('settings.language_auto') : opt.label);
      });
      card.appendChild(row);
      if (idx < LANGUAGE_OPTIONS.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider full';
        card.appendChild(div);
      }
    });
    mount.appendChild(card);
    return;
  }

  if (pageId === 'usage') {
    els.settingsSubpageTitle.textContent = t('settings.usage');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    const refBtn = document.createElement('button');
    refBtn.type = 'button';
    refBtn.className = 'icon-circle-btn';
    refBtn.title = t('nav.refresh');
    refBtn.appendChild(createIconSvg('refresh', 18));
    refBtn.addEventListener('click', () => {
      void renderUsageStatsPage({
        mountEl: mount,
        transport: state.transport,
        computerName: state.activeComputer?.alias || state.activeComputer?.instanceId || '',
      });
    });
    els.settingsSubpageActions.appendChild(refBtn);
    void renderUsageStatsPage({
      mountEl: mount,
      transport: state.transport,
      computerName: state.activeComputer?.alias || state.activeComputer?.instanceId || '',
    });
    return;
  }

  if (pageId === 'diagnostics') {
    els.settingsSubpageTitle.textContent = t('settings.diagnostics');
    const card = document.createElement('div');
    card.className = 'grouped-card';
    const pathMode = state.connPathInfo?.mode === 'local'
      ? (state.connPathInfo.label || 'localhost')
      : state.connPathInfo?.mode === 'direct'
        ? t('connect.mode.direct')
        : state.connPathInfo?.mode === 'turn'
          ? t('connect.mode.turn')
          : t('connect.status.disconnected');
    const diagRows = [
      [t('diag.target'), state.activeComputer ? (state.activeComputer.alias || state.activeComputer.instanceId) : '—'],
      [t('diag.status'), state.connStatus === 'ready' ? t('connect.status.ready') : state.connStatus],
      [t('diag.path'), pathMode],
      [t('diag.rtt'), state.connPathInfo?.rttMs != null ? `${state.connPathInfo.rttMs} ms` : (state.connPathInfo?.mode === 'local' ? '< 1 ms' : '—')],
      [t('diag.crypto'), state.connPathInfo?.mode === 'local' ? 'Localhost HTTP + WebSocket' : 'DTLS 1.2/1.3 DataChannel + AES-256-GCM'],
    ];
    diagRows.forEach(([k, v], idx) => {
      const row = document.createElement('div');
      row.className = 'list-row-static';
      const c = document.createElement('div');
      c.className = 'row-copy';
      const kt = document.createElement('span');
      kt.className = 'row-subtitle';
      kt.textContent = k;
      const vt = document.createElement('span');
      vt.className = 'row-title';
      vt.textContent = v;
      c.append(kt, vt);
      row.appendChild(c);
      card.appendChild(row);
      if (idx < diagRows.length - 1) {
        const d = document.createElement('div');
        d.className = 'row-divider full';
        card.appendChild(d);
      }
    });

    const actions = document.createElement('div');
    actions.className = 'sheet-actions-row';
    const reconnectBtn = document.createElement('button');
    reconnectBtn.type = 'button';
    reconnectBtn.className = 'pill-btn pill-btn-primary full-width';
    reconnectBtn.textContent = t('diag.rebuild');
    reconnectBtn.disabled = !state.activeComputer;
    reconnectBtn.addEventListener('click', () => {
      if (state.activeComputer) void connectToComputer(state.activeComputer);
    });
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'pill-btn pill-btn-ghost full-width';
    reloadBtn.textContent = t('diag.sync');
    reloadBtn.disabled = state.connStatus !== 'ready';
    reloadBtn.addEventListener('click', () => {
      void chatController?.refresh?.();
      void refreshRemoteCatalog({ silent: true });
      showToast(t('nav.refreshed'));
    });
    actions.append(reconnectBtn, reloadBtn);
    mount.append(card, actions);
    return;
  }

  if (pageId === 'version') {
    els.settingsSubpageTitle.textContent = t('settings.about');
    const card = document.createElement('div');
    card.className = 'grouped-card quiet-card-body';
    const titleP = document.createElement('p');
    titleP.className = 'row-title';
    titleP.textContent = isLocalHostMode ? 'Ragent Control Plane (Web UI)' : 'Ragent Cloud Web Control Plane';
    const descP = document.createElement('p');
    descP.className = 'muted-copy';
    const buildInfo = window.__RAGENT_BUILD__ || {};
    const versionParts = [
      buildInfo.version ? `v${buildInfo.version}` : '',
      buildInfo.buildVersion ? `build ${buildInfo.buildVersion}` : '',
    ].filter(Boolean);
    const buildLabel = versionParts.join(' · ') || buildInfo.title || buildInfo.label || '';
    descP.textContent = buildLabel ? `${buildLabel} · ${t('settings.about_desc')}` : t('settings.about_desc');
    card.append(titleP, descP);
    mount.appendChild(card);

    if (window.ragentDesktop) {
      const desktopCard = document.createElement('div');
      desktopCard.className = 'grouped-card quiet-card-body';
      const desktopTitle = document.createElement('p');
      desktopTitle.className = 'row-title';
      desktopTitle.textContent = 'Desktop Manager';
      const serviceLine = document.createElement('p');
      serviceLine.className = 'muted-copy';
      serviceLine.textContent = 'Checking local service & update state…';
      const actions = document.createElement('div');
      actions.className = 'quiet-card-actions';
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      checkBtn.textContent = 'Check updates';
      checkBtn.addEventListener('click', () => { void window.ragentDesktop.checkForUpdates?.(); });
      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      startBtn.textContent = 'Start service';
      startBtn.addEventListener('click', () => { void window.ragentDesktop.startService?.(); });
      actions.append(checkBtn, startBtn);
      desktopCard.append(desktopTitle, serviceLine, actions);
      mount.appendChild(desktopCard);
      Promise.all([
        window.ragentDesktop.getServiceState?.().catch(() => null),
        window.ragentDesktop.getUpdateState?.().catch(() => null),
      ]).then(([svc, upd]) => {
        if (mount.dataset.detailToken !== String(state.settingsDetailToken)) return;
        const svcText = svc?.status || svc?.state || 'ready';
        const updText = upd?.status ? `Updates: ${upd.status}${upd.availableVersion ? ` (${upd.availableVersion})` : ''}` : '';
        serviceLine.textContent = [`Service: ${svcText}`, updText].filter(Boolean).join(' · ');
      });
    }
  }
}

// ---- Expandable RunDetailsIsland & Computer Switcher Sheet ----
function openComputerSwitcherSheet({ fromIsland = false } = {}) {
  const comp = state.activeComputer;
  const mode = state.connPathInfo?.mode === 'direct'
    ? t('connect.mode.direct')
    : state.connPathInfo?.mode === 'turn'
      ? t('connect.mode.turn')
      : t('connect.status.disconnected');
  const rtt = state.connPathInfo?.rttMs != null ? ` · ${state.connPathInfo.rttMs}ms` : '';
  const runDetails = fromIsland ? chatController?.getRunDetails?.() : null;

  openSheet({
    title: fromIsland && runDetails?.title ? runDetails.title : (fromIsland && comp ? (comp.alias || comp.instanceId) : t('devices.status_title')),
    subtitle: state.connStatus === 'ready'
      ? `${comp?.alias || ''} · ${mode}${rtt} · ${t('connect.mode.e2e')}`
      : t('devices.status_sub_disconnected'),
    renderBody(container) {
      // Live Run Details Section (Android RunDetailsIsland parity)
      if (fromIsland && runDetails && state.connStatus === 'ready') {
        const statusLabel = runDetails.runStatus === 'waiting'
          ? `${t('island.waiting_approval')} (${runDetails.pendingApprovals.length})`
          : runDetails.runStatus === 'running'
            ? t('island.processing')
            : runDetails.runStatus === 'failed'
              ? t('island.failed')
              : t('island.ready');
        const runCard = document.createElement('div');
        runCard.className = 'grouped-card quiet-card-body';
        const head = document.createElement('div');
        head.className = 'section-header-row';
        const st = document.createElement('span');
        st.className = 'row-title';
        st.textContent = t('island.status_label', { status: statusLabel });
        head.appendChild(st);
        if (runDetails.runStatus === 'running' || runDetails.runStatus === 'waiting') {
          const stopBtn = document.createElement('button');
          stopBtn.type = 'button';
          stopBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
          stopBtn.textContent = t('island.stop_run');
          stopBtn.addEventListener('click', () => {
            closeSheet();
            void chatController?.cancelRun?.();
          });
          head.appendChild(stopBtn);
        }
        runCard.appendChild(head);

        if (runDetails.stepTraces.length > 0) {
          const sh = document.createElement('div');
          sh.className = 'section-overline';
          sh.textContent = t('island.steps', { n: runDetails.stepTraces.length });
          runCard.appendChild(sh);
          const ul = document.createElement('div');
          ul.style.display = 'flex';
          ul.style.flexDirection = 'column';
          ul.style.gap = '4px';
          for (const step of runDetails.stepTraces.slice(-6)) {
            const item = document.createElement('div');
            item.className = 'row-subtitle';
            item.textContent = `• ${step.title}`;
            ul.appendChild(item);
          }
          runCard.appendChild(ul);
        }

        if (runDetails.changedFiles.length > 0) {
          const fh = document.createElement('div');
          fh.className = 'section-overline';
          fh.textContent = t('island.files', { n: runDetails.changedFiles.length });
          runCard.appendChild(fh);
          for (const f of runDetails.changedFiles.slice(-8)) {
            const item = document.createElement('div');
            item.className = 'row-subtitle';
            item.style.fontFamily = 'var(--font-mono)';
            item.textContent = f;
            runCard.appendChild(item);
          }
        }
        container.appendChild(runCard);
      }

      if (comp) {
        const quickRow = document.createElement('div');
        quickRow.className = 'quiet-card-actions';
        quickRow.style.justifyContent = 'flex-start';

        const reconnectBtn = document.createElement('button');
        reconnectBtn.type = 'button';
        reconnectBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
        reconnectBtn.textContent = t('home.reconnect');
        reconnectBtn.addEventListener('click', () => {
          closeSheet();
          void connectToComputer(comp);
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
        homeBtn.textContent = t('quick.home');
        homeBtn.addEventListener('click', () => {
          closeSheet();
          exitChatOverlay();
          selectTab('home');
        });
        const bindBtn = document.createElement('button');
        bindBtn.type = 'button';
        bindBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
        bindBtn.textContent = t('island.bind_new');
        bindBtn.addEventListener('click', () => {
          closeSheet();
          openBindNewComputerSheet();
        });
        quickRow.append(reconnectBtn, homeBtn, bindBtn);
        container.appendChild(quickRow);
      }

      const listHead = document.createElement('div');
      listHead.className = 'section-header-row';
      const h = document.createElement('h3');
      h.className = 'section-overline';
      h.textContent = t('island.switch_computer');
      const refBtn = document.createElement('button');
      refBtn.type = 'button';
      refBtn.className = 'text-action-btn';
      refBtn.textContent = t('devices.refresh_online');
      refBtn.addEventListener('click', async () => {
        await refreshDirectory();
        closeSheet();
        openComputerSwitcherSheet({ fromIsland });
      });
      listHead.append(h, refBtn);

      const card = document.createElement('div');
      card.className = 'grouped-card';
      if (!state.computers.length) {
        const empty = document.createElement('div');
        empty.className = 'quiet-card-body muted-copy';
        empty.textContent = t('home.no_computers');
        card.appendChild(empty);
      } else {
        state.computers.forEach((c, idx) => {
          const isActive = state.activeComputer?.instanceId === c.instanceId && state.connStatus === 'ready';
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'list-row-btn';
          const dot = document.createElement('span');
          dot.className = `status-dot ${isActive ? 'ready' : c.online ? 'online' : 'idle'}`;
          const copy = document.createElement('span');
          copy.className = 'row-copy';
          const titleEl = document.createElement('span');
          titleEl.className = 'row-title';
          titleEl.textContent = c.alias || c.instanceId;
          const s = document.createElement('span');
          s.className = 'row-subtitle';
          s.textContent = `${c.online ? t('home.badge.online') : t('home.badge.offline')} · ${formatRelativeTime(c.lastSeenAt)}`;
          copy.append(titleEl, s);
          const trail = document.createElement('span');
          trail.className = 'row-trailing';
          if (isActive) {
            const b = document.createElement('span');
            b.className = 'mini-badge brand';
            b.textContent = t('devices.current_badge');
            trail.appendChild(b);
          } else {
            trail.appendChild(createIconSvg('chevron-right', 17));
          }
          row.append(dot, copy, trail);
          row.addEventListener('click', () => {
            closeSheet();
            if (isActive) openChatOverlay();
            else void connectToComputer(c, { openChatAfter: true });
          });
          card.appendChild(row);
          if (idx < state.computers.length - 1) {
            const d = document.createElement('div');
            d.className = 'row-divider full';
            card.appendChild(d);
          }
        });
      }
      container.append(listHead, card);
    },
  });
}

// Exact Android AgentoFrostedMenu top-right popover (WorkbenchScreen.kt:4290-4373, RagentComponents.kt:586-679)
function closeChatFrostedMenu() {
  if (!state.chatMenuOpen) return;
  state.chatMenuOpen = false;
  if (els.chatFrostedMenu) els.chatFrostedMenu.hidden = true;
  if (els.chatMenuBackdrop) els.chatMenuBackdrop.hidden = true;
  els.chatQuickActionsBtn?.setAttribute('aria-expanded', 'false');
}

function openChatFrostedMenu() {
  if (state.chatMenuOpen) {
    closeChatFrostedMenu();
    return;
  }
  closeRunIsland();
  const menu = els.chatFrostedMenu;
  if (!menu) return;
  menu.replaceChildren();

  const activeSess = state.sessions.find((s) => s.id === state.activeSessionId)
    || (state.activeSessionId ? { id: state.activeSessionId, title: state.activeSessionTitle || t('chat.new_conversation') } : null);

  const items = [
    { icon: 'info', label: t('quick.run_details'), run: () => { closeChatFrostedMenu(); openRunIsland({ expandDetails: true }); } },
    { icon: 'sliders', label: t('chat.runtime_settings'), run: () => { closeChatFrostedMenu(); openNativeTaskSettingsFromMenu(); } },
    { icon: 'new-chat', label: t('quick.new_chat'), run: () => { closeChatFrostedMenu(); openChatOverlay({ startNew: true }); } },
    ...(activeSess ? [
      { icon: 'edit', label: t('quick.rename_chat'), run: () => { closeChatFrostedMenu(); openRenameSessionSheet(activeSess); } },
      {
        icon: 'copy',
        label: t('quick.copy_id'),
        run: async () => {
          closeChatFrostedMenu();
          try { await navigator.clipboard.writeText(activeSess.id); showToast(t('sessions.copied_id')); } catch {}
        },
      },
      { icon: 'refresh', label: t('quick.compact'), run: () => { closeChatFrostedMenu(); void chatController?.compactSession?.(); } },
    ] : []),
    { icon: 'monitor', label: t('quick.switch_computer'), run: () => { closeChatFrostedMenu(); openComputerSwitcherSheet(); } },
  ];

  const appendMenuRow = (item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'menuitem';
    btn.className = `frosted-menu-item${item.danger ? ' is-danger' : ''}`;
    btn.append(createIconSvg(item.icon, 18), document.createTextNode(item.label));
    btn.addEventListener('click', () => { void item.run(); });
    menu.appendChild(btn);
  };

  for (const item of items) appendMenuRow(item);

  if (activeSess) {
    const div = document.createElement('div');
    div.className = 'frosted-menu-divider';
    menu.appendChild(div);
    appendMenuRow({
      icon: 'trash',
      label: t('quick.delete_chat'),
      danger: true,
      run: async () => {
        closeChatFrostedMenu();
        await deleteSessionById(activeSess.id);
      },
    });
  }

  state.chatMenuOpen = true;
  if (els.chatMenuBackdrop) els.chatMenuBackdrop.hidden = false;
  menu.hidden = false;
  els.chatQuickActionsBtn?.setAttribute('aria-expanded', 'true');
  pushHistoryLayer('chat-menu');
}

// ---- Desktop Command Palette (Ctrl/Cmd + K) ----
function openCommandPalette() {
  els.cmdPaletteInput.value = '';
  els.cmdPaletteOverlay.hidden = false;
  state.cmdOpen = true;
  syncAppShellAttributes();
  renderCommandPalette('');
  pushHistoryLayer('cmd');
  requestAnimationFrame(() => els.cmdPaletteInput.focus());
}

function closeCommandPalette() {
  if (!state.cmdOpen) return;
  els.cmdPaletteOverlay.hidden = true;
  state.cmdOpen = false;
  syncAppShellAttributes();
}

function renderCommandPalette(rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  els.cmdPaletteResults.replaceChildren();
  const entries = [];

  // Quick commands
  entries.push(
    { icon: 'new-chat', title: t('quick.new_chat'), sub: state.activeComputer?.alias || '', run: () => openChatOverlay({ startNew: true }) },
    { icon: 'home', title: t('quick.home'), sub: t('nav.home'), run: () => selectTab('home') },
    { icon: 'usage', title: t('quick.usage'), sub: t('settings.usage_sub'), run: () => openSettingsSubpage('usage') },
    { icon: 'palette', title: t('settings.theme'), sub: t(`theme.${state.theme}`), run: () => openSettingsSubpage('theme') },
  );

  for (const c of state.computers) {
    entries.push({
      icon: 'monitor',
      title: `${t('island.switch_computer')}: ${c.alias || c.instanceId}`,
      sub: c.online ? t('home.badge.online') : t('home.badge.offline'),
      run: () => { void connectToComputer(c, { openChatAfter: true }); },
    });
  }
  for (const p of state.projects) {
    entries.push({
      icon: 'folder',
      title: p.name,
      sub: p.folder || '',
      run: () => { state.selectedProjectId = p.id; selectTab('sessions'); },
    });
  }
  for (const s of state.sessions.slice(0, 30)) {
    entries.push({
      icon: 'chat',
      title: s.title,
      sub: formatRelativeTime(s.updatedMs),
      run: () => openChatOverlay({ sessionId: s.id, sessionTitle: s.title }),
    });
  }

  const filtered = q
    ? entries.filter((e) => e.title.toLowerCase().includes(q) || e.sub.toLowerCase().includes(q))
    : entries.slice(0, 12);

  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'muted-copy';
    empty.style.padding = '16px';
    empty.textContent = t('cmd.empty');
    els.cmdPaletteResults.appendChild(empty);
    return;
  }

  for (const item of filtered.slice(0, 16)) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'list-row-btn';
    row.style.borderRadius = '12px';
    const badge = document.createElement('span');
    badge.className = 'row-icon-badge';
    badge.appendChild(createIconSvg(item.icon, 17));
    const copy = document.createElement('span');
    copy.className = 'row-copy';
    const titleEl = document.createElement('span');
    titleEl.className = 'row-title';
    titleEl.textContent = item.title;
    const s = document.createElement('span');
    s.className = 'row-subtitle';
    s.textContent = item.sub;
    copy.append(titleEl, s);
    row.append(badge, copy);
    row.addEventListener('click', () => {
      closeCommandPalette();
      item.run();
    });
    els.cmdPaletteResults.appendChild(row);
  }
}

// ---- Google Sign-In Resilient Loader & Auth Views ----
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
      } else if (!forceFresh && script.dataset.ragentFailed === '1') {
        attachScript(true);
        return;
      }
      script.addEventListener('load', () => {
        if (!checkReady()) {
          setTimeout(() => {
            if (!checkReady()) finish(reject, new Error('google.accounts.id unavailable'));
          }, 500);
        }
      }, { once: true });
      script.addEventListener('error', () => {
        script.dataset.ragentFailed = '1';
        if (!forceFresh) {
          attachScript(true);
          return;
        }
        finish(reject, new Error('gsi/client network or CSP blocked'));
      }, { once: true });
    };
    pollTimer = setInterval(checkReady, 80);
    timeoutTimer = setTimeout(() => {
      if (!checkReady()) {
        if (!window.google?.accounts?.id) {
          attachScript(true);
        }
        finish(reject, new Error('gsi/client load timed out'));
      }
    }, timeoutMs);
    attachScript(false);
    checkReady();
  });
}

function showTopLevelScreen(screen) {
  els.loadingView.hidden = screen !== 'loading';
  els.loginView.hidden = screen !== 'login';
  els.appShell.hidden = screen !== 'app';
}

function selectRagentAuthMode(mode = 'login') {
  els.loginError.textContent = '';
  const hasRegister = Boolean(state.currentChallenge?.registrationEnabled);
  const hasReset = Boolean(state.currentChallenge?.ragentPasswordEnabled && state.currentChallenge?.registrationEnabled);
  const resolvedMode = (mode === 'register' && hasRegister) || (mode === 'reset' && hasReset) ? mode : 'login';
  for (const btn of els.ragentAuthTabs.querySelectorAll('.auth-mode-tab')) {
    const active = btn.dataset.authTab === resolvedMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
  els.passwordLoginForm.hidden = resolvedMode !== 'login';
  els.registerForm.hidden = resolvedMode !== 'register';
  els.resetPasswordForm.hidden = resolvedMode !== 'reset';
}

const loginCodeResetHandlers = [];

async function showLoginView(errorMessage = '') {
  showTopLevelScreen('login');
  for (const resetFn of loginCodeResetHandlers) {
    try { resetFn(); } catch {}
  }
  els.horizonAura.dataset.phase = 'idle';
  els.loginError.textContent = errorMessage;
  els.googleButtonWrap.replaceChildren();
  els.togglePasswordLoginBtn.hidden = true;
  els.passwordDivider.hidden = true;
  els.ragentAuthPanel.hidden = true;
  els.ragentAuthTabs.hidden = true;
  els.registerModeTab.hidden = true;
  els.resetModeTab.hidden = true;
  els.passwordLoginForm.hidden = true;
  els.registerForm.hidden = true;
  els.resetPasswordForm.hidden = true;

  try {
    await ensureTransport();
    state.currentChallenge = await cloudAuth.beginLoginChallenge();
    const hasGoogle = Boolean(state.currentChallenge.googleEnabled && state.currentChallenge.googleClientId);
    let googleLoaded = false;

    if (hasGoogle) {
      try {
        await loadGoogleScriptOnce();
        window.google.accounts.id.initialize({
          client_id: state.currentChallenge.googleClientId,
          nonce: state.currentChallenge.nonce,
          auto_select: false,
          callback: async (response) => {
            if (!response?.credential) return;
            els.loginError.textContent = '';
            try {
              const ch = await ensureLoginChallenge();
              if (!ch) return;
              await cloudAuth.loginWithGoogle({
                challengeId: ch.challengeId,
                nonce: ch.nonce,
                csrfToken: ch.csrfToken,
                idToken: response.credential,
                deviceIdentity: state.deviceIdentity,
              });
              await enterSignedInApp({ autoConnectLast: true });
            } catch (err) {
              els.loginError.textContent = err?.message || t('login.google_failed');
              state.currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
            }
          },
        });
        window.google.accounts.id.renderButton(els.googleButtonWrap, {
          theme: document.documentElement.dataset.resolvedScheme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          width: 300,
        });
        googleLoaded = true;
      } catch (gsiError) {
        console.error('[ragent-web-remote] Google Sign-In init failed:', gsiError);
        const detail = gsiError?.message ? ` (${gsiError.message})` : '';
        els.loginError.textContent = t('login.google_load_failed', { detail });
      }
    }

    const hasRagentAuth = Boolean(state.currentChallenge.passwordEnabled || state.currentChallenge.registrationEnabled);
    if (hasRagentAuth) {
      const hasRegister = Boolean(state.currentChallenge.registrationEnabled);
      const hasReset = Boolean(state.currentChallenge.ragentPasswordEnabled && state.currentChallenge.registrationEnabled);
      els.registerModeTab.hidden = !hasRegister;
      els.resetModeTab.hidden = !hasReset;
      els.ragentAuthTabs.hidden = !hasRegister && !hasReset;
      selectRagentAuthMode('login');
      if (googleLoaded) {
        els.togglePasswordLoginBtn.hidden = false;
        els.togglePasswordLoginBtn.textContent = t('login.use_password');
      } else {
        els.ragentAuthPanel.hidden = false;
      }
    }
  } catch (error) {
    els.loginError.textContent = error?.message || t('login.service_unavailable');
  }
}

async function enterSignedInApp({ autoConnectLast = true } = {}) {
  showTopLevelScreen('app');
  selectTab('home', { pushHistory: false });
  await refreshDirectory({ silent: false });

  if (autoConnectLast && state.computers.length > 0) {
    const searchParams = new URLSearchParams(window.location.search);
    const launchIntent = searchParams.get('intent') || '';
    const requestedSessionId = String(searchParams.get('session') || '').trim();
    const wantsNewChat = launchIntent === 'new-session';
    let lastId = '';
    try { lastId = sessionStorage.getItem(LAST_INSTANCE_KEY) || ''; } catch {}
    const match = state.computers.find((c) => c.instanceId === lastId && c.online)
      || (state.computers.filter((c) => c.online).length === 1 ? state.computers.find((c) => c.online) : null)
      || (wantsNewChat || requestedSessionId ? state.computers.find((c) => c.online) : null);
    if (match) {
      void connectToComputer(match, {
        silent: !wantsNewChat,
        openChatAfter: wantsNewChat || Boolean(requestedSessionId),
        startNew: wantsNewChat,
        initialSessionId: wantsNewChat ? '' : requestedSessionId,
      });
    }
  }
}

async function handleLogout() {
  state.connectAbort?.abort();
  state.transport?.disconnect?.({ releaseTurn: true });
  chatController?.destroy?.();
  chatController = null;
  els.nativeChatMount.replaceChildren();
  state.activeComputer = null;
  state.hasConnectedChatInstanceId = '';
  state.connStatus = 'disconnected';
  state.projects = [];
  state.sessions = [];
  state.activeSessionId = '';
  state.activeSessionTitle = '';
  state.chatOpen = false;
  syncUrlSessionState('');
  state.settingsPage = null;
  try { sessionStorage.removeItem(LAST_INSTANCE_KEY); } catch {}
  await cloudAuth.logout().catch(() => {});
  await showLoginView();
}

// ---- Event Wiring ----
function wireEvents() {
  hydrateIcons(document);
  chatAuraController = mountHorizonAura(els.chatHorizonAura);

  // Floating Mobile Glass Lens Dock
  dockController = createFloatingDockController({
    hostEl: els.bottomDockHost,
    navEl: els.bottomDockNav,
    lensEl: els.dockLens,
    fabBtn: els.dockContextActionBtn,
    fabIconEl: els.dockContextActionIcon,
    onSelectTab: (tab) => selectTab(tab),
    onContextAction: () => {
      if (state.selectedProjectId) {
        openChatOverlay({ startNew: true, projectId: state.selectedProjectId });
      } else {
        openCreateProjectSheet();
      }
    },
  });

  // Desktop Rail Navigation
  for (const btn of els.desktopRail.querySelectorAll('.rail-item')) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.navTarget;
      if (target) selectTab(target);
    });
  }
  els.railSearchBtn.addEventListener('click', () => openCommandPalette());
  els.railUsageBtn.addEventListener('click', () => openSettingsSubpage('usage'));
  els.railComputerBtn.addEventListener('click', () => openComputerSwitcherSheet());

  // Login Form
  els.togglePasswordLoginBtn.addEventListener('click', () => {
    const show = els.ragentAuthPanel.hidden;
    els.passwordDivider.hidden = !show;
    els.ragentAuthPanel.hidden = !show;
    els.togglePasswordLoginBtn.textContent = show ? t('login.hide_password') : t('login.use_password');
    if (show) {
      selectRagentAuthMode('login');
      requestAnimationFrame(() => els.loginUsername.focus());
    }
  });

  for (const btn of els.ragentAuthTabs.querySelectorAll('.auth-mode-tab')) {
    btn.addEventListener('click', () => {
      selectRagentAuthMode(btn.dataset.authTab || 'login');
    });
  }

  async function ensureLoginChallenge() {
    if (state.currentChallenge) return state.currentChallenge;
    try {
      state.currentChallenge = await cloudAuth.beginLoginChallenge();
      return state.currentChallenge;
    } catch (err) {
      els.loginError.textContent = err?.message || t('login.service_unavailable');
      return null;
    }
  }

  function wireWebCodeButton(buttonEl, emailInputEl, sendFn) {
    let cooldownTimer = null;
    loginCodeResetHandlers.push(() => {
      if (cooldownTimer) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
      }
      buttonEl.disabled = false;
      buttonEl.textContent = t('login.send_code');
    });
    buttonEl.addEventListener('click', async () => {
      if (buttonEl.disabled) return;
      const ch = await ensureLoginChallenge();
      if (!ch) return;
      const email = emailInputEl.value.trim();
      if (!email) {
        els.loginError.textContent = t('login.email_required');
        emailInputEl.focus();
        return;
      }
      els.loginError.textContent = '';
      buttonEl.disabled = true;
      try {
        const res = await sendFn({
          challengeId: ch.challengeId,
          csrfToken: ch.csrfToken,
          email,
          locale: document.documentElement.lang || '',
        });
        els.loginError.textContent = t('login.code_sent');
        let secondsLeft = Number(res?.cooldownSeconds || 60);
        buttonEl.textContent = `${secondsLeft}s`;
        if (cooldownTimer) clearInterval(cooldownTimer);
        cooldownTimer = setInterval(() => {
          secondsLeft -= 1;
          if (secondsLeft <= 0) {
            clearInterval(cooldownTimer);
            cooldownTimer = null;
            buttonEl.disabled = false;
            buttonEl.textContent = t('login.resend_code');
          } else {
            buttonEl.textContent = `${secondsLeft}s`;
          }
        }, 1000);
      } catch (error) {
        buttonEl.disabled = false;
        els.loginError.textContent = error?.message || t('login.service_unavailable');
      }
    });
  }

  wireWebCodeButton(els.sendRegisterCodeBtn, els.registerEmail, (args) => cloudAuth.sendRegisterCode(args));
  wireWebCodeButton(els.sendResetCodeBtn, els.resetEmail, (args) => cloudAuth.sendPasswordResetCode(args));

  els.passwordLoginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ch = await ensureLoginChallenge();
    if (!ch) return;
    els.passwordLoginBtn.disabled = true;
    els.loginError.textContent = '';
    try {
      await cloudAuth.loginWithPassword({
        challengeId: ch.challengeId,
        nonce: ch.nonce,
        csrfToken: ch.csrfToken,
        username: els.loginUsername.value.trim(),
        password: els.loginPassword.value,
        deviceIdentity: state.deviceIdentity,
      });
      els.loginPassword.value = '';
      await enterSignedInApp({ autoConnectLast: true });
    } catch (error) {
      els.loginError.textContent = error?.message || t('login.password_failed');
      state.currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
    } finally {
      els.passwordLoginBtn.disabled = false;
    }
  });

  els.registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ch = await ensureLoginChallenge();
    if (!ch) return;
    els.registerSubmitBtn.disabled = true;
    els.loginError.textContent = '';
    try {
      await cloudAuth.registerWithEmail({
        challengeId: ch.challengeId,
        nonce: ch.nonce,
        csrfToken: ch.csrfToken,
        email: els.registerEmail.value.trim(),
        code: els.registerCode.value.trim(),
        password: els.registerPassword.value,
        displayName: els.registerDisplayName.value.trim(),
        deviceIdentity: state.deviceIdentity,
      });
      els.registerPassword.value = '';
      await enterSignedInApp({ autoConnectLast: true });
    } catch (error) {
      els.loginError.textContent = error?.message || t('login.register_failed');
      state.currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
    } finally {
      els.registerSubmitBtn.disabled = false;
    }
  });

  els.resetPasswordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const ch = await ensureLoginChallenge();
    if (!ch) return;
    els.resetPasswordSubmitBtn.disabled = true;
    els.loginError.textContent = '';
    const resetEmail = els.resetEmail.value.trim();
    try {
      await cloudAuth.resetPasswordWithCode({
        challengeId: ch.challengeId,
        csrfToken: ch.csrfToken,
        email: resetEmail,
        code: els.resetCode.value.trim(),
        newPassword: els.resetNewPassword.value,
      });
      els.resetNewPassword.value = '';
      els.resetCode.value = '';
      selectRagentAuthMode('login');
      els.loginUsername.value = resetEmail;
      els.loginError.textContent = t('login.reset_done');
      state.currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
    } catch (error) {
      els.loginError.textContent = error?.message || t('login.reset_failed');
      state.currentChallenge = await cloudAuth.beginLoginChallenge().catch(() => null);
    } finally {
      els.resetPasswordSubmitBtn.disabled = false;
    }
  });

  // Home Controls + One UI Scroll Collapsing Header + Pull-to-Refresh
  els.homeScrollArea.addEventListener('scroll', () => {
    const collapsed = els.homeScrollArea.scrollTop > 54;
    els.homeCollapsedBar.classList.toggle('visible', collapsed);
    els.homeCollapsedBar.setAttribute('aria-hidden', collapsed ? 'false' : 'true');
  }, { passive: true });

  const refreshHomeAll = async () => {
    await refreshDirectory({ silent: true });
    await refreshRemoteCatalog({ silent: true });
    showToast(t('nav.refreshed'));
  };
  bindPullToRefresh(els.homeScrollArea, els.homePullIndicator, refreshHomeAll);
  els.homeRefreshBtn.addEventListener('click', () => { void refreshHomeAll(); });
  els.homeConnPill.addEventListener('click', () => openComputerSwitcherSheet());
  els.homeCollapsedConnPill.addEventListener('click', () => openComputerSwitcherSheet());
  els.homeUsageBtn.addEventListener('click', () => openSettingsSubpage('usage'));
  els.homeCollapsedUsageBtn.addEventListener('click', () => openSettingsSubpage('usage'));

  // Sessions Controls + Pull-to-Refresh
  bindPullToRefresh(els.sessionsScrollArea, els.sessionsPullIndicator, () => refreshRemoteCatalog({ silent: true }));
  els.sessionsComputerPill.addEventListener('click', () => openComputerSwitcherSheet());
  els.desktopNewChatBtn.addEventListener('click', () => openChatOverlay({ startNew: true }));
  els.projectBackBtn.addEventListener('click', () => {
    state.selectedProjectId = null;
    renderSessionsSurface();
  });
  els.projectSettingsBtn.addEventListener('click', () => {
    const selectedProj = state.projects.find((p) => p.id === state.selectedProjectId);
    if (selectedProj) openProjectSettingsSheet(selectedProj);
    else openChatOverlay({ startNew: true, projectId: state.selectedProjectId || '' });
  });
  els.sessionsSearchInput.addEventListener('input', () => {
    state.searchQuery = els.sessionsSearchInput.value;
    renderSessionsSurface();
  });
  els.sessionsSearchClearBtn.addEventListener('click', () => {
    state.searchQuery = '';
    els.sessionsSearchInput.value = '';
    renderSessionsSurface();
    els.sessionsSearchInput.focus();
  });

  // Chat Overlay, In-Place Morphing RunDetailsIsland & Anchored AgentoFrostedMenu
  els.chatBackBtn.addEventListener('click', () => {
    closeChatFrostedMenu();
    closeRunIsland();
    exitChatOverlay();
  });
  els.runIslandPill.addEventListener('click', () => openRunIsland());
  els.runIslandBackdrop.addEventListener('click', () => closeRunIsland());
  els.chatQuickActionsBtn.addEventListener('click', () => openChatFrostedMenu());
  els.chatMenuBackdrop?.addEventListener('click', () => closeChatFrostedMenu());
  els.chatEmptyPrimaryBtn.addEventListener('click', () => {
    const first = state.computers.find((c) => c.online);
    if (first) void connectToComputer(first, { openChatAfter: true });
  });
  els.chatEmptySecondaryBtn.addEventListener('click', () => openComputerSwitcherSheet());

  // Settings Subpage Back
  els.settingsSubpageBackBtn.addEventListener('click', () => {
    state.settingsPage = null;
    els.settingsDetailMount.dataset.detailToken = String(++state.settingsDetailToken);
    renderSettingsSurface();
    syncAppShellAttributes();
  });

  // Sheets & Connecting Overlay
  els.sheetBackdrop.addEventListener('click', () => closeSheet());
  els.sheetCloseBtn.addEventListener('click', () => closeSheet());
  els.cancelConnectBtn.addEventListener('click', () => {
    state.connectAbort?.abort();
    state.connectGeneration += 1;
    state.transport?.disconnect?.({ releaseTurn: true, silent: true });
    els.connectingOverlay.hidden = true;
    state.connStatus = 'disconnected';
    updateConnectionIndicators();
    updateHorizonAura();
    syncAppShellAttributes();
  });

  // Command Palette
  els.cmdPaletteBackdrop.addEventListener('click', () => closeCommandPalette());
  els.cmdPaletteInput.addEventListener('input', () => renderCommandPalette(els.cmdPaletteInput.value));

  // Global Keyboard Shortcuts (Desktop productivity)
  window.addEventListener('keydown', (e) => {
    if (els.appShell.hidden) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.cmdOpen) closeCommandPalette();
      else openCommandPalette();
    } else if (mod && e.key.toLowerCase() === 'n' && state.connStatus === 'ready') {
      e.preventDefault();
      openChatOverlay({ startNew: true });
    } else if (e.key === 'Escape') {
      if (state.cmdOpen) closeCommandPalette();
      else if (state.chatMenuOpen) closeChatFrostedMenu();
      else if (state.islandExpanded) closeRunIsland();
      else if (state.sheetOpen) closeSheet();
    }
  });

  // Cross-tab storage sync
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY) {
      state.theme = applyShellTheme(event.newValue || 'system', { persist: false });
      if (state.tab === 'settings') renderSettingsSurface();
    } else if (event.key === LANGUAGE_STORAGE_KEY) {
      state.language = applyShellLanguage(event.newValue || 'auto', { persist: false });
      applyLocaleRefresh();
    }
  });

  // System color-scheme changes & Responsive breakpoint transitions
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', () => {
    if (state.theme === 'system') applyShellTheme('system', { persist: false });
  });
  let wasDesktop = isDesktop();
  window.addEventListener('resize', () => {
    const nowDesktop = isDesktop();
    if (nowDesktop !== wasDesktop) {
      wasDesktop = nowDesktop;
      if (nowDesktop && state.tab === 'settings' && !state.settingsPage) {
        state.settingsPage = 'account';
      }
      renderCurrentTab();
      syncAppShellAttributes();
    }
  });
}

function applyLocaleRefresh() {
  setLocale(state.language);
  applyStaticI18n(document);
  updateConnectionIndicators();
  chatController?.rerenderLocale?.();
  if (state.islandExpanded) renderRunIslandBody();
  if (state.chatMenuOpen) closeChatFrostedMenu();
  renderCurrentTab();
}

// ---- Bootstrap ----
async function bootstrap() {
  setLocale(state.language);
  applyStaticI18n(document);
  applyShellTheme(state.theme, { persist: false });
  wireEvents();
  showTopLevelScreen('loading');
  await ensureTransport();
  const session = await cloudAuth.getSession().catch(() => null);
  if (!session?.authenticated) {
    await showLoginView();
    return;
  }
  await enterSignedInApp({ autoConnectLast: true });
}

void bootstrap();
