// Resolve a local outbound proxy for provider Runs.
//
// The control plane normally runs as a system user, while desktop proxy
// clients (mihomo/Clash and similar) run as the logged-in user.  Their proxy
// environment is therefore not present in the systemd service environment.
// Prefer an explicitly configured proxy, then enumerate current loopback
// listeners from procfs and verify the protocol handshake.  An arbitrary open
// TCP port is never treated as a proxy, and no vendor-specific port is baked
// into the default path.

import { createConnection } from 'net';
import { readFile } from 'fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { resolveWindowsSystemPaths } from '../chat/windows-system-paths.mjs';
const execFileAsync = promisify(execFile);

export const LOCAL_NO_PROXY = ['127.0.0.1', 'localhost', '::1'];

const PROXY_ENV_KEYS = [
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy',
];
const proxyDiscoveryCache = new Map();

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function firstNonEmpty(...values) {
  return values.map(trimString).find(Boolean) || '';
}

function normalizeProxyUrl(value) {
  let raw = trimString(value);
  if (!raw) return '';
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw)) raw = `http://${raw}`;
  try {
    const parsed = new URL(raw);
    if (!['http:', 'https:', 'socks:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) return '';
    if (!parsed.hostname || parsed.username || parsed.password) return '';
    parsed.pathname = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function mergeNoProxy(value) {
  const entries = trimString(value)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const localHost of LOCAL_NO_PROXY) {
    if (!entries.includes(localHost)) entries.push(localHost);
  }
  return entries.join(',');
}

function buildProxyEnvironment(url, source = {}) {
  const normalized = normalizeProxyUrl(url);
  if (!normalized) return {};
  const http = normalizeProxyUrl(firstNonEmpty(source.HTTP_PROXY, source.http_proxy)) || normalized;
  const https = normalizeProxyUrl(firstNonEmpty(source.HTTPS_PROXY, source.https_proxy)) || normalized;
  const all = normalizeProxyUrl(firstNonEmpty(source.ALL_PROXY, source.all_proxy)) || normalized;
  const noProxy = mergeNoProxy(firstNonEmpty(source.NO_PROXY, source.no_proxy));
  return {
    HTTP_PROXY: http,
    HTTPS_PROXY: https,
    ALL_PROXY: all,
    NO_PROXY: noProxy,
    http_proxy: http,
    https_proxy: https,
    all_proxy: all,
    no_proxy: noProxy,
  };
}

export function getConfiguredProxyEnvironment(environment = {}) {
  const configured = firstNonEmpty(
    environment.HTTP_PROXY,
    environment.HTTPS_PROXY,
    environment.ALL_PROXY,
    environment.http_proxy,
    environment.https_proxy,
    environment.all_proxy,
  );
  return configured ? buildProxyEnvironment(configured, environment) : {};
}

export function parseProxyPorts(value, fallback = []) {
  const values = String(value || '')
    .split(',')
    .map((item) => Number.parseInt(item.trim(), 10))
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536);
  return [...new Set(values.length > 0 ? values : fallback)];
}

export async function readListeningPorts({
  readFileImpl = readFile,
  procFiles = ['/proc/net/tcp', '/proc/net/tcp6'],
} = {}) {
  const ports = new Set();
  for (const procFile of procFiles) {
    let contents;
    try {
      contents = await readFileImpl(procFile, 'utf8');
    } catch {
      continue;
    }
    for (const line of String(contents).split('\n').slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length < 4 || fields[3] !== '0A') continue;
      const localAddress = fields[1] || '';
      const portHex = localAddress.slice(localAddress.lastIndexOf(':') + 1);
      const port = Number.parseInt(portHex, 16);
      if (Number.isInteger(port) && port > 0 && port < 65536) ports.add(port);
    }
  }
  return [...ports].sort((a, b) => a - b);
}

export function probeHttpProxy(port, {
  host = '127.0.0.1',
  timeoutMs = 350,
  connectImpl = createConnection,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    let socket;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      resolve(ok);
    };
    try {
      socket = connectImpl({ host, port });
      socket.setTimeout?.(timeoutMs, () => finish(false));
      socket.once('connect', () => {
        socket.write(`CONNECT api.openai.com:443 HTTP/1.1\r\nHost: api.openai.com\r\n\r\n`);
      });
      socket.on('data', (chunk) => {
        buffer += String(chunk || '');
        if (buffer.length > 8192) return finish(false);
        const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})\s+([^\r\n]*)/i.exec(buffer);
        if (match) {
          const status = Number.parseInt(match[1], 10);
          const reason = match[2].trim();
          // A normal HTTP service can return 200 to CONNECT as an ordinary
          // request. Only accept the response phrase used for an established
          // tunnel, otherwise a dashboard/API port is misclassified as a
          // proxy and breaks every provider Run that inherits the result.
          finish(status === 200 && /connection\s+established|tunnel\s+established/i.test(reason));
        }
      });
      socket.once('error', () => finish(false));
      socket.once('close', () => finish(false));
    } catch {
      finish(false);
    }
  });
}

function probeSocksProxy(port, {
  host = '127.0.0.1',
  timeoutMs = 350,
  connectImpl = createConnection,
} = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = Buffer.alloc(0);
    let socket;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      resolve(ok);
    };
    try {
      socket = connectImpl({ host, port });
      socket.setTimeout?.(timeoutMs, () => finish(false));
      socket.once('connect', () => socket.write(Buffer.from([5, 1, 0])));
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
        if (buffer.length >= 2) finish(buffer[0] === 5 && buffer[1] === 0);
      });
      socket.once('error', () => finish(false));
      socket.once('close', () => finish(false));
    } catch {
      finish(false);
    }
  });
}

export async function discoverLocalProxy({
  environment = process.env,
  connectImpl = createConnection,
  timeoutMs = 350,
  readListeningPortsImpl = readListeningPorts,
  probeHttpImpl = probeHttpProxy,
  probeSocksImpl = probeSocksProxy,
} = {}) {
  const host = trimString(environment.RAGENT_PROXY_HOST) || '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return '';
  const configuredPorts = environment.RAGENT_PROXY_PORTS;
  const listeningPorts = await readListeningPortsImpl();
  const ports = parseProxyPorts(configuredPorts, listeningPorts).slice(0, 256);
  const httpPorts = ports;
  for (const port of httpPorts) {
    if (await probeHttpImpl(port, { host, timeoutMs, connectImpl })) return `http://${host}:${port}`;
  }
  for (const port of ports) {
    if (await probeSocksImpl(port, { host, timeoutMs, connectImpl })) return `socks5h://${host}:${port}`;
  }
  return '';
}

// Only the current interactive user's HKCU is eligible. Services must not
// infer the desktop user's proxy from their own (or another user's) registry.
async function readSystemProxyEnvironment(environment, { ownerHost = false } = {}) {
  if (process.platform === 'win32') {
    if (!ownerHost && process.env.RAGENT_WINDOWS_SERVICE_MODE === '1') {
      try {
        const { resolveWindowsOwnerHostEndpoint, resolveOwnerProxy } = await import('../chat/windows-owner-runner-client.mjs');
        const endpoint = await resolveWindowsOwnerHostEndpoint();
        if (!endpoint) return { status: 'identity_unavailable', environment: {} };
        const result = await resolveOwnerProxy(endpoint, { timeoutMs: 25000 });
        return { status: result.status, environment: result.environment };
      } catch { return { status: 'read_failed', environment: {} }; }
    }
    const session = trimString(environment.SESSIONNAME);
    const user = trimString(environment.USERNAME);
    if (/^services$/i.test(session) || /^(system|local service|network service)$/i.test(user)) {
      return { status: 'identity_unavailable', environment: {} };
    }
    if (!session || !user || ownerHost) {
      try {
        const { assertOrdinaryWindowsExecutionIdentity } = await import('./windows-execution-identity.mjs');
        await assertOrdinaryWindowsExecutionIdentity();
      } catch { return { status: 'identity_unavailable', environment: {} }; }
    }
    const paths = resolveWindowsSystemPaths();
    if (!paths) return { status: 'read_failed', environment: {} };
    try {
      const { stdout } = await execFileAsync(path.win32.join(paths.system32, 'reg.exe'),
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { timeout: 2000, maxBuffer: 65536, windowsHide: true });
      const fields = Object.fromEntries([...stdout.matchAll(/^\s*(ProxyEnable|ProxyServer|ProxyOverride|AutoConfigURL|AutoDetect)\s+REG_\w+\s+([^\r\n]*)/gim)].map((m) => [m[1].toLowerCase(), m[2].trim()]));
      const automatic = Boolean(fields.autoconfigurl) || Number(fields.autodetect || 0) !== 0;
      if (Number(fields.proxyenable || 0) !== 1) return { status: automatic ? 'unsupported_pac' : 'not_configured', environment: {} };
      const server = fields.proxyserver || '';
      const bypass = (fields.proxyoverride || '').split(';').map((v) => v.trim()).filter(Boolean);
      // <local> cannot be represented faithfully by standard NO_PROXY.
      if (bypass.some((v) => /^<local>$/i.test(v))) return { status: 'unsupported_bypass', environment: {} };
      const parts = server.split(';').map((v) => v.trim()).filter(Boolean);
      let http = '', https = '', socks = '', fallback = '';
      for (const part of parts) {
        const match = /^(http|https|socks)=(.+)$/i.exec(part);
        const value = normalizeProxyUrl(match ? match[2] : part);
        if (!value || (!match && parts.length !== 1)) return { status: 'invalid_configuration', environment: {} };
        if (!match) fallback = value;
        else if (match[1].toLowerCase() === 'http') http = value;
        else if (match[1].toLowerCase() === 'https') https = value;
        else socks = normalizeProxyUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(match[2]) ? match[2] : `socks5h://${match[2]}`);
      }
      const result = buildProxyEnvironment(fallback || https || http || socks, { HTTP_PROXY: http || fallback || socks, HTTPS_PROXY: https || fallback || socks, ALL_PROXY: socks || fallback || https || http, NO_PROXY: bypass.join(',') });
      return { status: Object.keys(result).length ? (automatic ? 'static_with_unsupported_pac' : 'configured') : 'invalid_configuration', environment: result };
    } catch { return { status: 'read_failed', environment: {} }; }
  }
  if (process.platform !== 'darwin') return { status: 'not_available', environment: {} };
  try {
    const { stdout } = await execFileAsync('/usr/sbin/scutil', ['--proxy'], { timeout: 2000, maxBuffer: 65536 });
    const fields = Object.fromEntries([...stdout.matchAll(/^\s*(\w+)\s*:\s*(.*?)\s*$/gm)].map((m) => [m[1], m[2]]));
    const proxy = (kind, scheme) => {
      if (fields[`${kind}Enable`] !== '1') return '';
      const host = fields[`${kind}Proxy`] || '';
      const port = Number(fields[`${kind}Port`]);
      if (!host || /[\s\/@?#]/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return '';
      return normalizeProxyUrl(`${scheme}://${host.includes(':') ? `[${host}]` : host}:${port}`);
    };
    const http = proxy('HTTP', 'http');
    const https = proxy('HTTPS', 'http');
    const socks = proxy('SOCKS', 'socks5h');
    const exceptions = /ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/.exec(stdout)?.[1] || '';
    const bypass = [...exceptions.matchAll(/^\s*\d+\s*:\s*(.+?)\s*$/gm)].map((m) => m[1]).join(',');
    if (fields.ExcludeSimpleHostnames === '1') return { status: 'unsupported_bypass', environment: {} };
    const result = buildProxyEnvironment(https || http || socks, { HTTP_PROXY: http || socks, HTTPS_PROXY: https || socks, ALL_PROXY: socks || https || http, NO_PROXY: bypass });
    const automatic = fields.ProxyAutoConfigEnable === '1' || fields.ProxyAutoDiscoveryEnable === '1';
    return { status: Object.keys(result).length ? (automatic ? 'static_with_unsupported_pac' : 'configured') : (automatic ? 'unsupported_pac' : 'not_configured'), environment: result };
  } catch { return { status: 'read_failed', environment: {} }; }
}

// Diagnostics contain classifications only, never proxy URLs or credentials.
export async function resolveRunnerProxyDetails(environment = process.env, {
  discover = environment === process.env,
  connectImpl = createConnection,
  timeoutMs = 350,
  ownerHost = false,
} = {}) {
  const configured = getConfiguredProxyEnvironment(environment);
  if (Object.keys(configured).length > 0) return { environment: configured, source: 'explicit', status: 'configured', systemStatus: 'not_checked' };
  if (!discover || trimString(environment.RAGENT_AUTO_PROXY_DISCOVERY) === '0') return { environment: {}, source: 'none', status: 'disabled', systemStatus: 'not_checked' };
  const identity = typeof process.getuid === 'function' ? process.getuid() : (environment.USERNAME || 'unknown');
  const cacheKey = `${process.platform}|${identity}|${ownerHost ? 'owner' : 'caller'}|${trimString(environment.SESSIONNAME)}|${trimString(environment.HOME) || trimString(environment.USERPROFILE)}|${trimString(environment.RAGENT_PROXY_HOST) || '127.0.0.1'}|${trimString(environment.RAGENT_PROXY_PORTS) || 'defaults'}|${trimString(environment.NO_PROXY) || trimString(environment.no_proxy)}`;
  let entry = proxyDiscoveryCache.get(cacheKey);
  if (!entry || (!entry.pending && entry.expiresAt <= Date.now())) {
    const previous = entry?.lastGood;
    entry = { pending: true, expiresAt: 0 };
    entry.promise = (async () => {
      const system = await readSystemProxyEnvironment(environment, { ownerHost });
      if (Object.keys(system.environment).length) {
        const bypass = mergeNoProxy([system.environment.NO_PROXY, environment.NO_PROXY, environment.no_proxy].filter(Boolean).join(','));
        return { environment: { ...system.environment, NO_PROXY: bypass, no_proxy: bypass }, source: 'system', status: 'configured', systemStatus: system.status };
      }
      if (system.status === 'unsupported_bypass') return { environment: {}, source: 'none', status: 'unsupported_bypass', systemStatus: system.status };
      const discovered = await discoverLocalProxy({ environment, connectImpl, timeoutMs });
      return { environment: discovered ? buildProxyEnvironment(discovered, environment) : {}, source: discovered ? 'local' : 'none', status: discovered ? 'configured' : 'no_verified_proxy', systemStatus: system.status };
    })().catch(() => ({ environment: {}, source: 'none', status: 'discovery_failed', systemStatus: 'unknown' })).then((result) => {
      entry.pending = false;
      const unavailable = result.status === 'discovery_failed' || result.systemStatus === 'read_failed';
      // Reading system settings can fail transiently. Do not retire a working
      // proxy just because that read failed. Explicit disable still wins.
      if (unavailable && previous?.source === 'system') {
        entry.lastGood = previous;
        entry.expiresAt = Date.now() + 5000;
        return { ...previous, status: 'stale_configuration', systemStatus: result.systemStatus };
      }
      if (Object.keys(result.environment).length) entry.lastGood = result;
      entry.expiresAt = Date.now() + (entry.lastGood ? 60000 : 5000);
      return result;
    });
    proxyDiscoveryCache.set(cacheKey, entry);
  }
  return entry.promise;
}

export async function resolveRunnerProxyEnvironment(environment = process.env, options = {}) {
  return (await resolveRunnerProxyDetails(environment, options)).environment;
}

export const NETWORK_PROXY_ENV_KEYS = PROXY_ENV_KEYS;
