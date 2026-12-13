// P2-B: bubblewrap runner sandbox adapter.
//
// Wraps the tool process a Run launches in a bubblewrap mount/pid namespace:
//   - the whole root is read-only; only the run workspace and the runner home
//     (which holds the provider credential homes) are bound read-write
//   - /tmp and /run are private tmpfs; /proc and /dev are fresh
//   - PID / IPC / UTS namespace isolation
//   - control-plane paths (/var/lib/ragent/config, /etc/ragent) are hidden by
//     binding an empty directory over them, so a Run cannot see the control
//     core even if host file permissions were misconfigured
//
// This is defense-in-depth ON TOP of P0-B/P0-C: the runner already runs as a
// dedicated low-privilege user with no config access and a stripped
// environment.  The sandbox is OFF by default; enable it per-instance with
// RAGENT_RUN_SANDBOX=1 (or any non-empty value). When the flag is unset,
// runs use the ordinary command. An explicit request must never silently
// fall back to an unsandboxed command.
//
// The module is side-effect free except for the one empty dir it creates to
// hide control-plane paths; the caller removes it after the run.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';

export const RUNNER_SANDBOX_ENV = 'RAGENT_RUN_SANDBOX';

// A provider's PATH may contain writable directories. Resolve neither the
// security boundary nor its version probe through that PATH.
export const TRUSTED_BWRAP_PATH = '/usr/bin/bwrap';
export const TRUSTED_SANDBOX_EXEC_PATH = '/usr/bin/sandbox-exec';

/** Probe only a root-owned, non-writable system binary and parent directories. */
export function isBwrapPresent({ stat = lstatSync, exec = execFileSync } = {}) {
  try {
    for (const [name, kind] of [['/', 'dir'], ['/usr', 'dir'], ['/usr/bin', 'dir'], [TRUSTED_BWRAP_PATH, 'file']]) {
      const entry = stat(name);
      if (entry.isSymbolicLink() || entry.uid !== 0 || (entry.mode & 0o022) !== 0
          || (kind === 'dir' ? !entry.isDirectory() : !entry.isFile())) return false;
    }
    exec(TRUSTED_BWRAP_PATH, ['--version'], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

/** True when the trusted runner environment explicitly requests isolation. */
export function isSandboxRequested({ env = process.env } = {}) {
  const mode = String(env[RUNNER_SANDBOX_ENV] || '').trim().toLowerCase();
  return Boolean(mode && !['0', 'false', 'off', 'none', 'no'].includes(mode));
}

/** Availability probe; this does not authorize fallback when requested. */
export function isSandboxAvailable({ env = process.env, platform = process.platform, bwrapPresent = isBwrapPresent } = {}) {
  return platform === 'linux' && isSandboxRequested({ env }) && bwrapPresent();
}

/** Fail closed if a configured sandbox cannot be built on this host. */
export function requireSandboxAvailability({ env = process.env, platform = process.platform, required = false, bwrapPresent = isBwrapPresent } = {}) {
  if (!required && !isSandboxRequested({ env })) return false;
  if (platform !== 'linux' || !bwrapPresent()) {
    throw Object.assign(new Error('The configured runner sandbox is unavailable; refusing an unsandboxed run'), {
      code: 'RUNNER_SANDBOX_UNAVAILABLE',
    });
  }
  return true;
}

/**
 * Build the bubblewrap argv for a sandboxed tool spawn. Exported separately so
 * the arg construction can be asserted (and the S12 read-only variant reused)
 * without creating a temp hide-dir.
 *
 * @param {object} input
 * @param {string} input.command      absolute tool command path
 * @param {string[]} [input.args]     tool arguments
 * @param {string} input.cwd          run workspace (bound read-write by
 *                                    default; bound read-only when
 *                                    readOnly=true)
 * @param {string} input.runnerHome   runner state root (bound read-write outside read-only mode; it is a private runtime home,
 *                                    never the canonical workspace)
 * @param {string[]} [input.hidePaths] absolute control-plane paths to hide
 * @param {string} [input.emptyDir]    empty dir used to hide control-plane
 *                                    paths (created by buildSandboxedSpawn)
 * @param {boolean} [input.readOnly]   true => mount the run workspace with
 *                                    --ro-bind, refusing writes to the
 *                                    canonical workspace (S12 reviewer)
 * @returns {string[]} bwrap argv
 */
export function buildBwrapArgs({
  command,
  args = [],
  cwd = '',
  runnerHome = '',
  hidePaths = [],
  emptyDir = '',
  readOnly = false,
  networkAccess,
  bindReadOnlyPaths = [],
  exposeHostDevices = false,
  readOnlyProviderSeeds = [],
  readOnlyProviderFamily = '',
}) {
  const allowNetwork = typeof networkAccess === 'boolean' ? networkAccess : !readOnly;
  const bwrapArgs = [
    '--ro-bind', '/', '/',
    '--tmpfs', '/tmp',
    '--tmpfs', '/run',
    '--proc', '/proc',
    ...(readOnly ? ['--remount-ro', '/proc'] : []),
    ...(exposeHostDevices ? ['--dev-bind', '/dev', '/dev'] : ['--dev', '/dev']),
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    ...(!allowNetwork ? ['--unshare-net'] : []),
  ];
  // Only bind paths that actually exist: bwrap cannot create a mountpoint
  // under a read-only parent, so a missing runner home would abort the launch.
  if (cwd && existsSync(cwd)) {
    bwrapArgs.push(readOnly ? '--ro-bind' : '--bind', cwd, cwd);
  }
  // A writable home can expose hard links or alternate workspace paths.
  // Read-only runs keep the host filesystem read-only, with private tmpfs.
  if (!readOnly && runnerHome && existsSync(runnerHome)) bwrapArgs.push('--bind', runnerHome, runnerHome);
  // Apply GUI binds after workspace/home mounts so an Xauthority or runtime
  // path inside an otherwise writable user tree remains read-only. Keep the
  // control-plane overlays last so a hostile GUI path cannot reopen a hidden
  // config subtree.
  for (const path of bindReadOnlyPaths) {
    if (path && existsSync(path)) bwrapArgs.push('--ro-bind', path, path);
  }
  for (const path of hidePaths) {
    if (path && emptyDir) bwrapArgs.push('--bind', emptyDir, path);
  }
  if (readOnly) {
    const root = '/tmp/ragent-reviewer';
    if (!['', 'codex', 'claude'].includes(readOnlyProviderFamily)
        || !Array.isArray(readOnlyProviderSeeds) || readOnlyProviderSeeds.length > 5) {
      throw new Error('Invalid read-only provider seed configuration');
    }
    bwrapArgs.push('--perms', '0700', '--dir', root,
      '--perms', '0700', '--dir', `${root}/home`,
      '--perms', '0700', '--dir', `${root}/home/.cache`,
      '--perms', '0700', '--dir', `${root}/home/.config`,
      '--setenv', 'HOME', `${root}/home`,
      '--setenv', 'XDG_CACHE_HOME', `${root}/home/.cache`,
      '--setenv', 'XDG_CONFIG_HOME', `${root}/home/.config`,
      '--setenv', 'TMPDIR', '/tmp', '--setenv', 'TMP', '/tmp', '--setenv', 'TEMP', '/tmp');
    if (readOnlyProviderFamily) {
      const target = `${root}/${readOnlyProviderFamily}`;
      bwrapArgs.push('--perms', '0700', '--dir', target,
        '--setenv', readOnlyProviderFamily === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR', target,
        '--setenv', readOnlyProviderFamily === 'codex' ? 'RAGENT_CODEX_HOME_DIR' : 'RAGENT_CLAUDE_CONFIG_DIR', target);
      const allowedNames = readOnlyProviderFamily === 'codex'
        ? new Set(['config.toml', 'auth.json']) : new Set(['settings.json']);
      const seen = new Set();
      for (let index = 0; index < readOnlyProviderSeeds.length; index += 1) {
        const destination = readOnlyProviderSeeds[index]?.destination;
        if (typeof destination !== 'string' || !destination.startsWith(`${target}/`)
            || !allowedNames.has(destination.slice(target.length + 1)) || seen.has(destination)) {
          throw new Error('Invalid read-only provider seed destination');
        }
        seen.add(destination);
        bwrapArgs.push('--perms', '0600', '--file', String(index + 3), destination);
      }
    } else if (readOnlyProviderSeeds.length) {
      throw new Error('Provider seeds require a provider family');
    }
  }
  bwrapArgs.push('--');
  bwrapArgs.push(command, ...args);
  return bwrapArgs;
}

/**
 * Wrap a tool invocation in bubblewrap.  Returns the sandboxed argv plus a
 * temp empty dir used to hide control-plane paths (caller removes it).
 *
 * @param {object} input
 * @param {string} input.command      absolute tool command path
 * @param {string[]} [input.args]     tool arguments
 * @param {string} input.cwd          run workspace (bound read-write by
 *                                    default; bound read-only when
 *                                    readOnly=true)
 * @param {string} input.runnerHome   runner state root (bound read-write; holds
 *                                    the provider credential homes + HOME)
 * @param {string[]} [input.hidePaths] absolute control-plane paths to hide
 * @param {boolean} [input.readOnly]   true => mount the run workspace with
 *                                    --ro-bind (S12 reviewer variant)
 * @returns {{command:string, args:string[], sandboxed:boolean, emptyDir:string}}
 */
export function buildSandboxedSpawn({
  command,
  args = [],
  cwd = '',
  runnerHome = '',
  hidePaths = [],
  readOnly = false,
  networkAccess,
  bindReadOnlyPaths = [],
  exposeHostDevices = false,
  readOnlyProviderSeeds = [],
  readOnlyProviderFamily = '',
  mkdtemp = mkdtempSync,
}) {
  const emptyDir = mkdtemp(join(tmpdir(), 'ragent-sandbox-hide-'));
  try {
    const bwrapArgs = buildBwrapArgs({
      command,
      args,
      cwd,
      runnerHome,
      hidePaths,
      emptyDir,
      readOnly,
      networkAccess,
      bindReadOnlyPaths,
      exposeHostDevices,
      readOnlyProviderSeeds,
      readOnlyProviderFamily,
    });
    return { command: TRUSTED_BWRAP_PATH, args: bwrapArgs, sandboxed: true, emptyDir };
  } catch (error) {
    // The caller cannot clean up a directory we never returned. Only remove
    // the empty directory we just created; never recursively remove contents.
    try { rmdirSync(emptyDir); } catch {}
    throw error;
  }
}

export function isSandboxExecPresent({ stat = lstatSync, exec = execFileSync } = {}) {
  try {
    for (const [name, kind] of [['/', 'dir'], ['/usr', 'dir'], ['/usr/bin', 'dir'], [TRUSTED_SANDBOX_EXEC_PATH, 'file']]) {
      const entry = stat(name);
      if (entry.isSymbolicLink() || entry.uid !== 0 || (entry.mode & 0o022) !== 0
          || (kind === 'dir' ? !entry.isDirectory() : !entry.isFile())) return false;
    }
    exec(TRUSTED_SANDBOX_EXEC_PATH, ['-n', 'no-network', 'true'], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function escapeSeatbeltString(value) {
  const raw = String(value || '');
  if (!raw || /[\0\r\n]/.test(raw)) throw new Error('Invalid Seatbelt path');
  return `"${raw.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

export function buildMacSandboxProfile({
  cwd = '',
  runnerHome = '',
  hidePaths = [],
  readOnly = false,
  networkAccess = true,
  tempRoot = tmpdir(),
} = {}) {
  const allowNetwork = typeof networkAccess === 'boolean' ? networkAccess : !readOnly;
  const rules = [
    '(version 1)',
    '(deny default)',
    '(import "system.sb")',
    '(allow process*)',
    '(allow sysctl-read)',
    '(allow ipc*)',
    '(allow mach*)',
    '(allow signal)',
    '(allow file-read*)',
  ];
  for (const hidden of Array.isArray(hidePaths) ? hidePaths : []) {
    if (typeof hidden === 'string' && hidden.trim()) {
      rules.push(`(deny file-read* file-write* (subpath ${escapeSeatbeltString(hidden.trim())}))`);
    }
  }
  if (allowNetwork) {
    rules.push('(allow network*)');
  }
  rules.push('(allow file-write* (literal "/dev/null"))');
  rules.push('(allow file-write* (regex #"^/dev/"))');
  if (!readOnly) {
    const writableRoots = [cwd, runnerHome, tempRoot, '/private/tmp', '/tmp']
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean);
    for (const root of new Set(writableRoots)) {
      rules.push(`(allow file-write* (subpath ${escapeSeatbeltString(root)}))`);
    }
  }
  return `${rules.join('\n')}\n`;
}

export function buildMacSandboxedSpawn({
  command,
  args = [],
  cwd = '',
  runnerHome = '',
  hidePaths = [],
  readOnly = false,
  networkAccess = true,
  tempRoot = tmpdir(),
  mkdtemp = mkdtempSync,
} = {}) {
  const profileDir = mkdtemp(join(tmpdir(), 'ragent-mac-sandbox-'));
  const profilePath = join(profileDir, 'sandbox.sb');
  try {
    const profile = buildMacSandboxProfile({
      cwd,
      runnerHome,
      hidePaths,
      readOnly,
      networkAccess,
      tempRoot,
    });
    writeFileSync(profilePath, profile, { encoding: 'utf8', mode: 0o600 });
    return {
      command: TRUSTED_SANDBOX_EXEC_PATH,
      args: ['-f', profilePath, command, ...args],
      sandboxed: true,
      emptyDir: profileDir,
      profilePath,
    };
  } catch (error) {
    try { rmdirSync(profileDir); } catch {}
    throw error;
  }
}

const WINDOWS_CONTROL_PLANE_SECRET_ENV_KEYS = [
  'RAGENT_CONFIG_DIR',
  'RAGENT_SERVICE_OWNERSHIP_TOKEN',
  'RAGENT_OWNER_HOST_TOKEN',
  'RAGENT_NATIVE_OAUTH_LOCK_PATH',
  'RAGENT_NATIVE_OAUTH_LOCK_TOKEN',
];

export async function buildWindowsConservativeSandboxSpec({
  command,
  args = [],
  shell = false,
  windowsVerbatimArguments = false,
  cwd = '',
  workspaceRoot = '',
  readOnly = false,
  networkAccess = true,
  tempRoot = '',
  env = process.env,
  mkdtemp = mkdtempSync,
} = {}) {
  const allowNetwork = typeof networkAccess === 'boolean' ? networkAccess : !readOnly;
  let runTempDir = tempRoot;
  if (runTempDir) {
    try {
      mkdirSync(runTempDir, { recursive: true });
      const st = lstatSync(runTempDir);
      if (!st.isDirectory()) runTempDir = '';
    } catch {
      runTempDir = '';
    }
  }
  if (!runTempDir) {
    const baseTemp = (typeof env?.TEMP === 'string' && env.TEMP.trim())
      || (typeof env?.TMP === 'string' && env.TMP.trim())
      || tmpdir();
    try {
      mkdirSync(baseTemp, { recursive: true });
      runTempDir = mkdtemp(join(baseTemp, 'ragent-win-sandbox-'));
    } catch {
      const fallbackTemp = tmpdir();
      mkdirSync(fallbackTemp, { recursive: true });
      runTempDir = mkdtemp(join(fallbackTemp, 'ragent-win-sandbox-'));
    }
  }
  const sanitizedEnv = { ...(env || {}) };
  for (const key of WINDOWS_CONTROL_PLANE_SECRET_ENV_KEYS) {
    delete sanitizedEnv[key];
  }
  sanitizedEnv.TEMP = runTempDir;
  sanitizedEnv.TMP = runTempDir;
  sanitizedEnv.TMPDIR = runTempDir;
  sanitizedEnv.RAGENT_SANDBOX_MODE = readOnly ? 'read-only' : 'workspace-write';
  sanitizedEnv.RAGENT_SANDBOX_WORKSPACE_ROOT = String(workspaceRoot || cwd || '');
  sanitizedEnv.RAGENT_SANDBOX_NETWORK_ACCESS = allowNetwork ? '1' : '0';
  return {
    file: command,
    args: [...args],
    shell: Boolean(shell),
    windowsVerbatimArguments: windowsVerbatimArguments === true,
    env: sanitizedEnv,
    sandboxed: true,
    tempDir: runTempDir,
  };
}

export function isConservativeWorkspaceMode(riskMode) {
  return ['conservative-auto', 'safe'].includes(String(riskMode || '').trim());
}

export function resolveConservativeSandboxBackend({
  riskMode = '',
  readOnlyWorkspace = null,
  platform = process.platform,
  isCodexAppServerFamily = false,
  bwrapPresent = isBwrapPresent,
  sandboxExecPresent = isSandboxExecPresent,
} = {}) {
  if (readOnlyWorkspace) {
    if (platform === 'linux' && bwrapPresent()) return 'linux-bwrap-readonly';
    if (platform === 'darwin' && sandboxExecPresent()) return 'macos-seatbelt-readonly';
    return 'read-only-policy';
  }
  if (!isConservativeWorkspaceMode(riskMode) || isCodexAppServerFamily) {
    return 'none';
  }
  if (platform === 'linux' && bwrapPresent()) return 'linux-bwrap-workspace';
  if (platform === 'darwin' && sandboxExecPresent()) return 'macos-seatbelt-workspace';
  if (platform === 'win32') return 'windows-workspace';
  return 'none';
}
