// Local same-origin transport adapter for http://127.0.0.1:7690 / localhost Ragent ControlPlane.
// Exposes the exact window.RagentTransport contract used by chat-view.js, usage-view.js,
// runtime-settings-view.js, and workspace-tools-view.js over HTTP + WebSocket (/ws).

import { t } from './i18n.js';

function sanitizePath(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return '/';
  if (str.startsWith('http://') || str.startsWith('https://')) {
    try {
      const parsed = new URL(str, window.location.origin);
      if (parsed.origin === window.location.origin) {
        return `${parsed.pathname}${parsed.search}`;
      }
    } catch {}
  }
  return str.startsWith('/') ? str : `/${str}`;
}

export class LocalHostAuthClient {
  constructor({ fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
    this.fetch = fetchImpl;
    this.session = null;
  }

  async getSession() {
    try {
      const res = await this.fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401 || res.status === 403) {
        this.session = null;
        return null;
      }
      if (!res.ok) {
        throw new Error(`Session check failed (${res.status})`);
      }
      const data = await res.json().catch(() => ({}));
      const bootstrap = typeof window !== 'undefined' ? window.__RAGENT_BOOTSTRAP__ : null;
      const hostLabel = typeof window !== 'undefined' ? (window.location.host || 'localhost') : 'localhost';
      this.session = {
        authenticated: true,
        local: true,
        auth: data,
        account: {
          displayName: data?.displayName || data?.username || 'Local Owner',
          email: data?.email || hostLabel,
          accountId: bootstrap?.instanceId || 'local',
        },
      };
      return this.session;
    } catch (err) {
      if (err?.status === 401) {
        this.session = null;
        return null;
      }
      throw err;
    }
  }

  async listDevices() {
    const bootstrap = typeof window !== 'undefined' ? window.__RAGENT_BOOTSTRAP__ : null;
    const build = typeof window !== 'undefined' ? window.__RAGENT_BUILD__ : null;
    const hostAlias = bootstrap?.hostAlias
      || (typeof window !== 'undefined' ? window.location.hostname : '')
      || 'localhost';
    return {
      devices: [
        {
          instanceId: bootstrap?.instanceId || 'local',
          alias: hostAlias === '127.0.0.1' || hostAlias === 'localhost' ? t('assistant.local') : hostAlias,
          deviceKind: 'computer',
          online: true,
          local: true,
          platform: build?.platform || 'desktop',
          lastSeenAt: Date.now(),
        },
      ],
    };
  }

  async beginLoginChallenge() {
    return {
      googleEnabled: false,
      passwordEnabled: true,
      registrationEnabled: false,
      ragentPasswordEnabled: false,
      localLogin: true,
    };
  }

  async loginWithPassword({ username = '', password = '' } = {}) {
    const body = new URLSearchParams();
    body.set('username', String(username || '').trim());
    body.set('password', String(password || ''));
    await this.fetch('/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const session = await this.getSession();
    if (!session?.authenticated) {
      throw new Error('Invalid username or password');
    }
    return session;
  }

  async logout() {
    this.session = null;
    await this.fetch('/logout', {
      method: 'GET',
      credentials: 'same-origin',
    }).catch(() => null);
  }
}

export class LocalWebTransportController {
  constructor({ onAuthRequired = null, onConnectionStateChange = null } = {}) {
    this.mode = 'local';
    this.onAuthRequiredCb = onAuthRequired;
    this.onConnectionStateChange = onConnectionStateChange;
    this.activeInstance = null;
    this.capabilities = null;
    this.ws = null;
    this.realtimeHandlers = new Set();
    this.blobUrlCache = new Map();
    this._reconnectTimer = null;
    this._reconnectAttempt = 0;
    this._connected = false;
    this._wsConnectedOnce = false;
    this._destroyed = false;
    this._connectGeneration = 0;
  }

  _emitState(event) {
    try {
      this.onConnectionStateChange?.(event);
    } catch {}
  }

  _emitRealtime(payload) {
    if (!payload || typeof payload !== 'object') return;
    for (const handler of [...this.realtimeHandlers]) {
      try {
        handler(payload);
      } catch {}
    }
  }

  _clearReconnectTimer() {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
  }

  _scheduleWsReconnect(generation) {
    this._clearReconnectTimer();
    if (this._destroyed || generation !== this._connectGeneration || !this.activeInstance) return;
    const attempt = ++this._reconnectAttempt;
    const delayMs = Math.min(8000, 800 * Math.pow(1.5, Math.min(attempt - 1, 5)));
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (this._destroyed || generation !== this._connectGeneration || !this.activeInstance) return;
      void this._openWebSocket(generation);
    }, delayMs);
  }

  _openWebSocket(generation = this._connectGeneration) {
    if (this._destroyed || generation !== this._connectGeneration || !this.activeInstance) {
      return Promise.resolve(false);
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve(this.ws.readyState === WebSocket.OPEN);
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), 2000);
      let socket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        clearTimeout(timer);
        this._scheduleWsReconnect(generation);
        done(false);
        return;
      }
      this.ws = socket;
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        if (this._destroyed || generation !== this._connectGeneration || this.ws !== socket) {
          try { socket.close(); } catch {}
          done(false);
          return;
        }
        const wasOfflineOrReconnecting = this._wsConnectedOnce && this._reconnectAttempt > 0;
        this._wsConnectedOnce = true;
        this._reconnectAttempt = 0;
        this._connected = true;
        this._emitState({
          status: 'ready',
          pathInfo: { mode: 'local', label: 'localhost' },
          offline: false,
          attempt: 0,
          recovered: wasOfflineOrReconnecting,
        });
        done(true);
      });
      socket.addEventListener('message', (event) => {
        if (this.ws !== socket || typeof event?.data !== 'string') return;
        let parsed = null;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        if (parsed && typeof parsed === 'object') {
          this._emitRealtime(parsed);
        }
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        done(false);
      });
      socket.addEventListener('close', (ev) => {
        clearTimeout(timer);
        if (this.ws === socket) this.ws = null;
        done(false);
        if (this._destroyed || generation !== this._connectGeneration || !this.activeInstance) return;
        if (ev?.code === 1008 || ev?.code === 4401) {
          this._emitState({ status: 'disconnected', offline: false, detail: 'Authentication required' });
          this.onAuthRequiredCb?.();
          return;
        }
        this._emitState({
          status: 'reconnecting',
          offline: true,
          attempt: this._reconnectAttempt + 1,
        });
        this._scheduleWsReconnect(generation);
      });
    });
  }

  async connectInstance(targetInstance, { onStage, signal } = {}) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    this._destroyed = false;
    this._clearReconnectTimer();
    const generation = ++this._connectGeneration;
    this.activeInstance = targetInstance ? { ...targetInstance, online: true, local: true } : {
      instanceId: 'local',
      alias: window.location.host || 'localhost',
      online: true,
      local: true,
    };

    onStage?.('negotiating_capabilities');
    const capResp = await this.fetch('/api/capabilities', { method: 'GET', signal });
    if (capResp.status === 401 || capResp.status === 403) {
      const err = new Error('Authentication required');
      err.status = capResp.status;
      throw err;
    }
    const capabilities = capResp.ok ? await capResp.json().catch(() => null) : null;
    if (signal?.aborted || generation !== this._connectGeneration) {
      throw new DOMException('Aborted', 'AbortError');
    }

    this._connected = true;
    await this._openWebSocket(generation);
    if (signal?.aborted || generation !== this._connectGeneration) {
      throw new DOMException('Aborted', 'AbortError');
    }
    this.capabilities = capabilities;
    const pathInfo = { mode: 'local', label: window.location.host || 'localhost' };
    this._emitState({ status: 'ready', pathInfo, offline: false, attempt: 0 });
    return { capabilities: this.capabilities, pathInfo };
  }

  async reconnectNow() {
    if (this._destroyed || !this.activeInstance) return false;
    this._clearReconnectTimer();
    if (this.ws) {
      const prev = this.ws;
      this.ws = null;
      try { prev.close(); } catch {}
    }
    this._reconnectAttempt = Math.max(1, this._reconnectAttempt);
    return this._openWebSocket(this._connectGeneration);
  }

  async fetch(url, options = {}) {
    const path = sanitizePath(url);
    const {
      lane: _lane,
      ...init
    } = options && typeof options === 'object' ? options : {};
    const res = await globalThis.fetch(path, {
      ...init,
      credentials: 'same-origin',
    });
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      this.onAuthRequiredCb?.();
    }
    return res;
  }

  async tryP2PRequest() {
    return null;
  }

  async fetchBlobUrl(url, options = {}) {
    const path = sanitizePath(url);
    if (this.blobUrlCache.has(path)) {
      return this.blobUrlCache.get(path);
    }
    const res = await this.fetch(path, { method: 'GET', signal: options?.signal });
    if (!res.ok) {
      throw new Error(`Failed to load asset (${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    if (this.blobUrlCache.size >= 64) {
      const oldestKey = this.blobUrlCache.keys().next().value;
      const oldestUrl = this.blobUrlCache.get(oldestKey);
      this.blobUrlCache.delete(oldestKey);
      if (oldestUrl) {
        try { URL.revokeObjectURL(oldestUrl); } catch {}
      }
    }
    this.blobUrlCache.set(path, objectUrl);
    return objectUrl;
  }

  async downloadFile(url, filename = '') {
    const path = sanitizePath(url);
    const res = await this.fetch(path, { method: 'GET' });
    if (!res.ok) {
      throw new Error(`Download failed (${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = String(filename || 'download').trim() || 'download';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => {
        try { URL.revokeObjectURL(objectUrl); } catch {}
      }, 1500);
    }
  }

  subscribeRealtime(handler) {
    if (typeof handler !== 'function') return () => {};
    this.realtimeHandlers.add(handler);
    return () => {
      this.realtimeHandlers.delete(handler);
    };
  }

  isRealtimeConnected() {
    return Boolean(this._connected && this.activeInstance && !this._destroyed);
  }

  getActiveInstance() {
    return this.activeInstance ? { ...this.activeInstance } : null;
  }

  disconnect({ silent = false } = {}) {
    this._clearReconnectTimer();
    this._connectGeneration += 1;
    this._connected = false;
    this.activeInstance = null;
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      try { sock.close(); } catch {}
    }
    for (const objectUrl of this.blobUrlCache.values()) {
      try { URL.revokeObjectURL(objectUrl); } catch {}
    }
    this.blobUrlCache.clear();
    if (!silent) {
      this._emitState({ status: 'disconnected', offline: false });
    }
  }

  installGlobal(targetWindow = globalThis) {
    targetWindow.__RAGENT_REMOTE_MODE__ = false;
    targetWindow.__RAGENT_LOCAL_HOST__ = true;
    targetWindow.RagentTransport = {
      mode: 'local',
      fetch: (url, options) => this.fetch(url, options),
      tryP2PRequest: (url, method, headers, body) => this.tryP2PRequest(url, method, headers, body),
      fetchBlobUrl: (url, options) => this.fetchBlobUrl(url, options),
      downloadFile: (url, filename) => this.downloadFile(url, filename),
      subscribeRealtime: (handler) => this.subscribeRealtime(handler),
      isRealtimeConnected: () => this.isRealtimeConnected(),
      getActiveInstance: () => this.getActiveInstance(),
      reconnectNow: () => this.reconnectNow(),
      onAuthRequired: () => this.onAuthRequiredCb?.(),
    };
  }
}
