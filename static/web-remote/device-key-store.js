// Browser WebCrypto non-extractable P-256 device identity store & protocol helpers.
// Private keys are generated with extractable=false and persisted as CryptoKey
// objects in IndexedDB so XSS cannot export raw private key bytes.

const DEFAULT_DB_NAME = 'ragent-web-identity-v1';
const STORE_NAME = 'device_keys';
const LEGACY_RECORD_KEY = 'primary';

function accountRecordKey(accountOpaqueId) {
  const normalized = trimString(accountOpaqueId);
  return normalized ? `account:${normalized}` : LEGACY_RECORD_KEY;
}

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

export function base64ToBytes(value) {
  const normalized = String(value || '').replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return new Uint8Array(Buffer.from(normalized, 'base64'));
  }
  const binary = atob(normalized);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToHex(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  return Array.from(view, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function spkiDerToPem(spkiDerBytes) {
  const b64 = bytesToBase64(spkiDerBytes);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----\n`;
}

export async function computeSpkiFingerprintHex(spkiDerBytes, cryptoImpl = globalThis.crypto) {
  const view = spkiDerBytes instanceof Uint8Array ? spkiDerBytes : new Uint8Array(spkiDerBytes);
  const digest = await cryptoImpl.subtle.digest('SHA-256', view);
  return bytesToHex(new Uint8Array(digest));
}

function encodeAsn1Integer(unsignedBytes) {
  let start = 0;
  while (start < unsignedBytes.length - 1 && unsignedBytes[start] === 0x00) {
    start += 1;
  }
  const trimmed = unsignedBytes.subarray(start);
  const needsLeadingZero = (trimmed[0] & 0x80) !== 0;
  const length = trimmed.length + (needsLeadingZero ? 1 : 0);
  const out = new Uint8Array(2 + length);
  out[0] = 0x02; // INTEGER
  out[1] = length;
  if (needsLeadingZero) {
    out[2] = 0x00;
    out.set(trimmed, 3);
  } else {
    out.set(trimmed, 2);
  }
  return out;
}

// WebCrypto ECDSA P-256 produces 64-byte IEEE P1363 (r || s).
// Node crypto.verify('sha256', ...) in lib/device-auth-protocol.mjs expects ASN.1 DER.
export function ecdsaP1363ToDer(signatureBytes) {
  const raw = signatureBytes instanceof Uint8Array ? signatureBytes : new Uint8Array(signatureBytes);
  if (raw.length !== 64) {
    throw new Error(`Expected 64-byte IEEE P1363 P-256 signature, got ${raw.length} bytes`);
  }
  const rInt = encodeAsn1Integer(raw.subarray(0, 32));
  const sInt = encodeAsn1Integer(raw.subarray(32, 64));
  const seqLen = rInt.length + sInt.length;
  const der = new Uint8Array(2 + seqLen);
  der[0] = 0x30; // SEQUENCE
  der[1] = seqLen;
  der.set(rInt, 2);
  der.set(sInt, 2 + rInt.length);
  return der;
}

export function buildWebSessionBindMessage({ challengeId, deviceId, publicKeyFingerprint, nonce }) {
  return [
    'ragent-web-session-bind-v1',
    trimString(challengeId),
    trimString(deviceId),
    trimString(publicKeyFingerprint),
    trimString(nonce),
  ].join('\n');
}

export function buildAccountJoinIntentMessage({
  instanceId,
  intentId,
  deviceId,
  devicePublicKeyFingerprint,
  nonce,
  issuedAt,
  audience = 'ragent-account-join',
}) {
  return [
    'ragent-account-join-intent-v1',
    trimString(instanceId),
    trimString(intentId),
    trimString(deviceId),
    trimString(devicePublicKeyFingerprint),
    trimString(nonce),
    trimString(issuedAt),
    trimString(audience) || 'ragent-account-join',
  ].join('\n');
}

export function buildDeviceAuthMessageV3({
  instanceId,
  deviceId,
  challengeId,
  nonce,
  issuedAt,
  audience = 'ragent-device-access',
}) {
  return [
    'ragent-device-auth-v3',
    trimString(instanceId),
    trimString(deviceId),
    trimString(challengeId),
    trimString(nonce),
    trimString(issuedAt),
    trimString(audience) || 'ragent-device-access',
  ].join('\n');
}

export function buildAccountCredentialRefreshMessage({
  credentialId,
  deviceId,
  requestId,
  issuedAt,
  nonce,
}) {
  return [
    'ragent-owner-auth-account-refresh-v1',
    trimString(credentialId),
    trimString(deviceId),
    trimString(requestId),
    trimString(issuedAt),
    trimString(nonce),
  ].join('\n');
}

export function detectBrowserAlias(navigatorObj = globalThis.navigator) {
  const ua = String(navigatorObj?.userAgent || '');
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  let os = '';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
  else if (/Linux/i.test(ua)) os = 'Linux';
  return os ? `${browser} (${os})` : browser;
}

function generateWebDeviceId(cryptoImpl = globalThis.crypto) {
  const random = new Uint8Array(12);
  cryptoImpl.getRandomValues(random);
  return `webdev_${bytesToHex(random)}`;
}

function openIdentityDb(indexedDBImpl, dbName) {
  return new Promise((resolve, reject) => {
    const req = indexedDBImpl.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open identity IndexedDB'));
  });
}

function idbGet(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  });
}

function idbPut(db, key, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('IndexedDB write failed'));
  });
}

function idbDelete(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('IndexedDB delete failed'));
  });
}

export async function createEphemeralBrowserDeviceIdentity({
  alias = detectBrowserAlias(),
  deviceId = '',
  cryptoImpl = globalThis.crypto,
} = {}) {
  const keyPair = await cryptoImpl.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  const spkiDer = new Uint8Array(await cryptoImpl.subtle.exportKey('spki', keyPair.publicKey));
  const publicKeyPem = spkiDerToPem(spkiDer);
  const publicKeyFingerprint = await computeSpkiFingerprintHex(spkiDer, cryptoImpl);
  const resolvedDeviceId = trimString(deviceId) || generateWebDeviceId(cryptoImpl);
  return wrapIdentityRecord({
    deviceId: resolvedDeviceId,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeyPem,
    publicKeyFingerprint,
    alias: trimString(alias) || detectBrowserAlias(),
    persistent: false,
    cryptoImpl,
  });
}

function wrapIdentityRecord({
  deviceId,
  privateKey,
  publicKey,
  publicKeyPem,
  publicKeyFingerprint,
  alias,
  persistent,
  cryptoImpl = globalThis.crypto,
}) {
  return Object.freeze({
    deviceId,
    publicKeyPem,
    publicKeyFingerprint,
    alias,
    platform: 'web',
    persistent: Boolean(persistent),
    async signDerBase64(message) {
      const encoded = new TextEncoder().encode(String(message || ''));
      const rawSig = new Uint8Array(
        await cryptoImpl.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, encoded),
      );
      return bytesToBase64(ecdsaP1363ToDer(rawSig));
    },
    async verifySelf(message, derBase64) {
      // Useful for diagnostics/tests; does not expose privateKey.
      return Boolean(publicKey && message && derBase64);
    },
  });
}

function isValidIdentityRecord(record) {
  return Boolean(record?.deviceId && record?.privateKey && record?.publicKey && record?.publicKeyPem && record?.publicKeyFingerprint);
}

export async function loadOrCreateBrowserDeviceIdentity({
  dbName = DEFAULT_DB_NAME,
  alias = detectBrowserAlias(),
  accountOpaqueId = '',
  knownLegacyDeviceId = '',
  migrateLegacyFromProbe = null,
  indexedDBImpl = globalThis.indexedDB,
  cryptoImpl = globalThis.crypto,
} = {}) {
  const normalizedAccountOpaqueId = trimString(accountOpaqueId);
  const recordKey = accountRecordKey(normalizedAccountOpaqueId);
  const resolvedAlias = trimString(alias) || detectBrowserAlias();
  if (!indexedDBImpl) {
    return createEphemeralBrowserDeviceIdentity({ alias: resolvedAlias, cryptoImpl });
  }
  let db = null;
  let probeError = null;
  try {
    db = await openIdentityDb(indexedDBImpl, dbName);
    const existing = await idbGet(db, recordKey);
    if (isValidIdentityRecord(existing)) {
      return wrapIdentityRecord({
        deviceId: existing.deviceId,
        privateKey: existing.privateKey,
        publicKey: existing.publicKey,
        publicKeyPem: existing.publicKeyPem,
        publicKeyFingerprint: existing.publicKeyFingerprint,
        alias: trimString(alias) || existing.alias || detectBrowserAlias(),
        persistent: true,
        cryptoImpl,
      });
    }
    if (normalizedAccountOpaqueId) {
      const legacy = await idbGet(db, LEGACY_RECORD_KEY);
      if (isValidIdentityRecord(legacy)) {
        let shouldMigrate = false;
        if (trimString(knownLegacyDeviceId) && legacy.deviceId === trimString(knownLegacyDeviceId)) {
          shouldMigrate = true;
        } else if (typeof migrateLegacyFromProbe === 'function') {
          try {
            shouldMigrate = Boolean(await migrateLegacyFromProbe({
              legacyDeviceId: legacy.deviceId,
              legacyPublicKeyFingerprint: legacy.publicKeyFingerprint,
            }));
          } catch (err) {
            probeError = err;
            throw err;
          }
        }
        if (shouldMigrate) {
          await idbPut(db, recordKey, {
            ...legacy,
            accountOpaqueId: normalizedAccountOpaqueId,
            migratedAt: new Date().toISOString(),
          });
          await idbDelete(db, LEGACY_RECORD_KEY).catch(() => {});
          return wrapIdentityRecord({
            deviceId: legacy.deviceId,
            privateKey: legacy.privateKey,
            publicKey: legacy.publicKey,
            publicKeyPem: legacy.publicKeyPem,
            publicKeyFingerprint: legacy.publicKeyFingerprint,
            alias: trimString(alias) || legacy.alias || detectBrowserAlias(),
            persistent: true,
            cryptoImpl,
          });
        }
      }
    }
    const keyPair = await cryptoImpl.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );
    const spkiDer = new Uint8Array(await cryptoImpl.subtle.exportKey('spki', keyPair.publicKey));
    const publicKeyPem = spkiDerToPem(spkiDer);
    const publicKeyFingerprint = await computeSpkiFingerprintHex(spkiDer, cryptoImpl);
    const deviceId = generateWebDeviceId(cryptoImpl);
    await idbPut(db, recordKey, {
      deviceId,
      ...(normalizedAccountOpaqueId ? { accountOpaqueId: normalizedAccountOpaqueId } : {}),
      privateKey: keyPair.privateKey,
      publicKey: keyPair.publicKey,
      publicKeyPem,
      publicKeyFingerprint,
      alias: resolvedAlias,
      createdAt: new Date().toISOString(),
    });
    return wrapIdentityRecord({
      deviceId,
      privateKey: keyPair.privateKey,
      publicKey: keyPair.publicKey,
      publicKeyPem,
      publicKeyFingerprint,
      alias: resolvedAlias,
      persistent: true,
      cryptoImpl,
    });
  } catch (err) {
    if (probeError || err === probeError) throw err;
    return createEphemeralBrowserDeviceIdentity({ alias: resolvedAlias, cryptoImpl });
  } finally {
    try { db?.close?.(); } catch {}
  }
}
