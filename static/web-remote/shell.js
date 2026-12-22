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
import { closeVerification, expiredLogin, renderSecuritySettings, usePasskey, verificationError, verifyLogin } from './account-security.js';
import { securityText } from './account-security-text.js';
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
import { assistantUnavailableKey, createAssistant, speechEnabled, toggleSpeech } from './assistant.js';
import { mountHorizonAura } from './horizon-aura.js';
import { applyStaticI18n, setLocale, t } from './i18n.js';
import { configureWelcome, openWelcomeGuide } from './onboarding.js';
import { view, control, group, empty, projectHeader, projectGroup, sessionGroup } from './workbench-ui.js';

const LAST_INSTANCE_KEY = 'ragent.webRemote.lastInstanceId';
const AUTH_EPOCH_STORAGE_KEY = 'ragent.webRemote.authEpoch';
const DESKTOP_BREAKPOINT = 1140;
const STAGES = [
  'creating_rendezvous',
  'authorizing_join',
  'waiting_computer',
  'connecting_webrtc',
  'negotiating_capabilities',
];

const isLocalHostMode = Boolean(window.__RAGENT_LOCAL_HOST__);
const accountIntent = () => !isLocalHostMode && new URLSearchParams(location.search).get('intent') === 'account-security';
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
  homeConnPill: document.getElementById('homeConnPill'),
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
  sheetSurface: document.getElementById('sheetSurface'),
  sheetBackdrop: document.getElementById('sheetBackdrop'),
  sheetTitle: document.getElementById('sheetTitle'),
  sheetSubtitle: document.getElementById('sheetSubtitle'),
  sheetCloseBtn: document.getElementById('sheetCloseBtn'),
  sheetBody: document.getElementById('sheetBody'),
  conversationMenu: document.getElementById('chatFrostedMenu'),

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
  accountOpaqueId: '',
  transport: null,
  currentChallenge: null,
  connectAbort: null,
  realtimeUnsub: null,

  // Cloud directory
  allDevices: [],
  computers: [],
  clientDevices: [],
  directoryLoaded: false,
  directoryGeneration: 0,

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
  voiceListening: false,
  settingsPage: null,
  settingsTrail: [],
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
  capabilityGeneration: 0,
  explicitNewChat: false,
};

let refreshCatalogTimer = null;
let dockController = null;
let chatAuraController = null;
let assistant;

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

function catalogTime(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  const ms = typeof value === 'number' ? value : /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  return ms > 0 && Number.isFinite(new Date(ms).getTime()) ? ms : 0;
}

const CATALOG_WORKING = new Set(['running', 'working', 'streaming', 'active', 'queued', 'accepted', 'starting', 'preparing']);
const CATALOG_WAITING = new Set(['waiting_user', 'waiting', 'waiting_approval', 'awaiting_approval', 'awaiting_decision']);
const CATALOG_TERMINAL = new Set(['done', 'completed', 'complete', 'failed', 'error', 'cancelled', 'canceled']);

function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || raw.sessionId || '').trim();
  if (!id) return null;
  const runState = String(raw.activity?.run?.state || raw.activity?.state || '').trim().toLowerCase();
  const sessionState = String(raw.status || raw.runStatus || raw.state || '').trim().toLowerCase();
  const workflowState = String(raw.workflowState || '').trim().toLowerCase();
  // A session may have started the next turn while its last run still shows
  // a terminal state. Ignore that stale run and non-actionable idle snapshots.
  const preferRun = CATALOG_WORKING.has(runState)
    || (CATALOG_TERMINAL.has(runState) && !CATALOG_WORKING.has(sessionState));
  const statusRaw = preferRun ? runState : sessionState || workflowState || runState;
  const attentionKind = String(raw.attentionKind || '').trim().toLowerCase();
  const waitingAction = String(raw.waitingAction || attentionKind || raw.activity?.run?.kind || '').trim().toLowerCase();
  const hasApproval = Boolean(
    raw.pendingApproval
    || Number(raw.pendingApprovals) > 0
    || raw.waitingAction
    || attentionKind === 'approval'
    || attentionKind === 'question'
    || attentionKind === 'reply'
    || attentionKind === 'waiting_user'
    || CATALOG_WAITING.has(workflowState)
    || CATALOG_WAITING.has(sessionState)
    || CATALOG_WAITING.has(runState)
    || runState.includes('approval')
    || sessionState.includes('approval'),
  );
  const isRunning = !hasApproval && CATALOG_WORKING.has(statusRaw);
  const isFailed = statusRaw === 'failed' || statusRaw === 'error' || attentionKind === 'failed' || attentionKind === 'error';
  const rawUpdated = raw.updatedAt || raw.lastActivityAt || raw.lastEventAt || raw.lastMessageAt || raw.createdAt || raw.created || '';
  const updatedMs = catalogTime(rawUpdated);
  const reviewedMs = catalogTime(raw.lastReviewedAt);
  const assistantMs = catalogTime(raw.lastAssistantMessageAt);
  // A missing review timestamp means never reviewed. Only an actual assistant
  // message can set the unread dot; metadata and activity changes cannot.
  const unread = !isRunning && assistantMs > reviewedMs && (raw.lastReviewedAt == null || reviewedMs > 0);
  return {
    id,
    title: String(raw.title || raw.name || t('chat.untitled')).trim() || t('chat.untitled'),
    projectId: String(raw.projectId || '').trim(),
    folder: String(raw.folder || raw.rootPath || raw.cwd || '').trim(),
    pinned: Boolean(raw.pinned),
    status: hasApproval ? 'waiting' : isRunning ? 'running' : isFailed ? 'failed' : 'completed',
    question: ['question', 'reply', 'waiting_user'].includes(waitingAction)
      || (workflowState === 'waiting_user' && waitingAction !== 'approval'),
    cancelled: statusRaw === 'cancelled' || statusRaw === 'canceled',
    members: Number(raw.teamMemberCount || raw.team?.members?.length || 0),
    updatedMs,
    activityMs: catalogTime(raw.lastActivityAt) || catalogTime(raw.lastEventAt) || updatedMs,
    latestSeq: Number(raw.latestSeq) || 0,
    assistantMs,
    reviewedMs,
    unread,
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
    onOpenRunDetails: () => openRunIsland({ expandDetails: true }),
    onReport: openFeedback,
    onOpenComputerSwitcher: () => openComputerSwitcherSheet(),
    onCreateProject: (onCreated) => openCreateProjectSheet(onCreated),
    getTransport: () => state.transport,
    getActiveComputer: () => state.activeComputer,
    getRuntimeOwner: () => cloudAuth.session?.account?.accountId || (isLocalHostMode ? 'local' : ''),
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
      if (info.projectId !== undefined) state.activeChatProjectId = info.projectId;
      if (info.sessionId) state.explicitNewChat = false;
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
    onReplySeen: markSessionReviewed,
    onToast: (msg) => showToast(msg),
    onOpenSheet: (cfg) => openSheet(cfg),
    onCloseSheet: () => closeSheet(),
    onConfigureAI: (family = '') => {
      // Keep the editor and its draft mounted. The sheet owns one history entry,
      // so cancelling setup goes straight back to the task being composed.
      if (state.connStatus !== 'ready' || !state.transport?.isRealtimeConnected?.()) return openComputerSwitcherSheet();
      const generation = state.connectGeneration;
      const session = state.activeSessionId;
      const isCurrent = () => generation === state.connectGeneration && session === state.activeSessionId;
      renderModelProvidersPage({
        mount: document.createDocumentFragment(), actionsEl: document.createDocumentFragment(),
        initialAgentType: family, firstSetup: true, isCurrent,
        computerName: state.activeComputer?.alias || state.activeComputer?.instanceId || '',
        transport: state.transport, connected: true, openSheet, closeSheet, showToast,
        onRuntimeChanged: () => { if (isCurrent()) void chatController?.refreshRuntimeCatalog?.(); },
        onProviderSaved(saved) {
          if (!isCurrent()) return;
          void chatController?.useConfiguredProvider?.(saved);
        },
      });
    },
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
  const totalSec = Math.floor(n / 1000);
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
  const body = els.runIslandBody;
  if (!body) return;
  const scroll = body.querySelector('.run-island-scroll')?.scrollTop || 0;
  const handleFocused = document.activeElement?.classList.contains('island-handle-hit');
  const mount = view('div', 'run-island-scroll');
  body.replaceChildren(mount);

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
  if (runDetails.awaitingReply) {
    dotClass = 'waiting';
    statusText = t('chat.question.pending');
    detailCopy = t('chat.question.title');
  } else if (rs === 'waiting' || runDetails.pendingApprovals.length > 0) {
    dotClass = 'waiting';
    statusText = t('island.waiting_approval');
    detailCopy = t('island.detail.approval');
  } else if (rs === 'running') {
    dotClass = 'running';
    statusText = t('island.processing');
    detailCopy = runDetails.liveProgressText
      || t('island.detail.working');
  } else if (rs === 'failed') {
    dotClass = 'error';
    statusText = t('island.failed');
    detailCopy = t('island.detail.failed');
  } else if (rs === 'cancelled') {
    statusText = detailCopy = t('chat.plan.state.cancelled');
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
      qRow.append(swBtn, reBtn);
      if (!isLocalHostMode) qRow.append(bindBtn);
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
        empty.textContent = rs === 'running' && runDetails.liveProgressText
          ? runDetails.liveProgressText : t('island.no_trace');
        panel.appendChild(empty);
      } else {
        const list = document.createElement('div');
        list.className = 'island-trace-list';
        for (const step of runDetails.stepTraces.slice(-12)) {
          const row = document.createElement('div');
          row.className = 'island-trace-row';
          row.dataset.type = step.type;
          row.dataset.state = step.status;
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
  body.appendChild(handleBtn);
  if (scroll) mount.scrollTop = scroll;
  if (handleFocused) handleBtn.focus({ preventScroll: true });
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

  const draft = !state.activeSessionId;
  if (els.chatPane.dataset.draft !== String(draft)) {
    els.chatBackBtn.querySelector('.chat-side-disc').replaceChildren(createIconSvg(draft ? 'chevron-left' : 'arrow-left', 24));
  }
  els.chatPane.dataset.draft = String(draft);
  els.chatQuickActionsBtn.hidden = draft;
  els.runIslandPill.disabled = draft;
  const rawTitle = (state.activeSessionTitle || '').trim();
  const isNewTitle = !rawTitle || rawTitle === 'New session' || rawTitle === 'Session';
  els.islandTitle.textContent = isNewTitle ? t('chat.new_conversation') : rawTitle;

  const showActiveDot = !draft && !state.islandExpanded && (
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
  const projId = activeSess?.projectId ?? state.activeChatProjectId ?? '';
  const projName = state.activeProjectName || state.projects.find((p) => p.id === projId)?.name || '';
  const hostName = comp ? (comp.alias || comp.instanceId) : '';
  const statusSubtitle = isReconnecting
    ? (state.connOffline ? t('connect.status.offline_waiting') : t('connect.status.reconnecting'))
    : hostName;
  const subtitleParts = [projName, statusSubtitle].filter(Boolean);
  const subtitleText = subtitleParts.join(' · ');
  if (els.islandSubtitle.title !== subtitleText) {
    els.islandSubtitle.title = subtitleText;
    els.islandSubtitle.replaceChildren();
    if (projName) {
      const project = document.createElement('bdi');
      project.textContent = projName;
      els.islandSubtitle.append(project);
    }
    if (projName && statusSubtitle) els.islandSubtitle.append(' · ');
    if (statusSubtitle) {
      const host = document.createElement('span');
      const name = document.createElement('bdi');
      name.textContent = statusSubtitle;
      host.append(name);
      els.islandSubtitle.append(host);
    }
  }
  els.islandSubtitle.hidden = draft || !subtitleText;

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
let welcomeFlow;
function pushHistoryLayer(layer) {
  try {
    window.history.pushState({ ragentLayer: layer, t: Date.now() }, '');
  } catch {}
}

window.addEventListener('popstate', () => {
  if (document.querySelector('dialog[open]')) {
    document.querySelector('dialog[open]').requestClose?.();
    return;
  }
  if (state.cmdOpen) {
    closeCommandPalette();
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
  if (!els.loginView.hidden) {
    welcomeFlow?.back(true);
    return;
  }
  if (state.tab === 'home' && assistant?.dismiss()) return;
  if (state.tab === 'sessions' && chatController?.dismissOverlay?.()) return;
  if (state.tab === 'sessions' && state.chatOpen && !isDesktop()) {
    exitChatOverlay({ fromPopstate: true });
    return;
  }
  if (state.tab === 'sessions' && state.selectedProjectId) {
    state.selectedProjectId = null;
    renderSessionsSurface();
    updateDockContextAction();
    return;
  }
  if (state.tab === 'settings' && state.settingsPage && (state.settingsTrail.length || !isDesktop())) {
    leaveSettingsPage();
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
  els.loginView.inert = modalBlocking;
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
    chatController?.setPaneVisible(!chatOccluded);
    if (!modalBlocking && !chatOccluded) chatController?.checkVisibleReply();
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
  dockController?.setContextAction(null);
}

function selectTab(nextTab, { pushHistory = true } = {}) {
  const prevRank = TAB_RANK[state.tab] ?? 1;
  const nextRank = TAB_RANK[nextTab] ?? 1;
  const enterOffset = nextRank >= prevRank ? '18px' : '-18px';
  if (state.tab === 'home' && nextTab !== 'home') assistant?.leave();
  if (nextTab !== 'settings') {
    if (state.settingsPage === 'account-security') closeVerification();
    state.settingsPage = null;
    state.settingsTrail.length = 0;
    els.settingsDetailMount.dataset.detailToken = String(++state.settingsDetailToken);
  }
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

  if (nextTab === 'home') {
    if (prevRank !== TAB_RANK.home) assistant?.resume();
    renderHomeSurface();
  } else if (nextTab === 'sessions') renderSessionsSurface();
  else if (nextTab === 'settings') {
    if (isDesktop() && !state.settingsPage) state.settingsPage = 'account';
    renderSettingsSurface();
  }

  syncAppShellAttributes();
  if (pushHistory) pushHistoryLayer(`tab:${nextTab}`);
}

function openChatOverlay({ sessionId = '', sessionTitle = '', startNew = false, projectId = '', runtime = null, initialText = '' } = {}) {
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
    ctrl.startNewSession(projectId || '', { ...runtime, initialText });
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

function leaveSettingsPage() {
  if (state.settingsPage === 'files' && state.filesLocation?.directory) {
    state.filesLocation.directory = state.filesLocation.directory.split('/').slice(0, -1).join('/');
    renderSettingsDetail('files');
    return;
  }
  if (state.settingsPage === 'account-security') closeVerification();
  const back = state.settingsTrail.pop();
  state.settingsPage = back?.page || null;
  els.settingsDetailMount.dataset.detailToken = String(++state.settingsDetailToken);
  if (back?.origin && back.origin !== 'settings') {
    selectTab(back.origin, { pushHistory: false });
    return;
  }
  renderSettingsSurface();
  const page = state.settingsPage ? els.settingsDetailPane : document.getElementById('settingsOverviewPane');
  if (back?.scroll) document.getElementById('settingsDetailScroll').scrollTop = back.scroll;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    page.animate([{ transform: 'translateX(-18px)', opacity: .62 }, { transform: 'none', opacity: 1 }],
      { duration: 270, easing: 'cubic-bezier(.2,.75,.2,1)' });
  }
}

function openSettingsSubpage(pageId, { pushHistory = true } = {}) {
  const scroll = document.getElementById('settingsDetailScroll');
  const changed = pageId !== state.settingsPage;
  if (changed) {
    state.settingsTrail.push({ origin: state.tab, page: state.settingsPage, scroll: scroll.scrollTop });
  }
  if (pageId === 'files' && (changed || state.filesInitialWorkspace)) {
    state.filesLocation = { root: state.filesInitialWorkspace || '', directory: '' };
    state.filesInitialWorkspace = '';
  }
  state.settingsPage = pageId;
  if (state.tab !== 'settings') selectTab('settings', { pushHistory: false });
  else renderSettingsSurface();
  scroll.scrollTop = 0;
  if (changed && pageId === 'computers' && !isLocalHostMode) {
    void refreshDirectory({ silent: true });
  }
  if (pushHistory && changed) pushHistoryLayer('settings:' + pageId);
}

// ---- Sheet / Modal Helper ----
let sheetOpener = null;
function trapTab(event, surface) {
  const controls = [...surface.querySelectorAll('button, input, textarea, select, a[href], [tabindex], [contenteditable]')]
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[hidden],[inert]')
      && el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
  const current = controls.indexOf(document.activeElement);
  if (current >= 0 && (event.shiftKey ? current > 0 : current < controls.length - 1)) return;
  event.preventDefault();
  (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
}

function openSheet({ title, subtitle = '', renderBody, content = els.sheetBody, onClose = null }) {
  const replacing = state.sheetOpen;
  if (!replacing && !els.sheetOverlay.contains(document.activeElement)) sheetOpener = document.activeElement;
  els.sheetOverlay.inert = false;
  els.sheetOverlay.getAnimations().forEach(animation => animation.cancel());
  els.sheetSurface.getAnimations().forEach(animation => animation.cancel());
  if (state.sheetOpen && typeof state.sheetOnClose === 'function') {
    const prevOnClose = state.sheetOnClose;
    state.sheetOnClose = null;
    try { prevOnClose(); } catch {}
  }
  stopActiveQrStream();
  els.sheetTitle.textContent = title || '';
  els.sheetSubtitle.textContent = subtitle || '';
  els.sheetSubtitle.hidden = !subtitle;
  for (const container of [els.sheetBody, els.conversationMenu]) {
    container.replaceChildren();
    container.hidden = container !== content;
    container.scrollTop = 0;
  }
  els.chatQuickActionsBtn.setAttribute('aria-expanded', String(content === els.conversationMenu));
  state.sheetOnClose = typeof onClose === 'function' ? onClose : null;
  if (typeof renderBody === 'function') renderBody(content);
  hydrateIcons(content);
  els.sheetOverlay.hidden = false;
  state.sheetOpen = true;
  syncAppShellAttributes();
  els.sheetCloseBtn.focus({ preventScroll: true });
  if (!replacing) pushHistoryLayer('sheet');
}

function closeSheet() {
  stopActiveQrStream();
  const onClose = state.sheetOnClose;
  state.sheetOnClose = null;
  if (typeof onClose === 'function') {
    try { onClose(); } catch {}
  }
  if (!state.sheetOpen) return;
  state.sheetOpen = false;
  els.sheetOverlay.inert = true;
  els.chatQuickActionsBtn.setAttribute('aria-expanded', 'false');
  const done = () => { if (!state.sheetOpen) els.sheetOverlay.hidden = true; };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) done();
  else {
    els.sheetSurface.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(32px)' }], {duration: 180, easing: 'ease-in', fill: 'forwards'});
    els.sheetOverlay.animate([{ opacity: 1 }, { opacity: 0 }], 180).onfinish = done;
  }
  syncAppShellAttributes();
  if (sheetOpener?.isConnected) sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
}

// ---- Remote Catalog & Policy Fetching ----
async function refreshDirectory({ silent = false } = {}) {
  const generation = ++state.directoryGeneration;
  try {
    const dir = await cloudAuth.listDevices();
    if (generation !== state.directoryGeneration) return;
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
    if (silent && state.tab === 'settings' && state.settingsPage && state.settingsPage !== 'computers') renderSettingsOverview();
    else renderCurrentTab();
  } catch (err) {
    if (generation !== state.directoryGeneration) return;
    if (err?.status === 401) {
      clearSignedInState();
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
      if (typeof data?.hasArchived === 'boolean') state.hasArchived = data.hasArchived;
      state.sessions = list
        .filter((session) => !chatController?.isDraftSession(session?.id || session?.sessionId, targetInstanceId, session?.latestSeq))
        .map(normalizeSession).filter(Boolean);
      chatController?.checkVisibleReply();
    }
  } catch (err) {
    if (gen !== state.catalogGeneration) return;
    if (!silent) showToast(err?.message || t('sessions.sync_failed'));
  } finally {
    if (gen === state.catalogGeneration) {
      state.catalogLoading = false;
      updateHorizonAura();
      // Session invalidations must not reset an open provider form or folder.
      if (silent && state.tab === 'settings' && state.settingsPage) renderSettingsOverview();
      else renderCurrentTab();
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
  const generation = state.connectGeneration;
  try {
    const [polRes, rulesRes] = await Promise.all([
      state.transport.fetch('/api/account-policy', { method: 'GET', lane: 'bg' }).catch(() => null),
      state.transport.fetch('/api/account-policy/mcp-rules', { method: 'GET', lane: 'bg' }).catch(() => null),
    ]);
    const policy = polRes?.ok && await polRes.json().catch(() => ({}));
    const rules = rulesRes?.ok && await rulesRes.json().catch(() => ({}));
    if (generation !== state.connectGeneration) return;
    if (policy) state.accountPolicy = policy.policy?.permissionPolicy || 'full-auto';
    if (rules) state.accountPolicyMcpRules = Array.isArray(rules.rules) ? rules.rules : [];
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

// A recovered channel can be backed by a restarted host, or a refreshed
// credential. Never apply the previous channel's answer to a different host.
async function refreshConnectionCapabilities() {
  const request = ++state.capabilityGeneration;
  const generation = state.connectGeneration;
  const signal = state.connectAbort?.signal;
  let capabilities;
  try {
    const response = await state.transport.fetch('/api/capabilities', { method: 'GET', signal });
    if (response.ok) capabilities = await response.json();
  } catch {}
  if (signal?.aborted || generation !== state.connectGeneration || request !== state.capabilityGeneration ||
      state.connStatus !== 'ready') return;
  state.capabilities = capabilities || {};
  if (state.tab === 'home' || (state.tab === 'settings' && state.settingsPage === 'assistant')) renderCurrentTab();
}

function broadcastAuthEpoch(accountOpaqueId = '') {
  try {
    localStorage.setItem(AUTH_EPOCH_STORAGE_KEY, JSON.stringify({
      accountOpaqueId: String(accountOpaqueId || ''),
      at: Date.now(),
    }));
  } catch {}
}

async function ensureTransport({ accountOpaqueId = state.accountOpaqueId, knownLegacyDeviceId = '' } = {}) {
  if (!isLocalHostMode && !state.deviceIdentity && accountOpaqueId) {
    state.deviceIdentity = await loadOrCreateBrowserDeviceIdentity({
      accountOpaqueId,
      knownLegacyDeviceId,
    });
  }
  if (state.transport && !isLocalHostMode && state.deviceIdentity
    && state.transport.deviceIdentity?.deviceId !== state.deviceIdentity.deviceId) {
    state.transport.disconnect?.({ releaseTurn: true, silent: true });
    state.transport = null;
  }
  if (!state.transport) {
    if (!isLocalHostMode && !state.deviceIdentity) return;
    const onAuthRequired = () => {
      clearSignedInState();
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
        if (event.recovered || event.renewed) {
          if (event.recovered && state.capabilities?.assistantHome) state.capabilities = null;
          void refreshConnectionCapabilities();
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
    assistant?.reset();
    state.hasArchived = false;
    state.accountPolicy = null;
    state.accountPolicyMcpRules = [];
    state.accountPolicyLoaded = false;
    state.projects = [];
    state.sessions = [];
    state.selectedProjectId = null;
    state.filesInitialWorkspace = '';
    state.filesLocation = null;
    state.settingsTrail.length = 0;
    state.activeProjectName = '';
    state.activeChatProjectId = '';
    syncUrlSessionState('');
    state.activeSessionId = '';
    state.activeSessionTitle = '';
    state.explicitNewChat = Boolean(startNew);
  } else if (startNew) {
    state.explicitNewChat = true;
  }

  state.activeComputer = computer;
  // Invalidate the previous draft without reading its transport into the new target.
  if (switchingInstance) chatController?.resetForDevice();
  state.capabilities = null;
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
    // null means negotiation is pending. Missing capabilities after negotiation
    // must deny assistant access without blocking ordinary chats on older hosts.
    state.capabilities = capabilities || {};
    state.connPathInfo = pathInfo || null;
    state.connStatus = 'ready';
    state.connOffline = false;
    state.connReconnectAttempt = 0;
    state.hasConnectedChatInstanceId = computer.instanceId;
    if (!capabilities) void refreshConnectionCapabilities();
    try { sessionStorage.setItem(LAST_INSTANCE_KEY, computer.instanceId); } catch {}
    els.connectingOverlay.hidden = true;

    // Mount native Android-parity ChatSurface (zero iframe!)
    const ctrl = ensureChatController();
    if (switchingInstance) {
      state.activeSessionId = '';
      state.activeSessionTitle = '';
      if (!openChatAfter && state.explicitNewChat) ctrl.startNewSession();
    }

    updateConnectionIndicators();
    updateHorizonAura();
    syncAppShellAttributes();

    const explicitInitialSessionId = !startNew ? String(initialSessionId || '').trim() : '';

    void refreshRemoteCatalog({ silent: false }).then(() => {
      if (connGen !== state.connectGeneration) return;
      if (explicitInitialSessionId) return;
      // Switching a device from Home, Settings or the mobile list must not
      // load a private conversation into a hidden pane.
      if (!state.chatOpen && !isDesktop()) return;
      if (!state.activeSessionId && !state.explicitNewChat && state.sessions.length > 0) {
        const latest = [...state.sessions].sort((a, b) => b.updatedMs - a.updatedMs)[0];
        if (latest) {
          state.activeSessionId = latest.id;
          state.activeSessionTitle = latest.title;
          void ctrl.openSession(latest.id);
          updateConnectionIndicators();
        }
      } else if (!state.activeSessionId && !state.sessions.length && !state.explicitNewChat) {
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

// Loopback access permits normal chat but does not confer assistant ownership.
// Use the instance's existing password endpoint and confirm the actual capability
// after the redirect. A local /auth/me response alone is not proof of ownership.
function verifyLocalOwner() {
  if (!isLocalHostMode || state.connStatus !== 'ready') return;
  openSheet({
    title: t('assistant.verify_owner'),
    subtitle: t('assistant.owner_hint'),
    renderBody(body) {
      const form = document.createElement('form');
      form.className = 'sheet-form-stack owner-verification';
      form.method = 'post';
      form.action = '/login';
      const field = (name, type, label, autocomplete) => {
        const input = document.createElement('input');
        input.name = name;
        input.type = type;
        input.autocomplete = autocomplete;
        input.autocapitalize = 'none';
        input.required = true;
        input.placeholder = t(label);
        input.setAttribute('aria-label', input.placeholder);
        return input;
      };
      const username = field('username', 'text', 'assistant.owner_name', 'username');
      const password = field('password', 'password', 'login.password', 'current-password');
      const error = view('div', 'rg-field-note');
      error.setAttribute('role', 'alert');
      const submit = view('button', 'pill-btn pill-btn-primary rg-action', t('login.submit'));
      submit.type = 'submit';
      form.append(username, password, error, submit);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled || !isLocalHostMode) return;
        error.textContent = '';
        submit.disabled = true;
        try {
          const response = await fetch('/login', {
            method: 'POST', credentials: 'same-origin', mode: 'same-origin',
            body: new URLSearchParams(new FormData(form)),
          });
          password.value = '';
          if (!response.ok) throw new Error();
          await refreshConnectionCapabilities();
          if (!form.isConnected) return;
          if (state.capabilities?.assistantHome === true) closeSheet();
          else error.textContent = t(state.capabilities?.assistantHome === false
            ? 'login.password_failed' : 'assistant.lookup_failed');
        } catch {
          error.textContent = t('login.service_unavailable');
        } finally {
          submit.disabled = false;
          if (error.textContent) error.scrollIntoView({ block: 'nearest' });
        }
      });
      body.append(form);
    },
  });
}

// One assistant per host. Catalog/connection events must not replace a live editor.
function ensureAssistant() {
  return assistant ??= createAssistant({
    mount: els.homeBodyMount, state, cloudAuth: isLocalHostMode ? null : cloudAuth, showToast, pushHistoryLayer,
    verifyOwner: isLocalHostMode ? verifyLocalOwner : null,
    startChat: (runtime, initialText) => openChatOverlay({ startNew: true, runtime, initialText }),
    connect: () => !isLocalHostMode && !state.computers.length ? openBindNewComputerSheet() : openComputerSwitcherSheet(),
    configure: () => openSettingsSubpage('assistant'),
    openTools: () => openSettingsSubpage('harnesses'),
    newProject: () => openCreateProjectSheet(),
    openSheet, closeSheet,
  });
}

function renderHomeSurface() {
  ensureAssistant().update();
}

function showCreateMenu() {
  if (state.connStatus !== 'ready') return openComputerSwitcherSheet();
  const action = (icon, title, run) => ({ icon, title: t(title), onClick() { closeSheet(); run(); } });
  openSheet({
    title: t('sessions.create'),
    renderBody(body) {
      body.append(createSettingsGroup('', [
        action('square-pen', 'nav.new_chat', () => openChatOverlay({ startNew: true })),
        action('folder-plus', 'sessions.project', () => openCreateProjectSheet()),
        ...(!isLocalHostMode ? [action('scan-line', 'assistant.connect', openBindNewComputerSheet)] : []),
      ]));
    },
  });
}

// ---- SessionsSurface Renderer (Two-Level Projects -> Project Sessions + Search) ----
function byRecentSession(a, b) {
  return Number(b.pinned) - Number(a.pinned) || b.activityMs - a.activityMs;
}

function byProjectSession(a, b) {
  const active = s => Number(s.status === 'running' || s.status === 'waiting');
  return Number(b.pinned) - Number(a.pinned) || active(b) - active(a)
    || b.activityMs - a.activityMs || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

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
    els.projectDrillTitle.textContent = t('sessions.project');
    els.projectDrillSubtitle.hidden = true;
  }
  updateDockContextAction();

  if (state.connStatus !== 'ready') {
    els.sessionsContentMount.append(empty('monitor', t('assistant.connect'),
      t(state.connStatus === 'connecting' ? 'connect.path.negotiating' : 'sessions.connect_prompt'),
      [[t('sessions.select_computer'), () => openComputerSwitcherSheet()]]));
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
      els.sessionsContentMount.appendChild(buildSessionsGroup(t('sessions.matched_chats'), matchedSessions.sort(byRecentSession)));
    }
    return;
  }

  const mount = els.sessionsContentMount;
  const sorted = [...state.sessions].sort(byRecentSession);
  if (selectedProject) {
    const projectId = selectedProject.id;
    const chats = sorted.filter(s => s.projectId === projectId).sort(byProjectSession);
    mount.append(projectHeader(selectedProject, state.activeComputer?.alias,
      () => openChatOverlay({ startNew: true, projectId }),
      () => { state.filesInitialWorkspace = selectedProject.folder; openSettingsSubpage('files'); }));
    if (chats.length) mount.append(buildSessionsGroup(t('library.chats'), chats, null, []));
    else mount.append(empty('messages-square', t('sessions.empty_project', { name: selectedProject.name })));
    return;
  }

  const direct = sorted.filter(s => !s.projectId).sort(byProjectSession);
  const linked = sorted.filter(s => s.projectId);
  const all = () => openSheet({ title: t('library.chats'), renderBody(body) {
    body.append(buildSessionsGroup('', sorted));
  } });
  if (direct.length) mount.append(buildSessionsGroup(t('library.chats'), direct, all));
  if (linked.length) mount.append(buildSessionsGroup(
    t(direct.length ? 'library.recent' : 'library.recent_all'), linked.slice(0, 3), direct.length ? null : all));
  const add = () => openCreateProjectSheet();
  if (state.projects.length) mount.append(buildProjectsGroup(t('sessions.project'), state.projects, add));
  else if (sorted.length) mount.append(group('', [{ title: t('library.project'), icon: 'folder-plus', onClick: add }]));
  else if (assistant?.needsSetup()) {
    mount.append(empty('sparkles', t('library.no_ai'), t('library.setup_info'),
      [[t('library.continue'), () => selectTab('home')]]));
    if (!state.hasArchived) return;
  } else {
    mount.append(empty('messages-square', t('library.start'), t('library.default'),
      [[t('nav.new_chat'), () => openChatOverlay({ startNew: true })], [t('library.project'), add]]));
  }
  mount.append(createSettingsGroup('', [
    { title: t('library.drafts'), icon: 'inbox', onClick: openTaskList },
    { title: t('library.archived'), icon: 'archive', onClick: openArchive },
    { title: t('library.agents'), icon: 'bot', id: 'agents' },
  ]));
}

function buildProjectsGroup(title, projects, add) {
  // Match ProjectsReferenceSpec across the full catalog, even when the
  // project's latest activity is outside the three-row recent preview.
  const running = new Set();
  const latest = new Map();
  for (const session of state.sessions) {
    if (!session.projectId) continue;
    if (session.status === 'running') running.add(session.projectId);
    latest.set(session.projectId, Math.max(latest.get(session.projectId) || 0, session.activityMs));
  }
  const ordered = [...projects].sort((a, b) => Number(b.pinned) - Number(a.pinned)
    || Number(running.has(b.id)) - Number(running.has(a.id))
    || (latest.get(b.id) || 0) - (latest.get(a.id) || 0)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return projectGroup(title, ordered, project => {
    state.selectedProjectId = project.id;
    state.searchQuery = els.sessionsSearchInput.value = '';
    pushHistoryLayer('project:' + project.id);
    renderSessionsSurface();
  }, add);
}

function buildSessionsGroup(title, sessions, all, projects = state.projects) {
  return sessionGroup(title, sessions, {
    active: isDesktop() && state.activeSessionId, projects, more: openSessionActionsSheet, all,
    open(session) {
      if (state.sheetOpen) closeSheet();
      openChatOverlay({ sessionId: session.id, sessionTitle: session.title });
    },
  });
}

function openTaskList() {
  const pending = state.sessions.filter(s => s.status === 'running' || s.status === 'waiting');
  const draft = chatController?.getDraftSummary?.();
  openSheet({ title: t('library.drafts'), renderBody(body) {
    if (draft) body.append(group('', [{ icon: 'edit', title: draft, onClick() {
      closeSheet();
      openChatOverlay();
    } }]));
    if (pending.length) body.append(buildSessionsGroup('', pending));
    else if (!draft) body.append(empty('inbox', t('library.none_drafts')));
  } });
}

async function setArchived(session, archived) {
  const transport = state.transport;
  if (!transport || !session.id) return;
  try {
    const res = await transport.fetch('/api/sessions/' + encodeURIComponent(session.id), {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived }),
    });
    const data = await res.json().catch(() => ({}));
    if (transport !== state.transport) return;
    if (!res.ok || data.session?.archived !== archived) {
      showToast(data.error?.message || t('library.unsupported'));
      return;
    }
    if (archived) state.hasArchived = true;
    if (archived && session.id === state.activeSessionId) {
      state.activeSessionId = state.activeSessionTitle = '';
      chatController?.startNewSession();
      exitChatOverlay();
    }
    await refreshRemoteCatalog({ silent: true });
    if (transport === state.transport) showToast(t(archived ? 'library.archived' : 'library.restore'));
  } catch (err) { showToast(err.message); }
}

function openArchive() {
  const transport = state.transport;
  openSheet({ title: t('library.archived'), renderBody(body) {
    const list = view('div', 'rg-archives');
    body.append(list);
    void (async () => {
      try {
        const res = await transport.fetch('/api/sessions?view=archived', { method: 'GET', lane: 'bulk' });
        const data = await res.json();
        if (!list.isConnected || transport !== state.transport) return;
        if (!res.ok) throw new Error(data.error?.message || 'HTTP ' + res.status);
        const archived = (data.sessions || []).filter(s => s.archived === true).map(normalizeSession).filter(Boolean);
        state.hasArchived = archived.length > 0;
        list.append(archived.length ? group('', archived.map(s => ({
          title: s.title, icon: 'archive', value: t('library.restore'),
          onClick() { closeSheet(); void setArchived(s, false); },
        }))) : empty('archive', t('library.none_archived')));
      } catch (err) { list.textContent = err.message; }
    })();
  } });
}

// ---- Session Mutations ----
const reviewRequests = new Set();
async function markSessionReviewed({ instanceId, sessionId, latestSeq, messageAt, handoffAt, reviewedAt }) {
  const transport = state.transport;
  const generation = state.connectGeneration;
  const current = () => transport === state.transport && generation === state.connectGeneration
    && instanceId && instanceId === state.activeComputer?.instanceId;
  if (!current() || state.connStatus !== 'ready' || !transport?.isRealtimeConnected?.()
      || state.activeSessionId !== sessionId || state.tab !== 'sessions' || (!isDesktop() && !state.chatOpen)
      || state.islandExpanded || state.sheetOpen || state.cmdOpen) return;
  const row = state.sessions.find(s => s.id === sessionId);
  if (!row?.unread || row.latestSeq > latestSeq || row.assistantMs <= reviewedAt) return;
  const stamp = row.assistantMs;
  if (stamp !== messageAt && !(stamp === handoffAt && row.latestSeq === latestSeq)) return;
  const key = JSON.stringify([generation, instanceId, sessionId, stamp]);
  if (reviewRequests.has(key)) return;
  reviewRequests.add(key);
  try {
    const res = await transport.fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastReviewedAt: new Date(stamp).toISOString() }),
    });
    if (!res.ok || !current()) return stamp;
    const { session } = await res.json();
    if (!current() || session?.id !== sessionId || catalogTime(session.lastReviewedAt) < stamp) return stamp;
    // The receipt can race a new turn. Never copy its whole session, reorder
    // the catalog, or clear a newer unread reply.
    const latest = state.sessions.find(s => s.id === sessionId);
    if (latest?.assistantMs === stamp && latest.reviewedMs < stamp) {
      latest.reviewedMs = stamp;
      latest.unread = false;
      if (state.tab === 'sessions') renderSessionsSurface();
    }
  } catch {
    // Optional receipt. A failed write leaves the item unread.
  } finally {
    reviewRequests.delete(key);
  }
  // Suppress retries of this attempt until the session is reopened. Only
  // a confirmed response above changes the read state in the catalog.
  return stamp;
}

async function copySessionId(sessionId) {
  try {
    await navigator.clipboard.writeText(sessionId);
    showToast(t('sessions.copied_id'));
  } catch { showToast(t('providers.action_failed')); }
}

function confirmDeleteSession(session, generation) {
  if (!session.id || state.connectGeneration !== generation) return;
  openSheet({ title: t('sessions.action.delete'), subtitle: session.title, renderBody(container) {
    const remove = control('pill-btn pill-btn-danger', async () => {
      if (generation !== state.connectGeneration || !state.transport?.isRealtimeConnected?.()) {
        closeSheet();
        showToast(t('sessions.connect_prompt'));
        return;
      }
      remove.disabled = true;
      try {
        const res = await state.transport.fetch(`/api/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
        if (generation !== state.connectGeneration) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (remove.isConnected) closeSheet();
        showToast(t('sessions.deleted'));
        if (state.activeSessionId === session.id) {
          state.activeSessionId = '';
          state.activeSessionTitle = '';
          chatController?.startNewSession?.();
        }
        void refreshRemoteCatalog({ silent: true });
      } catch (err) {
        if (generation === state.connectGeneration) showToast(err?.message || t('providers.action_failed'));
        remove.disabled = false;
      }
    }, t('sessions.action.delete'));
    container.append(view('p', 'muted-copy', t('sessions.delete_confirm')),
      view('div', 'sheet-actions-row', control('pill-btn pill-btn-ghost', closeSheet, t('chat.cancel')), remove));
  } });
}

function openSessionActionsSheet(sess) {
  const generation = state.connectGeneration;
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
            await copySessionId(sess.id);
          },
        },
        { icon: 'archive', label: t('library.archive'), action() { closeSheet(); void setArchived(sess, true); } },
        ...(sess.id === state.activeSessionId ? [{
          icon: 'refresh', label: t('quick.compact'), action() { closeSheet(); void chatController?.compactSession?.(); },
        }] : []),
        {
          icon: 'trash',
          label: t('sessions.action.delete'),
          danger: true,
          action: async () => {
            closeSheet();
            confirmDeleteSession(sess, generation);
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
      btn.className = 'pill-btn pill-btn-primary rg-action';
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
      btn.className = 'pill-btn pill-btn-primary rg-action';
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
      cancelBtn.className = 'pill-btn pill-btn-ghost';
      cancelBtn.textContent = t('chat.cancel');
      cancelBtn.addEventListener('click', closeSheet);
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pill-btn pill-btn-danger';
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

function openCreateProjectSheet(onCreated) {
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
      submitBtn.className = 'pill-btn pill-btn-primary rg-action';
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
          if (newId && typeof onCreated === 'function') onCreated(newId);
          else if (newId) {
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
  const name = state.activeComputer?.alias || state.activeComputer?.instanceId || '';
  const row = (id, icon, key, value = '') => ({ id, icon, title: t(key), value });
  els.settingsOverviewMount.replaceChildren(
    createSettingsGroup('', [
      { id: 'account', customHero: true, title: t('prefs.account'), subtitle: t('prefs.privacy') },
    ]),
    createSettingsGroup(t('settings.account_access'), [
      row('permission', 'shield-check', 'settings.policy', state.accountPolicy ? t('settings.perm.' + state.accountPolicy) : ''),
      row('computers', 'smartphone', 'settings.computers'),
    ]),
    createSettingsGroup(t('settings.work'), [
      row('assistant', 'sliders-horizontal', 'assistant.settings', name),
      row('workspace', 'monitor', 'settings.workspace', name),
      row('connectors', 'share-2', 'prefs.share'),
      row('diagnostics', 'circle-help', 'prefs.help'),
    ]),
    createSettingsGroup(t('settings.tools'), [
      row('providers', 'layers', 'settings.models_row'),
      row('harnesses', 'cpu', 'settings.harnesses_row'),
      row('agents', 'bot', 'sessions.tools'),
      row('voice', 'mic', 'prefs.voice'),
    ]),
    createSettingsGroup(t('prefs.preferences'), [
      row('theme', 'moon', 'prefs.appearance', t('theme.' + state.theme)),
      row('language', 'languages', 'settings.language', state.language === 'auto' ? t('settings.language_auto') : getLanguageLabel(state.language)),
      row('notifications', 'bell', 'prefs.notifications'),
    ]),
    createSettingsGroup(t('prefs.support'), [
      { icon: 'book-open', title: t('prefs.guide'), onClick: openWelcomeGuide },
      { icon: 'flag', title: t('prefs.report'), onClick: openFeedback },
      row('version', 'info', 'settings.about'),
    ]),
  );
  filterSettings();
}

function openFeedback() {
  openSheet({ title: t('prefs.report'), renderBody(body) {
    body.append(group('', [{ icon: 'mail', title: 'support@agentoncloud.com',
      onClick: () => { window.location.href = 'mailto:support@agentoncloud.com'; } }]));
  } });
}

function filterSettings() {
  const field = document.getElementById('settingsSearch');
  const query = field.hidden ? '' : field.value.trim().toLocaleLowerCase();
  const mount = els.settingsOverviewMount;
  mount.querySelector('[data-search-extra]')?.remove();
  let visible = 0;
  for (const group of els.settingsOverviewMount.children) {
    let count = 0;
    for (const row of group.querySelectorAll('button')) {
      row.hidden = !row.textContent.toLocaleLowerCase().includes(query);
      if (!row.hidden) count++;
    }
    group.hidden = !count;
    visible += count;
  }
  if (query) {
    const extra = [
      { id: 'files', icon: 'folder', title: t('ws.files.title') },
      { id: 'triggers', icon: 'calendar-clock', title: t('ws.triggers.title') },
      { id: 'usage', icon: 'usage', title: t('settings.usage') },
      !isLocalHostMode && { id: 'account-security', icon: 'shield', title: securityText('title') },
    ].filter(item => item && item.title.toLocaleLowerCase().includes(query));
    if (extra.length || !visible) {
      const result = extra.length ? createSettingsGroup('', extra) : view('p', 'rg-field-note', t('chat.no_results'));
      result.dataset.searchExtra = '';
      mount.append(result);
    }
  }
}

function createSettingsGroup(title, rows) {
  return group(title, rows, openSettingsSubpage, isDesktop() ? state.settingsPage : null);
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
      btn.className = 'pill-btn pill-btn-primary rg-action';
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
      cancelBtn.className = 'pill-btn pill-btn-ghost';
      cancelBtn.textContent = t('chat.cancel');
      cancelBtn.addEventListener('click', () => closeSheet());

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'pill-btn pill-btn-danger';
      confirmBtn.textContent = t('devices.unbind_confirm');
      confirmBtn.addEventListener('click', async () => {
        confirmBtn.disabled = true;
        try {
          await cloudAuth.revokeDevice(comp.instanceId);
          if (state.activeComputer?.instanceId === comp.instanceId) {
            ++state.connectGeneration;
            ++state.catalogGeneration;
            state.connectAbort?.abort();
            state.transport?.disconnect?.({ releaseTurn: true, silent: true });
            chatController?.destroy?.();
            chatController = null;
            els.nativeChatMount.replaceChildren();
            state.activeComputer = null;
            state.capabilities = null;
            assistant?.reset();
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
      submitBtn.className = 'pill-btn pill-btn-tinted rg-action';
      submitBtn.textContent = t('devices.open_auth');
      form.append(field, submitBtn);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        handleDetectedPayload(urlInput.value);
      });

      const refreshDoneBtn = document.createElement('button');
      refreshDoneBtn.type = 'button';
      refreshDoneBtn.className = 'pill-btn pill-btn-ghost rg-action';
      refreshDoneBtn.textContent = t('devices.done_refresh');
      refreshDoneBtn.addEventListener('click', async () => {
        if (!els.loginView.hidden) { closeSheet(); await showLoginView(); return; }
        refreshDoneBtn.disabled = true;
        await refreshDirectory({ silent: false });
        closeSheet();
        showToast(t('nav.refreshed'));
      });

      container.append(camCard, form, refreshDoneBtn);
    },
  });
}

function settingsHero(glyph, title, description) {
  return view('div', 'st-hero', view('span', '', createIconSvg(glyph, 28)),
    view('strong', '', title), description && view('div', '', description));
}

function renderSettingsDetail(pageId) {
  const mount = els.settingsDetailMount;
  if (pageId === 'account-security' && mount.dataset.page === pageId && mount.dataset.locale === state.language
      && mount.dataset.securityToken === mount.dataset.detailToken && mount.childElementCount > 0) return;
  mount.dataset.detailToken = String(++state.settingsDetailToken);
  mount.dataset.page = pageId;
  mount.replaceChildren();
  els.settingsSubpageActions.replaceChildren();
  els.settingsSubpageSubtitle.textContent = '';
  if (pageId === 'voice') {
    els.settingsSubpageTitle.textContent = t('prefs.voice');
    mount.append(group('', [
      { icon: 'audio-lines', title: t('assistant.speech'), checked: speechEnabled(),
        onClick() { toggleSpeech(); renderSettingsDetail('voice'); } },
      { icon: 'languages', title: t('settings.language'), value: state.language === 'auto' ? t('settings.language_auto') : getLanguageLabel(state.language),
        onClick: () => openSettingsSubpage('language') },
    ]));
    return;
  }
  if (pageId === 'notifications') {
    els.settingsSubpageTitle.textContent = t('prefs.notifications');
    const available = 'Notification' in window;
    const status = available ? Notification.permission : 'unsupported';
    mount.append(group('', [
      { icon: 'bell', title: t('prefs.notifications'), value: t('prefs.' + status),
        onClick: status === 'default' ? async () => {
          await Notification.requestPermission();
          if (state.settingsPage === 'notifications') renderSettingsDetail('notifications');
        } : null },
      { icon: 'circle-help', title: t('prefs.help'), onClick: () => openSettingsSubpage('diagnostics') },
    ]));
    return;
  }
  if (pageId === 'assistant') {
    els.settingsSubpageTitle.textContent = t('assistant.settings');
    const computer = state.activeComputer;
    const host = computer?.alias || computer?.instanceId || t('assistant.connect');
    if (state.connStatus === 'ready' && state.capabilities?.assistantHome === true && state.capabilities.assistantRuntime === true) {
      ensureAssistant().settings(mount, {
        voice: () => openSettingsSubpage('voice'),
        home: () => selectTab('home'),
      });
      return;
    }
    const note = state.connStatus !== 'ready' ? t('sessions.connect_prompt') :
      t(assistantUnavailableKey(state.capabilities));
    const verify = isLocalHostMode && state.connStatus === 'ready' && state.capabilities?.assistantHome === false;
    mount.append(group('', [{
      icon: 'laptop', title: t('assistant.device'), value: host, onClick: () => openComputerSwitcherSheet(),
    }]), view('p', 'rg-field-note', note),
    control('rg-btn', verify ? verifyLocalOwner : () => state.connStatus === 'ready' ? void refreshConnectionCapabilities() : openComputerSwitcherSheet(),
      t(verify ? 'assistant.verify_owner' : state.connStatus === 'ready' ? 'nav.refresh' : 'assistant.connect')), createSettingsGroup('', [
      { id: 'voice', icon: 'audio-lines', title: t('assistant.voice_settings') },
    ]));
    return;
  }

  if (pageId === 'account') {
    const acct = getAccountDisplay();
    els.settingsSubpageTitle.textContent = t('prefs.account_title');
    mount.append(settingsHero('user-round', acct.name, acct.sub));
    const device = state.deviceIdentity;
    if (device) {
      const fp = device.publicKeyFingerprint;
      mount.append(group('', [
        { title: t('settings.browser_device'), value: device.alias || 'Web Browser' },
        { title: t('settings.key_storage'), value: t(device.persistent ? 'settings.key_persistent' : 'settings.key_ephemeral') },
        fp && { title: t('settings.key_fp'), value: fp.slice(0, 14) + '…' + fp.slice(-8) },
      ]));
    }
    mount.append(createSettingsGroup('', [
      { id: 'account-security', icon: 'shield', title: securityText('title'),
        ...(isLocalHostMode ? { onClick: () => window.open('https://app.agentoncloud.com/?intent=account-security', '_blank', 'noopener,noreferrer') } : {}) },
      { id: 'computers', icon: 'smartphone', title: t('settings.computers') },
      { id: 'permission', icon: 'shield-check', title: t('settings.policy') },
    ]));
    if (!isLocalHostMode) mount.append(group('', [
      { icon: 'sign-out', title: t('settings.sign_out'), danger: true, onClick: () => void handleLogout() },
    ]));
    return;
  }

  if (pageId === 'account-security' && !isLocalHostMode) {
    els.settingsSubpageTitle.textContent = securityText('title');
    mount.dataset.locale = state.language;
    mount.dataset.securityToken = mount.dataset.detailToken;
    renderSecuritySettings(mount, cloudAuth);
    return;
  }

  if (pageId === 'permission') {
    els.settingsSubpageTitle.textContent = t('settings.policy');
    if (state.connStatus !== 'ready') {
      mount.append(empty('shield-check', t('settings.policy'), t('settings.permission_need_conn'),
        [[t('assistant.connect'), () => openComputerSwitcherSheet()]]));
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
    const transport = state.transport;
    const policy = opts.find(item => item.id === state.accountPolicy);
    mount.append(settingsHero('shield-check', policy?.title || t('settings.policy'), t('settings.permission_sub')),
      group(t('prefs.defaults'), opts.map(opt => ({
        title: opt.title, subtitle: opt.desc, checked: opt.id === state.accountPolicy,
        onClick() {
          if (opt.id === state.accountPolicy) return;
          openSheet({ title: opt.title, renderBody(body) {
            const confirm = control('rg-btn', async () => {
              if (transport !== state.transport) return closeSheet();
              confirm.disabled = true;
              try {
                const res = await transport.fetch('/api/account-policy', {
                  method: 'PATCH', headers: { 'Content-Type': 'application/json',
                    'Idempotency-Key': crypto.randomUUID?.() || 'pol-' + Date.now() },
                  body: JSON.stringify({ permissionPolicy: opt.id }),
                });
                if (transport !== state.transport) return;
                if (!res.ok) throw new Error('HTTP ' + res.status);
                state.accountPolicy = opt.id;
                chatController?.onAccountPolicyChanged?.();
                if (confirm.isConnected) closeSheet();
                showToast(opt.title);
                if (state.tab === 'settings') renderSettingsSurface();
              } catch (err) { showToast(err.message); confirm.disabled = false; }
            }, t('prefs.save'));
            body.append(view('p', 'st-note', opt.desc), confirm);
          } });
        },
      }))), view('p', 'rg-field-note', t('settings.perm.note')));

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
    const add = control('icon-circle-btn', () => isLocalHostMode ? void refreshDirectory() : openBindNewComputerSheet(),
      createIconSvg(isLocalHostMode ? 'refresh' : 'plus', 21));
    add.setAttribute('aria-label', t(isLocalHostMode ? 'nav.refresh' : 'assistant.connect'));
    els.settingsSubpageActions.append(add);
    const action = (icon, key, run, danger = false) => ({
      icon, title: t(key), danger, onClick() { closeSheet(); run(); },
    });
    const computers = state.computers.map(comp => {
      const current = comp.instanceId === state.activeComputer?.instanceId && state.connStatus === 'ready';
      const title = comp.alias || comp.instanceId;
      return {
        title, icon: comp.platform === 'darwin' ? 'laptop' : 'monitor', subtitle: comp.platform || comp.osName, online: current || comp.online,
        value: t(current || comp.online ? 'home.badge.online' : 'home.badge.offline'),
        onClick() {
          openSheet({ title, renderBody(body) {
            body.append(group('', [
              action('messages-square', current ? 'devices.enter' : comp.online ? 'devices.connect' : 'devices.retry',
                () => current ? openChatOverlay() : void connectToComputer(comp, { openChatAfter: true })),
              !comp.local && action('edit', 'devices.rename', () => openRenameDeviceSheet(comp.instanceId, title, true)),
              !comp.local && action('trash', 'devices.unbind', () => confirmUnbindComputerSheet(comp), true),
            ]));
          } });
        },
      };
    });
    const clients = state.clientDevices.map(dev => {
      const self = dev.deviceId === state.deviceIdentity?.deviceId;
      const alias = dev.alias || dev.deviceId;
      return {
        icon: dev.clientSurface === 'browser' || dev.platform === 'web' ? 'globe' : 'smartphone',
        title: alias + (self ? t('devices.this_browser') : ''), disabled: !dev.deviceId,
        subtitle: [dev.platform || dev.clientSurface, formatRelativeTime(dev.lastSeenAt || dev.createdAt)].filter(Boolean).join(' · '),
        onClick() {
          openSheet({ title: alias, renderBody(body) {
            body.append(group('', [
              action('edit', 'devices.rename', () => openRenameDeviceSheet(dev.deviceId, alias, false)),
              !self && action('trash', 'settings.revoke', async () => {
                try {
                  await cloudAuth.revokeDevice(dev.deviceId);
                  showToast(t('devices.revoked'));
                  await refreshDirectory();
                } catch (err) { showToast(err.message); }
              }, true),
            ]));
          } });
        },
      };
    });
    if (!isLocalHostMode) computers.push({ icon: 'plus', title: t('devices.add_computer'), onClick: () => openBindNewComputerSheet() });
    if (computers.length) mount.append(group(t('nav.computers'), computers));
    if (clients.length) mount.append(group(t('devices.authorized_clients', { n: clients.length }), clients));
    mount.append(group('', [
      { icon: 'circle-help', title: t('prefs.help'), onClick: () => openSettingsSubpage('diagnostics') },
      { icon: 'sparkles', title: t('prefs.guide'), onClick: openWelcomeGuide },
    ]));
    return;
  }

  if (pageId === 'workspace') {
    els.settingsSubpageTitle.textContent = t('settings.workspace');
    const ready = state.connStatus === 'ready';
    mount.append(group('', [{
      icon: 'monitor', title: state.activeComputer?.alias || state.activeComputer?.instanceId || t('sessions.select_computer'),
      value: t(ready ? 'prefs.connected' : 'connect.status.disconnected'), online: ready,
      onClick: () => openSettingsSubpage('computers'),
    }]));
    if (!ready) {
      mount.append(empty('wifi', t('connect.status.disconnected'), t('sessions.connect_prompt'),
        [[t('assistant.connect'), () => openComputerSwitcherSheet()]]));
      return;
    }
    mount.append(createSettingsGroup(t('prefs.services'), [
      { id: 'connectors', icon: 'plug', title: t('ws.connectors.title') },
      { id: 'agents', icon: 'bot', title: t('sessions.tools') },
      { id: 'harnesses', icon: 'cpu', title: t('settings.harnesses_row') },
      { id: 'providers', icon: 'layers', title: t('settings.models_row') },
    ]), createSettingsGroup(t('settings.work'), [
      { id: 'files', icon: 'folder', title: t('ws.files.title') },
      { id: 'triggers', icon: 'calendar-clock', title: t('ws.triggers.title') },
      { id: 'usage', icon: 'usage', title: t('settings.usage') },
    ]));
    return;
  }

  if (pageId === 'agents') {
    els.settingsSubpageTitle.textContent = t('ws.agents.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderAgentsPage({
      activeSessionId: state.activeSessionId,
      onStartChat: runtime => openChatOverlay({ startNew: true, runtime }), onNavigate: openSettingsSubpage,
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
      activeSessionId: state.activeSessionId, computer: state.activeComputer, onNavigate: openSettingsSubpage,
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
    const location = state.filesLocation ||= { root: '', directory: '' };
    renderWorkspaceFilesPage({
      onOpenFileInChat: (projectId, initialText) => openChatOverlay({ startNew: true, projectId, initialText }),
      mount,
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      projects: state.projects,
      initialWorkspace: location.root,
      initialDirectory: location.directory,
      onNavigate(root, directory) {
        if (state.filesLocation !== location || state.settingsPage !== 'files') return;
        if (directory && directory !== location.directory) pushHistoryLayer('directory');
        Object.assign(location, { root, directory });
      },
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
    });
    return;
  }

  if (pageId === 'triggers') {
    els.settingsSubpageTitle.textContent = t('ws.triggers.title');
    els.settingsSubpageSubtitle.textContent = state.activeComputer?.alias || t('connect.status.disconnected');
    renderTriggersPage({
      onStartChat: runtime => openChatOverlay({ startNew: true, runtime }),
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
    renderModelProvidersPage({
      mount,
      computerName: state.activeComputer?.alias || state.activeComputer?.instanceId || '',
      actionsEl: els.settingsSubpageActions,
      transport: state.transport,
      connected: state.connStatus === 'ready',
      onConnectComputer: () => openComputerSwitcherSheet(),
      openSheet,
      closeSheet,
      showToast,
      onOpenHarnesses: () => openSettingsSubpage('harnesses'),
      onRuntimeChanged: () => { void chatController?.refreshRuntimeCatalog?.(); },
    });
    return;
  }

  if (pageId === 'harnesses') {
    els.settingsSubpageTitle.textContent = t('settings.harnesses_row');
    renderHarnessesPage({
      computerName: state.activeComputer?.alias || state.activeComputer?.instanceId || '',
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
    els.settingsSubpageTitle.textContent = t('prefs.appearance');
    const grid = view('div', 'st-themes');
    for (const preset of THEME_PRESETS) {
      const preview = view('span', 'st-demo st-' + preset.id, ...Array.from({length:4}, () => view('i')));
      const item = control('st-swatch', () => {
        state.theme = applyShellTheme(preset.id, { persist: true });
        renderSettingsSurface();
      }, preview, view('span', '', t('theme.' + preset.id)));
      item.setAttribute('aria-pressed', String(state.theme === preset.id));
      grid.append(item);
    }
    mount.append(grid);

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
    mount.append(group(t('prefs.languages'), LANGUAGE_OPTIONS.map(opt => ({
      title: opt.id === 'auto' ? t('settings.language_auto') : opt.native || opt.label,
      checked: state.language === opt.id,
      onClick() {
        state.language = applyShellLanguage(opt.id, { persist: true });
        applyLocaleRefresh();
      },
    }))));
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
    els.settingsSubpageTitle.textContent = t('prefs.help');
    const pathMode = state.connPathInfo?.mode === 'local'
      ? (state.connPathInfo.label || 'localhost')
      : state.connPathInfo?.mode === 'direct'
        ? t('connect.mode.direct')
        : state.connPathInfo?.mode === 'turn'
          ? t('connect.mode.turn')
          : t('connect.status.disconnected');
    const diagRows = [
      [t('diag.target'), state.activeComputer ? (state.activeComputer.alias || state.activeComputer.instanceId) : '—'],
      [t('diag.status'), state.connStatus === 'ready' ? t(isLocalHostMode ? 'connect.connected' : 'connect.status.ready') : state.connStatus],
      [t('diag.path'), pathMode],
      [t('diag.rtt'), state.connPathInfo?.rttMs != null ? `${state.connPathInfo.rttMs} ms` : (state.connPathInfo?.mode === 'local' ? '< 1 ms' : '—')],
      [t(isLocalHostMode ? 'diag.transport' : 'diag.crypto'), isLocalHostMode
        ? (location.protocol === 'https:' ? 'HTTPS + WSS' : 'HTTP + WebSocket')
        : state.connStatus === 'ready' ? 'DTLS 1.2/1.3 DataChannel + AES-256-GCM' : '—'],
    ];
    mount.append(settingsHero('wifi', state.activeComputer?.alias || t('prefs.help'), pathMode),
      createSettingsGroup('', [
        { id: 'account', icon: 'user-round', title: t('prefs.account') },
        { id: 'computers', icon: 'monitor', title: t('settings.computers') },
        { icon: 'refresh', title: t(isLocalHostMode ? 'home.reconnect' : 'diag.rebuild'), disabled: !state.activeComputer, onClick: () => {
          if (state.activeComputer) void connectToComputer(state.activeComputer);
        } },
      ]),
      group(t(isLocalHostMode ? 'diag.connection' : 'settings.diagnostics'), diagRows.map(([title, value]) => ({ title, value }))),
      group('', [{ icon: 'refresh', title: t('diag.sync'), disabled: state.connStatus !== 'ready',
        onClick() { void chatController?.refresh?.(); void refreshRemoteCatalog({ silent: true }); showToast(t('nav.refreshed')); } }]),
    );
    return;
  }

  if (pageId === 'version') {
    els.settingsSubpageTitle.textContent = t('settings.about');
    const buildInfo = window.__RAGENT_BUILD__ || {};
    const versionParts = [
      buildInfo.version ? `v${buildInfo.version}` : '',
      buildInfo.buildVersion ? `build ${buildInfo.buildVersion}` : '',
    ].filter(Boolean);
    const buildLabel = versionParts.join(' · ') || buildInfo.title || buildInfo.label || '';
    mount.append(settingsHero('ragent', 'Ragent', [isLocalHostMode ? 'Web UI' : 'Web Remote', buildLabel].filter(Boolean).join(' · ')),
      group(t('prefs.version'), [
        { icon: 'package', title: 'Ragent', value: buildLabel || '—' },
        { icon: 'book-open', title: t('prefs.guide'), onClick: openWelcomeGuide },
      ]), view('p', 'rg-field-note', t('settings.about_desc')));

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
  const mode = isLocalHostMode ? state.connPathInfo?.label || 'localhost' : state.connPathInfo?.mode === 'direct'
    ? t('connect.mode.direct')
    : state.connPathInfo?.mode === 'turn'
      ? t('connect.mode.turn')
      : t('connect.connected');
  const rtt = state.connPathInfo?.rttMs != null ? ` · ${state.connPathInfo.rttMs}ms` : '';
  const runDetails = fromIsland ? chatController?.getRunDetails?.() : null;

  openSheet({
    title: fromIsland && runDetails?.title ? runDetails.title : (fromIsland && comp ? (comp.alias || comp.instanceId) : t('devices.status_title')),
    subtitle: state.connStatus === 'ready'
      ? [comp?.alias, mode + rtt, t(isLocalHostMode ? 'connect.connected' : 'connect.mode.e2e')].filter(Boolean).join(' · ')
      : t('devices.status_sub_disconnected'),
    renderBody(container) {
      // Live Run Details Section (Android RunDetailsIsland parity)
      if (fromIsland && runDetails && state.connStatus === 'ready') {
        const statusLabel = runDetails.awaitingReply ? t('chat.question.pending') : runDetails.runStatus === 'waiting'
          ? `${t('island.waiting_approval')} (${runDetails.pendingApprovals.length})`
          : runDetails.runStatus === 'running'
            ? t('island.processing')
            : runDetails.runStatus === 'failed'
              ? t('island.failed')
              : runDetails.runStatus === 'cancelled' ? t('chat.plan.state.cancelled') : t('island.ready');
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
        quickRow.append(reconnectBtn, homeBtn);
        if (!isLocalHostMode) quickRow.append(bindBtn);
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
            if (isActive) return;
            if (state.chatOpen) exitChatOverlay();
            void connectToComputer(c);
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

// Conversation actions use the same sheet and dismiss gesture as the add menu.
function openConversationMenu() {
  if (!state.activeSessionId) return;
  const generation = state.connectGeneration;
  closeRunIsland();
  const session = state.sessions.find(s => s.id === state.activeSessionId)
    || { id: state.activeSessionId, title: state.activeSessionTitle };
  const action = (icon, key, run) => ({ icon, title: t(key), onClick() { closeSheet(); run(); } });
  openSheet({ title: t('quick.title'), content: els.conversationMenu, renderBody(body) {
    body.append(group('', [
      action('square-pen', 'nav.new_chat', () => openChatOverlay({ startNew: true, projectId: state.selectedProjectId || '' })),
      action('edit', 'quick.rename_chat', () => openRenameSessionSheet(session)),
      action('search', 'chat.find', () => chatController?.openFind()),
      action('copy', 'sessions.action.copy_id', () => void copySessionId(session.id)),
    ]), group('', [
      action('activity', 'quick.run_details', () => openRunIsland({ expandDetails: true })),
      action('users', 'chat.team', () => chatController?.openCollaboration()),
    ]), group('', [
      action('archive', 'library.archive', () => void setArchived(session, true)),
      action('flag', 'library.feedback', openFeedback),
      { ...action('trash', 'sessions.action.delete', () => confirmDeleteSession(session, generation)), danger: true },
    ]));
  } });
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

function loginFeedback(message = '', source = '', success = false) {
  els.loginError.dataset.source = source;
  els.loginError.toggleAttribute('data-success', success);
  els.loginError.textContent = message;
}

function accountError(error, fallback) {
  if (error?.code === 'owner_auth_account_device_mismatch') return t('login.device_mismatch');
  if (error?.code === 'owner_auth_binding_revoked') return t('login.binding_revoked');
  if (['owner_auth_binding_expired', 'owner_auth_binding_mismatch'].includes(error?.code)) return t('login.binding_expired');
  if (error?.code?.startsWith('ragent_auth_') || error?.code?.startsWith('ragent_mfa_') || expiredLogin(error) ||
      error?.status === 429 || error?.status >= 500 || error instanceof TypeError) {
    return verificationError(error);
  }
  return t(fallback);
}

function selectRagentAuthMode(mode = 'login', preserveError = false) {
  if (!preserveError) loginFeedback();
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
let refreshingLogin;

async function ensureLoginChallenge() {
  const current = state.currentChallenge;
  if (cloudAuth.isCurrentLoginChallenge(current)) return current;
  const generation = loginGeneration;
  if (refreshingLogin?.generation === generation) return refreshingLogin.promise;
  const promise = loadFreshChallenge(generation);
  refreshingLogin = { generation, promise };
  try { return await promise; }
  finally { if (refreshingLogin?.promise === promise) refreshingLogin = null; }
}

async function loadFreshChallenge(generation) {
  try {
    const challenge = await cloudAuth.beginLoginChallenge();
    if (generation !== loginGeneration) return null;
    state.currentChallenge = challenge;
    if (passkeyLoginButton) passkeyLoginButton.hidden = !(challenge.passkeyEnabled && window.PublicKeyCredential && window.isSecureContext);
    void prepareGoogleLogin(challenge, generation);
    return challenge;
  } catch (err) {
    if (generation === loginGeneration && !els.loginError.textContent) loginFeedback(t('login.service_unavailable'), 'challenge_load');
    return null;
  }
}

// The Google button also contains the challenge nonce. Refresh both together
// when a canceled or failed sign-in needs a new browser challenge.
function renewLoginChallenge() {
  state.currentChallenge = null;
  return ensureLoginChallenge();
}

let googleButtonObserver;
let loginGeneration = 0;
let passkeyLogin;
const passkeyLoginButton = document.getElementById('passkeyLoginBtn');
function cancelPasskey() {
  passkeyLogin?.abort();
  passkeyLogin = null;
  if (passkeyLoginButton) passkeyLoginButton.disabled = false;
}

function googleLoginUnavailable() {
  // Loading GSI is independent of the user's current login method.
  if (els.loginView.dataset.page === 'account' && !els.loginView.hidden &&
      !passkeyLogin && !els.loginError.textContent) {
    loginFeedback(t('login.google_load_failed'), 'google_load');
  }
}

// GSI's large button is 40 CSS pixels tall. Fit the whole provider control
// proportionally to the same action column as the Ragent button.
function mountGoogleLoginButton() {
  const slot = els.googleButtonWrap;
  const column = slot.parentElement;
  let lastSize = '';
  let compact = false;
  const fitLabel = new ResizeObserver(() => {
    if (compact || !column.clientWidth || !slot.firstElementChild) return;
    // GSI may widen the button beyond its requested width for a translation.
    // Keep the full provider name whenever it actually fits.
    if (slot.firstElementChild.getBoundingClientRect().width > column.getBoundingClientRect().width + 1) {
      compact = true;
      refresh();
    }
  });
  const render = () => {
    const available = column.clientWidth;
    const height = parseFloat(getComputedStyle(slot).getPropertyValue('--rg-button-height')) || 40;
    const theme = document.documentElement.dataset.resolvedScheme === 'dark' ? 'filled_black' : 'outline';
    const size = available + ':' + height + ':' + theme;
    if (!available) return;
    if (size !== lastSize) compact = false;
    else if (slot.dataset.labelMode === (compact ? 'signin' : 'continue_with')) return;
    lastSize = size;
    const ratio = height / 40;
    const width = Math.round(available / ratio);
    slot.style.setProperty('--google-login-scale', String(ratio));
    slot.dataset.labelMode = compact ? 'signin' : 'continue_with';
    fitLabel.disconnect();
    slot.replaceChildren();
    window.google.accounts.id.renderButton(slot, {
      theme,
      size: 'large', shape: 'pill', text: slot.dataset.labelMode, width,
    });
    if (!compact && slot.firstElementChild) fitLabel.observe(slot.firstElementChild);
  };
  googleButtonObserver?.disconnect();
  const refresh = () => {
    try { render(); }
    catch { googleLoginUnavailable(); }
  };
  const resize = new ResizeObserver(refresh);
  const scheme = new MutationObserver(refresh);
  googleButtonObserver = { disconnect() { resize.disconnect(); scheme.disconnect(); fitLabel.disconnect(); } };
  resize.observe(column);
  scheme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-resolved-scheme'] });
  render();
}

async function showLoginView(errorMessage = '') {
  closeVerification();
  cancelPasskey();
  if (passkeyLoginButton) passkeyLoginButton.hidden = true;
  state.currentChallenge = null;
  const generation = ++loginGeneration;
  showTopLevelScreen('login');
  for (const resetFn of loginCodeResetHandlers) {
    try { resetFn(); } catch {}
  }
  els.horizonAura.dataset.phase = 'idle';
  loginFeedback(errorMessage);
  googleButtonObserver?.disconnect();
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
    const challenge = await ensureLoginChallenge();
    if (!challenge || generation !== loginGeneration) return;
    // The password form and registration must work while Google is loading
    // (and on networks where GSI is unavailable).
    if (challenge.passwordEnabled || challenge.registrationEnabled) {
      els.registerModeTab.hidden = !challenge.registrationEnabled;
      els.resetModeTab.hidden = !(challenge.ragentPasswordEnabled && challenge.registrationEnabled);
      els.ragentAuthTabs.hidden = els.registerModeTab.hidden && els.resetModeTab.hidden;
      els.ragentAuthPanel.hidden = false;
      selectRagentAuthMode('login', true);
    }

  } catch (error) {
    if (generation !== loginGeneration) return;
    loginFeedback(t('login.service_unavailable'), 'challenge_load');
  }
}

async function prepareGoogleLogin(challenge, generation) {
  if (!challenge.googleEnabled || !challenge.googleClientId) return;
  const current = () => generation === loginGeneration && challenge === state.currentChallenge;
  try {
    await loadGoogleScriptOnce();
    if (!current()) return;
    window.google.accounts.id.initialize({
      client_id: challenge.googleClientId,
      nonce: challenge.nonce,
      auto_select: false,
      callback: async response => {
        if (!current() || !response?.credential || passkeyLogin || els.loginView.dataset.page !== 'account') return;
        loginFeedback();
        try {
          const result = await cloudAuth.loginWithGoogle({
            challengeId: challenge.challengeId, nonce: challenge.nonce, csrfToken: challenge.csrfToken,
            idToken: response.credential,
          });
          await completeAuthenticatedSignIn(result, { autoConnectLast: true });
        } catch (err) {
          if (!current()) return;
          loginFeedback(accountError(err, 'login.google_failed'), 'google');
          await renewLoginChallenge();
        }
      },
    });
    mountGoogleLoginButton();
  } catch (gsiError) {
    if (!current() || els.googleButtonWrap.parentElement.hidden) return;
    console.error('[ragent-web-remote] Google Sign-In init failed:', gsiError);
    googleLoginUnavailable();
  }
}

async function completeAuthenticatedSignIn(result, { autoConnectLast = true } = {}) {
  const nextAccountOpaqueId = String(result?.accountOpaqueId || result?.account?.accountOpaqueId || '').trim();
  const nextIdentity = result?.deviceIdentity || null;
  if (state.transport) {
    state.transport.disconnect?.({ releaseTurn: true, silent: true });
    state.transport = null;
  }
  state.accountOpaqueId = nextAccountOpaqueId;
  state.deviceIdentity = nextIdentity;
  await ensureTransport({
    accountOpaqueId: nextAccountOpaqueId,
    knownLegacyDeviceId: result?.device?.deviceId || '',
  });
  broadcastAuthEpoch(nextAccountOpaqueId);
  await enterSignedInApp({ autoConnectLast });
}

async function enterSignedInApp({ autoConnectLast = true } = {}) {
  cancelPasskey();
  closeVerification();
  ++loginGeneration;
  state.currentChallenge = null;
  googleButtonObserver?.disconnect();
  showTopLevelScreen('app');
  if (accountIntent()) {
    const link = new URL(location.href);
    link.searchParams.delete('intent');
    history.replaceState(history.state, '', link);
    selectTab('settings', { pushHistory: false });
    openSettingsSubpage('account-security');
    await refreshDirectory({silent: true});
    return;
  }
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

function clearSignedInState() {
  closeVerification();
  ++state.directoryGeneration;
  ++state.connectGeneration;
  ++state.catalogGeneration;
  els.settingsDetailMount.dataset.detailToken = String(++state.settingsDetailToken);
  clearTimeout(refreshCatalogTimer);
  state.connectAbort?.abort();
  closeSheet();
  closeCommandPalette();
  els.sheetBody.replaceChildren();
  els.settingsDetailMount.replaceChildren();
  els.settingsOverviewMount.replaceChildren();
  state.activeChatProjectId = '';
  state.transport?.disconnect?.({ releaseTurn: true, silent: true });
  state.transport = null;
  state.deviceIdentity = null;
  state.accountOpaqueId = '';
  state.realtimeUnsub?.();
  state.realtimeUnsub = null;
  state.directoryLoaded = state.catalogLoading = false;
  state.allDevices = [];
  state.computers = [];
  state.clientDevices = [];
  state.accountPolicy = state.capabilities = null;
  state.accountPolicyMcpRules = [];
  state.accountPolicyLoaded = false;
  state.selectedProjectId = null;
  state.activeProjectName = state.searchQuery = '';
  state.explicitNewChat = state.islandExpanded = false;
  state.activeRunStatus = 'idle';
  chatController?.destroy?.();
  chatController = null;
  els.nativeChatMount.replaceChildren();
  state.activeComputer = null;
  assistant?.reset();
  state.hasConnectedChatInstanceId = '';
  state.connStatus = 'disconnected';
  state.projects = [];
  state.sessions = [];
  state.activeSessionId = '';
  state.activeSessionTitle = '';
  state.chatOpen = false;
  syncUrlSessionState('');
  state.settingsPage = null;
  state.settingsTrail.length = 0;
  state.hasArchived = false;
  try { sessionStorage.removeItem(LAST_INSTANCE_KEY); } catch {}
}

async function handleLogout() {
  clearSignedInState();
  await cloudAuth.logout().catch(() => {});
  broadcastAuthEpoch('');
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
    }
  });

  for (const btn of els.ragentAuthTabs.querySelectorAll('.auth-mode-tab')) {
    btn.addEventListener('click', () => {
      selectRagentAuthMode(btn.dataset.authTab || 'login');
    });
  }

  function wireWebCodeButton(buttonEl, emailInputEl, sendFn) {
    const deadlines = new Map();
    let timer;
    let pending;
    const address = () => emailInputEl.value.trim().toLowerCase();
    function updateCooldown() {
      clearTimeout(timer);
      const until = deadlines.get(address());
      const left = Math.max(0, Math.ceil(((until || 0) - Date.now()) / 1000));
      buttonEl.disabled = Boolean(pending || left);
      buttonEl.textContent = left ? left + 's' : t(until ? 'login.resend_code' : 'login.send_code');
      if (left) timer = setTimeout(updateCooldown, 1000);
      else if (until && !emailInputEl.form.hidden && els.loginError.dataset.source === 'mail'
          && els.loginError.textContent === securityText('codeWait')) loginFeedback();
    }
    emailInputEl.addEventListener('input', () => {
      if (els.loginError.dataset.source === 'mail') loginFeedback();
      updateCooldown();
    });
    loginCodeResetHandlers.push(() => {
      deadlines.clear();
      pending = null;
      updateCooldown();
    });
    buttonEl.addEventListener('click', async () => {
      if (buttonEl.disabled) return;
      const email = address();
      if (!emailInputEl.validity.valid || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        emailInputEl.focus();
        loginFeedback(securityText('emailInvalid'), 'mail');
        return;
      }
      const request = {};
      pending = request;
      const current = () => pending === request && !emailInputEl.form.hidden &&
        ['register', 'reset'].includes(els.loginView.dataset.page) && email === address();
      loginFeedback();
      updateCooldown();
      try {
        const ch = await ensureLoginChallenge();
        if (!ch || !current()) return;
        const res = await sendFn({
          challengeId: ch.challengeId,
          csrfToken: ch.csrfToken,
          email,
          locale: document.documentElement.lang || '',
        });
        if (pending !== request) return;
        deadlines.set(email, Date.now() + (Number(res.cooldownSeconds) || 60) * 1000);
        if (current()) loginFeedback(t('login.code_sent'), 'mail', true);
      } catch (error) {
        if (pending !== request) return;
        const wait = error.retryAfterSeconds || (error.code === 'ragent_auth_code_cooldown' ? 60 : 0);
        if (wait) deadlines.set(email, Date.now() + wait * 1000);
        if (!current()) return;
        loginFeedback(wait ? securityText('codeWait') : accountError(error, 'login.service_unavailable'), 'mail');
        if (expiredLogin(error)) await renewLoginChallenge();
      } finally {
        if (pending === request) {
          pending = null;
          updateCooldown();
        }
      }
    });
  }

  wireWebCodeButton(els.sendRegisterCodeBtn, els.registerEmail, (args) => cloudAuth.sendRegisterCode(args));
  wireWebCodeButton(els.sendResetCodeBtn, els.resetEmail, (args) => cloudAuth.sendPasswordResetCode(args));

  passkeyLoginButton?.addEventListener('click', async () => {
    if (passkeyLogin || isLocalHostMode) return;
    passkeyLogin = new AbortController();
    const { signal } = passkeyLogin;
    passkeyLoginButton.disabled = true;
    loginFeedback();
    try {
      const ch = await ensureLoginChallenge();
      if (!ch || signal.aborted) return;
      const options = await cloudAuth.passkeyLoginOptions(ch.challengeId, ch.csrfToken, signal);
      const credential = await usePasskey(options.publicKey, signal);
      if (signal.aborted) return;
      const result = await cloudAuth.loginWithPassword({
        ...ch, passkey: {id: options.id, credential}, signal,
      });
      if (signal.aborted) return;
      if (result.status === 'verification_required') return continueLogin(result);
      await completeAuthenticatedSignIn(result, { autoConnectLast: true });
    } catch (error) {
      if (signal.aborted) return;
      loginFeedback(verificationError(error), 'passkey');
      if (error.status) await renewLoginChallenge();
    } finally {
      if (passkeyLogin?.signal === signal) cancelPasskey();
    }
  });

  function continueLogin(result) {
    verifyLogin(cloudAuth, result, (verified) => completeAuthenticatedSignIn(verified, { autoConnectLast: true }), (reason, err) => {
      const fromPasskey = els.loginView.dataset.page === 'account';
      loginFeedback(reason === 'expired' ? securityText('expired')
        : reason === 'limited' ? securityText('limit')
          : reason === 'error' ? accountError(err, 'login.password_failed')
            : reason === 'unavailable' ? t('login.service_unavailable') : '', fromPasskey ? 'passkey' : '');
      (fromPasskey ? passkeyLoginButton : els.loginPassword)?.focus({ preventScroll: true });
      void renewLoginChallenge();
    });
  }

  els.passwordLoginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.passwordLoginBtn.disabled) return;
    els.passwordLoginBtn.disabled = true;
    loginFeedback();
    try {
      const ch = await ensureLoginChallenge();
      if (!ch || els.loginView.dataset.page !== 'login') return;
      const result = await cloudAuth.loginWithPassword({
        challengeId: ch.challengeId,
        expiresAt: ch.expiresAt,
        nonce: ch.nonce,
        csrfToken: ch.csrfToken,
        username: els.loginUsername.value.trim(),
        password: els.loginPassword.value,
      });
      els.loginPassword.value = '';
      if (result.status === 'verification_required') {
        if (els.loginView.dataset.page === 'login') continueLogin(result);
        return;
      }
      await completeAuthenticatedSignIn(result, { autoConnectLast: true });
    } catch (error) {
      if (els.loginView.dataset.page === 'login') loginFeedback(accountError(error, 'login.password_failed'));
      await renewLoginChallenge();
    } finally {
      els.passwordLoginBtn.disabled = false;
    }
  });

  els.registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.registerSubmitBtn.disabled) return;
    els.registerSubmitBtn.disabled = true;
    loginFeedback();
    try {
      const ch = await ensureLoginChallenge();
      if (!ch || els.loginView.dataset.page !== 'register') return;
      const result = await cloudAuth.registerWithEmail({
        challengeId: ch.challengeId,
        nonce: ch.nonce,
        csrfToken: ch.csrfToken,
        email: els.registerEmail.value.trim(),
        code: els.registerCode.value.trim(),
        password: els.registerPassword.value,
        displayName: els.registerDisplayName.value.trim(),
      });
      els.registerPassword.value = '';
      await completeAuthenticatedSignIn(result, { autoConnectLast: true });
    } catch (error) {
      if (els.loginView.dataset.page === 'register') loginFeedback(accountError(error, 'login.register_failed'));
      await renewLoginChallenge();
    } finally {
      els.registerSubmitBtn.disabled = false;
    }
  });

  els.resetPasswordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (els.resetPasswordSubmitBtn.disabled) return;
    els.resetPasswordSubmitBtn.disabled = true;
    loginFeedback();
    const resetEmail = els.resetEmail.value.trim();
    try {
      const ch = await ensureLoginChallenge();
      if (!ch || els.loginView.dataset.page !== 'reset') return;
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
      loginFeedback(t('login.reset_done'), '', true);
      await renewLoginChallenge();
    } catch (error) {
      if (els.loginView.dataset.page === 'reset') loginFeedback(accountError(error, 'login.reset_failed'));
      await renewLoginChallenge();
    } finally {
      els.resetPasswordSubmitBtn.disabled = false;
    }
  });

  els.homeConnPill.addEventListener('click', () => openComputerSwitcherSheet());
  document.getElementById('assistantOptions').addEventListener('click', () => openSettingsSubpage('assistant'));

  welcomeFlow = configureWelcome({
    cancelPasskey, clearLoginFeedback: () => loginFeedback(), accountIntent, pushHistoryLayer,
    scan: () => openBindNewComputerSheet(), retry: () => showLoginView(),
    signedIn: () => !els.appShell.hidden, connect: () => openComputerSwitcherSheet(),
  });
  function bindSearch(buttonId, input, container, refresh) {
    const button = document.getElementById(buttonId);
    button.onclick = () => {
      container.hidden = !container.hidden;
      button.setAttribute('aria-expanded', String(!container.hidden));
      if (container.hidden) { input.value = ''; refresh(); }
      else input.focus();
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); button.click(); button.focus(); }
    });
  }
  const filter = document.getElementById('settingsSearch');
  bindSearch('settingsSearchBtn', filter, filter, filterSettings);
  filter.addEventListener('input', filterSettings);
  bindSearch('showSessionsSearch', els.sessionsSearchInput, els.sessionsSearchInput.parentElement, () => {
    state.searchQuery = '';
    renderSessionsSurface();
  });

  // Sessions Controls + Pull-to-Refresh
  bindPullToRefresh(els.sessionsScrollArea, els.sessionsPullIndicator, () => refreshRemoteCatalog({ silent: true }));
  els.sessionsComputerPill.addEventListener('click', () => openComputerSwitcherSheet());
  els.desktopNewChatBtn.addEventListener('click', showCreateMenu);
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

  // The live progress island and the conversation action sheet are independent.
  els.chatBackBtn.addEventListener('click', () => {
    if (chatController?.dismissOverlay?.()) return;
    closeRunIsland();
    exitChatOverlay();
  });
  els.runIslandPill.addEventListener('click', () => {
    if (!state.activeSessionId && state.connStatus === 'ready') ensureChatController().openTargetPicker();
    else openRunIsland();
  });
  els.runIslandBackdrop.addEventListener('click', () => closeRunIsland());
  els.chatQuickActionsBtn.addEventListener('click', openConversationMenu);
  els.chatEmptyPrimaryBtn.addEventListener('click', () => {
    const first = state.computers.find((c) => c.online);
    if (first) void connectToComputer(first, { openChatAfter: true });
  });
  els.chatEmptySecondaryBtn.addEventListener('click', () => openComputerSwitcherSheet());

  // Settings Subpage Back
  els.settingsSubpageBackBtn.addEventListener('click', leaveSettingsPage);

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

  // Modal controls are separate siblings of both the login page and the workspace.
  window.addEventListener('keydown', event => {
    if (document.querySelector('dialog[open]') || event.isComposing) return;
    const editor = state.tab === 'sessions' && !els.chatPane.inert &&
      els.nativeChatMount.querySelector('.agent-composer-shell[data-fullscreen="true"]');
    const surface = state.sheetOpen ? els.sheetSurface : state.cmdOpen ? els.cmdPaletteOverlay :
      !els.connectingOverlay.hidden ? els.connectingOverlay :
      editor && (els.nativeChatMount.querySelector('.composer-popover:not([hidden])') || editor);
    if (!surface) return;
    if (event.key === 'Tab') trapTab(event, surface);
    if (event.key === 'Escape' && state.sheetOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeSheet();
    } else if (event.key === 'Escape' && editor && !state.cmdOpen && els.connectingOverlay.hidden) {
      event.preventDefault();
      event.stopPropagation();
      chatController?.dismissOverlay();
    }
  }, true);

  // Global Keyboard Shortcuts (Desktop productivity)
  window.addEventListener('keydown', (e) => {
    if (els.appShell.hidden || state.sheetOpen || document.querySelector('dialog[open]') ||
      els.nativeChatMount.querySelector('.agent-composer-shell[data-fullscreen="true"]')) return;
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
    } else if (event.key === AUTH_EPOCH_STORAGE_KEY && !isLocalHostMode) {
      void (async () => {
        const session = await cloudAuth.getSession().catch(() => null);
        if (!session?.authenticated) {
          if (!els.appShell.hidden || state.accountOpaqueId) {
            clearSignedInState();
            await showLoginView(t('login.expired'));
          }
          return;
        }
        const nextOpaqueId = String(session.account?.accountOpaqueId || session.accountOpaqueId || '').trim();
        if (els.appShell.hidden || nextOpaqueId !== state.accountOpaqueId) {
          clearSignedInState();
          await completeAuthenticatedSignIn(session, { autoConnectLast: true });
        }
      })();
    }
  });

  // System color-scheme changes & Responsive breakpoint transitions
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', () => {
    if (state.theme === 'system' || state.theme === 'monet') applyShellTheme(state.theme, { persist: false });
  });
  let wasDesktop = isDesktop();
  window.addEventListener('resize', () => {
    const nowDesktop = isDesktop();
    if (nowDesktop !== wasDesktop) {
      wasDesktop = nowDesktop;
      if (!nowDesktop && state.tab === 'sessions' && !state.chatOpen
        && (state.activeSessionId || state.explicitNewChat)) {
        state.chatOpen = true;
        pushHistoryLayer('chat');
      }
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
  renderCurrentTab();
}

// ---- Bootstrap ----
async function bootstrap() {
  setLocale(state.language);
  applyStaticI18n(document);
  applyShellTheme(state.theme, { persist: false });
  wireEvents();
  showTopLevelScreen('loading');
  const session = await cloudAuth.getSession().catch(() => null);
  if (!session?.authenticated) {
    await showLoginView();
    return;
  }
  await completeAuthenticatedSignIn(session, { autoConnectLast: true });
}

void bootstrap();
