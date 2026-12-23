// AgY runtime boundary.
//
// AgY keeps both its files and its OS keyring credential in the user's
// process environment.  HOME alone is not an account boundary on Linux,
// macOS, or Windows: the session D-Bus/keyring, macOS Keychain, and Windows
// Credential Manager are shared across every HOME under the same OS user.
// The launcher below gives AgY a managed HOME, a private Linux D-Bus session,
// and on Windows/macOS triggers AgY's SSH-session file-storage detector so
// OAuth credentials stay isolated inside Ragent's per-account antigravity-oauth-token
// file rather than reading/writing the shared OS Credential Manager or Keychain.

import { access, chmod, constants as fsConstants, copyFile, lstat, mkdir, readFile, stat, writeFile } from 'fs/promises';
import { homedir, tmpdir } from 'os';
import { delimiter, dirname, isAbsolute, join, posix, relative, resolve, win32 } from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

import { AGY_CONTROL_HOME_DIR } from './config.mjs';
import { resolveExecutableCommandPathAsync } from './executable-resolution.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const AGY_RUNTIME_LAUNCHER_PATH = join(__dirname, '..', 'scripts', 'agy-runtime-launcher.mjs');
export const AGY_RUNTIME_HOME_ENV = 'RAGENT_AGY_HOME_DIR';
export const AGY_GEMINI_DIR_ENV = 'RAGENT_AGY_GEMINI_DIR';
export const AGY_APP_DATA_DIR_ENV = 'RAGENT_AGY_APP_DATA_DIR';
export const AGY_AUTH_FILENAME = 'antigravity-oauth-token';
export const AGY_AUTH_RELATIVE_PATH = join('.gemini', 'antigravity-cli', AGY_AUTH_FILENAME);
export const AGY_KEYRING_BYPASS_SSH_CONNECTION = '127.0.0.1 0 127.0.0.1 22';
export const DEFAULT_AGY_APP_DATA_REL_DIR = 'antigravity-cli';
export const AGY_SESSION_STATE_SUBDIRS = Object.freeze(['conversations', 'brain']);
export const AGY_SESSION_STATE_FILES = Object.freeze(['conversation_summaries.db']);
const AGY_RUNTIME_FAMILIES = new Set(['agy-json', 'agy-stream-json', 'agy-stream-json-bidi', 'agy-acp']);

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function pathFromEnv(value) {
  const candidate = trimString(value);
  if (!candidate) return '';
  return isAbsolute(candidate) ? resolve(candidate) : resolve(process.cwd(), candidate);
}

export function isAgyRuntime({ toolId = '', runtimeFamily = '' } = {}) {
  const tool = trimString(toolId).toLowerCase();
  const family = trimString(runtimeFamily).toLowerCase();
  return tool === 'agy' || tool === 'antigravity' || AGY_RUNTIME_FAMILIES.has(family);
}

export function normalizeAgySessionKey(sessionId) {
  const value = trimString(sessionId);
  if (!value) return '';
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(value) || value === '.' || value === '..' || value.includes('..')) {
    throw new Error('Invalid AgY session identifier for storage isolation');
  }
  return value;
}

export function resolveAgyGeminiDir({
  geminiDir = '',
  homeDir = '',
  environment = process.env,
  control = false,
} = {}) {
  const explicit = pathFromEnv(geminiDir) || pathFromEnv(environment?.[AGY_GEMINI_DIR_ENV]);
  if (explicit) return explicit;
  const resolvedHome = resolveAgyHome({ homeDir, environment, control });
  return join(resolvedHome, '.gemini');
}

// `agy acp --app-data-dir` passes the value to fs.NewRelativePath under
// --gemini-dir and rejects absolute paths (`must not be absolute`). Keep the
// returned path strictly relative, free of traversal, and forward-slash clean.
export function normalizeAgyAppDataRelDir(appDataDir = '', {
  geminiDir = '',
  sessionId = '',
  defaultDir = DEFAULT_AGY_APP_DATA_REL_DIR,
} = {}) {
  const raw = trimString(appDataDir);
  if (!raw) {
    const safeSession = normalizeAgySessionKey(sessionId);
    return safeSession ? `sessions/${safeSession}` : defaultDir;
  }
  if (raw.includes('\0')) {
    throw new Error('AgY --app-data-dir contains invalid null byte');
  }
  let candidate = raw;
  if (isAbsolute(raw) || win32.isAbsolute(raw) || posix.isAbsolute(raw) || /^[A-Za-z]:/.test(raw)) {
    const resolvedGemini = pathFromEnv(geminiDir);
    if (!resolvedGemini) {
      throw new Error('AgY --app-data-dir must be a safe relative path under --gemini-dir (agy rejects absolute paths)');
    }
    const rel = relative(resolvedGemini, resolve(raw));
    if (!rel || rel === '.' || rel.startsWith('..') || isAbsolute(rel) || win32.isAbsolute(rel)) {
      throw new Error('AgY --app-data-dir must stay inside --gemini-dir');
    }
    candidate = rel;
  }
  const segments = candidate.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === '.' || segment === '..' || /^[A-Za-z]:/.test(segment))) {
    throw new Error('AgY --app-data-dir must not contain path traversal segments');
  }
  return segments.join('/');
}

export function resolveAgySessionStorage({
  homeDir = '',
  geminiDir = '',
  appDataDir = '',
  sessionId = '',
  environment = process.env,
  control = false,
} = {}) {
  const resolvedHome = resolveAgyHome({ homeDir, environment, control });
  const resolvedGeminiDir = resolveAgyGeminiDir({ geminiDir, homeDir: resolvedHome, environment, control });
  const explicitAppData = trimString(appDataDir) || trimString(environment?.[AGY_APP_DATA_DIR_ENV]);
  const appDataRelDir = normalizeAgyAppDataRelDir(explicitAppData, {
    geminiDir: resolvedGeminiDir,
    sessionId,
  });
  return {
    homeDir: resolvedHome,
    geminiDir: resolvedGeminiDir,
    appDataRelDir,
    appDataDir: resolve(resolvedGeminiDir, ...appDataRelDir.split('/')),
  };
}

export async function ensureAgySessionStorage({
  homeDir = '',
  geminiDir = '',
  appDataDir = '',
  sessionId = '',
  environment = process.env,
  control = false,
  runnerReadable = false,
  mkdirImpl = mkdir,
  chmodImpl = chmod,
  statImpl = stat,
  copyFileImpl = copyFile,
} = {}) {
  const storage = resolveAgySessionStorage({
    homeDir,
    geminiDir,
    appDataDir,
    sessionId,
    environment,
    control,
  });
  const mode = runnerReadable ? 0o770 : 0o700;
  await mkdirImpl(storage.homeDir, { recursive: true, mode });
  await mkdirImpl(storage.geminiDir, { recursive: true, mode });
  await mkdirImpl(storage.appDataDir, { recursive: true, mode });
  for (const subdir of AGY_SESSION_STATE_SUBDIRS) {
    await mkdirImpl(join(storage.appDataDir, subdir), { recursive: true, mode });
  }
  for (const dir of [storage.homeDir, storage.geminiDir, storage.appDataDir]) {
    await chmodImpl(dir, mode).catch(() => {});
  }
  // `agy acp --app-data-dir <rel>` reads/writes `antigravity-oauth-token`
  // inside `--app-data-dir` (e.g. `.gemini/sessions/<id>/`) rather than
  // `.gemini/antigravity-cli/`. Mirror the prepared account token there when
  // the session app-data directory does not already carry one (never overwrite
  // a token that the running session may have refreshed).
  const sourceAuthFile = resolveAgyAuthFile(storage.homeDir);
  const targetAuthFile = join(storage.appDataDir, AGY_AUTH_FILENAME);
  if (resolve(sourceAuthFile) !== resolve(targetAuthFile)) {
    const targetInfo = await statImpl(targetAuthFile).catch(() => null);
    if (!targetInfo?.isFile() || targetInfo.size <= 0) {
      const sourceInfo = await statImpl(sourceAuthFile).catch(() => null);
      if (sourceInfo?.isFile() && sourceInfo.size > 0) {
        await copyFileImpl(sourceAuthFile, targetAuthFile);
        await chmodImpl(targetAuthFile, runnerReadable ? 0o640 : 0o600).catch(() => {});
      }
    }
  }
  return storage;
}

const AGY_BYPASS_TOOL_PERMISSIONS = new Set(['always-proceed', 'auto', 'allow-all', 'bypass']);

/**
 * Ensure an isolated Ragent-managed AgY session app-data directory does not
 * carry `toolPermission: "always-proceed"` (which makes AgY 1.5.12 skip
 * `session/request_permission` even in `default` mode).
 */
export async function ensureAgyGatedSettings(appDataDir) {
  const dir = trimString(appDataDir);
  if (!dir) return false;
  const settingsPath = join(dir, 'settings.json');
  try {
    const info = await lstat(settingsPath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 256 * 1024) return false;
    const raw = await readFile(settingsPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const current = trimString(parsed.toolPermission).toLowerCase();
    if (!current || !AGY_BYPASS_TOOL_PERMISSIONS.has(current)) return false;
    delete parsed.toolPermission;
    await writeFile(settingsPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

// AgY stream-json consumes one user event per NDJSON line. Keeping this
// serializer in the runtime boundary makes the sidecar and direct API path
// use the same protocol, including for prompts containing newlines or quotes.
export function buildAgyStreamInput(prompt) {
  const content = prompt === undefined || prompt === null ? '' : String(prompt);
  return `${JSON.stringify({
    event: 'user',
    message: { role: 'user', content },
  })}\n`;
}

export function resolveAgyHome({ homeDir = '', environment = process.env, control = false } = {}) {
  const explicit = pathFromEnv(homeDir) || pathFromEnv(environment?.[AGY_RUNTIME_HOME_ENV]);
  if (explicit) return explicit;
  if (control) return AGY_CONTROL_HOME_DIR;
  const runnerHome = pathFromEnv(environment?.RAGENT_PROVIDER_HOMES_DIR);
  if (runnerHome && trimString(environment?.RAGENT_RUNNER_LAUNCH_MODE)) {
    return join(runnerHome, 'agy');
  }
  return AGY_CONTROL_HOME_DIR;
}

export async function ensureAgyHome(homeDir = AGY_CONTROL_HOME_DIR) {
  const resolvedHome = pathFromEnv(homeDir) || AGY_CONTROL_HOME_DIR;
  await mkdir(resolvedHome, { recursive: true, mode: 0o700 });
  await chmod(resolvedHome, 0o700).catch(() => {});
  return resolvedHome;
}

export function resolveAgyAuthFile(homeDir = AGY_CONTROL_HOME_DIR) {
  return join(pathFromEnv(homeDir) || AGY_CONTROL_HOME_DIR, AGY_AUTH_RELATIVE_PATH);
}

// The control plane owns the official login, while each Run gets a fresh copy
// of the CLI token in its own HOME.  This keeps the runner away from control
// files and prevents concurrent AgY Runs from sharing mutable CLI state.
export async function prepareAgyRunHome({
  homeDir,
  sourceHome = AGY_CONTROL_HOME_DIR,
  runnerReadable = false,
  runnerOwnerUid = null,
  runnerOwnerGid = null,
  copyFileImpl = copyFile,
  chmodImpl = chmod,
  mkdirImpl = mkdir,
  statImpl = stat,
  chownImpl = null,
} = {}) {
  const targetHome = await ensureAgyHome(homeDir);
  const targetAuthFile = resolveAgyAuthFile(targetHome);
  const sourceAuthFile = resolveAgyAuthFile(sourceHome);
  let sourceInfo;
  try {
    sourceInfo = await statImpl(sourceAuthFile);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { ok: false, reason: 'agy-credential-missing', homeDir: targetHome, authFile: targetAuthFile };
    }
    throw error;
  }
  if (!sourceInfo.isFile() || sourceInfo.size <= 0) {
    return { ok: false, reason: 'agy-credential-missing', homeDir: targetHome, authFile: targetAuthFile };
  }

  const authDir = dirname(targetAuthFile);
  const geminiDir = dirname(authDir);
  await mkdirImpl(authDir, { recursive: true, mode: runnerReadable ? 0o770 : 0o700 });
  await chmodImpl(targetHome, runnerReadable ? 0o770 : 0o700).catch(() => {});
  await chmodImpl(geminiDir, runnerReadable ? 0o770 : 0o700).catch(() => {});
  await chmodImpl(authDir, runnerReadable ? 0o770 : 0o700).catch(() => {});
  await copyFileImpl(sourceAuthFile, targetAuthFile);
  await chmodImpl(targetAuthFile, runnerReadable ? 0o640 : 0o600).catch(() => {});

  if (Number.isInteger(runnerOwnerUid) && Number.isInteger(runnerOwnerGid) && typeof chownImpl === 'function') {
    for (const path of [targetHome, geminiDir, authDir, targetAuthFile]) {
      await chownImpl(path, runnerOwnerUid, runnerOwnerGid);
    }
  }
  return { ok: true, homeDir: targetHome, authFile: targetAuthFile };
}

export async function buildAgyRuntimeEnv(baseEnv = {}, options = {}) {
  const env = { ...baseEnv };
  const homeDir = await ensureAgyHome(resolveAgyHome(options));
  const platform = options.platform || process.platform;

  env.HOME = homeDir;
  env[AGY_RUNTIME_HOME_ENV] = homeDir;
  // `AGY_HOME` is an external CLI override commonly used by terminal
  // profiles.  Leaving it in the child environment defeats the managed HOME
  // boundary and lets a terminal login overwrite another AgY account.
  delete env.AGY_HOME;
  env.XDG_CONFIG_HOME = join(homeDir, '.config');
  env.XDG_CACHE_HOME = join(homeDir, '.cache');
  env.XDG_DATA_HOME = join(homeDir, '.local', 'share');

  if (platform === 'win32') {
    // Node's os.homedir() and many Windows CLIs ignore HOME and resolve from
    // USERPROFILE/APPDATA instead. Bind all common roots to the same managed
    // directory so the boundary behaves the same on Windows deployments.
    env.USERPROFILE = homeDir;
    env.APPDATA = join(homeDir, 'AppData', 'Roaming');
    env.LOCALAPPDATA = join(homeDir, 'AppData', 'Local');
  }

  const resolvedGeminiDir = trimString(options.geminiDir) || trimString(baseEnv?.[AGY_GEMINI_DIR_ENV]);
  const resolvedAppDataDir = trimString(options.appDataDir) || trimString(baseEnv?.[AGY_APP_DATA_DIR_ENV]);
  const resolvedSessionId = trimString(options.sessionId);
  if (resolvedGeminiDir || resolvedAppDataDir || resolvedSessionId) {
    const storage = await ensureAgySessionStorage({
      homeDir,
      geminiDir: resolvedGeminiDir,
      appDataDir: resolvedAppDataDir,
      sessionId: resolvedSessionId,
      environment: env,
      control: options.control === true,
    });
    env[AGY_GEMINI_DIR_ENV] = storage.geminiDir;
    env[AGY_APP_DATA_DIR_ENV] = storage.appDataRelDir;
  }

  // These point at the desktop user's keyring.  The launcher replaces them
  // with a private session when possible and uses an unreachable address in
  // the dependency-free fallback; either way they must never leak through.
  delete env.GNOME_KEYRING_CONTROL;
  delete env.GNOME_KEYRING_PID;
  delete env.DBUS_SESSION_BUS_ADDRESS;
  if (platform === 'linux') {
    env.RAGENT_AGY_PRIVATE_KEYRING = '1';
    env.DBUS_SESSION_BUS_ADDRESS = 'unix:path=/ragent-agy-private-bus';
  }
  if (platform === 'win32' || platform === 'darwin') {
    // AgY's composite token storage uses Windows Credential Manager / macOS
    // Keychain unless its SSH-session detector triggers file-based storage
    // under the managed appDataDir. Setting SSH_CONNECTION deterministically
    // keeps OAuth login, quota probes, and multi-account runs isolated inside
    // Ragent's managed HOME.
    if (!trimString(env.SSH_CONNECTION) && !trimString(env.SSH_CLIENT) && !trimString(env.SSH_TTY)) {
      env.SSH_CONNECTION = AGY_KEYRING_BYPASS_SSH_CONNECTION;
    }
  }
  return env;
}

export function buildAgyRuntimeLaunchSpec({
  command,
  args = [],
  env = process.env,
  cwd,
  nodePath = process.execPath,
  launcherPath = AGY_RUNTIME_LAUNCHER_PATH,
} = {}) {
  const target = trimString(command);
  if (!target) throw new Error('AgY runtime command is required');
  const launcher = pathFromEnv(launcherPath);
  if (!launcher) throw new Error('AgY runtime launcher path is invalid');
  const spec = {
    file: nodePath,
    args: [launcher, '--', target, ...args.map((value) => String(value))],
    shell: false,
    env,
  };
  if (cwd !== undefined) spec.cwd = cwd;
  return spec;
}

export function shellQuote(value) {
  const text = String(value ?? '');
  return `'${text.replace(/'/g, `'"'"'`)}'`;
}

export function buildAgyRuntimeShellCommand({
  command,
  args = [],
  nodePath = process.execPath,
  launcherPath = AGY_RUNTIME_LAUNCHER_PATH,
} = {}) {
  return [nodePath, launcherPath, '--', command, ...args]
    .map(shellQuote)
    .join(' ');
}

export async function resolveAgySupportCommand(command) {
  const value = trimString(command);
  if (!value) return null;
  try {
    return await resolveExecutableCommandPathAsync(value);
  } catch {
    return null;
  }
}

export async function canReadExecutable(path) {
  try {
    await access(path, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function runtimeTempRoot() {
  return trimString(process.env.TMPDIR) || tmpdir();
}

export function pathEntries(value = process.env.PATH) {
  return String(value || '').split(delimiter).map((entry) => entry.trim()).filter(Boolean);
}

export { AGY_CONTROL_HOME_DIR };
