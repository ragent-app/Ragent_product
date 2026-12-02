// Unified window.RagentTransport implementation for cloud Web remote control.
// Wraps RagentWebRemoteClient with:
// - Standard Response-compatible fetch() interface for static/chat/*
// - Automatic lane routing (default / bulk / bg)
// - Bounded LRU Blob URL cache for remote /api/* images & downloads
// - Visibility-aware ICE Restart & Rendezvous fallback
// - pagehide TURN lease release via sendBeacon

import { RagentWebRemoteClient } from './p2p-transport-v2.js';

const MAX_BLOB_URLS = 100;
const BLOCKED_INLINE_MIME_RE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript)/i;

function selectLane(method, path) {
  const m = String(method || 'GET').toUpperCase();
  if (m !== 'GET') {
    if (path.includes('/upload') || path.includes('/assets')) return 'bulk';
    return 'default';
  }
  if (path.startsWith('/api/models') || path.startsWith('/api/tools') || path.startsWith('/api/usage')) {
    return 'bg';
  }
  if (path.includes('/assets/') || path.includes('/files/') || path.startsWith('/api/sessions')) {
    return 'bulk';
  }
  return 'default';
}

function buildResponseObject(p2pResp, url) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(p2pResp.headers || {})) {
    try { headers.set(k, String(v)); } catch {}
  }
  const bytes = p2pResp.bodyBytes instanceof Uint8Array ? p2pResp.bodyBytes : new Uint8Array(0);
  const contentType = headers.get('content-type') || 'application/octet-stream';
  return {
    ok: p2pResp.status >= 200 && p2pResp.status < 300,
    status: p2pResp.status,
    statusText: '',
    url: String(url || ''),
    redirected: false,
    headers,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    async blob() { return new Blob([bytes], { type: contentType }); },
    async text() { return new TextDecoder().decode(bytes); },
    async json() { return JSON.parse(new TextDecoder().decode(bytes) || '{}'); },
  };
}

export class RemoteWebTransportController {
  constructor({
    cloudAuth,
    deviceIdentity,
    onAuthRequired = null,
    onConnectionStateChange = null,
  }) {
    this.cloudAuth = cloudAuth;
    this.deviceIdentity = deviceIdentity;
    this.onAuthRequired = onAuthRequired;
    this.onConnectionStateChange = onConnectionStateChange;

    this.activeInstance = null;
    this.activeConnectionId = '';
    this.activeContractExpiresAtMs = 0;
    this.capabilities = null;
    this.client = null;
    this.realtimeListeners = new Set();
    this.blobUrlCache = new Map();
    this.reconnectingPromise = null;

    this._boundVisibility = () => this._handleVisibilityChange();
    this._boundPageHide = () => this._handlePageHide();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._boundVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this._boundPageHide);
    }
  }

  get mode() { return 'remote'; }

  getActiveInstance() {
    return this.activeInstance ? { ...this.activeInstance, capabilities: this.capabilities } : null;
  }

  isRealtimeConnected() {
    return Boolean(this.client?.ready);
  }

  subscribeRealtime(handler) {
    if (typeof handler !== 'function') return () => {};
    this.realtimeListeners.add(handler);
    return () => this.realtimeListeners.delete(handler);
  }

  async connectInstance(targetInstance, { signal = null, onStage = null } = {}) {
    this.disconnect({ releaseTurn: true });
    this.activeInstance = { ...targetInstance };
    const rendezvous = await this.cloudAuth.connectToComputerRendezvous({
      targetInstance,
      deviceIdentity: this.deviceIdentity,
      signal,
      onStage,
    });
    if (rendezvous.result?.error?.code === 'turn_connection_quota_exceeded') {
      throw Object.assign(new Error('当前账号同时在线的远程中继连接数已达上限，请先关闭其他页面或设备后重试。'), {
        code: 'turn_connection_quota_exceeded',
      });
    }
    const bootstrap = rendezvous.result?.bootstrap || null;
    const p2p = rendezvous.result?.p2p || {};
    const webrtcCandidate = bootstrap?.candidates?.find((c) => c?.kind === 'webrtc');
    const signalingUrl = p2p.signalingEndpoint || p2p.signalingUrl || webrtcCandidate?.endpoint || '/signal';
    const roomId = p2p.roomId || webrtcCandidate?.metadata?.roomId || '';
    const secret = p2p.secret || '';
    const iceServers = bootstrap?.turn?.iceServers || rendezvous.result?.iceServers || [];
    const turnOnly = bootstrap ? bootstrap.allowDirectIce !== true : false;
    this.activeConnectionId = bootstrap?.turn?.connectionId || '';
    this.activeContractExpiresAtMs = Date.parse(bootstrap?.expiresAt || '') || (Date.now() + 9 * 60 * 1000);

    if (!roomId || !secret) {
      throw new Error('Computer rendezvous response is missing P2P room credentials');
    }

    onStage?.('connecting_webrtc');
    const client = new RagentWebRemoteClient({
      signalingUrl,
      roomId,
      secret,
      iceServers,
      turnOnly,
      signalJoin: rendezvous.browserSignalJoin,
      instanceId: targetInstance.instanceId,
      deviceIdentity: this.deviceIdentity,
      initialBearer: rendezvous.result?.credential || null,
      onPushEvent: (payload) => {
        for (const listener of [...this.realtimeListeners]) {
          try { listener(payload); } catch {}
        }
      },
      onStatusChange: (event) => {
        this.onConnectionStateChange?.({ ...event, instance: this.activeInstance });
        if (event.status === 'degraded' || event.status === 'disconnected') {
          void this._attemptRecovery();
        }
      },
    });
    this.client = client;
    await client.connect();

    onStage?.('negotiating_capabilities');
    try {
      const capResp = await this.fetch('/api/capabilities', { method: 'GET' });
      if (capResp.ok) this.capabilities = await capResp.json();
    } catch {
      this.capabilities = null;
    }

    const pathInfo = await client.getConnectionPathInfo();
    this.onConnectionStateChange?.({ status: 'ready', pathInfo, instance: this.activeInstance });
    return { capabilities: this.capabilities, pathInfo };
  }

  async _attemptRecovery() {
    if (!this.activeInstance || this.reconnectingPromise) return this.reconnectingPromise;
    this.reconnectingPromise = (async () => {
      try {
        if (this.client && Date.now() < this.activeContractExpiresAtMs - 60_000) {
          try {
            await this.client.iceRestart(4_000);
            const pathInfo = await this.client.getConnectionPathInfo();
            this.onConnectionStateChange?.({ status: 'ready', pathInfo, instance: this.activeInstance });
            return;
          } catch {
            // Fall through to full Rendezvous rebuild.
          }
        }
        await this.connectInstance(this.activeInstance);
      } catch (error) {
        this.onConnectionStateChange?.({
          status: 'failed',
          detail: error?.message || 'Reconnect failed',
          instance: this.activeInstance,
        });
      } finally {
        this.reconnectingPromise = null;
      }
    })();
    return this.reconnectingPromise;
  }

  _handleVisibilityChange() {
    if (document.visibilityState !== 'visible' || !this.client || !this.activeInstance) return;
    if (Date.now() - this.client.lastInboundAt < 2_000) return;
    void this.client.ping(1_500).catch(() => this._attemptRecovery());
  }

  _handlePageHide() {
    if (this.activeConnectionId) {
      this.cloudAuth.releaseTurnConnectionBeacon(this.activeConnectionId);
    }
    this.client?.close?.();
  }

  async fetch(url, options = {}) {
    if (!this.client?.ready) {
      if (this.reconnectingPromise) await this.reconnectingPromise;
    }
    if (!this.client?.ready) {
      throw Object.assign(new Error('Remote computer connection is not ready'), {
        status: 503,
        code: 'REMOTE_DISCONNECTED',
        retryable: true,
      });
    }
    const parsed = new URL(String(url || '/'), globalThis.location?.origin || 'https://app.agentoncloud.com');
    const path = `${parsed.pathname}${parsed.search}`;
    const method = String(options.method || 'GET').toUpperCase();
    const mergedHeaders = {};
    if (typeof options.headers?.forEach === 'function') {
      options.headers.forEach((v, k) => { mergedHeaders[k] = v; });
    } else if (options.headers && typeof options.headers === 'object') {
      Object.assign(mergedHeaders, options.headers);
    }
    const lane = options.lane || selectLane(method, path);
    const p2pResp = await this.client.request({
      method,
      path,
      headers: mergedHeaders,
      body: options.body ?? null,
      lane,
      signal: options.signal || null,
    });
    return buildResponseObject(p2pResp, path);
  }

  async tryP2PRequest(url, method, headers, body) {
    try {
      const res = await this.fetch(url, { method, headers, body });
      const text = await res.text();
      const plainHeaders = {};
      res.headers.forEach((v, k) => { plainHeaders[k] = v; });
      return { status: res.status, ok: res.ok, headers: plainHeaders, text };
    } catch {
      return null;
    }
  }

  async fetchBlobUrl(url, { signal = null } = {}) {
    const key = String(url || '');
    if (this.blobUrlCache.has(key)) {
      const cached = this.blobUrlCache.get(key);
      // LRU touch
      this.blobUrlCache.delete(key);
      this.blobUrlCache.set(key, cached);
      return cached;
    }
    const res = await this.fetch(key, { method: 'GET', lane: 'bulk', signal });
    if (!res.ok) throw new Error(`Failed to fetch remote media (${res.status})`);
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    if (BLOCKED_INLINE_MIME_RE.test(contentType)) {
      throw new Error('Blocked unsafe inline MIME type in remote media preview');
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    this.blobUrlCache.set(key, blobUrl);
    while (this.blobUrlCache.size > MAX_BLOB_URLS) {
      const oldestKey = this.blobUrlCache.keys().next().value;
      const oldestUrl = this.blobUrlCache.get(oldestKey);
      this.blobUrlCache.delete(oldestKey);
      try { URL.revokeObjectURL(oldestUrl); } catch {}
    }
    return blobUrl;
  }

  async downloadFile(url, filename = '') {
    const res = await this.fetch(url, { method: 'GET', lane: 'bulk' });
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const rawBytes = await res.arrayBuffer();
    // Always wrap downloaded remote artifacts as octet-stream so the browser downloads rather than executes.
    const blob = new Blob([rawBytes], { type: 'application/octet-stream' });
    const blobUrl = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename || String(url).split('/').pop()?.split('?')[0] || 'download';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch {} }, 10_000);
    }
  }

  revokeAllBlobUrls() {
    for (const blobUrl of this.blobUrlCache.values()) {
      try { URL.revokeObjectURL(blobUrl); } catch {}
    }
    this.blobUrlCache.clear();
  }

  disconnect({ releaseTurn = true } = {}) {
    if (releaseTurn && this.activeConnectionId) {
      this.cloudAuth.releaseTurnConnectionBeacon(this.activeConnectionId);
    }
    this.activeConnectionId = '';
    this.activeContractExpiresAtMs = 0;
    this.capabilities = null;
    this.revokeAllBlobUrls();
    if (this.client) {
      this.client.close();
      this.client = null;
    }
    this.activeInstance = null;
  }

  installGlobal(targetWindow = globalThis) {
    targetWindow.__RAGENT_REMOTE_MODE__ = true;
    targetWindow.RagentTransport = {
      mode: 'remote',
      fetch: (url, options) => this.fetch(url, options),
      tryP2PRequest: (url, method, headers, body) => this.tryP2PRequest(url, method, headers, body),
      fetchBlobUrl: (url, options) => this.fetchBlobUrl(url, options),
      downloadFile: (url, filename) => this.downloadFile(url, filename),
      subscribeRealtime: (handler) => this.subscribeRealtime(handler),
      isRealtimeConnected: () => this.isRealtimeConnected(),
      getActiveInstance: () => this.getActiveInstance(),
      onAuthRequired: () => this.onAuthRequired?.(),
    };
  }
}
