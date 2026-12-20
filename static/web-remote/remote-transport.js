// Unified window.RagentTransport implementation for cloud Web remote control.
// Wraps RagentWebRemoteClient with:
// - Standard Response-compatible fetch() interface for static/chat/*
// - Automatic lane routing (default / bulk / bg)
// - Bounded LRU Blob URL cache for remote /api/* images & downloads
// - Host-initiated make-before-break carrier handoff + proactive TURN lease renewal
// - Exponential-backoff auto-reconnect with jitter, online/offline & visibility awareness
// - Transparent single retry for idempotent requests across transient disconnects
// - pagehide TURN lease release via sendBeacon

import { RagentWebRemoteClient } from './p2p-transport-v2.js';

const MAX_BLOB_URLS = 100;
const BLOCKED_INLINE_MIME_RE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/javascript|text\/javascript)/i;
const DEFAULT_RECONNECT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 8;
const DEFAULT_RENEWAL_LEAD_MS = 90_000;
const FETCH_RECOVERY_WAIT_MS = 12_000;
const NON_RETRYABLE_CODES = new Set([
  'auth_required',
  'owner_auth_failed',
  'web_csrf_invalid',
  'device_revoked',
  'turn_connection_quota_exceeded',
]);

const AUTH_RECOVERY_CODES = new Set([
  'auth_required',
  'owner_auth_failed',
  'web_csrf_invalid',
  'device_revoked',
]);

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

function isIdempotentRequest(method, headers = {}) {
  const m = String(method || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true;
  for (const key of Object.keys(headers || {})) {
    const lower = key.toLowerCase();
    if (lower === 'idempotency-key' || lower === 'x-idempotency-key') return true;
  }
  return false;
}

function isTransientTransportError(error) {
  if (!error) return false;
  if (error.name === 'AbortError') return false;
  if (NON_RETRYABLE_CODES.has(error.code)) return false;
  if (error.code === 'REMOTE_DISCONNECTED') return true;
  const msg = String(error.message || '');
  return /Primary DataChannel closed|No open WebRTC DataChannel|P2P client closed|DataChannel closed|DataChannel failed/i.test(msg);
}

function isNonRetryableError(error) {
  if (!error) return false;
  if (error.name === 'AbortError') return true;
  if (NON_RETRYABLE_CODES.has(error.code)) return true;
  return error.status === 401 || error.status === 403;
}

function isBrowserOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function waitWithSignalAndTimeout(promise, timeoutMs, signal = null) {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      fn(val);
    };
    const onAbort = () => finish(reject, new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => finish(resolve, undefined), timeoutMs);
    signal?.addEventListener?.('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (val) => finish(resolve, val),
      (err) => finish(reject, err),
    );
  });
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
    clientFactory = null,
    reconnectDelaysMs = DEFAULT_RECONNECT_DELAYS_MS,
    maxReconnectAttempts = DEFAULT_MAX_RECONNECT_ATTEMPTS,
    renewalLeadMs = DEFAULT_RENEWAL_LEAD_MS,
    jitterRatio = 0.25,
  }) {
    this.cloudAuth = cloudAuth;
    this.deviceIdentity = deviceIdentity;
    this.onAuthRequired = onAuthRequired;
    this.onConnectionStateChange = onConnectionStateChange;
    this.clientFactory = clientFactory || ((opts) => new RagentWebRemoteClient(opts));
    this.reconnectDelaysMs = Array.isArray(reconnectDelaysMs) && reconnectDelaysMs.length
      ? reconnectDelaysMs
      : DEFAULT_RECONNECT_DELAYS_MS;
    this.maxReconnectAttempts = Math.max(1, Number(maxReconnectAttempts) || DEFAULT_MAX_RECONNECT_ATTEMPTS);
    this.renewalLeadMs = Math.max(5_000, Number(renewalLeadMs) || DEFAULT_RENEWAL_LEAD_MS);
    this.jitterRatio = Math.max(0, Number(jitterRatio) || 0);

    this.activeInstance = null;
    this.activeConnectionId = '';
    this.activeContractExpiresAtMs = 0;
    this._activeTransportConfig = null;
    this.capabilities = null;
    this.client = null;
    this.realtimeListeners = new Set();
    this.blobUrlCache = new Map();

    this.reconnectingPromise = null;
    this.handoffPromise = null;
    this.reconnectTimer = null;
    this.renewalTimer = null;
    this.reconnectAttempt = 0;
    this._connectGeneration = 0;
    this._readyWaiters = new Set();

    this._boundVisibility = () => this._handleVisibilityChange();
    this._boundPageHide = () => this._handlePageHide();
    this._boundOnline = () => this._handleOnline();
    this._boundOffline = () => this._handleOffline();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._boundVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this._boundPageHide);
      window.addEventListener('online', this._boundOnline);
      window.addEventListener('offline', this._boundOffline);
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

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _clearRenewalTimer() {
    if (this.renewalTimer) {
      clearTimeout(this.renewalTimer);
      this.renewalTimer = null;
    }
  }

  _cancelBackgroundTimers() {
    this._clearReconnectTimer();
    this._clearRenewalTimer();
  }

  _notifyReadyWaiters(ready) {
    if (!this._readyWaiters.size) return;
    for (const resolve of [...this._readyWaiters]) {
      this._readyWaiters.delete(resolve);
      try { resolve(Boolean(ready)); } catch {}
    }
  }

  _emitState(payload) {
    if (payload?.status === 'ready') {
      this._notifyReadyWaiters(true);
    } else if (payload?.status === 'error' || payload?.status === 'closed') {
      this._notifyReadyWaiters(false);
    }
    try {
      this.onConnectionStateChange?.({ ...payload, instance: this.activeInstance });
    } catch {}
  }

  _scheduleProactiveRenewal(generation) {
    this._clearRenewalTimer();
    if (!this.activeInstance || !this.activeContractExpiresAtMs || generation !== this._connectGeneration) return;
    const delay = Math.max(15_000, this.activeContractExpiresAtMs - Date.now() - this.renewalLeadMs);
    this.renewalTimer = setTimeout(() => {
      this.renewalTimer = null;
      if (generation !== this._connectGeneration || !this.activeInstance) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void this._attemptRecovery({ reason: 'proactive_renewal', makeBeforeBreak: true });
    }, delay);
  }

  _wireClientEvents(client, generation) {
    client.onPushEvent = (payload) => {
      if (this.client !== client || generation !== this._connectGeneration) return;
      for (const listener of [...this.realtimeListeners]) {
        try { listener(payload); } catch {}
      }
    };
    client.onStatusChange = (event) => {
      if (this.client !== client || generation !== this._connectGeneration) return;
      if (event.status === 'degraded' || event.status === 'disconnected') {
        this._emitState({ status: 'reconnecting', detail: event.detail || event.status });
        void this._attemptRecovery({ reason: event.detail || event.status });
        return;
      }
      this._emitState(event);
    };
    client.onHandoffRequested = (info) => {
      if (this.client !== client || generation !== this._connectGeneration) return;
      void this._handleCarrierHandoff(info, generation);
    };
  }

  async _connectViaRendezvous(targetInstance, {
    signal = null,
    onStage = null,
    makeBeforeBreak = false,
    generation = this._connectGeneration,
  } = {}) {
    const previousClient = this.client;
    const previousConnectionId = this.activeConnectionId;

    // When recovering from a dead channel (not make-before-break), release old client & TURN lease
    // first so single-connection TURN quotas are freed before opening the replacement rendezvous.
    if (!makeBeforeBreak) {
      if (previousClient) {
        this.client = null;
        try { previousClient.close({ silent: true }); } catch {}
      }
      if (previousConnectionId) {
        this.activeConnectionId = '';
        try { this.cloudAuth.releaseTurnConnectionBeacon(previousConnectionId); } catch {}
      }
    }

    const rendezvous = await this.cloudAuth.connectToComputerRendezvous({
      targetInstance,
      deviceIdentity: this.deviceIdentity,
      signal,
      onStage,
    });
    if (generation !== this._connectGeneration) {
      const staleConnId = rendezvous.result?.bootstrap?.turn?.connectionId || '';
      if (staleConnId) {
        try { this.cloudAuth.releaseTurnConnectionBeacon(staleConnId); } catch {}
      }
      throw new DOMException('Aborted', 'AbortError');
    }
    if (rendezvous.result?.error?.code === 'turn_connection_quota_exceeded') {
      const msg = globalThis.ragentWebRemoteI18n?.t?.('transport.turn_quota_exceeded')
        || 'This account has reached its concurrent remote relay connection limit. Close another tab or device and try again.';
      throw Object.assign(new Error(msg), {
        code: 'turn_connection_quota_exceeded',
      });
    }
    if (rendezvous.result?.error) {
      const errObj = rendezvous.result.error;
      throw Object.assign(new Error(errObj.message || errObj.code || 'Rendezvous failed'), {
        code: errObj.code || 'rendezvous_failed',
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
    const nextConnectionId = bootstrap?.turn?.connectionId || '';
    const nextExpiresAtMs = Date.parse(bootstrap?.expiresAt || '') || (Date.now() + 9 * 60 * 1000);

    if (!roomId || !secret) {
      throw new Error('Computer rendezvous response is missing P2P room credentials');
    }

    onStage?.('connecting_webrtc');
    const nextClient = this.clientFactory({
      signalingUrl,
      roomId,
      secret,
      iceServers,
      turnOnly,
      signalJoin: rendezvous.browserSignalJoin,
      instanceId: targetInstance.instanceId,
      deviceIdentity: this.deviceIdentity,
      initialBearer: rendezvous.result?.credential || null,
    });

    try {
      await nextClient.connect();
    } catch (error) {
      try { nextClient.close({ silent: true }); } catch {}
      if (nextConnectionId) {
        try { this.cloudAuth.releaseTurnConnectionBeacon(nextConnectionId); } catch {}
      }
      throw error;
    }

    if (generation !== this._connectGeneration) {
      try { nextClient.close({ silent: true }); } catch {}
      if (nextConnectionId) {
        try { this.cloudAuth.releaseTurnConnectionBeacon(nextConnectionId); } catch {}
      }
      throw new DOMException('Aborted', 'AbortError');
    }

    // Atomically swap active client before tearing down previous carrier.
    this.client = nextClient;
    this.activeConnectionId = nextConnectionId;
    this.activeContractExpiresAtMs = nextExpiresAtMs;
    this._activeTransportConfig = {
      signalingUrl,
      roomId,
      secret,
      iceServers,
      turnOnly,
      signalJoin: rendezvous.browserSignalJoin,
    };
    this._wireClientEvents(nextClient, generation);

    if (makeBeforeBreak && previousClient && previousClient !== nextClient) {
      try { previousClient.close({ silent: true }); } catch {}
      if (previousConnectionId && previousConnectionId !== nextConnectionId) {
        try { this.cloudAuth.releaseTurnConnectionBeacon(previousConnectionId); } catch {}
      }
    }

    this._scheduleProactiveRenewal(generation);
    return nextClient;
  }

  async connectInstance(targetInstance, { signal = null, onStage = null } = {}) {
    this.disconnect({ releaseTurn: true, silent: true });
    const generation = ++this._connectGeneration;
    this.activeInstance = { ...targetInstance };
    this.reconnectAttempt = 0;

    const client = await this._connectViaRendezvous(targetInstance, {
      signal,
      onStage,
      makeBeforeBreak: false,
      generation,
    });

    onStage?.('negotiating_capabilities');
    let capabilities = null;
    try {
      const capResp = await this.fetch('/api/capabilities', { method: 'GET', signal });
      if (capResp.ok) capabilities = await capResp.json();
    } catch {}

    const pathInfo = await client.getConnectionPathInfo();
    if (signal?.aborted || generation !== this._connectGeneration) {
      throw new DOMException('Aborted', 'AbortError');
    }
    this.capabilities = capabilities;
    this._emitState({ status: 'ready', pathInfo });
    return { capabilities: this.capabilities, pathInfo };
  }

  async _handleCarrierHandoff({ handoffId, timeoutMs = 15_000 } = {}, generation = this._connectGeneration) {
    if (!handoffId || !this.activeInstance || !this.client?.ready || !this._activeTransportConfig) return false;
    if (generation !== this._connectGeneration || this.handoffPromise) return false;

    const prevClient = this.client;
    const cfg = this._activeTransportConfig;
    const run = (async () => {
      let nextIceServers = cfg.iceServers;
      let nextTurnOnly = cfg.turnOnly;
      let nextExpiresAtMs = this.activeContractExpiresAtMs;
      let nextConnectionId = this.activeConnectionId;

      // Try fetching fresh ICE servers over the live DataChannel before dialing standby host.
      try {
        const res = await waitWithSignalAndTimeout(
          this.fetch('/api/device-auth/connection-bootstrap', { method: 'GET', lane: 'default' }),
          4_000,
        );
        if (res?.ok) {
          const data = await res.json().catch(() => ({}));
          const contract = data?.contract || data?.bootstrap || data;
          if (Array.isArray(contract?.turn?.iceServers) && contract.turn.iceServers.length) {
            nextIceServers = contract.turn.iceServers;
          }
          if (typeof contract?.allowDirectIce === 'boolean') {
            nextTurnOnly = contract.allowDirectIce !== true;
          }
          const parsedExp = Date.parse(contract?.expiresAt || '');
          if (Number.isFinite(parsedExp) && parsedExp > Date.now()) {
            nextExpiresAtMs = parsedExp;
          }
          if (contract?.turn?.connectionId) {
            nextConnectionId = contract.turn.connectionId;
          }
        }
      } catch {}

      if (generation !== this._connectGeneration || this.client !== prevClient) return false;

      const standby = this.clientFactory({
        signalingUrl: cfg.signalingUrl,
        roomId: cfg.roomId,
        secret: cfg.secret,
        iceServers: nextIceServers,
        turnOnly: nextTurnOnly,
        signalJoin: cfg.signalJoin,
        handoffId,
        instanceId: this.activeInstance.instanceId,
        deviceIdentity: this.deviceIdentity,
        connectTimeoutMs: Math.min(18_000, Math.max(8_000, Number(timeoutMs) || 15_000)),
      });

      try {
        await standby.connect();
        // Probe /api/auth/me on the standby carrier so p2p-host-registry verifies & promotes it.
        const probe = await standby.request({ method: 'GET', path: '/api/auth/me', lane: 'default' });
        if (!probe?.ok) throw new Error(`Standby handoff probe failed (${probe?.status || 'unknown'})`);
      } catch {
        try { standby.close({ silent: true }); } catch {}
        return false;
      }

      if (generation !== this._connectGeneration || this.client !== prevClient) {
        try { standby.close({ silent: true }); } catch {}
        return false;
      }

      this.client = standby;
      this.activeConnectionId = nextConnectionId;
      this.activeContractExpiresAtMs = nextExpiresAtMs;
      this._activeTransportConfig = { ...cfg, iceServers: nextIceServers, turnOnly: nextTurnOnly };
      this._wireClientEvents(standby, generation);
      try { prevClient.close({ silent: true }); } catch {}
      this._scheduleProactiveRenewal(generation);

      const pathInfo = await standby.getConnectionPathInfo();
      this._emitState({ status: 'ready', pathInfo, handoff: true });
      return true;
    })();

    let tracked;
    tracked = run.finally(() => {
      if (this.handoffPromise === tracked) this.handoffPromise = null;
    });
    this.handoffPromise = tracked;
    return tracked;
  }

  _nextBackoffDelayMs(attemptIndex) {
    const idx = Math.min(Math.max(0, attemptIndex), this.reconnectDelaysMs.length - 1);
    const base = this.reconnectDelaysMs[idx];
    const jitter = this.jitterRatio > 0 ? Math.round(base * this.jitterRatio * Math.random()) : 0;
    return base + jitter;
  }

  _scheduleReconnectRetry(generation, detail = '') {
    this._clearReconnectTimer();
    if (generation !== this._connectGeneration || !this.activeInstance) return;
    if (isBrowserOffline()) {
      this._emitState({ status: 'reconnecting', detail: 'offline', offline: true });
      return;
    }
    if (this.reconnectAttempt >= this.maxReconnectAttempts) {
      this._emitState({
        status: 'error',
        detail: detail || 'Reconnect failed',
        exhausted: true,
      });
      return;
    }
    const delayMs = this._nextBackoffDelayMs(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this._emitState({
      status: 'reconnecting',
      detail: detail || 'reconnecting',
      attempt: this.reconnectAttempt,
      nextRetryMs: delayMs,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (generation !== this._connectGeneration || !this.activeInstance) return;
      void this._attemptRecovery({ reason: 'backoff_retry', forceRendezvous: true });
    }, delayMs);
  }

  async _attemptRecovery({ reason = '', makeBeforeBreak = false, forceRendezvous = false } = {}) {
    if (!this.activeInstance) return false;
    if (this.reconnectingPromise) return this.reconnectingPromise;

    const generation = this._connectGeneration;
    const target = { ...this.activeInstance };
    const hadReadyClient = Boolean(this.client?.ready);
    this._clearReconnectTimer();

    if (isBrowserOffline()) {
      this._emitState({ status: 'reconnecting', detail: 'offline', offline: true });
      return false;
    }

    const run = (async () => {
      try {
        if (!makeBeforeBreak) {
          this._emitState({
            status: 'reconnecting',
            detail: reason || 'reconnecting',
            attempt: this.reconnectAttempt,
          });
        }

        // Fast path: in-place ICE restart when PeerConnection is alive & contract still has >60s remaining.
        if (!makeBeforeBreak && !forceRendezvous && this.client
          && this.client.peer?.connectionState !== 'closed'
          && Date.now() < this.activeContractExpiresAtMs - 60_000) {
          try {
            await this.client.iceRestart(4_500);
            if (generation !== this._connectGeneration) return false;
            this.reconnectAttempt = 0;
            const pathInfo = await this.client.getConnectionPathInfo();
            this._emitState({ status: 'ready', pathInfo, recovered: true });
            return true;
          } catch {
            // Fall through to full Rendezvous rebuild.
          }
        }

        if (generation !== this._connectGeneration || !this.activeInstance) return false;

        const nextClient = await this._connectViaRendezvous(target, {
          makeBeforeBreak: makeBeforeBreak && hadReadyClient,
          generation,
        });
        if (generation !== this._connectGeneration) return false;

        this.reconnectAttempt = 0;
        const pathInfo = await nextClient.getConnectionPathInfo();
        this._emitState({ status: 'ready', pathInfo, recovered: !makeBeforeBreak, renewed: makeBeforeBreak });
        return true;
      } catch (error) {
        if (generation !== this._connectGeneration || !this.activeInstance) return false;
        // Proactive make-before-break renewal hitting quota or transient error should never disrupt the live channel.
        if (makeBeforeBreak && this.client?.ready) {
          return false;
        }
        if (isNonRetryableError(error)) {
          if (AUTH_RECOVERY_CODES.has(error?.code) || error?.status === 401 || error?.status === 403) {
            if (error?.code !== 'device_revoked' && this.cloudAuth?.session?.credential?.credentialId && this.deviceIdentity && !this._sessionRefreshedThisRecovery) {
              this._sessionRefreshedThisRecovery = true;
              try {
                await this.cloudAuth.refreshSession({ deviceIdentity: this.deviceIdentity });
                const refreshed = await this._connectViaRendezvous(target, { makeBeforeBreak: makeBeforeBreak && hadReadyClient, generation });
                this._sessionRefreshedThisRecovery = false;
                if (generation === this._connectGeneration && refreshed) {
                  this.reconnectAttempt = 0;
                  const pathInfo = await refreshed.getConnectionPathInfo();
                  this._emitState({ status: 'ready', pathInfo, recovered: !makeBeforeBreak, renewed: makeBeforeBreak });
                  return true;
                }
              } catch {
                this._sessionRefreshedThisRecovery = false;
              }
            }
            this.onAuthRequired?.(error);
          }
          this._emitState({
            status: 'error',
            detail: error?.message || 'Reconnect failed',
            code: error?.code || '',
          });
          return false;
        }
        this._scheduleReconnectRetry(generation, error?.message || 'Reconnect failed');
        return false;
      }
    })();

    let tracked;
    tracked = run.finally(() => {
      if (this.reconnectingPromise === tracked) this.reconnectingPromise = null;
    });
    this.reconnectingPromise = tracked;
    return tracked;
  }

  async reconnectNow() {
    if (!this.activeInstance) return false;
    this._clearReconnectTimer();
    this.reconnectAttempt = 0;
    return this._attemptRecovery({ reason: 'manual_reconnect', forceRendezvous: !this.client?.ready });
  }

  _handleOnline() {
    if (!this.activeInstance) return;
    if (!this.client?.ready || this.reconnectTimer) {
      this._clearReconnectTimer();
      this.reconnectAttempt = 0;
      void this._attemptRecovery({ reason: 'network_online', forceRendezvous: !this.client?.ready });
    }
  }

  _handleOffline() {
    if (!this.activeInstance) return;
    this._clearReconnectTimer();
    this._emitState({ status: 'reconnecting', detail: 'offline', offline: true });
  }

  _handleVisibilityChange() {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible' || !this.activeInstance) return;
    if (!this.client?.ready) {
      this._clearReconnectTimer();
      this.reconnectAttempt = 0;
      void this._attemptRecovery({ reason: 'visibility_resume', forceRendezvous: true });
      return;
    }
    if (this.activeContractExpiresAtMs && Date.now() >= this.activeContractExpiresAtMs - this.renewalLeadMs) {
      void this._attemptRecovery({ reason: 'proactive_renewal', makeBeforeBreak: true });
      return;
    }
    if (Date.now() - this.client.lastInboundAt < 2_500) return;
    void this.client.ping(2_500).catch(() => this._attemptRecovery({ reason: 'visibility_ping_failed' }));
  }

  _handlePageHide() {
    this._cancelBackgroundTimers();
    if (this.activeConnectionId) {
      this.cloudAuth.releaseTurnConnectionBeacon(this.activeConnectionId);
    }
    this.client?.close?.({ silent: true });
  }

  async _waitForReadyForFetch(signal = null) {
    if (this.client?.ready) return true;
    if (!this.activeInstance || isBrowserOffline()) return false;
    if (!this.reconnectingPromise && !this.reconnectTimer) {
      void this._attemptRecovery({ reason: 'fetch_recover' });
    }
    if (!this.reconnectingPromise && !this.reconnectTimer) {
      return Boolean(this.client?.ready);
    }
    let waiterResolve = null;
    const waitPromise = new Promise((resolve) => {
      waiterResolve = resolve;
      this._readyWaiters.add(resolve);
    });
    try {
      await waitWithSignalAndTimeout(waitPromise, FETCH_RECOVERY_WAIT_MS, signal);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
    } finally {
      if (waiterResolve) this._readyWaiters.delete(waiterResolve);
    }
    return Boolean(this.client?.ready);
  }

  async fetch(url, options = {}) {
    const signal = options.signal || null;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!this.client?.ready) {
      await this._waitForReadyForFetch(signal);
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

    const execRequest = async () => {
      const p2pResp = await this.client.request({
        method,
        path,
        headers: mergedHeaders,
        body: options.body ?? null,
        lane,
        signal,
      });
      return buildResponseObject(p2pResp, path);
    };

    try {
      return await execRequest();
    } catch (error) {
      if (AUTH_RECOVERY_CODES.has(error?.code) || error?.status === 401 || error?.status === 403) {
        this.onAuthRequired?.(error);
        throw error;
      }
      if (isIdempotentRequest(method, mergedHeaders) && isTransientTransportError(error) && !signal?.aborted) {
        const recovered = await this._waitForReadyForFetch(signal);
        if (recovered && this.client?.ready) {
          return execRequest();
        }
      }
      throw error;
    }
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

  disconnect({ releaseTurn = true, silent = false } = {}) {
    this._connectGeneration += 1;
    this._cancelBackgroundTimers();
    this._notifyReadyWaiters(false);
    this.reconnectAttempt = 0;
    this.reconnectingPromise = null;
    this.handoffPromise = null;
    if (releaseTurn && this.activeConnectionId) {
      this.cloudAuth.releaseTurnConnectionBeacon(this.activeConnectionId);
    }
    this.activeConnectionId = '';
    this.activeContractExpiresAtMs = 0;
    this._activeTransportConfig = null;
    this.capabilities = null;
    this.revokeAllBlobUrls();
    if (this.client) {
      this.client.close({ silent });
      this.client = null;
    }
    this.activeInstance = null;
  }

  destroy() {
    this.disconnect({ releaseTurn: false });
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._boundVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this._boundPageHide);
      window.removeEventListener('online', this._boundOnline);
      window.removeEventListener('offline', this._boundOffline);
    }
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
      reconnectNow: () => this.reconnectNow(),
      onAuthRequired: () => this.onAuthRequired?.(),
    };
  }
}
