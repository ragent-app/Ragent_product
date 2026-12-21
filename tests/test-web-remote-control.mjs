#!/usr/bin/env node
// End-to-end unit & integration test suite for Ragent Web Remote Control:
// 1. WebCrypto P-256 P1363->DER <-> Node device-auth-protocol cross-verification
// 2. WebCrypto AES-256-GCM relay-crypto <-> Node file-asset-relay-crypto cross-verification
// 3. AGR2 binary gzip response assembler + AGB3 binary chunk framing
// 4. Accounts Web Session (HttpOnly cookie, CSRF/Origin enforcement, presence, rendezvous + signalJoinToken, logout)
// 5. Static web-remote bundle build integrity

import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';

import {
  buildAccountJoinIntentMessage,
  buildDeviceAuthMessageV3,
  buildWebSessionBindMessage,
  createDevicePublicKeyFingerprint,
  normalizeDevicePublicKey,
  verifyDeviceAuthSignature,
} from '../lib/device-auth-protocol.mjs';
import {
  buildAccountRendezvousPollMessage,
  createInstancePublicKeyFingerprint,
} from '../lib/instance-proof-protocol.mjs';
import { createReplayStore, verifySignalJoinToken } from '../lib/browser-connection-grant.mjs';
import { decryptRelayStream, encryptRelayRecord } from '../chat/file-asset-relay-crypto.mjs';
import { createAccountsServer } from '../accounts/server.mjs';
import { buildWebRemoteBundle } from '../scripts/build-web-remote.mjs';
import {
  createEphemeralBrowserDeviceIdentity,
  loadOrCreateBrowserDeviceIdentity,
} from '../static/web-remote/device-key-store.js';
import { RagentCloudAuthClient } from '../static/web-remote/cloud-auth.js';
import {
  decryptBytesFromRelay,
  encryptBytesForRelay,
  RELAY_RECORD_BYTES,
} from '../static/web-remote/relay-crypto.js';
import {
  AGR2ResponseAssembler,
  RagentWebRemoteClient,
  buildAGB3ChunkFrame,
  toSignalingWsUrl,
} from '../static/web-remote/p2p-transport-v2.js';
import { RemoteWebTransportController } from '../static/web-remote/remote-transport.js';

const TEMP_ROOT = resolve('G:/AgentoC/_task-temp', `web-remote-test-${process.pid}-${Date.now()}`);

function createMockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = Object.fromEntries(
        Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
    },
    end(chunk = '') {
      this.body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      this.writableEnded = true;
    },
    once() {},
    off() {},
    json() {
      return JSON.parse(this.body || '{}');
    },
  };
  return res;
}

async function invokeHandler(handler, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  const payload = body === null || body === undefined
    ? Buffer.alloc(0)
    : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  const req = Readable.from(payload.length ? [payload] : []);
  req.method = method;
  req.url = url;
  req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  req.once = () => {};
  req.off = () => {};
  const res = createMockRes();
  const handled = await handler(req, res);
  assert.equal(handled, true, `Expected Accounts handler to handle ${method} ${url}`);
  return res;
}

function mergeCookies(jar, setCookieHeader) {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : (setCookieHeader ? [setCookieHeader] : []);
  for (const raw of list) {
    const first = String(raw).split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const val = first.slice(eq + 1).trim();
    if (/max-age=0/i.test(raw) || val === '') jar.delete(name);
    else jar.set(name, val);
  }
}

function formatCookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function buildAgr2Chunk(id, index, chunk) {
  const idBuf = Buffer.from(id, 'utf8');
  const header = Buffer.alloc(5 + idBuf.length + 4);
  header.write('AGR2', 0, 4, 'ascii');
  header[4] = idBuf.length;
  idBuf.copy(header, 5);
  header.writeUInt32BE(index, 5 + idBuf.length);
  return new Uint8Array(Buffer.concat([header, Buffer.from(chunk)]));
}

// ---- Test 1: WebCrypto P-256 P1363->DER <-> Node device-auth-protocol ----
async function testWebCryptoToNodeSignatureCrossVerification() {
  const identity = await createEphemeralBrowserDeviceIdentity({ alias: 'Chrome (Windows)' });
  const normalized = normalizeDevicePublicKey(identity.publicKeyPem);
  assert.ok(normalized, 'normalizeDevicePublicKey must accept WebCrypto SPKI PEM');
  assert.equal(normalized.algorithm, 'p256');
  assert.equal(createDevicePublicKeyFingerprint(normalized.publicKey), identity.publicKeyFingerprint);

  // Exercise 12 random messages to cover DER high-bit 0x80 padding and leading-zero edge cases.
  for (let i = 0; i < 12; i += 1) {
    const msg = i % 3 === 0
      ? buildWebSessionBindMessage({
          challengeId: `wlc_${i}`,
          deviceId: identity.deviceId,
          publicKeyFingerprint: identity.publicKeyFingerprint,
          nonce: randomBytes(16).toString('hex'),
        })
      : i % 3 === 1
        ? buildAccountJoinIntentMessage({
            instanceId: 'inst_alpha_001',
            intentId: `rji_${i}`,
            deviceId: identity.deviceId,
            devicePublicKeyFingerprint: identity.publicKeyFingerprint,
            nonce: randomBytes(16).toString('hex'),
            issuedAt: new Date().toISOString(),
          })
        : buildDeviceAuthMessageV3({
            instanceId: 'inst_alpha_001',
            deviceId: identity.deviceId,
            challengeId: `chl_${i}`,
            nonce: randomBytes(16).toString('hex'),
            issuedAt: new Date().toISOString(),
          });
    const derSig = await identity.signDerBase64(msg);
    assert.equal(
      verifyDeviceAuthSignature({
        publicKey: normalized.publicKey,
        algorithm: normalized.algorithm,
        message: msg,
        signature: derSig,
      }),
      true,
      `Signature #${i} failed Node DER verification`,
    );
  }
}

// ---- Test 2: Browser WebCrypto AES-256-GCM <-> Node file-asset-relay-crypto ----
async function testRelayCryptoCrossVerification() {
  const key = randomBytes(32);
  const transferId = randomBytes(16).toString('hex');
  // 600 KiB spans 3 x 256 KiB records (2 full + 1 partial).
  const plaintext = randomBytes(600 * 1024 + 137);

  // Browser encrypts -> Node decrypts
  const browserEncrypted = await encryptBytesForRelay({
    plaintext: new Uint8Array(plaintext),
    keyBytes: new Uint8Array(key),
    transferId,
  });
  const chunks = [];
  for await (const chunk of decryptRelayStream(Readable.from([Buffer.from(browserEncrypted)]), {
    key,
    transferId,
    totalBytes: plaintext.length,
  })) {
    chunks.push(chunk);
  }
  const nodeDecrypted = Buffer.concat(chunks);
  assert.equal(Buffer.compare(nodeDecrypted, plaintext), 0, 'Node decrypted payload must match browser plaintext');

  // Node encrypts -> Browser decrypts
  const nodeRecords = [];
  let idx = 0;
  for (let offset = 0; offset < plaintext.length; offset += RELAY_RECORD_BYTES) {
    const slice = plaintext.subarray(offset, Math.min(plaintext.length, offset + RELAY_RECORD_BYTES));
    nodeRecords.push(encryptRelayRecord({
      key,
      transferId,
      totalBytes: plaintext.length,
      index: idx++,
      plaintext: slice,
    }));
  }
  const nodeWire = Buffer.concat(nodeRecords);
  const browserDecrypted = await decryptBytesFromRelay({
    ciphertext: new Uint8Array(nodeWire),
    keyBytes: new Uint8Array(key),
    transferId,
    totalBytes: plaintext.length,
  });
  assert.equal(Buffer.compare(Buffer.from(browserDecrypted), plaintext), 0, 'Browser decrypted payload must match Node plaintext');

  // Tamper check
  const tampered = new Uint8Array(nodeWire);
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(
    decryptBytesFromRelay({
      ciphertext: tampered,
      keyBytes: new Uint8Array(key),
      transferId,
      totalBytes: plaintext.length,
    }),
  );
}

// ---- Test 3: AGR2 binary gzip + AGB3 framing ----
async function testAgr2AndAgb3Frames() {
  const assembler = new AGR2ResponseAssembler();
  const payloadObj = { ok: true, items: Array.from({ length: 200 }, (_, i) => ({ id: i, text: `session-${i}` })) };
  const rawBytes = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const gzBytes = gzipSync(rawBytes);
  const sha256 = createHash('sha256').update(gzBytes).digest('hex');
  const reqId = 'req_agr2_test_01';

  const immediate = await assembler.begin({
    type: 'http_response_binary_v2_head',
    id: reqId,
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    totalBytes: gzBytes.length,
    sha256,
    bodyEncoding: 'gzip',
  });
  assert.equal(immediate, null);

  let completed = null;
  let chunkIdx = 0;
  for (let off = 0; off < gzBytes.length; off += 512) {
    const frame = buildAgr2Chunk(reqId, chunkIdx++, gzBytes.subarray(off, Math.min(gzBytes.length, off + 512)));
    completed = await assembler.addChunk(frame);
  }
  assert.ok(completed, 'AGR2 transfer must complete');
  assert.equal(completed.status, 200);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(completed.bodyBytes)), payloadObj);

  // Verify ensureDeviceBearer unwraps real desktop { challenge } and { credential: { token, expiresAt } } shapes
  const authIdentity = await createEphemeralBrowserDeviceIdentity({ alias: 'Chrome Test' });
  const mockClient = new RagentWebRemoteClient({
    signalingUrl: 'wss://ragent.agentoncloud.com/signal',
    roomId: 'a'.repeat(40),
    secret: 'test-secret',
    instanceId: 'inst_mock_01',
    deviceIdentity: authIdentity,
  });
  let verifySeen = null;
  mockClient._rawRequest = async ({ path, body }) => {
    if (path === '/api/device-auth/challenges') {
      return {
        ok: true,
        status: 201,
        text: JSON.stringify({
          challenge: {
            challengeId: 'chl_nested_1',
            deviceId: authIdentity.deviceId,
            nonce: 'nonce_nested_1',
            issuedAt: '2026-12-02T12:00:00.000Z',
            instanceId: 'inst_mock_01',
            audience: 'ragent-device-access',
          },
        }),
      };
    }
    if (path === '/api/device-auth/verify') {
      verifySeen = JSON.parse(body);
      return {
        ok: true,
        status: 200,
        text: JSON.stringify({
          verified: true,
          deviceId: authIdentity.deviceId,
          credential: {
            type: 'Bearer',
            token: 'rda_nested_token_test_001',
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          },
        }),
      };
    }
    throw new Error(`Unexpected path ${path}`);
  };
  const mintedBearer = await mockClient.ensureDeviceBearer({ force: true });
  assert.equal(mintedBearer, 'rda_nested_token_test_001');
  assert.equal(verifySeen?.challengeId, 'chl_nested_1');
  assert.equal(verifySeen?.nonce, 'nonce_nested_1');
  assert.ok(verifySeen?.signature);

  // Signaling URL normalization must preserve wss:// without downgrading to ws://
  assert.equal(toSignalingWsUrl('wss://ragent.agentoncloud.com/signal'), 'wss://ragent.agentoncloud.com/signal');
  assert.equal(toSignalingWsUrl('https://ragent.agentoncloud.com/signal'), 'wss://ragent.agentoncloud.com/signal');
  assert.equal(toSignalingWsUrl('/signal'), 'wss://app.agentoncloud.com/signal');

  // AGB3 header format check
  const agb3 = buildAGB3ChunkFrame('req_up_1', 7, new Uint8Array([1, 2, 3, 4]));
  assert.equal(Buffer.from(agb3.subarray(0, 4)).toString('ascii'), 'AGB3');
  assert.equal(agb3[4], 'req_up_1'.length);
  assert.equal(Buffer.from(agb3.subarray(5, 5 + agb3[4])).toString('utf8'), 'req_up_1');
  assert.equal(new DataView(agb3.buffer, agb3.byteOffset + 5 + agb3[4], 4).getUint32(0, false), 7);
  assert.deepEqual([...agb3.subarray(5 + agb3[4] + 4)], [1, 2, 3, 4]);
}

// ---- Test 4: Accounts Web Session + CSRF/Origin + Live Presence + Rendezvous + signalJoinToken ----
async function testAccountsWebRemoteFlow() {
  await mkdir(TEMP_ROOT, { recursive: true });
  const publicBaseUrl = 'https://ragent.agentoncloud.com/accounts';
  const origin = 'https://app.agentoncloud.com';
  const app = await createAccountsServer({
    dataFile: join(TEMP_ROOT, 'accounts-state.json'),
    signingKeyFile: join(TEMP_ROOT, 'signing-key.json'),
    turnBrokerSigningKeyFile: join(TEMP_ROOT, 'turn-key.json'),
    publicBaseUrl,
    allowedWebOrigins: [origin],
    googleWebClientId: 'test-google-client.apps.googleusercontent.com',
    verifyGoogleCredential: async ({ idToken, nonce }) => {
      assert.equal(idToken, 'fake-valid-google-id-token');
      assert.ok(nonce);
      return { providerSubject: 'google-sub-web-1', email: 'owner@example.com', name: 'Owner User' };
    },
  });

  // Seed a bound computer in the store for this owner account
  const instKeys = generateKeyPairSync('ed25519');
  const instPublicKey = instKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const instFingerprint = createInstancePublicKeyFingerprint(instPublicKey);
  const instanceId = 'inst_desktop_web_01';

  // 4.1 Cross-origin challenge rejected
  const crossOriginRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/web/session/challenge',
    headers: { origin: 'https://evil.example' },
    body: {},
  });
  assert.equal(crossOriginRes.statusCode, 403);

  // 4.2 Same-origin challenge succeeds
  const jar = new Map();
  const challengeRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/web/session/challenge',
    headers: { origin },
    body: {},
  });
  assert.equal(challengeRes.statusCode, 201);
  mergeCookies(jar, challengeRes.headers['set-cookie']);
  const challenge = challengeRes.json();
  assert.ok(challenge.challengeId && challenge.nonce && challenge.csrfToken);

  // 4.3 Complete Google Web login with browser WebCrypto P-256 identity
  const browserIdentity = await createEphemeralBrowserDeviceIdentity({ alias: 'Chrome (Windows)' });
  const bindSig = await browserIdentity.signDerBase64(buildWebSessionBindMessage({
    challengeId: challenge.challengeId,
    deviceId: browserIdentity.deviceId,
    publicKeyFingerprint: browserIdentity.publicKeyFingerprint,
    nonce: challenge.nonce,
  }));
  const loginRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/web/session/google',
    headers: {
      origin,
      cookie: formatCookieHeader(jar),
      'x-ragent-csrf': challenge.csrfToken,
    },
    body: {
      challengeId: challenge.challengeId,
      idToken: 'fake-valid-google-id-token',
      signature: bindSig,
      device: {
        deviceId: browserIdentity.deviceId,
        publicKey: browserIdentity.publicKeyPem,
        alias: browserIdentity.alias,
        platform: 'web',
      },
    },
  });
  assert.equal(loginRes.statusCode, 200, loginRes.body);
  // Raw rac_ credential must NEVER appear in the JSON body!
  assert.equal(loginRes.body.includes('rac_'), false, 'rac_ token must never be returned in JSON body');
  const setCookies = Array.isArray(loginRes.headers['set-cookie']) ? loginRes.headers['set-cookie'] : [loginRes.headers['set-cookie']];
  assert.ok(setCookies.some((c) => c.startsWith('ragent_web_session=') && /HttpOnly/i.test(c) && /Secure/i.test(c)));
  mergeCookies(jar, setCookies);
  const loginData = loginRes.json();
  assert.equal(loginData.authenticated, true);
  assert.ok(loginData.csrfToken);
  const accountId = loginData.account.accountId;

  // Bind a computer to this account directly in test store
  await app.store.mutate(async (draft) => {
    if (!Array.isArray(draft.instanceBindings)) draft.instanceBindings = [];
    draft.instanceBindings.push({
      instanceId,
      accountId,
      provider: 'google',
      deviceAlias: 'Home Workstation',
      instancePublicKey: instPublicKey,
      instanceKeyFingerprint: instFingerprint,
      boundAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      revokedAt: '',
    });
  });

  // 4.4 GET /me works with HttpOnly cookie
  const meRes = await invokeHandler(app.handler, {
    method: 'GET',
    url: '/accounts/v1/owner-auth/web/session/me',
    headers: { cookie: formatCookieHeader(jar) },
  });
  assert.equal(meRes.statusCode, 200);
  assert.equal(meRes.json().device.deviceId, browserIdentity.deviceId);

  // 4.5 Directory shows computer offline initially, then online after inbox poll
  const dirOfflineRes = await invokeHandler(app.handler, {
    method: 'GET',
    url: '/accounts/v1/owner-auth/account/devices',
    headers: { cookie: formatCookieHeader(jar) },
  });
  assert.equal(dirOfflineRes.statusCode, 200);
  const compOffline = dirOfflineRes.json().devices.find((d) => d.instanceId === instanceId);
  const webDev = dirOfflineRes.json().devices.find((d) => d.deviceId === browserIdentity.deviceId);
  assert.equal(compOffline?.online, false);
  assert.equal(webDev?.clientSurface, 'browser');

  // Computer polls rendezvous inbox (non-blocking waitMs=0) -> marks live presence!
  const pollIssuedAt = new Date().toISOString();
  const pollMsg = buildAccountRendezvousPollMessage({
    instanceId,
    requestId: 'inbox',
    issuedAt: pollIssuedAt,
    audience: 'ragent-account-rendezvous-poll',
  });
  const pollSig = cryptoSign(null, Buffer.from(pollMsg, 'utf8'), instKeys.privateKey).toString('base64');
  const inboxRes1 = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/rendezvous/inbox',
    body: {
      instance: { instanceId, publicKey: instPublicKey, keyFingerprint: instFingerprint },
      requestId: 'inbox',
      issuedAt: pollIssuedAt,
      audience: 'ragent-account-rendezvous-poll',
      signature: pollSig,
      waitMs: 0,
    },
  });
  assert.equal(inboxRes1.statusCode, 200);

  const dirOnlineRes = await invokeHandler(app.handler, {
    method: 'GET',
    url: '/accounts/v1/owner-auth/account/devices',
    headers: { cookie: formatCookieHeader(jar) },
  });
  const compOnline = dirOnlineRes.json().devices.find((d) => d.instanceId === instanceId);
  assert.equal(compOnline?.online, true);
  assert.equal(compOnline?.reachability, 'recently_seen');

  // 4.6 Missing CSRF on cookie-authenticated mutation is rejected with 403
  const missingCsrfRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/rendezvous',
    headers: { origin, cookie: formatCookieHeader(jar) },
    body: { requestId: 'wrdv_missing_csrf_01' },
  });
  assert.equal(missingCsrfRes.statusCode, 403);

  // 4.7 Full Web Rendezvous -> Authorize -> Computer Complete -> Result includes valid browserSignalJoin
  const rdvReqId = `wrdv_${randomBytes(12).toString('hex')}`;
  const rdvRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/rendezvous',
    headers: { origin, cookie: formatCookieHeader(jar), 'x-ragent-csrf': loginData.csrfToken },
    body: {
      requestId: rdvReqId,
      targetInstanceId: instanceId,
      device: {
        deviceId: browserIdentity.deviceId,
        publicKey: browserIdentity.publicKeyPem,
        devicePublicKeyFingerprint: browserIdentity.publicKeyFingerprint,
        alias: browserIdentity.alias,
        platform: 'web',
      },
    },
  });
  assert.equal(rdvRes.statusCode, 201, rdvRes.body);
  const intent = rdvRes.json().intent;
  const joinSig = await browserIdentity.signDerBase64(buildAccountJoinIntentMessage({
    instanceId,
    intentId: intent.intentId,
    deviceId: browserIdentity.deviceId,
    devicePublicKeyFingerprint: browserIdentity.publicKeyFingerprint,
    nonce: intent.nonce,
    issuedAt: intent.issuedAt,
    audience: 'ragent-account-join',
  }));
  const authRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: `/accounts/v1/owner-auth/account-intents/${encodeURIComponent(intent.intentId)}/authorize`,
    headers: { origin, cookie: formatCookieHeader(jar), 'x-ragent-csrf': loginData.csrfToken },
    body: {
      requestId: `waj_${randomBytes(12).toString('hex')}`,
      deviceId: browserIdentity.deviceId,
      devicePublicKeyFingerprint: browserIdentity.publicKeyFingerprint,
      nonce: intent.nonce,
      issuedAt: intent.issuedAt,
      deviceSignature: joinSig,
    },
  });
  assert.equal(authRes.statusCode, 200, authRes.body);

  // Computer completes rendezvous with a roomId
  const roomId = randomBytes(20).toString('hex');
  const completeIssuedAt = new Date().toISOString();
  const completeMsg = buildAccountRendezvousPollMessage({
    instanceId,
    requestId: rdvReqId,
    issuedAt: completeIssuedAt,
    audience: 'ragent-account-rendezvous-poll',
  });
  const completeSig = cryptoSign(null, Buffer.from(completeMsg, 'utf8'), instKeys.privateKey).toString('base64');
  const completeRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: `/accounts/v1/owner-auth/rendezvous/${encodeURIComponent(rdvReqId)}/complete`,
    body: {
      instance: { instanceId, publicKey: instPublicKey, keyFingerprint: instFingerprint },
      issuedAt: completeIssuedAt,
      audience: 'ragent-account-rendezvous-poll',
      signature: completeSig,
      result: {
        p2p: { roomId, secret: 'room-secret-test', signalingUrl: 'https://app.agentoncloud.com/signal' },
        bootstrap: { turn: { connectionId: 'tconn_test_1', iceServers: [] }, allowDirectIce: true },
      },
    },
  });
  assert.equal(completeRes.statusCode, 200, completeRes.body);

  // Browser fetches result with bounded max waitMs=10000 and receives signed browserSignalJoin token
  const resultRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: `/accounts/v1/owner-auth/rendezvous/${encodeURIComponent(rdvReqId)}/result`,
    headers: { origin, cookie: formatCookieHeader(jar), 'x-ragent-csrf': loginData.csrfToken },
    body: { waitMs: 10_000 },
  });
  assert.equal(resultRes.statusCode, 200, resultRes.body);
  const resultData = resultRes.json();
  assert.equal(resultData.result?.p2p?.roomId, roomId);
  assert.ok(resultData.browserSignalJoin?.joinToken, 'Web rendezvous result must include browserSignalJoin.joinToken');

  const activeKey = app.keyRecord.keys[app.keyRecord.primaryKid];
  const pubPem = createPublicKey({ key: activeKey.publicJwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' }).toString();
  const verifiedSignal = verifySignalJoinToken(resultData.browserSignalJoin.joinToken, {
    trustedKeys: { [activeKey.kid]: pubPem },
    replayStore: createReplayStore(),
    expectedIssuer: new URL(publicBaseUrl).origin,
    expectedRoomId: roomId,
    expectedInstanceId: instanceId,
    expectedClientId: browserIdentity.deviceId,
    expectedConnectionId: 'tconn_test_1',
  });
  assert.equal(verifiedSignal.valid, true, `Signal join token verification failed: ${verifiedSignal.reason}`);

  // 4.8 Logout revokes session immediately
  const logoutRes = await invokeHandler(app.handler, {
    method: 'POST',
    url: '/accounts/v1/owner-auth/web/session/logout',
    headers: { origin, cookie: formatCookieHeader(jar), 'x-ragent-csrf': loginData.csrfToken },
    body: {},
  });
  assert.equal(logoutRes.statusCode, 200);
  // Even if someone replays the old HttpOnly cookie value, the revoked rac_ fails with 401!
  const replayMeRes = await invokeHandler(app.handler, {
    method: 'GET',
    url: '/accounts/v1/owner-auth/web/session/me',
    headers: { cookie: formatCookieHeader(jar) },
  });
  assert.equal(replayMeRes.statusCode, 401);
}

// ---- Test 5: Static bundle builder ----
async function testBuildWebRemoteBundle() {
  const outDir = join(TEMP_ROOT, 'web-remote-dist');
  const info = await buildWebRemoteBundle({ outDir });
  assert.ok(info.fileCount > 50, `Expected >50 bundled files, got ${info.fileCount}`);
  const workbenchHtml = await readFile(join(outDir, 'workbench.html'), 'utf8');
  assert.equal(/\{\{[A-Z0-9_]+\}\}/.test(workbenchHtml), false, 'workbench.html must have no unresolved placeholders');
  assert.ok(workbenchHtml.includes('web-remote-workbench-bridge.js'));
  assert.ok(workbenchHtml.includes('android-workbench-parity.css'));
  const indexHtml = await readFile(join(outDir, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('./shell.js'));
  assert.ok(indexHtml.includes('bottomDockNav'));
  assert.ok(indexHtml.includes('desktopRail'));
  assert.ok(indexHtml.includes('nativeChatMount'));
  assert.ok(indexHtml.includes('chatHorizonAura'));
  assert.ok(indexHtml.includes('chatFrostedMenu'));
  assert.equal(indexHtml.includes('workbenchFrame'), false, 'index.html must use native ChatSurface instead of iframe');
  assert.ok(info.files['chat-view.js']?.bytes > 0);
  assert.ok(info.files['horizon-aura.js']?.bytes > 0);
  assert.ok(info.files['i18n.js']?.bytes > 0);
  assert.ok(info.files['marked.min.js']?.bytes > 0);
  assert.ok(info.files['dock.js']?.bytes > 0);
  assert.ok(info.files['usage-view.js']?.bytes > 0);
  assert.ok(info.files['theme.js']?.bytes > 0);
  assert.ok(info.files['icons.js']?.bytes > 0);
  assert.ok(info.files['android-workbench-parity.css']?.bytes > 0);
}

// ---- Test 6: Connection stability, 2-strike heartbeat, carrier handoff, backoff auto-reconnect & GET retry ----
async function testTransportStabilityAndAutoReconnect() {
  // 6.1 2-strike heartbeat tolerance: 1st miss schedules quick confirmation, does not immediately emit 'degraded'
  const statuses = [];
  const hbClient = new RagentWebRemoteClient({
    signalingUrl: 'wss://ragent.agentoncloud.com/signal',
    roomId: 'b'.repeat(40),
    secret: 'hb-secret',
    heartbeatIntervalMs: 50,
    heartbeatTimeoutMs: 20,
    heartbeatConfirmDelayMs: 25,
    heartbeatMaxMissed: 2,
    onStatusChange: (ev) => statuses.push(ev),
  });
  hbClient.channels.set('ragent-http', { readyState: 'open', send() {}, close() {} });
  hbClient.lastInboundAt = Date.now() - 1_000;
  let pingCalls = 0;
  hbClient.ping = async () => {
    pingCalls += 1;
    throw new Error('dc_ping timed out');
  };
  await hbClient._probeHeartbeat({ isConfirm: false });
  assert.equal(pingCalls, 1);
  assert.equal(statuses.some((s) => s.status === 'degraded'), false, 'Single missed heartbeat must not trigger degraded');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(pingCalls, 2);
  assert.equal(statuses.some((s) => s.status === 'degraded' && s.detail === 'heartbeat_timeout'), true, '2nd consecutive missed heartbeat must trigger degraded');
  hbClient.close({ silent: true });
  assert.equal(statuses.some((s) => s.status === 'closed'), false, 'close({ silent: true }) must suppress closed event');

  // 6.2 RemoteWebTransportController: backoff auto-reconnect, transparent GET retry, and make-before-break handoff
  const ctrlEvents = [];
  const createdClients = [];
  let rendezvousCalls = 0;
  let releasedConnections = [];
  const mockCloudAuth = {
    async connectToComputerRendezvous({ targetInstance }) {
      rendezvousCalls += 1;
      if (rendezvousCalls === 2) {
        throw new Error('Transient rendezvous timeout');
      }
      return {
        result: {
          p2p: {
            signalingEndpoint: 'wss://ragent.agentoncloud.com/signal',
            roomId: 'c'.repeat(40),
            secret: `sec_${rendezvousCalls}`,
          },
          bootstrap: {
            allowDirectIce: true,
            expiresAt: new Date(Date.now() + 9 * 60 * 1000).toISOString(),
            turn: {
              connectionId: `tconn_${rendezvousCalls}`,
              iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
            },
          },
        },
        browserSignalJoin: null,
        targetInstance,
      };
    },
    releaseTurnConnectionBeacon(connId) {
      releasedConnections.push(connId);
    },
  };

  function makeFakeClient(opts) {
    const fake = {
      opts,
      ready: false,
      closed: false,
      lastInboundAt: Date.now(),
      peer: { connectionState: 'connected' },
      onPushEvent: null,
      onStatusChange: null,
      onHandoffRequested: null,
      silentClosed: false,
      requests: [],
      async connect() {
        this.ready = true;
        return this;
      },
      async ping() { return 1; },
      async iceRestart() {
        throw new Error('ICE restart failed');
      },
      async getConnectionPathInfo() {
        return { mode: 'direct', rttMs: 2 };
      },
      async request(req) {
        this.requests.push(req);
        if (this.failNextWithDisconnect) {
          this.failNextWithDisconnect = false;
          this.ready = false;
          this.onStatusChange?.({ status: 'disconnected', detail: 'Primary DataChannel closed' });
          throw new Error('Primary DataChannel closed');
        }
        return {
          status: 200,
          ok: true,
          headers: { 'content-type': 'application/json' },
          bodyBytes: new TextEncoder().encode(JSON.stringify({ ok: true, path: req.path, handoffId: opts.handoffId || '' })),
        };
      },
      close({ silent = false } = {}) {
        this.closed = true;
        this.ready = false;
        this.silentClosed = silent;
        if (!silent) this.onStatusChange?.({ status: 'closed' });
      },
    };
    createdClients.push(fake);
    return fake;
  }

  const controller = new RemoteWebTransportController({
    cloudAuth: mockCloudAuth,
    deviceIdentity: { deviceId: 'dev_test_web_01' },
    clientFactory: makeFakeClient,
    reconnectDelaysMs: [20, 40, 80],
    maxReconnectAttempts: 4,
    jitterRatio: 0,
    onConnectionStateChange: (ev) => ctrlEvents.push(ev),
  });

  await controller.connectInstance({ instanceId: 'inst_win_01', alias: 'Windows' });
  assert.equal(createdClients.length, 1);
  assert.equal(controller.isRealtimeConnected(), true);

  // Trigger a mid-request disconnect on GET: rendezvous #2 fails transiently -> backoff retries rendezvous #3 -> GET transparently succeeds!
  const firstClient = createdClients[0];
  firstClient.failNextWithDisconnect = true;
  const retriedRes = await controller.fetch('/api/sessions', { method: 'GET' });
  assert.equal(retriedRes.ok, true);
  const retriedBody = await retriedRes.json();
  assert.equal(retriedBody.path, '/api/sessions');
  assert.equal(rendezvousCalls, 3, 'Expected transient failure on #2 followed by automatic backoff recovery on #3');
  assert.equal(ctrlEvents.some((e) => e.status === 'closed'), false, 'Auto-recovery must never emit closed');
  assert.equal(ctrlEvents.some((e) => e.status === 'ready' && e.recovered === true), true, 'Auto-recovery must emit recovered ready event');
  assert.equal(firstClient.silentClosed, true, 'Replaced client must be closed silently');

  // Verify host-initiated carrier_handoff_requested performs make-before-break swap + /api/auth/me probe
  const secondClient = controller.client;
  const handoffId = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  secondClient.onHandoffRequested({ handoffId, timeoutMs: 12_000, version: 1 });
  await new Promise((r) => setTimeout(r, 30));
  const thirdClient = controller.client;
  assert.notEqual(thirdClient, secondClient, 'Carrier handoff must atomically promote standby client');
  assert.equal(thirdClient.opts.handoffId, handoffId);
  assert.equal(thirdClient.requests.some((r) => r.path === '/api/auth/me'), true, 'Standby handoff client must probe /api/auth/me');
  assert.equal(secondClient.silentClosed, true, 'Previous carrier must close silently after standby promotion');
  assert.equal(ctrlEvents.some((e) => e.status === 'ready' && e.handoff === true), true);

  // Non-idempotent POST without Idempotency-Key must NOT silently retry on disconnect
  thirdClient.failNextWithDisconnect = true;
  await assert.rejects(
    controller.fetch('/api/sessions/s1/messages', { method: 'POST', body: '{}' }),
    /Primary DataChannel closed/,
  );

  controller.destroy();
  assert.ok(releasedConnections.includes('tconn_1'));
}

function createFakeIndexedDb() {
  const stores = new Map();
  return {
    snapshot(storeName = 'device_keys') {
      return stores.get(storeName) || new Map();
    },
    open() {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: (name) => stores.has(name) },
          createObjectStore: (name) => {
            if (!stores.has(name)) stores.set(name, new Map());
          },
          transaction: (name) => {
            if (!stores.has(name)) stores.set(name, new Map());
            const map = stores.get(name);
            return {
              objectStore: () => ({
                get: (key) => {
                  const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => { r.result = map.get(key) || null; r.onsuccess?.(); });
                  return r;
                },
                put: (value, key) => {
                  const r = { result: key, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => { map.set(key, value); r.onsuccess?.(); });
                  return r;
                },
                delete: (key) => {
                  const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => { map.delete(key); r.onsuccess?.(); });
                  return r;
                },
              }),
            };
          },
          close() {},
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

async function testWebDeviceKeyStoreAndCloudAuthTwoPhase() {
  const indexedDBImpl = createFakeIndexedDb();

  // 1. Seed a legacy 'primary' identity, then verify foreign account creates an isolated key without consuming 'primary'
  const legacyIdentity = await loadOrCreateBrowserDeviceIdentity({ indexedDBImpl, alias: 'Legacy Browser' });
  assert.ok(indexedDBImpl.snapshot().has('primary'));

  let foreignProbed = false;
  const foreignIdentity = await loadOrCreateBrowserDeviceIdentity({
    indexedDBImpl,
    accountOpaqueId: 'aopq_foreign_account',
    migrateLegacyFromProbe: async ({ legacyDeviceId, legacyPublicKeyFingerprint }) => {
      foreignProbed = true;
      assert.equal(legacyDeviceId, legacyIdentity.deviceId);
      assert.equal(legacyPublicKeyFingerprint, legacyIdentity.publicKeyFingerprint);
      return false;
    },
  });
  assert.equal(foreignProbed, true);
  assert.notEqual(foreignIdentity.deviceId, legacyIdentity.deviceId);
  assert.ok(indexedDBImpl.snapshot().has('primary'), 'Foreign probe must leave legacy primary intact for true owner');

  // 2. Owner account migrates 'primary' once and retains the exact deviceId
  const ownerIdentity = await loadOrCreateBrowserDeviceIdentity({
    indexedDBImpl,
    accountOpaqueId: 'aopq_owner_account',
    migrateLegacyFromProbe: async ({ legacyDeviceId }) => legacyDeviceId === legacyIdentity.deviceId,
  });
  assert.equal(ownerIdentity.deviceId, legacyIdentity.deviceId);
  assert.equal(ownerIdentity.publicKeyFingerprint, legacyIdentity.publicKeyFingerprint);
  assert.equal(indexedDBImpl.snapshot().has('primary'), false, 'Legacy primary removed once claimed by owner');

  // 3. Re-loading owner returns the exact migrated device without generating a new key
  const ownerReload = await loadOrCreateBrowserDeviceIdentity({
    indexedDBImpl,
    accountOpaqueId: 'aopq_owner_account',
  });
  assert.equal(ownerReload.deviceId, ownerIdentity.deviceId);

  // 4. Revoked probe error propagates (never falls back to silent key regeneration)
  const revokedIdb = createFakeIndexedDb();
  await loadOrCreateBrowserDeviceIdentity({ indexedDBImpl: revokedIdb });
  await assert.rejects(
    loadOrCreateBrowserDeviceIdentity({
      indexedDBImpl: revokedIdb,
      accountOpaqueId: 'aopq_revoked_owner',
      migrateLegacyFromProbe: async () => {
        const err = new Error('Revoked binding');
        err.status = 403;
        err.code = 'owner_auth_binding_revoked';
        err.recoveryAction = 'rebind_new_device';
        throw err;
      },
    }),
    (err) => err?.code === 'owner_auth_binding_revoked' && err?.recoveryAction === 'rebind_new_device',
  );
  assert.equal(revokedIdb.snapshot().has('account:aopq_revoked_owner'), false);

  // 5. RagentCloudAuthClient parses retryAfterSeconds/recoveryAction and completes Phase 1 -> probe -> bind
  const probeCalls = [];
  let boundPayload = null;
  const mockClient = new RagentCloudAuthClient({
    accountsBasePath: '/accounts',
    fetchImpl: async (url, init) => {
      const parsedBody = init?.body ? JSON.parse(init.body) : {};
      if (url.endsWith('/v1/owner-auth/web/session/password') && parsedBody.email === 'cooldown@example.com') {
        return new Response(
          JSON.stringify({ code: 'ragent_auth_code_cooldown', error: 'Slow down', recoveryAction: 'wait', retryAfterSeconds: 42 }),
          { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '30' } },
        );
      }
      if (url.endsWith('/v1/owner-auth/web/session/password')) {
        return new Response(
          JSON.stringify({
            status: 'binding_required',
            accountOpaqueId: 'aopq_cloud_1',
            bindingToken: 'wbind_cloud_1',
            challengeId: 'ch_cloud_1',
            nonce: 'nonce_cloud_1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/owner-auth/web/session/probe-legacy')) {
        probeCalls.push(parsedBody);
        return new Response(
          JSON.stringify({ owned: true, migratable: true, accountOpaqueId: 'aopq_cloud_1' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/owner-auth/web/session/bind')) {
        boundPayload = parsedBody;
        return new Response(
          JSON.stringify({
            authenticated: true,
            csrfToken: 'csrf_bound_1',
            registrationState: 'session_established',
            accountOpaqueId: 'aopq_cloud_1',
            account: { accountId: 'acct_ragent_' + 'e'.repeat(48), provider: 'ragent' },
            device: parsedBody.device,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected mock URL: ${url}`);
    },
  });

  await assert.rejects(
    mockClient.loginWithPassword({ challengeId: 'ch_0', nonce: 'n_0', csrfToken: 'csrf_0', email: 'cooldown@example.com', password: 'Password123!' }),
    (err) => err?.code === 'ragent_auth_code_cooldown' && err?.recoveryAction === 'wait' && err?.retryAfterSeconds === 42,
  );

  const cloudDb = createFakeIndexedDb();
  const cloudLegacy = await loadOrCreateBrowserDeviceIdentity({ indexedDBImpl: cloudDb });
  const loginRes = await mockClient.loginWithPassword({
    challengeId: 'ch_cloud_1',
    nonce: 'nonce_cloud_1',
    csrfToken: 'csrf_cloud_1',
    email: 'owner@example.com',
    password: 'Password123!',
    resolveDeviceIdentity: (opts) => loadOrCreateBrowserDeviceIdentity({ ...opts, indexedDBImpl: cloudDb }),
  });
  assert.equal(loginRes.authenticated, true);
  assert.equal(probeCalls.length, 1);
  assert.equal(probeCalls[0].legacyDeviceId, cloudLegacy.deviceId);
  assert.equal(boundPayload.device.deviceId, cloudLegacy.deviceId);
  assert.equal(mockClient.csrfToken, 'csrf_bound_1');
}

try {
  await testWebCryptoToNodeSignatureCrossVerification();
  console.log('  [pass] WebCrypto P-256 P1363->DER <-> Node device-auth-protocol');
  await testRelayCryptoCrossVerification();
  console.log('  [pass] WebCrypto AES-256-GCM relay-crypto <-> Node file-asset-relay-crypto');
  await testAgr2AndAgb3Frames();
  console.log('  [pass] AGR2 binary gzip response assembler + AGB3 chunk framing');
  await testAccountsWebRemoteFlow();
  console.log('  [pass] Accounts web session, CSRF/Origin, live presence, rendezvous + signalJoinToken, logout');
  await testWebDeviceKeyStoreAndCloudAuthTwoPhase();
  console.log('  [pass] Browser per-account device key isolation, legacy migration, revoked propagation & cloud-auth');
  await testBuildWebRemoteBundle();
  console.log('  [pass] Static web-remote bundle build integrity');
  await testTransportStabilityAndAutoReconnect();
  console.log('  [pass] Transport stability, 2-strike heartbeat, carrier handoff, backoff reconnect & GET retry');
  console.log('test-web-remote-control: ok');
} finally {
  await rm(TEMP_ROOT, { recursive: true, force: true }).catch(() => {});
}
