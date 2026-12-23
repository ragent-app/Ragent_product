import { EventEmitter } from 'node:events';
import { connect } from 'node:net';
import { PassThrough, Writable } from 'node:stream';
import { createWindowsPrivilegedBrokerClient } from './windows-privileged-broker.mjs';

export function normalizeWindowsOwnerHostSocketPath(pipeName) {
  const clean = String(pipeName || '').trim();
  if (!clean) return '';
  return clean.startsWith('\\\\') ? clean : `\\\\.\\pipe\\${clean}`;
}

export async function resolveWindowsOwnerHostEndpoint({
  env = process.env,
  brokerClientFactory = createWindowsPrivilegedBrokerClient,
} = {}) {
  const pipeName = String(env?.RAGENT_WINDOWS_OWNER_HOST_PIPE || '').trim();
  const authToken = String(env?.RAGENT_WINDOWS_OWNER_HOST_TOKEN || '').trim();
  if (pipeName && authToken) {
    return {
      pipeName,
      socketPath: normalizeWindowsOwnerHostSocketPath(pipeName),
      authToken,
    };
  }
  if (process.platform === 'win32'
      && env?.RAGENT_WINDOWS_SERVICE_MODE === '1'
      && env?.RAGENT_WINDOWS_SERVICE_ROLE === 'control') {
    const client = brokerClientFactory();
    const host = await client.ensureOwnerSessionHost();
    return {
      pipeName: host.pipeName,
      socketPath: normalizeWindowsOwnerHostSocketPath(host.pipeName),
      authToken: host.authToken,
      pid: host.pid,
      sessionId: host.sessionId,
      ownerSid: host.ownerSid,
    };
  }
  return null;
}

function exchangeOwnerHostUnary(endpoint, payload, { timeoutMs = 20_000, connectImpl = connect } = {}) {
  if (!endpoint?.socketPath || !endpoint?.authToken) {
    return Promise.reject(Object.assign(new Error('Windows owner host endpoint is not configured'), {
      code: 'OWNER_SESSION_UNAVAILABLE',
    }));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let buffer = '';
    const socket = connectImpl(endpoint.socketPath);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) rejectPromise(error);
      else resolvePromise(value);
    };
    const timer = setTimeout(() => {
      finish(Object.assign(new Error(`Owner host request timed out after ${timeoutMs}ms`), { code: 'OWNER_HOST_TIMEOUT' }));
    }, timeoutMs);
    timer.unref?.();

    socket.setEncoding('utf8');
    socket.once('connect', () => {
      socket.write(`${JSON.stringify({ ...payload, authToken: endpoint.authToken })}\n`);
    });
    socket.on('data', (chunk) => {
      buffer += chunk;
      const nl = buffer.indexOf('\n');
      if (nl < 0) return;
      const line = buffer.slice(0, nl);
      try {
        const parsed = JSON.parse(line);
        if (!parsed?.ok) {
          finish(Object.assign(new Error(parsed?.error || 'Owner host request failed'), { code: parsed?.code || 'OWNER_HOST_ERROR' }));
          return;
        }
        finish(null, parsed);
      } catch (error) {
        finish(error);
      }
    });
    socket.once('error', (error) => {
      finish(Object.assign(new Error(error?.message || 'Unable to connect to owner host'), {
        code: error?.code === 'ENOENT' ? 'OWNER_SESSION_UNAVAILABLE' : (error?.code || 'OWNER_HOST_UNAVAILABLE'),
      }));
    });
    socket.once('end', () => {
      if (!settled) finish(new Error('Owner host closed connection before responding'));
    });
  });
}

export async function probeOwnerHostIdentity(endpoint, options = {}) {
  return exchangeOwnerHostUnary(endpoint, { op: 'identity' }, options);
}

export async function resolveOwnerProxy(endpoint, options = {}) {
  const response = await exchangeOwnerHostUnary(endpoint, { op: 'resolve_proxy' }, options);
  const env = response.environment;
  const keys = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']);
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.keys(env).some(key => !keys.has(key))) throw new Error('Invalid owner proxy response');
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid owner proxy response');
    if (key.toUpperCase() !== 'NO_PROXY') {
      let url; try { url = new URL(value); } catch { throw new Error('Invalid owner proxy response'); }
      if (!['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(url.protocol)
          || !url.hostname || url.username || url.password || !['', '/'].includes(url.pathname) || url.search || url.hash) throw new Error('Invalid owner proxy response');
    }
  }
  return { environment: env, status: typeof response.status === 'string' ? response.status : 'unknown' };
}

export async function resolveOwnerCommand(endpoint, { command, args = [], cwd, envOverrides, removeEnvKeys } = {}, options = {}) {
  return exchangeOwnerHostUnary(endpoint, {
    op: 'resolve_command',
    command,
    args,
    cwd,
    envOverrides,
    removeEnvKeys,
  }, options);
}

export async function probeOwnerFs(endpoint, paths, options = {}) {
  return exchangeOwnerHostUnary(endpoint, { op: 'fs_probe', paths }, options);
}

export async function ensureOwnerCodexBroker(endpoint, request, options = {}) {
  const timeoutMs = Math.max(20_000, Number(request?.waitMs || 15_000) + 5_000);
  return exchangeOwnerHostUnary(endpoint, { op: 'ensure_codex_broker', ...request }, { timeoutMs, ...options });
}

export function spawnOwnerChild(endpoint, {
  command,
  args = [],
  cwd,
  envOverrides = {},
  removeEnvKeys = [],
  preResolvedSpec = null,
  providerHomeSubdir = '',
  providerHomeFiles = null,
  providerHomeEnvVars = [],
  agyAppDataRelDir = '',
  syncAgyStateTargets = [],
  sandbox = null,
  connectImpl = connect,
} = {}) {
  const child = new EventEmitter();
  child.pid = null;
  child.killed = false;
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();

  const socket = connectImpl(endpoint.socketPath);
  let readyToWrite = false;
  let pendingStdin = [];
  let pendingKill = null;
  let exitEmitted = false;
  let closeEmitted = false;
  let stdoutEnded = false;
  let stderrEnded = false;
  let buffer = '';

  const maybeEmitClose = () => {
    if (!closeEmitted && exitEmitted && stdoutEnded && stderrEnded) {
      closeEmitted = true;
      child.emit('close', child.exitCode, child.signalCode);
    }
  };
  const endStream = (stream) => {
    stream.end();
    if (!stream.readableFlowing && stream.listenerCount('data') === 0 && stream.listenerCount('readable') === 0 && stream.readableLength === 0) {
      stream.resume();
    }
  };
  child.stdout.once('end', () => { stdoutEnded = true; maybeEmitClose(); });
  child.stderr.once('end', () => { stderrEnded = true; maybeEmitClose(); });

  const writeFrame = (frame) => {
    if (!socket.destroyed && socket.writable) {
      socket.write(`${JSON.stringify(frame)}\n`);
    }
  };

  child.stdin = new Writable({
    write(chunk, encoding, callback) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
      const frame = { type: 'stdin', dataB64: buf.toString('base64') };
      if (readyToWrite) writeFrame(frame);
      else pendingStdin.push(frame);
      callback();
    },
    final(callback) {
      const frame = { type: 'stdin_end' };
      if (readyToWrite) writeFrame(frame);
      else pendingStdin.push(frame);
      callback();
    },
  });

  child.kill = (signal = 'SIGTERM') => {
    child.killed = true;
    if (readyToWrite) writeFrame({ type: 'kill', signal });
    else pendingKill = signal;
    return true;
  };

  socket.setEncoding('utf8');
  socket.once('connect', () => {
    writeFrame({
      authToken: endpoint.authToken,
      op: 'spawn_child',
      command,
      args,
      cwd,
      envOverrides,
      removeEnvKeys,
      preResolvedSpec,
      providerHomeSubdir,
      providerHomeFiles,
      providerHomeEnvVars,
      ...(agyAppDataRelDir ? { agyAppDataRelDir } : {}),
      ...(Array.isArray(syncAgyStateTargets) && syncAgyStateTargets.length ? { syncAgyStateTargets } : {}),
      sandbox,
    });
  });

  socket.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'spawned') {
        child.pid = msg.pid ?? null;
        readyToWrite = true;
        for (const frame of pendingStdin) writeFrame(frame);
        pendingStdin = [];
        if (pendingKill) writeFrame({ type: 'kill', signal: pendingKill });
        child.emit('spawn');
      } else if (msg.type === 'stdout' && typeof msg.dataB64 === 'string') {
        child.stdout.write(Buffer.from(msg.dataB64, 'base64'));
      } else if (msg.type === 'stderr' && typeof msg.dataB64 === 'string') {
        child.stderr.write(Buffer.from(msg.dataB64, 'base64'));
      } else if (msg.type === 'error' || msg.ok === false) {
        const err = Object.assign(new Error(msg.error || msg.message || 'Owner host child error'), {
          code: msg.code || 'OWNER_CHILD_FAILED',
        });
        child.stdout.end();
        child.stderr.end();
        child.emit('error', err);
      } else if (msg.type === 'synced_files' && msg.files && typeof msg.files === 'object') {
        child.emit('synced_files', msg.files);
      } else if (msg.type === 'exit') {
        child.exitCode = msg.code ?? null;
        child.signalCode = msg.signal ?? null;
        exitEmitted = true;
        endStream(child.stdout);
        endStream(child.stderr);
        child.emit('exit', child.exitCode, child.signalCode);
        maybeEmitClose();
      }
    }
  });

  socket.once('error', (error) => {
    if (!exitEmitted) {
      endStream(child.stdout);
      endStream(child.stderr);
      child.emit('error', error);
    }
  });
  socket.once('close', () => {
    if (!exitEmitted) {
      child.exitCode = child.exitCode ?? 1;
      exitEmitted = true;
      endStream(child.stdout);
      endStream(child.stderr);
      child.emit('exit', child.exitCode, child.signalCode);
    }
    maybeEmitClose();
  });

  return child;
}
