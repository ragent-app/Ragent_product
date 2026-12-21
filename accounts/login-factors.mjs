import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { Secret, TOTP } from 'otpauth';
import QRCode from 'qrcode';
import { generateEmailVerificationCode } from './ragent-password-store.mjs';

const methods = ['passkey', 'email', 'totp'];
const lifetime = 5 * 60_000;
const challengeLimit = 4096;
const token = () => randomBytes(32).toString('base64url');
const digest = input => createHash('sha256').update(input).digest();
const enabled = state => methods.filter(method => !!state[method]);
const failure = (name, statusCode = 400, extra = {}) => Object.assign(new Error('Account verification could not be completed.'), {
  code: 'ragent_mfa_' + name, statusCode, ...extra,
});
const invalid = (recoveryAction = 'retry_factor') => failure('invalid', 400, { recoveryAction });
const expired = () => failure('expired', 410, { recoveryAction: 'sign_in' });
const limited = (retryAfterSeconds) => failure('rate_limited', 429, {
  recoveryAction: 'wait',
  ...(Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? { retryAfterSeconds } : {}),
});
const unavailable = () => failure('unavailable', 503, { recoveryAction: 'choose_other_method' });

// Only the Play App Signing and GitHub APK certificates in the production DAL.
const androidOrigins = [
  '7ad40eeaf8d203c3eb4668d5320536a953b00a2ba813969cc65e7a837da5f0aa',
  'c69db3e97cf57b93e3148f21d5784b07284e52e04edb34c3190e25a4613143ef',
].map(hex => 'android:apk-key-hash:' + Buffer.from(hex, 'hex').toString('base64url'));

function relyingParty(issuer, allowedOrigins) {
  const origin = new URL(issuer);
  const production = ['ragent.agentoncloud.com', 'app.agentoncloud.com'].includes(origin.hostname);
  const rpID = production ? 'app.agentoncloud.com' : origin.hostname;
  const origins = new Set(production ? ['https://app.agentoncloud.com', 'https://ragent.agentoncloud.com'] : [origin.origin]);
  if (!production) for (const item of allowedOrigins) {
    const extra = new URL(item);
    if (extra.hostname === rpID && extra.protocol === 'https:') origins.add(extra.origin);
  }
  return { rpID, origins: [...origins], android: production ? androidOrigins : [] };
}

// A separate, stable key: rotating the assertion signing key must not invalidate OTPs.
export function factorKeyProvider(path, configured = process.env.RAGENT_ACCOUNTS_MFA_ENCRYPTION_KEY) {
  let cached;
  return async function getKey(create = false) {
    if (cached) return cached;
    let bytes;
    if (configured) bytes = Buffer.from(configured, 'base64');
    else {
      try {
        bytes = await readFile(path);
      } catch (err) {
        if (!create || err.code !== 'ENOENT') throw unavailable();
        try { await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 }); }
        catch (error) { if (error.code !== 'EEXIST') throw unavailable(); }
        bytes = await readFile(path);
      }
    }
    if (bytes.length !== 32) throw unavailable();
    cached = bytes;
    return bytes;
  };
}

function seal(secret, key, accountId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('ragent-totp-v1/' + accountId));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

function open(sealed, key, accountId) {
  const bytes = Buffer.from(sealed, 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from('ragent-totp-v1/' + accountId));
  cipher.setAuthTag(bytes.subarray(12, 28));
  try { return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8'); }
  catch { throw unavailable(); }
}

function authenticator(secret, email) {
  return new TOTP({ issuer: 'Ragent', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret });
}

export function createLoginFactors({ passwordStore, emailSender, issuer, allowedOrigins = [], getKey, clock = Date.now, audit = () => {} }) {
  const rp = relyingParty(issuer, allowedOrigins);
  // Like the existing browser challenge, these short-lived continuations never
  // contain a password or session token. Restarting the service invalidates them.
  const pending = new Map();
  function start(kind, binding, details = {}) {
    const now = clock();
    for (const [id, entry] of pending) if (entry.until <= now) pending.delete(id);
    if (pending.size >= challengeLimit) throw limited();
    const challenge = { ...details, id: token(), kind, binding, until: now + lifetime, attempts: 0 };
    pending.set(challenge.id, challenge);
    return challenge;
  }
  function lookup(id) {
    const entry = pending.get(id);
    if (!entry || entry.until <= clock()) {
      pending.delete(id);
      throw expired();
    }
    return entry;
  }
  function present(entry) {
    return { id: entry.id, expiresAt: new Date(entry.until).toISOString() };
  }
  function current(entry, state, updated) {
    if (entry.updated !== updated || entry.version !== (state.version || 0)) throw expired();
  }
  function supported() {
    return methods.filter(method => method === 'passkey' || (method === 'email' ? emailSender?.configured : getKey));
  }
  function status(state) {
    return { available: true, methods: enabled(state), supported: supported() };
  }
  async function withAccount(selector, fn) {
    const value = await passwordStore.withLoginFactors(selector, fn);
    if (value === null) throw invalid();
    if (value?.error) throw value.error;
    return value;
  }
  function origins(channel) {
    return channel === 'native' ? rp.android : rp.origins;
  }
  async function requestOptions(passkey) {
    return generateAuthenticationOptions({
      rpID: rp.rpID, userVerification: 'required', timeout: 120000,
      ...(passkey ? { allowCredentials: [{ id: passkey.id }] } : {}),
    });
  }
  async function directOptions({ channel, transactionId }) {
    if (!['native','web','phone'].includes(channel) || typeof transactionId !== 'string'
      || transactionId.length < 16 || transactionId.length > 160 || !origins(channel).length) throw invalid();
    const publicKey = await requestOptions();
    const entry = start('direct', JSON.stringify([channel,transactionId]), { challenge: publicKey.challenge, channel });
    return { ...present(entry), publicKey };
  }
  async function challenge(accountId, binding, channel) {
    const data = await withAccount({ accountId }, (_identity, state, updated) => ({
      methods: enabled(state), passkey: state.passkey, version: state.version || 0, updated,
    }));
    if (!data.methods.length) return null;
    const publicKey = data.passkey ? await requestOptions(data.passkey) : undefined;
    const entry = start('verify', binding, { accountId, ...data, challenge: publicKey?.challenge, channel });
    return { status: 'verification_required', verification: { ...present(entry), methods: data.methods, publicKey } };
  }
  async function sendEmail({ id, locale }) {
    const entry = lookup(id);
    if (!emailSender?.configured || !(entry.kind === 'verify' ? entry.methods.includes('email')
      : entry.kind === 'setup' && entry.method === 'email')) throw invalid();
    if (entry.busy) throw limited();
    entry.busy = true;
    try {
      const now = clock();
      const email = await withAccount({ accountId: entry.accountId }, (identity, state, updated) => {
        current(entry, state, updated);
        const sent = (state.mailTimes || []).filter(at => at > now - 3600000).sort((a, b) => a - b);
        const next = Math.max((sent.at(-1) || 0) + 60000, sent.length >= 8 ? sent.at(-8) + 3600000 : 0);
        if (sent.length && next > now) {
          throw Object.assign(limited(), { retryAfterSeconds: Math.ceil((next - now) / 1000) });
        }
        state.mailTimes = [...sent, now];
        return identity.email;
      });
      const code = generateEmailVerificationCode();
      const remaining = Math.ceil((entry.until - clock()) / 60000);
      if (remaining <= 0) throw expired();
      await emailSender.sendVerificationCode({ to: email, code, locale, expiresMinutes: remaining,
        purpose: entry.kind === 'setup' ? 'enroll_factor' : 'login_factor' });
      entry.emailHash = digest(entry.id + '/' + code);
      return { sent: true, cooldownSeconds: 60, expiresAt: present(entry).expiresAt };
    } finally { entry.busy = false; }
  }
  async function verifyPasskey(entry, credential, state) {
    const record = state.passkey;
    if (!credential?.id || credential.id !== record?.id) return false;
    const handle = credential.response?.userHandle;
    if ((entry.kind === 'direct' || handle) && handle !== record.userHandle) return false;
    const result = await verifyAuthenticationResponse({
      response: credential, expectedChallenge: entry.challenge, expectedOrigin: origins(entry.channel),
      expectedRPID: rp.rpID, requireUserVerification: true,
      credential: { id: record.id, publicKey: Buffer.from(record.publicKey,'base64url'), counter: record.counter },
    });
    if (!result.verified) return false;
    record.counter = result.authenticationInfo.newCounter;
    return true;
  }
  async function check(entry, answer, state, identity) {
    if (answer.method === 'passkey') {
      try {
        if (entry.kind !== 'setup') return await verifyPasskey(entry, answer.credential, state);
        const result = await verifyRegistrationResponse({
          response: answer.credential, expectedChallenge: entry.challenge, expectedOrigin: origins(entry.channel),
          expectedRPID: rp.rpID, requireUserVerification: true, requireUserPresence: true,
        });
        if (!result.verified) return false;
        const { id, publicKey, counter } = result.registrationInfo.credential;
        state.passkey = { id, publicKey: Buffer.from(publicKey).toString('base64url'), counter, userHandle: entry.userHandle };
        return true;
      } catch { return false; }
    }
    if (typeof answer.code !== 'string' || !/^\d{6}$/.test(answer.code)) return false;
    if (answer.method === 'email') {
      if (!entry.emailHash || !timingSafeEqual(entry.emailHash, digest(entry.id + '/' + answer.code))) return false;
      if (entry.kind === 'setup') state.email = true;
      return true;
    }
    if (answer.method !== 'totp') return false;
    const totp = entry.kind === 'setup' ? entry.totp : state.totp;
    const secret = open(totp.sealed, await getKey(), identity.accountId);
    const timestamp = clock();
    const delta = authenticator(secret, identity.email).validate({ token: answer.code, timestamp, window: 1 });
    if (delta === null) return false;
    const step = Math.floor(timestamp / 30000) + delta;
    if (step <= (totp.lastStep ?? -1)) return false;
    state.totp = { sealed: totp.sealed, lastStep: step };
    return true;
  }
  async function consume(kind, binding, answer) {
    const entry = lookup(answer?.id);
    if (entry.busy || entry.kind !== kind || entry.binding !== binding) throw expired();
    if (kind === 'direct') {
      if (!answer.credential?.id || typeof answer.credential.id !== 'string' || answer.credential.id.length > 1400) throw invalid();
    } else if (kind === 'setup' ? entry.method !== answer.method : !entry.methods.includes(answer.method)) throw invalid();
    entry.busy = true;
    // Direct, usernameless assertions get one attempt. A bad public credential
    // ID must not count against another user's MFA attempt budget.
    if (kind === 'direct') pending.delete(entry.id);
    try {
      const selector = kind === 'direct' ? { passkeyId: answer.credential.id } : { accountId: entry.accountId };
      const result = await withAccount(selector, async (identity, state, updated) => {
        if (kind !== 'direct') {
          current(entry, state, updated);
          if (state.blockedUntil > clock()) throw limited(Math.max(1, Math.ceil((state.blockedUntil - clock()) / 1000)));
        }
        if (entry.until <= clock()) throw expired();
        if (!await check(entry, answer, state, identity)) {
          if (kind !== 'direct') {
            state.failures = (state.failures || []).filter(at => at > clock() - lifetime);
            state.failures.push(clock());
            if (state.failures.length >= 10) state.blockedUntil = clock() + lifetime;
            if (++entry.attempts >= 5 || state.blockedUntil > clock()) {
              pending.delete(entry.id);
              const retrySec = state.blockedUntil > clock() ? Math.max(1, Math.ceil((state.blockedUntil - clock()) / 1000)) : undefined;
              return { error: limited(retrySec) };
            }
          }
          return { error: invalid(kind === 'direct' ? 'use_password' : 'retry_factor') };
        }
        if (kind === 'setup') state.version = (state.version || 0) + 1;
        delete state.failures;
        delete state.blockedUntil;
        return { identity, status: status(state), version: state.version || 0, updated };
      });
      pending.delete(entry.id);
      return result;
    } finally { entry.busy = false; }
  }
  async function login({ channel, transactionId, proof, email, password, secondFactor, passkey }) {
    if (passkey) {
      if (secondFactor || password) throw invalid('use_password');
      const result = await consume('direct', JSON.stringify([channel,transactionId]), { ...passkey, method: 'passkey' });
      return result.identity;
    }
    const binding = JSON.stringify(['login', channel, transactionId, proof]);
    if (secondFactor) return (await consume('verify', binding, secondFactor)).identity;
    const identity = await passwordStore.verifyPasswordLogin({ email, password });
    return await challenge(identity.accountId, binding, channel) || identity;
  }
  async function manage({ accountId, credentialId, channel }, input) {
    const info = await passwordStore.withLoginFactors({ accountId }, (identity, state, updated) => ({
      email: identity.email, status: status(state), version: state.version || 0, updated,
    }));
    if (!input) return info?.status || { available: false, methods: [], supported: [] };
    if (!info) throw unavailable();
    const { action, method, secondFactor } = input;
    if (!['enable','disable','confirm'].includes(action) || !methods.includes(method)) throw invalid();
    const binding = JSON.stringify(['settings', accountId, credentialId, channel, action === 'confirm' ? 'enable' : action, method]);
    if (action === 'confirm') {
      const result = await consume('setup', binding, input);
      audit({ event: 'ragent_account.factor_enabled', accountId, method });
      return result.status;
    }
    if (info.status.methods.includes(method) !== (action === 'disable')) throw invalid();
    if (action === 'enable' && !info.status.supported.includes(method)) throw unavailable();
    if (secondFactor) {
      const authorized = await consume('verify', binding, secondFactor);
      if (authorized.updated !== info.updated || authorized.version !== info.version) throw expired();
    } else {
      const identity = await passwordStore.verifyAccountPassword({
        expectedAccountId: accountId, email: info.email, password: input.password,
      });
      if (identity.accountId !== accountId) throw invalid();
      const verification = await challenge(accountId, binding, channel);
      if (verification) return verification;
    }
    if (action === 'disable') {
      const changed = await withAccount({ accountId }, (_identity, state, updated) => {
        current(info, state, updated);
        delete state[method];
        state.version = info.version + 1;
        return status(state);
      });
      audit({ event: 'ragent_account.factor_disabled', accountId, method });
      return changed;
    }
    const entry = start('setup', binding, { accountId, method, version: info.version, updated: info.updated, channel });
    const setup = { ...present(entry), method };
    try {
      if (method === 'passkey') {
        entry.userHandle = token();
        setup.publicKey = await generateRegistrationOptions({
          rpID: rp.rpID, rpName: 'Ragent', userName: info.email, userDisplayName: info.email,
          userID: Buffer.from(entry.userHandle,'base64url'), timeout: 120000, attestationType: 'none',
          authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        });
        entry.challenge = setup.publicKey.challenge;
      } else if (method === 'totp') {
        const secret = new Secret({ size: 20 }).base32;
        entry.totp = { sealed: seal(secret, await getKey(true), accountId) };
        setup.secret = secret;
        setup.uri = authenticator(secret, info.email).toString();
        setup.qrDataUrl = await QRCode.toDataURL(setup.uri, { margin: 4, width: 384 });
      } else await sendEmail({ id: entry.id, locale: input.locale });
      return { status: 'setup_required', setup };
    } catch (err) {
      pending.delete(entry.id);
      throw err;
    }
  }
  return { login, directOptions, manage, sendEmail };
}
