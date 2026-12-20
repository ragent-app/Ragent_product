// Ragent Web Remote P2P Transport v2
// - 3 ordered DataChannels: ragent-http (primary), ragent-http-bulk, ragent-http-bg
// - AGR2 binary gzip response streaming + SHA-256 verification
// - AGB3 binary chunked request upload with event-driven backpressure
// - dc_push_invalidation_v1 real-time push channel + dc_ping heartbeat
// - In-place WebRTC ice_restart_offer renegotiation
// - Closure-scoped Trusted Device Bearer renewal (never written to window/storage)

import {
  base64ToBytes,
  buildDeviceAuthMessageV3,
  bytesToBase64,
  bytesToHex,
} from './device-key-store.js';

const AGR2_MAGIC = [0x41, 0x47, 0x52, 0x32]; // "AGR2"
const AGB3_MAGIC = [0x41, 0x47, 0x42, 0x33]; // "AGB3"
const CHUNK_SIZE = 24 * 1024;
const INLINE_BODY_MAX_BYTES = 32 * 1024;
const MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const MAX_CONCURRENT_RESPONSE_BYTES = 32 * 1024 * 1024;
const BUFFER_HIGH_WATER_BYTES = 256 * 1024;
const BUFFER_LOW_WATER_BYTES = 128 * 1024;
const HEARTBEAT_INTERVAL_MS = 20_000;
const HEARTBEAT_TIMEOUT_MS = 7_000;
const HEARTBEAT_CONFIRM_DELAY_MS = 1_500;
const HEARTBEAT_MAX_MISSED = 2;
const ICE_DISCONNECTED_GRACE_MS = 2_500;
const SIGNALING_KEEPALIVE_MS = 45_000;
const SIGNALING_RECONNECT_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000];

function canonicalEnvelope(envelope, slashEscape = false) {
  const base = JSON.stringify({
    v: 1,
    roomId: envelope.roomId,
    seq: envelope.seq,
    timestamp: envelope.timestamp,
    payload: envelope.payload || null,
  });
  return slashEscape ? base.replace(/\//g, '\\/') : base;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmacEnvelope(secret, envelope, slashEscape, cryptoImpl = globalThis.crypto) {
  const key = await cryptoImpl.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await cryptoImpl.subtle.sign('HMAC', key, new TextEncoder().encode(canonicalEnvelope(envelope, slashEscape))),
  );
  return bytesToBase64Url(sig);
}

async function signEnvelope(secret, envelope, cryptoImpl = globalThis.crypto) {
  return hmacEnvelope(secret, envelope, true, cryptoImpl);
}

async function verifyEnvelope(secret, envelope, cryptoImpl = globalThis.crypto) {
  if (!envelope || typeof envelope !== 'object') return false;
  if (Math.abs(Date.now() - Number(envelope.timestamp || 0)) >= 600_000) return false;
  const [slash, plain] = await Promise.all([
    hmacEnvelope(secret, envelope, true, cryptoImpl),
    hmacEnvelope(secret, envelope, false, cryptoImpl),
  ]);
  return envelope.mac === slash || envelope.mac === plain;
}

export function toSignalingWsUrl(value) {
  const url = new URL(value, globalThis.location?.href || 'https://app.agentoncloud.com/');
  if (url.protocol === 'https:') url.protocol = 'wss:';
  else if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.pathname === '/') url.pathname = '/signal';
  return url.toString();
}

function toBrowserIceServers(servers) {
  if (!Array.isArray(servers) || servers.length === 0) {
    return [{ urls: 'stun:stun.l.google.com:19302' }];
  }
  return servers.map((server) => ({
    ...server,
    ...(server.credential || server.password ? { credential: server.credential || server.password } : {}),
  }));
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function gunzipBytes(compressedBytes) {
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  // Node.js fallback for automated tests without DecompressionStream
  const zlib = await import('node:zlib');
  return new Uint8Array(zlib.gunzipSync(Buffer.from(compressedBytes)));
}

export function buildAGB3ChunkFrame(id, index, chunkBytes) {
  const idBytes = new TextEncoder().encode(String(id || ''));
  if (idBytes.length < 1 || idBytes.length > 128) throw new Error('Invalid AGB3 request id');
  const chunk = chunkBytes instanceof Uint8Array ? chunkBytes : new Uint8Array(chunkBytes);
  const headerLen = 5 + idBytes.length + 4;
  const frame = new Uint8Array(headerLen + chunk.length);
  frame.set(AGB3_MAGIC, 0);
  frame[4] = idBytes.length;
  frame.set(idBytes, 5);
  new DataView(frame.buffer, frame.byteOffset + 5 + idBytes.length, 4).setUint32(0, index, false);
  frame.set(chunk, headerLen);
  return frame;
}

export function parseAGR2ChunkFrame(frameBytes) {
  const bytes = frameBytes instanceof Uint8Array ? frameBytes : new Uint8Array(frameBytes);
  if (bytes.length < 10) return null;
  if (bytes[0] !== AGR2_MAGIC[0] || bytes[1] !== AGR2_MAGIC[1] || bytes[2] !== AGR2_MAGIC[2] || bytes[3] !== AGR2_MAGIC[3]) {
    return null;
  }
  const idLen = bytes[4];
  const headerLen = 5 + idLen + 4;
  if (idLen < 1 || idLen > 128 || bytes.length < headerLen) {
    throw new Error('Malformed AGR2 frame header');
  }
  const id = new TextDecoder().decode(bytes.subarray(5, 5 + idLen));
  const index = new DataView(bytes.buffer, bytes.byteOffset + 5 + idLen, 4).getUint32(0, false);
  const chunk = bytes.subarray(headerLen);
  return { id, index, chunk };
}

export class AGR2ResponseAssembler {
  constructor(cryptoImpl = globalThis.crypto) {
    this.crypto = cryptoImpl;
    this.transfers = new Map();
    this.reserved = 0;
  }

  discard(id) {
    const entry = this.transfers.get(id);
    if (entry) this.reserved -= entry.totalBytes;
    this.transfers.delete(id);
  }

  clear() {
    this.transfers.clear();
    this.reserved = 0;
  }

  begin(head) {
    const id = String(head?.id || '');
    const totalBytes = Number(head?.totalBytes);
    const sha256 = String(head?.sha256 || '');
    const bodyEncoding = String(head?.bodyEncoding || 'identity');
    if (head?.type !== 'http_response_binary_v2_head'
      || !/^[A-Za-z0-9_-]{1,128}$/.test(id)
      || !Number.isSafeInteger(totalBytes) || totalBytes < 0 || totalBytes > MAX_RESPONSE_BYTES
      || !/^[a-f0-9]{64}$/.test(sha256)
      || !['identity', 'gzip'].includes(bodyEncoding)) {
      throw new Error('Invalid AGR2 response head');
    }
    if (this.transfers.has(id) || this.reserved + totalBytes > MAX_CONCURRENT_RESPONSE_BYTES) {
      throw new Error('AGR2 response buffer capacity exceeded');
    }
    const entry = {
      id,
      status: Number(head.status || 200),
      headers: head.headers && typeof head.headers === 'object' ? head.headers : {},
      totalBytes,
      sha256,
      bodyEncoding,
      nextIndex: 0,
      offset: 0,
      wireBytes: new Uint8Array(totalBytes),
    };
    if (totalBytes === 0) {
      return this.finalize(entry);
    }
    this.transfers.set(id, entry);
    this.reserved += totalBytes;
    return null;
  }

  async addChunk(frameBytes) {
    const parsed = parseAGR2ChunkFrame(frameBytes);
    if (!parsed) throw new Error('Not an AGR2 binary frame');
    const entry = this.transfers.get(parsed.id);
    if (!entry) throw new Error('Unexpected AGR2 chunk for unknown transfer');
    try {
      const remaining = entry.totalBytes - entry.offset;
      if (parsed.index !== entry.nextIndex || remaining <= 0 || parsed.chunk.length > remaining) {
        throw new Error('AGR2 chunk sequence or length mismatch');
      }
      entry.wireBytes.set(parsed.chunk, entry.offset);
      entry.offset += parsed.chunk.length;
      entry.nextIndex += 1;
      if (entry.offset < entry.totalBytes) return null;
      this.discard(parsed.id);
      return await this.finalize(entry);
    } catch (error) {
      this.discard(parsed.id);
      throw error;
    }
  }

  async finalize(entry) {
    const digest = bytesToHex(new Uint8Array(await this.crypto.subtle.digest('SHA-256', entry.wireBytes)));
    if (digest !== entry.sha256) {
      throw new Error('AGR2 response SHA-256 digest mismatch');
    }
    const bodyBytes = entry.bodyEncoding === 'gzip'
      ? await gunzipBytes(entry.wireBytes)
      : entry.wireBytes;
    return {
      id: entry.id,
      type: 'http_response',
      status: entry.status,
      headers: entry.headers,
      bodyBytes,
    };
  }
}

class LegacyStreamAssembler {
  constructor(cryptoImpl = globalThis.crypto) {
    this.crypto = cryptoImpl;
    this.transfers = new Map();
    this.reserved = 0;
  }
  discard(id) { const t = this.transfers.get(id); if (t) this.reserved -= t.total; this.transfers.delete(id); }
  clear() { this.transfers.clear(); this.reserved = 0; }
  async add(frame) {
    const id = frame?.id;
    try {
      if (frame?.type !== 'http_response_stream_v1' || !/^[A-Za-z0-9_-]{1,128}$/.test(id || '')
        || !Number.isSafeInteger(frame.index) || frame.index < 0
        || !Number.isSafeInteger(frame.totalBytes) || frame.totalBytes < 1 || frame.totalBytes > MAX_RESPONSE_BYTES
        || !/^[a-f0-9]{64}$/.test(frame.sha256 || '') || typeof frame.dataBase64 !== 'string') {
        throw new Error('Invalid legacy response stream');
      }
      const bytes = base64ToBytes(frame.dataBase64);
      let transfer = this.transfers.get(id);
      if (!transfer) {
        if (frame.index !== 0 || this.reserved + frame.totalBytes > MAX_CONCURRENT_RESPONSE_BYTES) {
          throw new Error('Legacy response stream capacity exceeded');
        }
        transfer = { total: frame.totalBytes, digest: frame.sha256, index: 0, offset: 0, bytes: new Uint8Array(frame.totalBytes) };
        this.transfers.set(id, transfer);
        this.reserved += frame.totalBytes;
      }
      const remaining = transfer.total - transfer.offset;
      if (transfer.total !== frame.totalBytes || transfer.digest !== frame.sha256 || transfer.index !== frame.index
        || remaining <= 0 || bytes.length !== Math.min(CHUNK_SIZE, remaining)) {
        throw new Error('Legacy response stream mismatch');
      }
      transfer.bytes.set(bytes, transfer.offset);
      transfer.offset += bytes.length;
      transfer.index += 1;
      if (transfer.offset !== transfer.total) return null;
      const actual = bytesToHex(new Uint8Array(await this.crypto.subtle.digest('SHA-256', transfer.bytes)));
      if (actual !== transfer.digest) throw new Error('Legacy response stream digest mismatch');
      const parsed = JSON.parse(new TextDecoder().decode(transfer.bytes));
      this.discard(id);
      const bodyBytes = base64ToBytes(parsed.bodyBase64 || '');
      return { ...parsed, bodyBytes };
    } catch (error) {
      this.discard(id);
      throw error;
    }
  }
}

export async function serializeBodyForP2P(body, headers = {}) {
  const outHeaders = { ...headers };
  if (body === null || body === undefined || body === '') {
    return { bytes: new Uint8Array(0), headers: outHeaders };
  }
  if (typeof body === 'string') {
    return { bytes: new TextEncoder().encode(body), headers: outHeaders };
  }
  if (body instanceof Uint8Array) {
    return { bytes: body, headers: outHeaders };
  }
  if (body instanceof ArrayBuffer) {
    return { bytes: new Uint8Array(body), headers: outHeaders };
  }
  if (ArrayBuffer.isView(body)) {
    return { bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength), headers: outHeaders };
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    if (!Object.keys(outHeaders).some((k) => k.toLowerCase() === 'content-type') && body.type) {
      outHeaders['Content-Type'] = body.type;
    }
    return { bytes: new Uint8Array(await body.arrayBuffer()), headers: outHeaders };
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // Use standard Request serializer to generate exact multipart/form-data boundary + bytes.
    const serialized = new Request('https://ragent.local/', { method: 'POST', body });
    const contentType = serialized.headers.get('content-type');
    if (contentType) {
      for (const key of Object.keys(outHeaders)) {
        if (key.toLowerCase() === 'content-type') delete outHeaders[key];
      }
      outHeaders['Content-Type'] = contentType;
    }
    return { bytes: new Uint8Array(await serialized.arrayBuffer()), headers: outHeaders };
  }
  return { bytes: new TextEncoder().encode(String(body)), headers: outHeaders };
}

function waitForChannelDrain(channel, timeoutMs = 30_000) {
  if (channel.bufferedAmount <= BUFFER_HIGH_WATER_BYTES) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel.removeEventListener?.('bufferedamountlow', onLow);
      channel.removeEventListener?.('close', onClose);
    };
    const onLow = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); reject(new Error('DataChannel closed while draining')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('DataChannel backpressure timeout')); }, timeoutMs);
    channel.bufferedAmountLowThreshold = BUFFER_LOW_WATER_BYTES;
    channel.addEventListener?.('bufferedamountlow', onLow);
    channel.addEventListener?.('close', onClose);
    if (channel.bufferedAmount <= BUFFER_HIGH_WATER_BYTES) {
      cleanup();
      resolve();
    }
  });
}

export class RagentWebRemoteClient {
  constructor({
    signalingUrl,
    roomId,
    secret,
    iceServers = [],
    turnOnly = false,
    signalJoin = null,
    handoffId = '',
    instanceId = '',
    deviceIdentity = null,
    initialBearer = null,
    connectTimeoutMs = 20_000,
    requestTimeoutMs = 60_000,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    heartbeatTimeoutMs = HEARTBEAT_TIMEOUT_MS,
    heartbeatConfirmDelayMs = HEARTBEAT_CONFIRM_DELAY_MS,
    heartbeatMaxMissed = HEARTBEAT_MAX_MISSED,
    iceDisconnectedGraceMs = ICE_DISCONNECTED_GRACE_MS,
    signalingKeepaliveMs = SIGNALING_KEEPALIVE_MS,
    onPushEvent = null,
    onStatusChange = null,
    onHandoffRequested = null,
  }) {
    this.signalingUrl = signalingUrl;
    this.roomId = roomId;
    this.secret = secret;
    this.iceServers = toBrowserIceServers(iceServers);
    this.turnOnly = Boolean(turnOnly);
    this.signalJoin = signalJoin;
    this.handoffId = String(handoffId || '');
    this.instanceId = String(instanceId || '');
    this.deviceIdentity = deviceIdentity;
    this.connectTimeoutMs = connectTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.heartbeatConfirmDelayMs = heartbeatConfirmDelayMs;
    this.heartbeatMaxMissed = Math.max(1, Number(heartbeatMaxMissed) || HEARTBEAT_MAX_MISSED);
    this.iceDisconnectedGraceMs = iceDisconnectedGraceMs;
    this.signalingKeepaliveMs = signalingKeepaliveMs;
    this.onPushEvent = onPushEvent;
    this.onStatusChange = onStatusChange;
    this.onHandoffRequested = onHandoffRequested;

    this.peer = null;
    this.socket = null;
    this.channels = new Map();
    this.pending = new Map();
    this.agr2 = new AGR2ResponseAssembler();
    this.legacyStreams = new LegacyStreamAssembler();
    this.messageQueues = new Map();
    this.seq = 0;
    this.incomingSeq = 0;
    this.lastInboundAt = 0;
    this.missedHeartbeats = 0;
    this.heartbeatTimer = null;
    this.heartbeatConfirmTimer = null;
    this.iceGraceTimer = null;
    this.signalingKeepaliveTimer = null;
    this.signalingReconnectTimer = null;
    this.signalingReconnectAttempts = 0;
    this.pendingPing = null;
    this.awaitingIceRestartAnswer = false;
    this.iceRestartResolve = null;
    this.iceRestartReject = null;
    this.closed = false;
    this.serverFeatures = new Set();

    // Closure-scoped short-lived Trusted Device bearer (never exposed publicly).
    let bearerToken = '';
    let bearerExpiresAtMs = 0;
    let bearerRefreshPromise = null;
    this._getBearer = () => (bearerToken && Date.now() < bearerExpiresAtMs ? bearerToken : '');
    this._needsBearerRefresh = () => !bearerToken || Date.now() >= bearerExpiresAtMs - 120_000;
    this._setBearer = (token, expiresAt) => {
      bearerToken = String(token || '');
      bearerExpiresAtMs = Date.parse(expiresAt || '') || (Date.now() + 14 * 60 * 1000);
    };
    this._clearBearer = () => { bearerToken = ''; bearerExpiresAtMs = 0; };
    if (initialBearer?.token) {
      this._setBearer(initialBearer.token, initialBearer.expiresAt);
    }
    this._withBearerRefreshLock = async (fn) => {
      if (!bearerRefreshPromise) {
        bearerRefreshPromise = Promise.resolve().then(fn).finally(() => { bearerRefreshPromise = null; });
      }
      return bearerRefreshPromise;
    };
  }

  get ready() {
    return !this.closed && this.channels.get('ragent-http')?.readyState === 'open';
  }

  async connect() {
    this.closed = false;
    this._emitStatus('connecting');
    this.peer = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceTransportPolicy: this.turnOnly ? 'relay' : 'all',
    });

    const primaryChannel = this._attachDataChannel('ragent-http');
    this._attachDataChannel('ragent-http-bulk');
    this._attachDataChannel('ragent-http-bg');

    const primaryOpened = new Promise((resolve, reject) => {
      primaryChannel.addEventListener('open', () => resolve(), { once: true });
      primaryChannel.addEventListener('error', () => reject(new Error('Primary DataChannel failed')), { once: true });
      primaryChannel.addEventListener('close', () => reject(new Error('Primary DataChannel closed before open')), { once: true });
    });
    // Prevent unhandled rejection if _openSignalingSocket() or close() aborts before primaryOpened is awaited.
    primaryOpened.catch(() => {});

    await this._openSignalingSocket();

    this.peer.onicecandidate = (event) => {
      if (event.candidate && !this.closed) {
        void this._sendSignal({
          type: 'candidate',
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
        }).catch(() => {});
      }
    };
    this.peer.oniceconnectionstatechange = () => {
      if (this.closed || !this.peer) return;
      const iceState = this.peer.iceConnectionState || 'closed';
      if (iceState === 'connected' || iceState === 'completed') {
        this._clearIceGraceTimer();
        return;
      }
      if (iceState === 'disconnected') {
        this._clearIceGraceTimer();
        this.iceGraceTimer = setTimeout(() => {
          this.iceGraceTimer = null;
          if (this.closed || !this.peer || this.peer.iceConnectionState !== 'disconnected') return;
          void this.ping(2_000).catch(() => {
            if (!this.closed) this._emitStatus('degraded', 'ice_disconnected');
          });
        }, this.iceDisconnectedGraceMs);
        return;
      }
      if (iceState === 'failed') {
        this._clearIceGraceTimer();
        this._emitStatus('disconnected', 'ICE connection failed');
      }
    };
    this.peer.onconnectionstatechange = () => {
      const state = this.peer?.connectionState || 'closed';
      if (state === 'connected') {
        this._clearIceGraceTimer();
        return;
      }
      if (state === 'failed' || state === 'closed') {
        this._clearIceGraceTimer();
        if (!this.closed) this._emitStatus('disconnected', `PeerConnection ${state}`);
      }
    };

    const offer = await this.peer.createOffer();
    await this.peer.setLocalDescription(offer);
    const offerSignal = this.handoffId
      ? { type: 'offer', sdp: offer.sdp, handoffId: this.handoffId }
      : { type: 'offer', sdp: offer.sdp };
    await this._sendSignal(offerSignal);

    // If host joined signaling slightly after our first offer, re-send until answer arrives.
    const offerRetryTimer = setInterval(() => {
      if (this.closed || !this.peer || this.peer.remoteDescription) {
        clearInterval(offerRetryTimer);
        return;
      }
      void this._sendSignal(offerSignal).catch(() => {});
    }, 3_000);
    try {
      await withTimeout(primaryOpened, this.connectTimeoutMs, 'WebRTC DataChannel connection timed out');
    } finally {
      clearInterval(offerRetryTimer);
    }
    this.lastInboundAt = Date.now();
    this.missedHeartbeats = 0;
    this._startHeartbeat();

    // Negotiate Trusted Device bearer if rendezvous did not already provide a fresh credential.
    if (this.deviceIdentity && this.instanceId && this._needsBearerRefresh()) {
      await this.ensureDeviceBearer({ force: true });
    }
    this._sendClientReady();
    this._emitStatus('ready');
    return this;
  }

  _emitStatus(status, detail = '') {
    try { this.onStatusChange?.({ status, detail }); } catch {}
  }

  _canRejoinSignaling() {
    // Trusted-device sessions join with role: 'mobile' and HMAC room auth, so they can safely rejoin signaling.
    // Ephemeral browser-grant sessions use a single-use joinToken; do not auto-rejoin after close.
    return Boolean(this.deviceIdentity || !this.signalJoin?.joinToken);
  }

  _startSignalingKeepalive() {
    this._stopSignalingKeepalive();
    if (!this.signalingKeepaliveMs || this.signalingKeepaliveMs <= 0) return;
    this.signalingKeepaliveTimer = setInterval(() => {
      if (this.closed || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;
      try {
        // Lightweight frame traversing Cloudflare/Caddy proxy to prevent ~100s idle WS termination.
        // Signaling server ignores non-'signal' messages after join cleanly.
        this.socket.send(JSON.stringify({ type: 'keepalive', t: Date.now() }));
      } catch {}
    }, this.signalingKeepaliveMs);
  }

  _stopSignalingKeepalive() {
    if (this.signalingKeepaliveTimer) {
      clearInterval(this.signalingKeepaliveTimer);
      this.signalingKeepaliveTimer = null;
    }
  }

  _clearSignalingReconnectTimer() {
    if (this.signalingReconnectTimer) {
      clearTimeout(this.signalingReconnectTimer);
      this.signalingReconnectTimer = null;
    }
  }

  _scheduleSignalingReconnect() {
    if (this.closed || !this.ready || !this._canRejoinSignaling()) return;
    if (this.signalingReconnectTimer) return;
    const idx = Math.min(this.signalingReconnectAttempts, SIGNALING_RECONNECT_DELAYS_MS.length - 1);
    const delay = SIGNALING_RECONNECT_DELAYS_MS[idx];
    this.signalingReconnectAttempts += 1;
    this.signalingReconnectTimer = setTimeout(() => {
      this.signalingReconnectTimer = null;
      if (this.closed || !this.ready) return;
      void this._openSignalingSocket().catch(() => {
        this._scheduleSignalingReconnect();
      });
    }, delay);
  }

  async _openSignalingSocket() {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return;
    this._clearSignalingReconnectTimer();
    const ws = new WebSocket(toSignalingWsUrl(this.signalingUrl));
    this.socket = ws;
    await withTimeout(
      new Promise((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', () => reject(new Error('Signaling WebSocket failed')), { once: true });
      }),
      this.connectTimeoutMs,
      'Signaling WebSocket open timed out',
    );
    let joinSettled = false;
    const joined = new Promise((resolve, reject) => {
      ws.addEventListener('close', (event) => {
        if (this.socket === ws) {
          this.socket = null;
          this._stopSignalingKeepalive();
        }
        if (!joinSettled) {
          joinSettled = true;
          reject(new Error(`Signaling closed (${event.code})${event.reason ? `: ${event.reason}` : ''}`));
          return;
        }
        // Keep signaling alive in the background while DataChannel is open so carrier_handoff_requested
        // and fast ICE restarts arrive without delay.
        if (!this.closed && this.ready && event.code !== 1012) {
          this._scheduleSignalingReconnect();
        }
      }, { once: true });
      let signalQueue = Promise.resolve();
      ws.onmessage = (event) => {
        let message;
        try { message = JSON.parse(String(event.data || '')); } catch { return; }
        if (message.type === 'joined') {
          if (!joinSettled) {
            joinSettled = true;
            this.signalingReconnectAttempts = 0;
            this._startSignalingKeepalive();
            resolve(message);
          }
          return;
        }
        if (message.type !== 'signal') return;
        signalQueue = signalQueue.then(async () => {
          if (this.closed || !this.peer) return;
          if (!(await verifyEnvelope(this.secret, message.envelope))) return;
          if (message.envelope.seq <= this.incomingSeq) return;
          this.incomingSeq = message.envelope.seq;
          const payload = message.envelope.payload;
          if (!payload || !this.peer || this.closed) return;
          if (payload.type === 'answer') {
            await this.peer.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
            if (this.awaitingIceRestartAnswer) {
              this.awaitingIceRestartAnswer = false;
              this.iceRestartResolve?.();
              this.iceRestartResolve = null;
              this.iceRestartReject = null;
            }
          } else if (payload.type === 'candidate') {
            await this.peer.addIceCandidate(payload).catch(() => {});
          } else if (payload.type === 'carrier_handoff_requested' && payload.handoffId) {
            try {
              this.onHandoffRequested?.({
                handoffId: String(payload.handoffId),
                timeoutMs: Number(payload.timeoutMs || 15_000),
                version: Number(payload.version || 1),
              });
            } catch {}
          }
        }).catch(() => {});
      };
    });
    joined.catch(() => {});

    // Trusted-device sessions authenticate end-to-end with HMAC-SHA256 room
    // secret + DTLS + P-256 device challenge/verify, matching Android's room role.
    // Only ephemeral browser-grant rooms use `role: 'browser'`.
    const useBrowserGrantJoin = !this.deviceIdentity && Boolean(this.signalJoin?.joinToken);
    const joinFrame = useBrowserGrantJoin
      ? {
          type: 'join',
          roomId: this.roomId,
          role: 'browser',
          joinToken: this.signalJoin.joinToken,
          instanceId: this.signalJoin.instanceId || this.instanceId,
          clientId: this.signalJoin.clientId || '',
          connectionId: this.signalJoin.connectionId || '',
        }
      : { type: 'join', roomId: this.roomId, role: 'mobile' };
    ws.send(JSON.stringify(joinFrame));
    await withTimeout(joined, this.connectTimeoutMs, 'Signaling join timed out');
  }

  async _sendSignal(payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      await this._openSignalingSocket();
    }
    const envelope = { v: 1, roomId: this.roomId, seq: ++this.seq, timestamp: Date.now(), payload };
    envelope.mac = await signEnvelope(this.secret, envelope);
    this.socket.send(JSON.stringify({ type: 'signal', roomId: this.roomId, envelope }));
  }

  _attachDataChannel(label) {
    const channel = this.peer.createDataChannel(label, { ordered: true });
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = BUFFER_LOW_WATER_BYTES;
    this.channels.set(label, channel);
    this.messageQueues.set(label, Promise.resolve());
    channel.onmessage = (event) => {
      this.lastInboundAt = Date.now();
      this.missedHeartbeats = 0;
      this._clearHeartbeatConfirmTimer();
      const next = this.messageQueues.get(label).then(() => this._handleChannelMessage(label, event.data)).catch(() => {});
      this.messageQueues.set(label, next);
    };
    channel.onclose = () => {
      if (label === 'ragent-http' && !this.closed) {
        this._rejectAllPending(new Error('Primary DataChannel closed'));
        this._emitStatus('disconnected', 'Primary DataChannel closed');
      }
    };
    return channel;
  }

  _sendClientReady() {
    const primary = this.channels.get('ragent-http');
    if (primary?.readyState !== 'open') return;
    try {
      primary.send(JSON.stringify({
        type: 'client_ready',
        version: 1,
        features: ['dc_push_invalidation_v1', 'http_response_binary_v2', 'http_request_binary_chunks_v3'],
      }));
    } catch {}
  }

  async _handleChannelMessage(_label, data) {
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      if (bytes.length >= 4 && bytes[0] === AGR2_MAGIC[0] && bytes[1] === AGR2_MAGIC[1] && bytes[2] === AGR2_MAGIC[2] && bytes[3] === AGR2_MAGIC[3]) {
        const parsed = parseAGR2ChunkFrame(bytes);
        if (!parsed) return;
        const pending = this.pending.get(parsed.id);
        if (!pending) { this.agr2.discard(parsed.id); return; }
        try {
          const completed = await this.agr2.addChunk(bytes);
          if (completed) this._resolvePending(completed);
        } catch (error) {
          this._rejectPending(parsed.id, error);
        }
        return;
      }
      data = new TextDecoder().decode(bytes);
    } else if (typeof Blob !== 'undefined' && data instanceof Blob) {
      const ab = await data.arrayBuffer();
      return this._handleChannelMessage(_label, ab);
    }

    let message;
    try { message = JSON.parse(String(data || '')); } catch { return; }
    if (!message || typeof message !== 'object') return;

    if (message.type === 'server_ready') {
      if (Array.isArray(message.features)) {
        for (const f of message.features) this.serverFeatures.add(String(f));
      }
      this._sendClientReady();
      return;
    }
    if (message.type === 'dc_pong') {
      if (this.pendingPing && (!message.id || message.id === this.pendingPing.id)) {
        this.pendingPing.resolve(Date.now() - this.pendingPing.startedAt);
        this.pendingPing = null;
      }
      return;
    }
    if (message.type === 'dc_push_v1' || message.type === 'dc_stream_v1') {
      try { this.onPushEvent?.(message.payload || message); } catch {}
      return;
    }
    if (message.type === 'http_response_binary_v2_head') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      try {
        const immediate = await this.agr2.begin(message);
        if (immediate) this._resolvePending(immediate);
      } catch (error) {
        this._rejectPending(message.id, error);
      }
      return;
    }
    if (message.type === 'http_response_stream_v1') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      try {
        const completed = await this.legacyStreams.add(message);
        if (completed) this._resolvePending(completed);
      } catch (error) {
        this._rejectPending(message.id, error);
      }
      return;
    }
    if (message.type === 'http_response' && message.id) {
      const bodyBytes = base64ToBytes(message.bodyBase64 || '');
      this._resolvePending({ ...message, bodyBytes });
    }
  }

  _resolvePending(response) {
    const pending = this.pending.get(response.id);
    if (!pending) return;
    this.pending.delete(response.id);
    this.agr2.discard(response.id);
    this.legacyStreams.discard(response.id);
    clearTimeout(pending.timer);
    if (response.error) {
      pending.reject(new Error(response.error));
      return;
    }
    pending.resolve({
      status: Number(response.status || 200),
      ok: Number(response.status || 200) < 400,
      headers: response.headers || {},
      bodyBytes: response.bodyBytes || new Uint8Array(0),
      get text() { return new TextDecoder().decode(this.bodyBytes); },
    });
  }

  _rejectPending(id, error) {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    this.agr2.discard(id);
    this.legacyStreams.discard(id);
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  _rejectAllPending(error) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
    this.agr2.clear();
    this.legacyStreams.clear();
  }

  _selectChannel(lane = 'default') {
    const preferred = lane === 'bulk' ? 'ragent-http-bulk' : lane === 'bg' ? 'ragent-http-bg' : 'ragent-http';
    const candidate = this.channels.get(preferred);
    if (candidate?.readyState === 'open') return candidate;
    const primary = this.channels.get('ragent-http');
    if (primary?.readyState === 'open') return primary;
    throw new Error('No open WebRTC DataChannel');
  }

  async ensureDeviceBearer({ force = false } = {}) {
    if (!force && !this._needsBearerRefresh()) return this._getBearer();
    if (!this.deviceIdentity || !this.instanceId) return '';
    return this._withBearerRefreshLock(async () => {
      if (!force && !this._needsBearerRefresh()) return this._getBearer();
      const challengeResp = await this._rawRequest({
        method: 'POST',
        path: '/api/device-auth/challenges',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: this.deviceIdentity.deviceId }),
        lane: 'default',
        skipAuth: true,
      });
      if (!challengeResp.ok) {
        throw Object.assign(new Error(`Device auth challenge failed (${challengeResp.status})`), {
          status: challengeResp.status,
          code: challengeResp.status === 403 || challengeResp.status === 401 ? 'device_revoked' : 'device_auth_failed',
        });
      }
      const parsedChallenge = JSON.parse(challengeResp.text);
      const challenge = parsedChallenge?.challenge || parsedChallenge;
      const message = challenge?.message || buildDeviceAuthMessageV3({
        instanceId: challenge.instanceId || this.instanceId,
        deviceId: this.deviceIdentity.deviceId,
        challengeId: challenge.challengeId,
        nonce: challenge.nonce,
        issuedAt: challenge.issuedAt,
        audience: challenge.audience || 'ragent-device-access',
      });
      const signature = await this.deviceIdentity.signDerBase64(message);
      const verifyResp = await this._rawRequest({
        method: 'POST',
        path: '/api/device-auth/verify',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: this.deviceIdentity.deviceId,
          challengeId: challenge.challengeId,
          nonce: challenge.nonce,
          issuedAt: challenge.issuedAt,
          signature,
        }),
        lane: 'default',
        skipAuth: true,
      });
      if (!verifyResp.ok) {
        throw Object.assign(new Error(`Device auth verify failed (${verifyResp.status})`), {
          status: verifyResp.status,
          code: verifyResp.status === 403 || verifyResp.status === 401 ? 'device_revoked' : 'device_auth_failed',
        });
      }
      const verified = JSON.parse(verifyResp.text);
      const token = verified?.credential?.token || verified?.token || verified?.accessToken || '';
      const expiresAt = verified?.credential?.expiresAt || verified?.expiresAt || '';
      if (!token) throw new Error('Device auth verify returned no token');
      this._setBearer(token, expiresAt);
      return token;
    });
  }

  async request({ method = 'GET', path = '/', headers = {}, body = null, lane = 'default', signal = null, skipAuth = false } = {}) {
    if (!skipAuth && this.deviceIdentity && this.instanceId && this._needsBearerRefresh()) {
      await this.ensureDeviceBearer();
    }
    const response = await this._rawRequest({ method, path, headers, body, lane, signal, skipAuth });
    if (response.status === 401 && !skipAuth && this.deviceIdentity && this.instanceId) {
      this._clearBearer();
      await this.ensureDeviceBearer({ force: true });
      return this._rawRequest({ method, path, headers, body, lane, signal, skipAuth });
    }
    return response;
  }

  async _rawRequest({ method = 'GET', path = '/', headers = {}, body = null, lane = 'default', signal = null, skipAuth = false }) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const channel = this._selectChannel(lane);
    const id = globalThis.crypto.randomUUID();
    const { bytes: bodyBytes, headers: serializedHeaders } = await serializeBodyForP2P(body, headers);

    // Strip any Cookie header defensively; remote control authenticates with Trusted Device Bearer only.
    const requestHeaders = {};
    for (const [k, v] of Object.entries(serializedHeaders)) {
      if (k.toLowerCase() === 'cookie' || k.toLowerCase() === 'authorization') continue;
      requestHeaders[k] = String(v);
    }
    if (!skipAuth) {
      const bearer = this._getBearer();
      if (bearer) requestHeaders.Authorization = `Bearer ${bearer}`;
    }

    // Give these long POSTs their host budget (90s inference or 10min npm)
    // plus time to deliver the final response. Data-channel drain, heartbeat
    // and ordinary API requests keep their original deadlines.
    let responseDeadline = this.requestTimeoutMs;
    if (method === 'POST') {
      if (/^\/api\/responsibilities\/voice\/sessions\/[^/?]+\/turn$/.test(path)) {
        responseDeadline = Math.max(responseDeadline, 120_000);
      } else if (/^\/api\/harnesses\/[^/?]+\/(?:install|upgrade)$/.test(path)) {
        responseDeadline = Math.max(responseDeadline, 630_000);
      }
    }
    const promise = new Promise((resolve, reject) => {
      const onAbort = () => {
        this._rejectPending(id, new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        this._rejectPending(id, new Error(`P2P request timed out: ${method} ${path}`));
      }, responseDeadline);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (value) => { signal?.removeEventListener?.('abort', onAbort); resolve(value); },
        reject: (err) => { signal?.removeEventListener?.('abort', onAbort); reject(err); },
        timer,
      });
    });

    try {
      if (bodyBytes.length > INLINE_BODY_MAX_BYTES) {
        const sha256 = bytesToHex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bodyBytes)));
        await waitForChannelDrain(channel, this.requestTimeoutMs);
        channel.send(JSON.stringify({
          type: 'http_request_stream_v2_init',
          id,
          method: String(method).toUpperCase(),
          path,
          headers: requestHeaders,
          totalBytes: bodyBytes.length,
          sha256,
          acceptResponseStream: true,
        }));
        let chunkCount = 0;
        for (let offset = 0; offset < bodyBytes.length; offset += CHUNK_SIZE) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          const slice = bodyBytes.subarray(offset, Math.min(bodyBytes.length, offset + CHUNK_SIZE));
          await waitForChannelDrain(channel, this.requestTimeoutMs);
          channel.send(buildAGB3ChunkFrame(id, chunkCount, slice));
          chunkCount += 1;
        }
        await waitForChannelDrain(channel, this.requestTimeoutMs);
        channel.send(JSON.stringify({
          type: 'http_request_stream_v2_end',
          id,
          chunkCount,
          totalBytes: bodyBytes.length,
          sha256,
        }));
      } else {
        await waitForChannelDrain(channel, this.requestTimeoutMs);
        channel.send(JSON.stringify({
          id,
          type: 'http_request',
          method: String(method).toUpperCase(),
          path,
          headers: requestHeaders,
          bodyBase64: bodyBytes.length ? bytesToBase64(bodyBytes) : '',
          acceptResponseStream: true,
          acceptBinaryResponse: true,
        }));
      }
    } catch (error) {
      this._rejectPending(id, error);
    }

    return promise;
  }

  async ping(timeoutMs = this.heartbeatTimeoutMs) {
    const primary = this.channels.get('ragent-http');
    if (primary?.readyState !== 'open') throw new Error('Primary DataChannel is not open');
    const id = `ping_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const startedAt = Date.now();
    const wait = new Promise((resolve, reject) => {
      this.pendingPing = { id, startedAt, resolve, reject };
    });
    wait.catch(() => {});
    primary.send(JSON.stringify({ type: 'dc_ping', id }));
    try {
      const rtt = await withTimeout(wait, timeoutMs, 'dc_ping timed out');
      this.missedHeartbeats = 0;
      this._clearHeartbeatConfirmTimer();
      return rtt;
    } finally {
      if (this.pendingPing?.id === id) this.pendingPing = null;
    }
  }

  async iceRestart(timeoutMs = 5_000) {
    if (!this.peer || this.closed || this.peer.connectionState === 'closed') {
      throw new Error('PeerConnection is closed');
    }
    this._emitStatus('reconnecting', 'ice_restart');
    await this._openSignalingSocket();
    const answerReady = new Promise((resolve, reject) => {
      this.awaitingIceRestartAnswer = true;
      this.iceRestartResolve = resolve;
      this.iceRestartReject = reject;
    });
    answerReady.catch(() => {});
    try {
      const offer = await this.peer.createOffer({ iceRestart: true });
      await this.peer.setLocalDescription(offer);
      await this._sendSignal({ type: 'ice_restart_offer', sdp: offer.sdp });
      await withTimeout(answerReady, timeoutMs, 'ICE restart answer timed out');
      await this.ping(3_000);
      this.missedHeartbeats = 0;
      this._clearIceGraceTimer();
      this._emitStatus('ready');
      return true;
    } finally {
      this.awaitingIceRestartAnswer = false;
      this.iceRestartResolve = null;
      this.iceRestartReject = null;
    }
  }

  async getConnectionPathInfo() {
    if (!this.peer) return { mode: 'disconnected' };
    try {
      const stats = await this.peer.getStats();
      for (const report of stats.values()) {
        if (report.type === 'candidate-pair' && report.state === 'succeeded' && (report.nominated || report.selected)) {
          const local = stats.get(report.localCandidateId);
          const remote = stats.get(report.remoteCandidateId);
          return {
            mode: local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'turn' : 'direct',
            localCandidateType: local?.candidateType || '',
            remoteCandidateType: remote?.candidateType || '',
            rttMs: typeof report.currentRoundTripTime === 'number' ? Math.round(report.currentRoundTripTime * 1000) : null,
          };
        }
      }
    } catch {}
    return { mode: 'unknown' };
  }

  _clearHeartbeatConfirmTimer() {
    if (this.heartbeatConfirmTimer) {
      clearTimeout(this.heartbeatConfirmTimer);
      this.heartbeatConfirmTimer = null;
    }
  }

  _clearIceGraceTimer() {
    if (this.iceGraceTimer) {
      clearTimeout(this.iceGraceTimer);
      this.iceGraceTimer = null;
    }
  }

  async _probeHeartbeat({ isConfirm = false } = {}) {
    if (this.closed || !this.ready || this.pendingPing) return;
    if (!isConfirm && Date.now() - this.lastInboundAt < this.heartbeatIntervalMs - 1_500) return;
    const probeStartedAt = Date.now();
    try {
      await this.ping(this.heartbeatTimeoutMs);
      this.missedHeartbeats = 0;
    } catch {
      if (this.closed || !this.ready) return;
      // Any inbound frame received during the ping window proves the channel is still alive.
      if (this.lastInboundAt >= probeStartedAt) {
        this.missedHeartbeats = 0;
        return;
      }
      this.missedHeartbeats += 1;
      if (this.missedHeartbeats < this.heartbeatMaxMissed) {
        this._clearHeartbeatConfirmTimer();
        this.heartbeatConfirmTimer = setTimeout(() => {
          this.heartbeatConfirmTimer = null;
          void this._probeHeartbeat({ isConfirm: true });
        }, this.heartbeatConfirmDelayMs);
      } else {
        this.missedHeartbeats = 0;
        this._clearHeartbeatConfirmTimer();
        this._emitStatus('degraded', 'heartbeat_timeout');
      }
    }
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      void this._probeHeartbeat({ isConfirm: false });
    }, this.heartbeatIntervalMs);
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this._clearHeartbeatConfirmTimer();
  }

  close({ silent = false } = {}) {
    this.closed = true;
    this._stopHeartbeat();
    this._clearIceGraceTimer();
    this._stopSignalingKeepalive();
    this._clearSignalingReconnectTimer();
    if (this.pendingPing) {
      try { this.pendingPing.reject(new Error('P2P client closed')); } catch {}
      this.pendingPing = null;
    }
    if (this.iceRestartReject) {
      try { this.iceRestartReject(new Error('P2P client closed')); } catch {}
      this.awaitingIceRestartAnswer = false;
      this.iceRestartResolve = null;
      this.iceRestartReject = null;
    }
    this._clearBearer();
    this._rejectAllPending(new Error('P2P client closed'));
    for (const ch of this.channels.values()) {
      try { ch.close(); } catch {}
    }
    this.channels.clear();
    try { this.peer?.close?.(); } catch {}
    try { this.socket?.close?.(); } catch {}
    this.peer = null;
    this.socket = null;
    if (!silent) this._emitStatus('closed');
  }
}
