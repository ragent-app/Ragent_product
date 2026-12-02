// Browser WebCrypto implementation of chat/file-asset-relay-crypto.mjs.
// Wire format per 256 KiB record:
//   [index:4B BE][size:4B BE][nonce:12B][ciphertext:size][gcmTag:16B]
// AAD:
//   "ragent-asset-relay-v1\0" (22B) || transferId (16B) || index (4B BE) || totalBytes (8B BE) || size (4B BE)

export const RELAY_RECORD_BYTES = 256 * 1024;
const TAG_BYTES = 16;
const NONCE_BYTES = 12;
const HEADER_BYTES = 8 + NONCE_BYTES;
const DOMAIN_BYTES = new TextEncoder().encode('ragent-asset-relay-v1\0');

function hexToBytes(hex) {
  if (typeof hex !== 'string' || !/^[a-f0-9]{32}$/.test(hex)) {
    throw new Error('Invalid relay transfer identity');
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function recordParameters(transferId, totalBytes, index) {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) {
    throw new Error('Invalid relay transfer size');
  }
  if (!Number.isSafeInteger(index) || index < 0 || index > 0x7fffffff) {
    throw new Error('Invalid relay record index');
  }
  const offset = index * RELAY_RECORD_BYTES;
  if (offset >= totalBytes) throw new Error('Relay record exceeds transfer size');
  const size = Math.min(RELAY_RECORD_BYTES, totalBytes - offset);
  const transferBytes = hexToBytes(transferId);
  const aad = new Uint8Array(DOMAIN_BYTES.length + 16 + 16);
  aad.set(DOMAIN_BYTES, 0);
  aad.set(transferBytes, DOMAIN_BYTES.length);
  const view = new DataView(aad.buffer, aad.byteOffset + DOMAIN_BYTES.length + 16, 16);
  view.setUint32(0, index, false);
  view.setBigUint64(4, BigInt(totalBytes), false);
  view.setUint32(12, size, false);
  return { size, aad };
}

export function relayWireBytes(totalBytes) {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) {
    throw new Error('Invalid relay transfer size');
  }
  const count = Math.ceil(totalBytes / RELAY_RECORD_BYTES);
  const size = totalBytes + count * (HEADER_BYTES + TAG_BYTES);
  if (!Number.isSafeInteger(size) || count > 0x80000000) {
    throw new Error('Relay transfer is too large');
  }
  return size;
}

async function importAesKey(rawKeyBytes, usages, cryptoImpl = globalThis.crypto) {
  const bytes = rawKeyBytes instanceof Uint8Array ? rawKeyBytes : new Uint8Array(rawKeyBytes);
  if (bytes.length !== 32) throw new Error('Invalid relay key');
  return cryptoImpl.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, usages);
}

export async function encryptRelayRecordBrowser({
  keyBytes,
  cryptoKey = null,
  transferId,
  totalBytes,
  index,
  plaintext,
  nonce = null,
  cryptoImpl = globalThis.crypto,
}) {
  const { size, aad } = recordParameters(transferId, totalBytes, index);
  const plainBytes = plaintext instanceof Uint8Array ? plaintext : new Uint8Array(plaintext);
  if (plainBytes.length !== size) throw new Error('Invalid relay plaintext size');
  const iv = nonce ? (nonce instanceof Uint8Array ? nonce : new Uint8Array(nonce)) : new Uint8Array(NONCE_BYTES);
  if (iv.length !== NONCE_BYTES) throw new Error('Invalid relay nonce');
  if (!nonce) cryptoImpl.getRandomValues(iv);
  const aesKey = cryptoKey || await importAesKey(keyBytes, ['encrypt'], cryptoImpl);
  // WebCrypto AES-GCM output is ciphertext || 16-byte auth tag.
  const encrypted = new Uint8Array(
    await cryptoImpl.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, aesKey, plainBytes),
  );
  const frame = new Uint8Array(HEADER_BYTES + encrypted.length);
  const headerView = new DataView(frame.buffer, frame.byteOffset, HEADER_BYTES);
  headerView.setUint32(0, index, false);
  headerView.setUint32(4, size, false);
  frame.set(iv, 8);
  frame.set(encrypted, HEADER_BYTES);
  return frame;
}

export async function decryptRelayRecordBrowser({
  keyBytes,
  cryptoKey = null,
  transferId,
  totalBytes,
  index,
  frame,
  cryptoImpl = globalThis.crypto,
}) {
  const { size, aad } = recordParameters(transferId, totalBytes, index);
  const frameBytes = frame instanceof Uint8Array ? frame : new Uint8Array(frame);
  if (frameBytes.length !== HEADER_BYTES + size + TAG_BYTES) {
    throw new Error('Invalid relay record size');
  }
  const headerView = new DataView(frameBytes.buffer, frameBytes.byteOffset, HEADER_BYTES);
  if (headerView.getUint32(0, false) !== index || headerView.getUint32(4, false) !== size) {
    throw new Error('Invalid relay record header');
  }
  const iv = frameBytes.subarray(8, HEADER_BYTES);
  const ciphertextAndTag = frameBytes.subarray(HEADER_BYTES);
  const aesKey = cryptoKey || await importAesKey(keyBytes, ['decrypt'], cryptoImpl);
  const plain = await cryptoImpl.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
    aesKey,
    ciphertextAndTag,
  );
  return new Uint8Array(plain);
}

export async function encryptBytesForRelay({
  plaintext,
  keyBytes,
  transferId,
  cryptoImpl = globalThis.crypto,
}) {
  const plainBytes = plaintext instanceof Uint8Array ? plaintext : new Uint8Array(plaintext);
  const totalBytes = plainBytes.length;
  const wireLen = relayWireBytes(totalBytes);
  const aesKey = await importAesKey(keyBytes, ['encrypt'], cryptoImpl);
  const out = new Uint8Array(wireLen);
  let outOffset = 0;
  let index = 0;
  for (let offset = 0; offset < totalBytes; offset += RELAY_RECORD_BYTES) {
    const chunk = plainBytes.subarray(offset, Math.min(totalBytes, offset + RELAY_RECORD_BYTES));
    const frame = await encryptRelayRecordBrowser({
      cryptoKey: aesKey,
      transferId,
      totalBytes,
      index,
      plaintext: chunk,
      cryptoImpl,
    });
    out.set(frame, outOffset);
    outOffset += frame.length;
    index += 1;
  }
  return out;
}

export async function decryptBytesFromRelay({
  ciphertext,
  keyBytes,
  transferId,
  totalBytes,
  cryptoImpl = globalThis.crypto,
}) {
  const wireBytes = ciphertext instanceof Uint8Array ? ciphertext : new Uint8Array(ciphertext);
  const expectedWireLen = relayWireBytes(totalBytes);
  if (wireBytes.length !== expectedWireLen) {
    throw new Error('Relay ciphertext size mismatch');
  }
  const aesKey = await importAesKey(keyBytes, ['decrypt'], cryptoImpl);
  const out = new Uint8Array(totalBytes);
  let inOffset = 0;
  let outOffset = 0;
  let index = 0;
  while (outOffset < totalBytes) {
    const size = Math.min(RELAY_RECORD_BYTES, totalBytes - outOffset);
    const frameLen = HEADER_BYTES + size + TAG_BYTES;
    const frame = wireBytes.subarray(inOffset, inOffset + frameLen);
    const plain = await decryptRelayRecordBrowser({
      cryptoKey: aesKey,
      transferId,
      totalBytes,
      index,
      frame,
      cryptoImpl,
    });
    out.set(plain, outOffset);
    inOffset += frameLen;
    outOffset += plain.length;
    index += 1;
  }
  return out;
}
