// Same-origin Accounts API client for https://app.agentoncloud.com/accounts/*
// Never stores `rac_` in JS memory or Web Storage; relies on HttpOnly cookie + CSRF header.

import {
  buildAccountCredentialRefreshMessage,
  buildAccountJoinIntentMessage,
  buildWebSessionBindMessage,
  loadOrCreateBrowserDeviceIdentity,
} from './device-key-store.js';

function randomId(prefix, bytes = 12) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  const hex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function readCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) return '';
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return ''; }
    }
  }
  return '';
}

export class RagentCloudAuthClient {
  constructor({ accountsBasePath = '/accounts', fetchImpl = globalThis.fetch.bind(globalThis) } = {}) {
    this.accountsBasePath = String(accountsBasePath || '/accounts').replace(/\/+$/, '');
    this.fetch = fetchImpl;
    this.csrfToken = '';
    this.session = null;
  }

  _url(subPath) {
    return `${this.accountsBasePath}${subPath.startsWith('/') ? subPath : `/${subPath}`}`;
  }

  _getCsrf() {
    return this.csrfToken || readCookie('ragent_web_csrf') || '';
  }

  async _json(subPath, { method = 'GET', body = undefined, csrf = '', signal = null } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const isMutation = !['GET', 'HEAD'].includes(method.toUpperCase());
    if (isMutation) {
      const token = csrf || this._getCsrf();
      if (token) headers['X-Ragent-CSRF'] = token;
    }
    const res = await this.fetch(this._url(subPath), {
      method,
      credentials: 'same-origin',
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
    });
    const data = await res.json().catch(() => ({}));
    // Login challenges are scoped to a single proof. A late challenge must
    // never overwrite the signed-in session's token.
    if (res.ok && subPath !== '/v1/owner-auth/web/session/challenge' && typeof data?.csrfToken === 'string' && data.csrfToken) {
      this.csrfToken = data.csrfToken;
    }
    if (!res.ok) {
      const err = new Error(data?.error || `Accounts request failed (${res.status})`);
      err.status = res.status;
      err.code = data?.code || '';
      err.recoveryAction = typeof data?.recoveryAction === 'string' ? data.recoveryAction : '';
      const bodyWait = Number(data?.retryAfterSeconds);
      const headerWait = Number(res.headers?.get?.('Retry-After'));
      const wait = Number.isSafeInteger(bodyWait) && bodyWait > 0 ? bodyWait
        : (Number.isSafeInteger(headerWait) && headerWait > 0 ? headerWait : 0);
      if (wait > 0) err.retryAfterSeconds = wait;
      throw err;
    }
    return data;
  }

  async getSession() {
    try {
      const data = await this._json('/v1/owner-auth/web/session/me');
      this.session = data;
      return data;
    } catch (error) {
      if (error?.status === 401) {
        this.session = null;
        return null;
      }
      throw error;
    }
  }

  async beginLoginChallenge() {
    return this._json('/v1/owner-auth/web/session/challenge', { method: 'POST', body: {} });
  }

  isCurrentLoginChallenge(challenge) {
    // The browser shares this cookie across tabs, but each page holds its own
    // challenge. Never pair a proof with a different tab's CSRF token.
    return Boolean(challenge?.csrfToken && challenge.csrfToken === readCookie('ragent_web_login_csrf')
      && Date.parse(challenge.expiresAt) > Date.now() + 15000);
  }

  async _bindAfterPhase1({ challengeId, nonce, csrfToken, phase1Data, deviceIdentity = null, resolveDeviceIdentity = null, signal = null }) {
    const resolvedChallengeId = phase1Data?.challengeId || challengeId;
    const resolvedNonce = phase1Data?.nonce || nonce;
    const resolveIdentity = typeof resolveDeviceIdentity === 'function'
      ? resolveDeviceIdentity
      : (opts) => loadOrCreateBrowserDeviceIdentity(opts);
    const identity = deviceIdentity || await resolveIdentity({
      accountOpaqueId: phase1Data?.accountOpaqueId || '',
      migrateLegacyFromProbe: async ({ legacyDeviceId, legacyPublicKeyFingerprint }) => {
        const probe = await this._json('/v1/owner-auth/web/session/probe-legacy', {
          method: 'POST',
          csrf: csrfToken,
          signal,
          body: {
            challengeId: resolvedChallengeId,
            bindingToken: phase1Data?.bindingToken,
            legacyDeviceId,
            legacyPublicKeyFingerprint,
          },
        });
        return Boolean(probe?.owned && probe?.migratable);
      },
    });
    const message = buildWebSessionBindMessage({
      challengeId: resolvedChallengeId,
      deviceId: identity.deviceId,
      publicKeyFingerprint: identity.publicKeyFingerprint,
      nonce: resolvedNonce,
    });
    const signature = await identity.signDerBase64(message);
    const bound = await this._json('/v1/owner-auth/web/session/bind', {
      method: 'POST',
      csrf: csrfToken,
      signal,
      body: {
        challengeId: resolvedChallengeId,
        bindingToken: phase1Data?.bindingToken,
        signature,
        device: {
          deviceId: identity.deviceId,
          publicKey: identity.publicKeyPem,
          alias: identity.alias,
          platform: 'web',
        },
      },
    });
    if (!bound.authenticated) throw new Error('Account device binding incomplete');
    this.session = bound;
    return { ...bound, deviceIdentity: identity };
  }

  async loginWithGoogle({ challengeId, nonce, csrfToken, idToken, deviceIdentity = null, resolveDeviceIdentity = null, signal = null }) {
    const data = await this._json('/v1/owner-auth/web/session/google', {
      method: 'POST',
      csrf: csrfToken,
      signal,
      body: {
        challengeId,
        idToken,
      },
    });
    if (data?.status === 'binding_required') {
      return this._bindAfterPhase1({ challengeId, nonce, csrfToken, phase1Data: data, deviceIdentity, resolveDeviceIdentity, signal });
    }
    this.session = data;
    return { ...data, deviceIdentity };
  }

  async loginWithPassword({ challengeId, nonce, csrfToken, expiresAt, username, email, password, passkey, deviceIdentity = null, resolveDeviceIdentity = null, signal }) {
    const binding = {
      challengeId,
      ...(email ? { email } : {}),
      ...(username ? { username } : {}),
    };
    return this._submitWebLogin({ csrfToken, expiresAt, nonce, binding, deviceIdentity, resolveDeviceIdentity }, passkey ? { passkey } : { password }, signal);
  }

  async _submitWebLogin(pending, proof, signal) {
    const data = await this._json('/v1/owner-auth/web/session/password', {
      method: 'POST', csrf: pending.csrfToken, signal, body: { ...pending.binding, ...proof },
    });
    if (data.status === 'verification_required' && !proof.secondFactor) return { ...data, pending };
    if (data.status === 'binding_required') {
      return this._bindAfterPhase1({
        challengeId: pending.binding.challengeId,
        nonce: pending.nonce,
        csrfToken: pending.csrfToken,
        phase1Data: data,
        deviceIdentity: pending.deviceIdentity,
        resolveDeviceIdentity: pending.resolveDeviceIdentity,
        signal,
      });
    }
    if (!data.authenticated) throw new Error('Account verification incomplete');
    this.session = data;
    return { ...data, deviceIdentity: pending.deviceIdentity };
  }

  verifyWebLogin(pending, secondFactor, signal) {
    return this._submitWebLogin(pending, { secondFactor }, signal);
  }

  passkeyLoginOptions(challengeId, csrf, signal) {
    return this._json('/v1/owner-auth/ragent/passkey/options', {
      method: 'POST', csrf, signal, body: { channel: 'web', transactionId: challengeId },
    });
  }

  sendVerificationCode(id, locale, signal) {
    return this._json('/v1/owner-auth/ragent/mfa/email', {
      method: 'POST', body: { id, locale }, signal,
    });
  }

  accountSecurity(body, signal) {
    return this._json('/v1/owner-auth/account/mfa', {
      method: body ? 'POST' : 'GET', body, signal,
    });
  }

  async sendRegisterCode({ challengeId, csrfToken, email, locale = '' }) {
    return this._json('/v1/owner-auth/web/register/send-code', {
      method: 'POST',
      csrf: csrfToken,
      body: { challengeId, email, locale },
    });
  }

  async registerWithEmail({ challengeId, nonce, csrfToken, email, code, password, displayName = '', deviceIdentity = null, resolveDeviceIdentity = null }) {
    const data = await this._json('/v1/owner-auth/web/register/complete', {
      method: 'POST',
      csrf: csrfToken,
      body: {
        challengeId,
        email,
        code,
        password,
        displayName,
      },
    });
    if (data?.status === 'binding_required') {
      return this._bindAfterPhase1({ challengeId, nonce, csrfToken, phase1Data: data, deviceIdentity, resolveDeviceIdentity });
    }
    this.session = data;
    return { ...data, deviceIdentity };
  }

  async sendPasswordResetCode({ challengeId, csrfToken, email, locale = '' }) {
    return this._json('/v1/owner-auth/web/password/reset/send-code', {
      method: 'POST',
      csrf: csrfToken,
      body: { challengeId, email, locale },
    });
  }

  async resetPasswordWithCode({ challengeId, csrfToken, email, code, newPassword }) {
    return this._json('/v1/owner-auth/web/password/reset/confirm', {
      method: 'POST',
      csrf: csrfToken,
      body: { challengeId, email, code, newPassword },
    });
  }

  async refreshSession({ deviceIdentity }) {
    const credentialId = this.session?.credential?.credentialId;
    if (!credentialId) throw new Error('No active session to refresh');
    const requestId = randomId('wref', 12);
    const nonce = randomId('nonce', 16);
    const issuedAt = new Date().toISOString();
    const message = buildAccountCredentialRefreshMessage({
      credentialId,
      deviceId: deviceIdentity.deviceId,
      requestId,
      issuedAt,
      nonce,
    });
    const signature = await deviceIdentity.signDerBase64(message);
    const data = await this._json('/v1/owner-auth/web/session/refresh', {
      method: 'POST',
      body: { requestId, issuedAt, nonce, signature },
    });
    if (this.session) {
      this.session.credential = data.credential;
    }
    return data;
  }

  async logout() {
    try {
      await this._json('/v1/owner-auth/web/session/logout', { method: 'POST', body: {} });
    } finally {
      this.session = null;
      this.csrfToken = '';
    }
  }

  async listDevices() {
    return this._json('/v1/owner-auth/account/devices');
  }

  async revokeDevice(deviceId) {
    return this._json(`/v1/owner-auth/account/devices/${encodeURIComponent(deviceId)}/revoke`, {
      method: 'POST',
      body: {},
    });
  }

  async renameDevice(deviceId, alias) {
    return this._json(`/v1/owner-auth/account/devices/${encodeURIComponent(deviceId)}/rename`, {
      method: 'POST',
      body: { alias: String(alias || '').trim() },
    });
  }

  async connectToComputerRendezvous({ targetInstance, deviceIdentity, signal = null, onStage = null }) {
    const requestId = randomId('wrdv', 16);
    onStage?.('creating_rendezvous');
    const created = await this._json('/v1/owner-auth/rendezvous', {
      method: 'POST',
      signal,
      body: {
        requestId,
        targetInstanceId: targetInstance.instanceId,
        computerAlias: targetInstance.alias || '',
        targetInstance: {
          instanceId: targetInstance.instanceId,
          publicKey: targetInstance.instancePublicKey || '',
          keyFingerprint: targetInstance.instanceKeyFingerprint || '',
        },
        device: {
          deviceId: deviceIdentity.deviceId,
          publicKey: deviceIdentity.publicKeyPem,
          devicePublicKeyFingerprint: deviceIdentity.publicKeyFingerprint,
          alias: deviceIdentity.alias,
          platform: 'web',
        },
      },
    });
    const intent = created.intent;
    if (!intent?.intentId || !intent?.nonce || !intent?.issuedAt) {
      throw new Error('Accounts rendezvous did not return a valid intent');
    }

    onStage?.('authorizing_join');
    const joinMessage = buildAccountJoinIntentMessage({
      instanceId: intent.instanceId || targetInstance.instanceId,
      intentId: intent.intentId,
      deviceId: deviceIdentity.deviceId,
      devicePublicKeyFingerprint: deviceIdentity.publicKeyFingerprint,
      nonce: intent.nonce,
      issuedAt: intent.issuedAt,
      audience: 'ragent-account-join',
    });
    const deviceSignature = await deviceIdentity.signDerBase64(joinMessage);
    await this._json(`/v1/owner-auth/account-intents/${encodeURIComponent(intent.intentId)}/authorize`, {
      method: 'POST',
      signal,
      body: {
        requestId: randomId('waj', 16),
        deviceId: deviceIdentity.deviceId,
        devicePublicKeyFingerprint: deviceIdentity.publicKeyFingerprint,
        nonce: intent.nonce,
        issuedAt: intent.issuedAt,
        deviceSignature,
      },
    });

    onStage?.('waiting_computer');
    const MAX_SERVER_WAIT_MS = 10_000;
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const remainingMs = Math.max(0, Math.min(MAX_SERVER_WAIT_MS, Math.floor(deadline - Date.now())));
      let resultResp;
      try {
        resultResp = await this._json(`/v1/owner-auth/rendezvous/${encodeURIComponent(requestId)}/result`, {
          method: 'POST',
          signal,
          body: { waitMs: remainingMs },
        });
      } catch (err) {
        if (err?.code === 'owner_auth_rendezvous_wait_busy' || err?.status === 429) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          continue;
        }
        throw err;
      }
      if (resultResp?.result) {
        return {
          requestId,
          intent,
          result: resultResp.result,
          browserSignalJoin: resultResp.browserSignalJoin || null,
        };
      }
      if (resultResp?.grantExpired) {
        throw Object.assign(new Error('Computer did not respond before authorization expired.'), { code: 'computer_timeout' });
      }
    }
    throw Object.assign(new Error('Timed out waiting for computer to accept connection.'), { code: 'computer_timeout' });
  }

  async getAsrUsage({ signal = null } = {}) {
    return this._json('/v1/owner-auth/account/asr/usage', { method: 'GET', signal });
  }

  async setAsrConsent(action, policyVersion = 'account-asr-openai-transcription-v3', { signal = null } = {}) {
    return this._json('/v1/owner-auth/account/asr/consent', {
      method: 'POST',
      signal,
      body: action === 'accept' ? { action, policyVersion } : { action },
    });
  }

  async transcribeAudioWav(wavArrayBuffer, { requestId = '', signal = null } = {}) {
    const idempotencyKey = requestId || randomId('asr', 16);
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'audio/wav',
      'Idempotency-Key': idempotencyKey,
    };
    const token = this._getCsrf();
    if (token) headers['X-Ragent-CSRF'] = token;
    const res = await this.fetch(this._url('/v1/owner-auth/account/asr/transcriptions'), {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: wavArrayBuffer,
      ...(signal ? { signal } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error || data?.message || `Speech transcription failed (${res.status})`);
      err.status = res.status;
      err.code = data?.code || '';
      throw err;
    }
    return data;
  }

  releaseTurnConnectionBeacon(connectionId) {
    if (!connectionId || typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return false;
    const payload = JSON.stringify({
      connectionIds: [connectionId],
      reason: 'client-release',
      csrfToken: this._getCsrf(),
    });
    try {
      return navigator.sendBeacon(
        this._url('/v1/owner-auth/account/turn/connections/release'),
        new Blob([payload], { type: 'application/json' }),
      );
    } catch {
      return false;
    }
  }
}
