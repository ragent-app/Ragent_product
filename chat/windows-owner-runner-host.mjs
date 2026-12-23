import { timingSafeEqual } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildPlatformSpawnSpec, buildWin32SpawnSpec } from '../lib/executable-resolution.mjs';
import { acquireNativeOAuthLock } from '../lib/provider-runtime/oauth-lock.mjs';
import { assertOrdinaryWindowsExecutionIdentity, readWindowsExecutionIdentity } from '../lib/windows-execution-identity.mjs';
import { spawnManagedProviderProcess } from '../lib/windows-managed-spawn.mjs';
import { getConfiguredProxyEnvironment, NETWORK_PROXY_ENV_KEYS, resolveRunnerProxyDetails } from '../lib/network-proxy.mjs';
import {
  codexAppServerBrokerLockPath,
  codexAppServerBrokerSocketPath,
  ensureCodexAppServerBroker,
  isCodexAppServerBrokerReady,
} from './codex-app-server-broker.mjs';
import { buildSharedCodexWindowsHook } from './codex-shared-windows-hook.mjs';
import { secureWindowsCodexBrokerPipe } from './codex-windows-broker-pipe-security.mjs';

const safeSegment = (value, fallback = 'default') => {
  const cleaned = String(value || '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return (cleaned || fallback).slice(0, 96);
};

function verifyAuthToken(supplied, expected) {
  if (typeof supplied !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendLine(socket, payload) {
  if (!socket.destroyed && socket.writable) {
    socket.write(`${JSON.stringify(payload)}\n`);
  }
}

function resolveUserDataRoot(env = process.env) {
  const base = (typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim())
    || (typeof env.USERPROFILE === 'string' && env.USERPROFILE.trim())
    || os.tmpdir();
  return join(base, 'Ragent');
}

function mergeOwnerEnv(envOverrides = {}, removeEnvKeys = []) {
  const merged = { ...process.env };
  for (const key of Array.isArray(removeEnvKeys) ? removeEnvKeys : []) {
    if (typeof key === 'string' && key) delete merged[key];
  }
  if (envOverrides && typeof envOverrides === 'object') {
    for (const [k, v] of Object.entries(envOverrides)) {
      if (typeof k !== 'string' || !k) continue;
      if (v === null || v === undefined) delete merged[k];
      else merged[k] = String(v);
    }
  }
  return merged;
}

async function ensureWritableOwnerTempEnv(env, fallbackDirs = []) {
  if (!env || typeof env !== 'object') return '';
  const localAppTemp = typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim()
    ? join(env.LOCALAPPDATA.trim(), 'Temp')
    : '';
  const candidates = [
    env.TEMP,
    env.TMP,
    env.TMPDIR,
    ...(Array.isArray(fallbackDirs) ? fallbackDirs : []),
    localAppTemp,
    os.tmpdir(),
  ].map((entry) => (typeof entry === 'string' ? entry.trim() : '')).filter(Boolean);
  for (const dir of candidates) {
    try {
      await mkdir(dir, { recursive: true });
      const st = await stat(dir);
      if (!st.isDirectory()) continue;
      const probe = join(dir, `.ragent-owner-tmp-${process.pid}-${Date.now()}.tmp`);
      await writeFile(probe, '');
      await unlink(probe);
      env.TEMP = dir;
      env.TMP = dir;
      env.TMPDIR = dir;
      return dir;
    } catch {}
  }
  return '';
}

async function stageFiles(targetDir, files) {
  if (!files || typeof files !== 'object') return;
  await mkdir(targetDir, { recursive: true, mode: 0o700 });
  for (const [name, content] of Object.entries(files)) {
    const cleanRel = typeof name === 'string' ? name.replace(/\\/g, '/') : '';
    const segments = cleanRel.split('/').filter(Boolean);
    if (!cleanRel || cleanRel.startsWith('/') || /^[A-Za-z]:/.test(cleanRel)
        || segments.length === 0
        || segments.some((seg) => seg === '.' || seg === '..' || /[\\/:*?"<>|\0\r\n]/.test(seg) || !/^[a-zA-Z0-9._@ +()-]+$/.test(seg))) {
      throw new Error(`Invalid staged filename: ${name}`);
    }
    const targetPath = join(targetDir, ...segments);
    await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 });
    if (typeof content === 'string') {
      await writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
    } else if (content && typeof content === 'object' && typeof content.b64 === 'string') {
      await writeFile(targetPath, Buffer.from(content.b64, 'base64'), { mode: 0o600 });
    }
  }
}

function rewriteAgyGeminiDirArgs(args, stagedGeminiDir) {
  if (!Array.isArray(args) || !stagedGeminiDir) return args;
  const next = [...args];
  for (let i = 0; i < next.length; i += 1) {
    const token = String(next[i] || '');
    if ((token === '--gemini-dir' || token === '--gemini_dir') && i + 1 < next.length) {
      next[i + 1] = stagedGeminiDir;
      i += 1;
    } else if (token.startsWith('--gemini-dir=')) {
      next[i] = `--gemini-dir=${stagedGeminiDir}`;
    } else if (token.startsWith('--gemini_dir=')) {
      next[i] = `--gemini_dir=${stagedGeminiDir}`;
    }
  }
  return next;
}

async function resolveOwnerExecutableSpec(command, args = [], { cwd, env }) {
  const cleanCmd = String(command || '').trim();
  if (!cleanCmd) throw new Error('Command is required');
  if (isAbsolute(cleanCmd)) {
    return buildPlatformSpawnSpec(cleanCmd, args, { cwd, env });
  }
  const winSpec = process.platform === 'win32'
    ? await buildWin32SpawnSpec(cleanCmd, args, { cwd, env })
    : null;
  if (winSpec) return winSpec;
  return buildPlatformSpawnSpec(cleanCmd, args, { cwd, env });
}

export async function createWindowsOwnerRunnerHostServer({
  socketPath,
  authToken,
  allowService = false,
  ownerHostScoped = Boolean(process.env.RAGENT_CONTROL_PLANE_SID || process.env.RAGENT_RUNNER_SUPERVISOR_SID),
  productRoot = process.env.RAGENT_WINDOWS_PRODUCT_ROOT || '',
  baseDataRoot = resolveUserDataRoot(process.env),
} = {}) {
  if (process.platform === 'win32' && !allowService) {
    await assertOrdinaryWindowsExecutionIdentity();
  }
  if (!socketPath || typeof authToken !== 'string' || !authToken) {
    throw new Error('Windows owner runner host requires socketPath and authToken');
  }

  const activeChildren = new Set();
  const server = createServer((socket) => {
    let buffer = '';
    let authenticated = false;
    let activeChild = null;
    let childExited = false;
    let exitDrainTimer = null;

    const cleanupChild = () => {
      if (exitDrainTimer) {
        clearTimeout(exitDrainTimer);
        exitDrainTimer = null;
      }
      if (activeChild && !childExited) {
        try { activeChild.kill('SIGTERM'); } catch {}
      }
      activeChildren.delete(cleanupChild);
    };

    const handleLine = async (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        sendLine(socket, { ok: false, code: 'INVALID_JSON', error: 'Invalid JSON frame' });
        socket.destroy();
        return;
      }

      if (activeChild) {
        if (!authenticated) return;
        if (msg.type === 'stdin' && typeof msg.dataB64 === 'string') {
          try {
            activeChild.stdin?.write(Buffer.from(msg.dataB64, 'base64'));
          } catch {}
        } else if (msg.type === 'stdin_end') {
          try { activeChild.stdin?.end(); } catch {}
        } else if (msg.type === 'kill') {
          try { activeChild.kill(msg.signal || 'SIGTERM'); } catch {}
        }
        return;
      }

      if (!verifyAuthToken(msg.authToken, authToken)) {
        sendLine(socket, { ok: false, code: 'OWNER_HOST_UNAUTHORIZED', error: 'Unauthorized owner host request' });
        socket.destroy();
        return;
      }
      authenticated = true;

      try {
        if (msg.op === 'identity') {
          const identity = process.platform === 'win32'
            ? await readWindowsExecutionIdentity()
            : { version: 1, sid: 'posix', isSystem: false, isService: false, isAdministrator: false, integrityRid: 8192 };
          sendLine(socket, {
            ok: true,
            identity,
            pid: process.pid,
            env: {
              LOCALAPPDATA: process.env.LOCALAPPDATA || '',
              USERPROFILE: process.env.USERPROFILE || '',
              APPDATA: process.env.APPDATA || '',
              TEMP: process.env.TEMP || os.tmpdir(),
              TMP: process.env.TMP || os.tmpdir(),
            },
          });
          socket.end();
          return;
        }

        if (msg.op === 'resolve_proxy') {
          if (process.platform !== 'win32') throw Object.assign(new Error('Owner proxy requires Windows'), { code: 'OWNER_SESSION_UNAVAILABLE' });
          await assertOrdinaryWindowsExecutionIdentity();
          const details = await resolveRunnerProxyDetails(process.env, { discover: true, ownerHost: true });
          const environment = Object.fromEntries(Object.entries(details.environment).filter(([key]) => NETWORK_PROXY_ENV_KEYS.includes(key)));
          for (const [key, value] of Object.entries(environment)) {
            if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid owner proxy configuration');
            if (key.toUpperCase() !== 'NO_PROXY') {
              const url = new URL(value);
              if (!['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(url.protocol)
                  || !url.hostname || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) throw new Error('Invalid owner proxy configuration');
            }
          }
          sendLine(socket, { ok: true, environment, status: details.systemStatus === 'read_failed' ? 'read_failed' : details.status });
          socket.end();
          return;
        }

        if (msg.op === 'resolve_command') {
          const mergedEnv = mergeOwnerEnv(msg.envOverrides, msg.removeEnvKeys);
          const spec = await resolveOwnerExecutableSpec(msg.command, Array.isArray(msg.args) ? msg.args : [], {
            cwd: msg.cwd || process.cwd(),
            env: mergedEnv,
          });
          sendLine(socket, {
            ok: true,
            spec: {
              file: spec.file,
              args: spec.args,
              shell: Boolean(spec.shell),
              windowsVerbatimArguments: spec.windowsVerbatimArguments === true,
            },
          });
          socket.end();
          return;
        }

        if (msg.op === 'fs_probe') {
          const paths = Array.isArray(msg.paths) ? msg.paths.slice(0, 64) : [];
          const entries = [];
          for (const target of paths) {
            if (typeof target !== 'string' || !target) continue;
            try {
              const info = await lstat(target);
              const canonical = await realpath(target).catch(() => '');
              entries.push({
                path: target,
                exists: true,
                isDirectory: info.isDirectory(),
                isFile: info.isFile(),
                isSymbolicLink: info.isSymbolicLink(),
                realpath: canonical,
              });
            } catch (error) {
              entries.push({
                path: target,
                exists: false,
                code: error?.code || 'ENOENT',
              });
            }
          }
          sendLine(socket, { ok: true, entries });
          socket.end();
          return;
        }

        if (msg.op === 'ensure_codex_broker') {
          const accountKey = safeSegment(msg.accountKey || msg.expectedAccountDigest || 'default');
          const codexHome = join(baseDataRoot, 'provider-homes', 'codex', accountKey);
          await mkdir(codexHome, { recursive: true, mode: 0o700 });
          const brokerSocket = codexAppServerBrokerSocketPath(codexHome);
          const lockPath = codexAppServerBrokerLockPath(codexHome);
          const lock = await acquireNativeOAuthLock(lockPath).catch(() => null);
          try {
            const ready = await isCodexAppServerBrokerReady(brokerSocket, 250);
            if (!ready && msg.files && typeof msg.files === 'object') {
              await stageFiles(codexHome, msg.files);
            }
          } finally {
            await lock?.release?.();
          }

          const mergedEnv = mergeOwnerEnv({
            ...(msg.envOverrides || {}),
            CODEX_HOME: codexHome,
            RAGENT_CODEX_HOME_DIR: codexHome,
            ...(ownerHostScoped ? { RAGENT_CODEX_BROKER_OWNER_HOST_SCOPED: '1' } : {}),
          }, msg.removeEnvKeys);
          // The control service can run under a different Windows identity.
          // Resolve its owner's proxy in this host, not from service overrides.
          const proxyKeys = new Set([...NETWORK_PROXY_ENV_KEYS, 'RAGENT_AUTO_PROXY_DISCOVERY', 'RAGENT_PROXY_HOST', 'RAGENT_PROXY_PORTS'].map(key => key.toUpperCase()));
          for (const key of Object.keys(mergedEnv)) {
            if (proxyKeys.has(key.toUpperCase())) delete mergedEnv[key];
          }
          for (const [key, value] of Object.entries(process.env)) {
            if (proxyKeys.has(key.toUpperCase())) mergedEnv[key] = value;
          }
          const explicit = getConfiguredProxyEnvironment(msg.explicitProxy || {});
          Object.assign(mergedEnv, Object.keys(explicit).length ? explicit
            : (await resolveRunnerProxyDetails(process.env, { discover: true, ownerHost: true })).environment);
          await ensureWritableOwnerTempEnv(mergedEnv, [join(baseDataRoot, 'tmp')]);
          const workdir = msg.cwd || process.env.USERPROFILE || process.cwd();
          const baseArgs = Array.isArray(msg.args) ? [...msg.args] : ['app-server', '--stdio'];
          const upstreamArgs = msg.includeSharedWindowsHook === true
            ? [...baseArgs, ...buildSharedCodexWindowsHook({ socketPath: brokerSocket }).args]
            : baseArgs;
          const spec = await resolveOwnerExecutableSpec(msg.command || 'codex', upstreamArgs, {
            cwd: workdir,
            env: mergedEnv,
          });
          const ensured = await ensureCodexAppServerBroker({
            socketPath: brokerSocket,
            lockPath,
            upstreamFile: spec.file,
            upstreamArgs: spec.args,
            upstreamWindowsVerbatimArguments: spec.windowsVerbatimArguments === true,
            cwd: workdir,
            env: mergedEnv,
            expectedAccountDigest: typeof msg.expectedAccountDigest === 'string' ? msg.expectedAccountDigest : '',
            waitMs: Number.isFinite(Number(msg.waitMs)) ? Number(msg.waitMs) : 15000,
          });
          sendLine(socket, {
            ok: true,
            socketPath: ensured.socketPath,
            lockPath,
            codexHome,
            pid: ensured.pid ?? null,
            reused: Boolean(ensured.reused),
          });
          socket.end();
          return;
        }

        if (msg.op === 'spawn_child') {
          let stagedHomeDir = '';
          let stagedAgyGeminiDir = '';
          let stagedAgyAppDataDir = '';
          const syncTargets = Array.isArray(msg.syncAgyStateTargets)
            ? msg.syncAgyStateTargets.filter((item) => typeof item === 'string' && /^[a-zA-Z0-9._-]+$/.test(item))
            : [];
          const envOverrides = { ...(msg.envOverrides || {}) };
          if (msg.providerHomeSubdir) {
            stagedHomeDir = join(baseDataRoot, 'run-homes', safeSegment(msg.providerHomeSubdir));
            await stageFiles(stagedHomeDir, msg.providerHomeFiles || {});
            const envVars = Array.isArray(msg.providerHomeEnvVars) ? msg.providerHomeEnvVars : [];
            for (const envKey of envVars) {
              if (typeof envKey === 'string' && envKey) envOverrides[envKey] = stagedHomeDir;
            }
            if (envVars.includes('RAGENT_AGY_HOME_DIR')) {
              stagedAgyGeminiDir = join(stagedHomeDir, '.gemini');
              envOverrides.RAGENT_AGY_GEMINI_DIR = stagedAgyGeminiDir;
              const relSegments = typeof msg.agyAppDataRelDir === 'string' && msg.agyAppDataRelDir.trim()
                ? msg.agyAppDataRelDir.replace(/\\/g, '/').split('/').filter((seg) => seg && seg !== '.' && seg !== '..' && !/[\\/:*?"<>|\0]/.test(seg))
                : ['antigravity-cli'];
              const safeRelAppData = relSegments.length ? relSegments.join('/') : 'antigravity-cli';
              envOverrides.RAGENT_AGY_APP_DATA_DIR = safeRelAppData;
              stagedAgyAppDataDir = join(stagedAgyGeminiDir, ...safeRelAppData.split('/'));
              await mkdir(stagedAgyAppDataDir, { recursive: true, mode: 0o700 }).catch(() => {});
              envOverrides.APPDATA = join(stagedHomeDir, 'AppData', 'Roaming');
              envOverrides.LOCALAPPDATA = join(stagedHomeDir, 'AppData', 'Local');
            }
          }
          const mergedEnv = mergeOwnerEnv(envOverrides, msg.removeEnvKeys);
          await ensureWritableOwnerTempEnv(mergedEnv, [
            ...(stagedHomeDir ? [join(stagedHomeDir, 'tmp')] : []),
            join(baseDataRoot, 'tmp'),
          ]);
          const workdir = msg.cwd || process.env.USERPROFILE || process.cwd();
          const rawArgs = Array.isArray(msg.args) ? msg.args.map(String) : [];
          let spec = msg.preResolvedSpec && msg.preResolvedSpec.file
            ? { ...msg.preResolvedSpec, args: Array.isArray(msg.preResolvedSpec.args) ? [...msg.preResolvedSpec.args] : [] }
            : await resolveOwnerExecutableSpec(msg.command, rawArgs, { cwd: workdir, env: mergedEnv });
          if (stagedAgyGeminiDir) {
            spec = { ...spec, args: rewriteAgyGeminiDirArgs(spec.args, stagedAgyGeminiDir) };
          }

          if (msg.sandbox?.enabled) {
            const { buildWindowsConservativeSandboxSpec } = await import('../lib/runner-sandbox.mjs');
            spec = await buildWindowsConservativeSandboxSpec({
              command: spec.file,
              args: spec.args,
              shell: Boolean(spec.shell),
              windowsVerbatimArguments: spec.windowsVerbatimArguments === true,
              cwd: workdir,
              workspaceRoot: msg.sandbox.workspaceRoot || workdir,
              readOnly: msg.sandbox.mode === 'read-only',
              tempRoot: msg.sandbox.tempRoot || mergedEnv.TEMP || stagedHomeDir || process.env.TEMP || os.tmpdir(),
              env: mergedEnv,
            });
          }

          activeChildren.add(cleanupChild);
          activeChild = await spawnManagedProviderProcess({
            file: spec.file,
            args: spec.args,
            cwd: workdir,
            env: spec.env || mergedEnv,
            shell: Boolean(spec.shell),
            windowsVerbatimArguments: spec.windowsVerbatimArguments === true,
          }, {
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          });

          sendLine(socket, { ok: true, type: 'spawned', pid: activeChild.pid ?? null });
          let exitSettled = false;
          let stdoutEnded = !activeChild.stdout;
          let stderrEnded = !activeChild.stderr;
          let exitedPayload = null;
          const flushExit = () => {
            if (exitSettled || !exitedPayload) return;
            exitSettled = true;
            if (exitDrainTimer) {
              clearTimeout(exitDrainTimer);
              exitDrainTimer = null;
            }
            activeChildren.delete(cleanupChild);
            void (async () => {
              if (stagedAgyAppDataDir && syncTargets.length > 0) {
                try {
                  const syncedFiles = {};
                  let totalBytes = 0;
                  let fileCount = 0;
                  const walkTarget = async (absTarget, relPath) => {
                    if (fileCount >= 500 || totalBytes >= 16 * 1024 * 1024) return;
                    const info = await stat(absTarget).catch(() => null);
                    if (!info) return;
                    if (info.isFile()) {
                      if (info.size > 8 * 1024 * 1024) return;
                      const buf = await readFile(absTarget).catch(() => null);
                      if (!buf) return;
                      totalBytes += buf.length;
                      fileCount += 1;
                      syncedFiles[relPath] = { b64: buf.toString('base64') };
                    } else if (info.isDirectory()) {
                      const entries = await readdir(absTarget, { withFileTypes: true }).catch(() => []);
                      for (const entry of entries) {
                        if (entry.name === '.' || entry.name === '..') continue;
                        await walkTarget(join(absTarget, entry.name), `${relPath}/${entry.name}`);
                      }
                    }
                  };
                  for (const targetName of syncTargets) {
                    await walkTarget(join(stagedAgyAppDataDir, targetName), targetName);
                  }
                  if (Object.keys(syncedFiles).length > 0) {
                    sendLine(socket, { type: 'synced_files', files: syncedFiles });
                  }
                } catch {}
              }
              sendLine(socket, { type: 'exit', code: exitedPayload.code, signal: exitedPayload.signal });
              socket.end();
            })();
          };
          const maybeFlushExit = () => {
            if (exitedPayload && stdoutEnded && stderrEnded) flushExit();
          };
          activeChild.stdout?.on('data', (chunk) => {
            sendLine(socket, { type: 'stdout', dataB64: Buffer.from(chunk).toString('base64') });
          });
          activeChild.stdout?.once('end', () => {
            stdoutEnded = true;
            maybeFlushExit();
          });
          activeChild.stderr?.on('data', (chunk) => {
            sendLine(socket, { type: 'stderr', dataB64: Buffer.from(chunk).toString('base64') });
          });
          activeChild.stderr?.once('end', () => {
            stderrEnded = true;
            maybeFlushExit();
          });
          activeChild.once('error', (error) => {
            childExited = true;
            if (exitDrainTimer) {
              clearTimeout(exitDrainTimer);
              exitDrainTimer = null;
            }
            activeChildren.delete(cleanupChild);
            sendLine(socket, { type: 'error', message: error?.message || String(error), code: error?.code || 'SPAWN_FAILED' });
            socket.end();
          });
          activeChild.once('exit', (code, signal) => {
            childExited = true;
            exitedPayload = { code: code ?? null, signal: signal ?? null };
            maybeFlushExit();
            if (!exitSettled) {
              exitDrainTimer = setTimeout(flushExit, 500);
              exitDrainTimer.unref?.();
            }
          });
          return;
        }

        sendLine(socket, { ok: false, code: 'UNSUPPORTED_OP', error: `Unsupported owner host op: ${String(msg.op || '')}` });
        socket.end();
      } catch (error) {
        sendLine(socket, {
          ok: false,
          code: error?.code || 'OWNER_HOST_ERROR',
          error: error?.message || String(error),
        });
        socket.end();
      }
    };

    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        void handleLine(line);
      }
    });
    socket.on('close', cleanupChild);
    socket.on('error', cleanupChild);
  });

  await new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(socketPath, () => {
      server.removeListener('error', rejectReady);
      resolveReady();
    });
  });

  if (process.platform === 'win32' && ownerHostScoped) {
    const exe = productRoot
      ? join(productRoot, 'Ragent.ServiceHost.exe')
      : join(dirname(process.execPath), '..', 'Ragent.ServiceHost.exe');
    try {
      await secureWindowsCodexBrokerPipe(socketPath, process.pid, {
        ownerHostScoped: true,
        executable: exe,
      });
    } catch (error) {
      server.close();
      throw error;
    }
  }

  return {
    socketPath,
    close: async () => {
      for (const cleanup of [...activeChildren]) cleanup();
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

const isMainModule = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMainModule) {
  const rawPipe = String(process.env.RAGENT_OWNER_HOST_PIPE || '').trim();
  const token = String(process.env.RAGENT_OWNER_HOST_TOKEN || '').trim();
  const socketPath = rawPipe.startsWith('\\\\') ? rawPipe : `\\\\.\\pipe\\${rawPipe}`;
  if (!rawPipe || !token) {
    console.error('[owner-runner-host] Missing RAGENT_OWNER_HOST_PIPE or RAGENT_OWNER_HOST_TOKEN');
    process.exit(1);
  }
  await createWindowsOwnerRunnerHostServer({ socketPath, authToken: token });
}
