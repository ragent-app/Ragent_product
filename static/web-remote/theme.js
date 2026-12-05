// Shared Theme & Language Manager for Ragent Cloud Web Shell.
// Synchronizes bidirectionally with workbench.html via localStorage ("ragent.theme", "ragent.uiLanguage")
// and postMessage so Shell & embedded Workbench always stay in perfect visual harmony.

export const THEME_STORAGE_KEY = 'ragent.theme';
export const LANGUAGE_STORAGE_KEY = 'ragent.uiLanguage';
export const LINK_PREVIEW_STORAGE_KEY = 'ragent.linkPreviewEnabled';

export const THEME_PRESETS = [
  {
    id: 'system',
    label: '跟随系统',
    enLabel: 'System',
    canvasLight: '#F2F2F7',
    canvasDark: '#000000',
    surfaceLight: '#E5EAF1',
    surfaceDark: '#262626',
    accentLight: '#536AC2',
    accentDark: '#8EA8FF',
    splitPreview: true,
  },
  {
    id: 'light',
    label: '浅色',
    enLabel: 'Light',
    canvas: '#F2F2F7',
    surface: '#FFFFFF',
    accent: '#536AC2',
    dark: false,
  },
  {
    id: 'dark',
    label: 'OLED 深色',
    enLabel: 'OLED Dark',
    canvas: '#000000',
    surface: '#242426',
    accent: '#8EA8FF',
    dark: true,
  },
  {
    id: 'blue',
    label: '星夜蓝',
    enLabel: 'Indigo Night',
    canvas: '#0B1020',
    surface: '#19223B',
    accent: '#8EA8FF',
    dark: true,
  },
  {
    id: 'amber',
    label: '琥珀暖',
    enLabel: 'Warm Amber',
    canvas: '#F7F2E8',
    surface: '#EFE6D5',
    accent: '#B56E15',
    dark: false,
  },
  {
    id: 'purple',
    label: '暮光紫',
    enLabel: 'Twilight Violet',
    canvas: '#0E0A18',
    surface: '#221A34',
    accent: '#C4A1FF',
    dark: true,
  },
  {
    id: 'green',
    label: '森系绿',
    enLabel: 'Forest Green',
    canvas: '#07110C',
    surface: '#16281F',
    accent: '#5ED98A',
    dark: true,
  },
  {
    id: 'rose',
    label: '绯樱粉',
    enLabel: 'Rose Dusk',
    canvas: '#140B10',
    surface: '#2A1822',
    accent: '#FF8FB3',
    dark: true,
  },
  {
    id: 'teal',
    label: '青碧蓝',
    enLabel: 'Ocean Teal',
    canvas: '#071215',
    surface: '#14272D',
    accent: '#64D2FF',
    dark: true,
  },
];

export const LANGUAGE_OPTIONS = [
  { id: 'auto', label: '跟随浏览器', native: 'Auto' },
  { id: 'zh-CN', label: '简体中文', native: '简体中文' },
  { id: 'zh-TW', label: '繁體中文', native: '繁體中文' },
  { id: 'en', label: 'English', native: 'English' },
  { id: 'ja', label: '日本語', native: '日本語' },
  { id: 'ko', label: '한국어', native: '한국어' },
  { id: 'fr', label: 'Français', native: 'Français' },
  { id: 'es', label: 'Español', native: 'Español' },
];

const VALID_THEME_IDS = new Set(THEME_PRESETS.map((t) => t.id));
const VALID_LANG_IDS = new Set(LANGUAGE_OPTIONS.map((l) => l.id));

export function normalizeTheme(value) {
  const v = String(value || '').trim().toLowerCase();
  return VALID_THEME_IDS.has(v) ? v : 'system';
}

export function normalizeLanguage(value) {
  const v = String(value || '').trim();
  return VALID_LANG_IDS.has(v) ? v : 'auto';
}

export function readStoredTheme() {
  try {
    return normalizeTheme(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

export function readStoredLanguage() {
  try {
    return normalizeLanguage(localStorage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function isThemeCurrentlyDark(themeId = readStoredTheme()) {
  const normalized = normalizeTheme(themeId);
  if (normalized === 'system') {
    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  }
  const preset = THEME_PRESETS.find((t) => t.id === normalized);
  return Boolean(preset?.dark);
}

export function getThemeLabel(themeId) {
  const preset = THEME_PRESETS.find((t) => t.id === normalizeTheme(themeId));
  return preset?.label || '跟随系统';
}

export function getLanguageLabel(langId) {
  const opt = LANGUAGE_OPTIONS.find((l) => l.id === normalizeLanguage(langId));
  return opt?.label || '跟随浏览器';
}

function updateThemeColorMeta(themeId) {
  const preset = THEME_PRESETS.find((t) => t.id === normalizeTheme(themeId)) || THEME_PRESETS[0];
  const lightMeta = document.querySelector('meta[name="theme-color"][media="(prefers-color-scheme: light)"]');
  const darkMeta = document.querySelector('meta[name="theme-color"][media="(prefers-color-scheme: dark)"]');
  if (preset.splitPreview) {
    lightMeta?.setAttribute('content', preset.canvasLight);
    darkMeta?.setAttribute('content', preset.canvasDark);
  } else {
    lightMeta?.setAttribute('content', preset.canvas);
    darkMeta?.setAttribute('content', preset.canvas);
  }
}

export function applyShellTheme(themeId, { persist = true, notifyFrame = null } = {}) {
  const normalized = normalizeTheme(themeId);
  const root = document.documentElement;
  if (normalized === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', normalized);
  }
  root.dataset.resolvedScheme = isThemeCurrentlyDark(normalized) ? 'dark' : 'light';
  updateThemeColorMeta(normalized);
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, normalized); } catch {}
  }
  if (notifyFrame?.contentWindow) {
    try {
      notifyFrame.contentWindow.postMessage({ type: 'ragent:set-theme', theme: normalized }, window.location.origin);
    } catch {}
  }
  return normalized;
}

export function readLinkPreviewEnabled() {
  try {
    return localStorage.getItem(LINK_PREVIEW_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function writeLinkPreviewEnabled(enabled) {
  const next = Boolean(enabled);
  try {
    localStorage.setItem(LINK_PREVIEW_STORAGE_KEY, next ? 'true' : 'false');
  } catch {}
  return next;
}

export function applyShellLanguage(langId, { persist = true, notifyFrame = null } = {}) {
  const normalized = normalizeLanguage(langId);
  if (persist) {
    try {
      if (normalized === 'auto') localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      else localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
    } catch {}
  }
  if (notifyFrame?.contentWindow) {
    try {
      notifyFrame.contentWindow.postMessage({ type: 'ragent:set-language', language: normalized }, window.location.origin);
    } catch {}
  }
  return normalized;
}
