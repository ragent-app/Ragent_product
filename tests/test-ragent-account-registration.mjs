import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';

import { createAccountsServer } from '../accounts/server.mjs';
import { createAccountsEmailSender } from '../accounts/email-sender.mjs';
import {
  buildAccountSessionMessage,
  buildWebSessionBindMessage,
  createDevicePublicKeyFingerprint,
} from '../lib/device-auth-protocol.mjs';
import {
  buildInstanceProofMessage,
  buildOwnerAuthPollMessage,
  createInstancePublicKeyFingerprint,
} from '../lib/instance-proof-protocol.mjs';
import { verifyAccountAssertion } from '../lib/owner-account-auth.mjs';
import { exerciseLoginFactors } from './ragent-login-factors.integration.mjs';

const TEMP_ROOT = resolve('G:/AgentoC/_task-temp', `ragent-reg-test-${process.pid}-${Date.now()}`);
const PUBLIC_BASE = 'https://app.agentoncloud.com/accounts';
const WEB_ORIGIN = 'https://app.agentoncloud.com';

function createMockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writableEnded: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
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
  assert.equal(handled, true, `Expected handler to handle ${method} ${url}`);
  return res;
}

function mergeCookies(jar, setCookieHeader) {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : (setCookieHeader ? [setCookieHeader] : []);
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

function cookieHeader(jar) {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function makeEcDevice(prefix = 'wdev_') {
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = key.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const publicKeyFingerprint = createDevicePublicKeyFingerprint(publicKeyPem);
  return {
    deviceId: `${prefix}${randomBytes(12).toString('hex')}`,
    publicKeyPem,
    publicKeyFingerprint,
    sign(message) {
      return cryptoSign('sha256', Buffer.from(message, 'utf8'), key.privateKey).toString('base64url');
    },
  };
}

function makeEdInstance() {
  const key = generateKeyPairSync('ed25519');
  const publicKey = key.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const keyFingerprint = createInstancePublicKeyFingerprint(publicKey);
  return {
    instanceId: `inst_${randomBytes(12).toString('hex')}`,
    publicKey,
    keyFingerprint,
    sign(message) {
      return cryptoSign(null, Buffer.from(message, 'utf8'), key.privateKey).toString('base64url');
    },
  };
}

function extractOtp(text) {
  const match = /\b(\d{6})\b/.exec(String(text || ''));
  assert.ok(match, `Expected 6-digit OTP in email text: ${text}`);
  return match[1];
}

await mkdir(TEMP_ROOT, { recursive: true });

try {
  // 1. Email sender unit test (Resend payload + fail-closed when unconfigured)
  {
    const disabled = createAccountsEmailSender({ env: {} });
    assert.equal(disabled.configured, false);
    await assert.rejects(
      disabled.sendVerificationCode({ to: 'alice@example.com', code: '123456', purpose: 'register' }),
      { code: 'ragent_auth_email_unavailable', statusCode: 503 },
    );

    const calls = [];
    const sender = createAccountsEmailSender({
      provider: 'resend_api',
      apiKey: 're_test_key',
      from: 'Ragent <noreply@agentoncloud.com>',
      fetchImpl: async (url, init) => {
        calls.push({ url, init, body: JSON.parse(init.body) });
        return { ok: true, status: 200 };
      },
    });
    assert.equal(sender.configured, true);
    await sender.sendVerificationCode({ to: 'alice@example.com', code: '654321', purpose: 'register', locale: 'zh-CN' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.resend.com/emails');
    assert.equal(calls[0].body.to[0], 'alice@example.com');
    assert.match(calls[0].body.subject, /654321/);
  }

  let now = Date.parse('2026-12-03T08:00:00.000Z');
  const sentEmails = [];
  const fakeEmailSender = {
    provider: 'test_stub',
    configured: true,
    async sendVerificationCode({ to, code, purpose }) {
      sentEmails.push({ to, code, purpose, at: now });
      return { delivered: true };
    },
  };

  const app = await createAccountsServer({
    dataFile: join(TEMP_ROOT, 'accounts.json'),
    signingKeyFile: join(TEMP_ROOT, 'signing-key.json'),
    turnBrokerSigningKeyFile: join(TEMP_ROOT, 'turn-key.json'),
    publicBaseUrl: PUBLIC_BASE,
    googleWebClientId: 'test-google-client-id',
    emailSender: fakeEmailSender,
    clock: () => now,
  });

  // 2. Web Remote registration + OTP cooldown/lockout + login + reset password
  {
    const jar = new Map();
    const device = makeEcDevice('wdev_');
    const challengeRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    assert.equal(challengeRes.statusCode, 201);
    mergeCookies(jar, challengeRes.headers['set-cookie']);
    const ch = challengeRes.json();
    assert.equal(ch.registrationEnabled, true);
    assert.equal(ch.ragentPasswordEnabled, true);
    assert.equal(ch.passwordEnabled, true);

    const sendRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch.csrfToken },
      body: { challengeId: ch.challengeId, email: 'Alice@Example.com' },
    });
    assert.equal(sendRes.statusCode, 200);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'alice@example.com');
    const otp1 = sentEmails[0].code;

    // Immediate resend hits 60s cooldown
    const cooldownRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch.csrfToken },
      body: { challengeId: ch.challengeId, email: 'alice@example.com' },
    });
    assert.equal(cooldownRes.statusCode, 429);
    assert.equal(cooldownRes.json().code, 'ragent_auth_code_cooldown');

    // Wrong OTP attempt fails and consumes challenge, so get fresh challenge and complete registration
    const wrongOtpRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/complete',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch.csrfToken },
      body: {
        challengeId: ch.challengeId,
        email: 'alice@example.com',
        code: '000000',
        password: 'StrongPassword123!',
        signature: device.sign(buildWebSessionBindMessage({
          challengeId: ch.challengeId,
          deviceId: device.deviceId,
          publicKeyFingerprint: device.publicKeyFingerprint,
          nonce: ch.nonce,
        })),
        device: { deviceId: device.deviceId, publicKey: device.publicKeyPem, alias: 'Test Browser', platform: 'web' },
      },
    });
    assert.equal(wrongOtpRes.statusCode, 400);
    assert.equal(wrongOtpRes.json().code, 'ragent_auth_code_invalid');

    const ch2Res = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    mergeCookies(jar, ch2Res.headers['set-cookie']);
    const ch2 = ch2Res.json();

    const regRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/complete',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch2.csrfToken },
      body: {
        challengeId: ch2.challengeId,
        email: 'alice@example.com',
        code: otp1,
        password: 'StrongPassword123!',
        displayName: 'Alice',
        signature: device.sign(buildWebSessionBindMessage({
          challengeId: ch2.challengeId,
          deviceId: device.deviceId,
          publicKeyFingerprint: device.publicKeyFingerprint,
          nonce: ch2.nonce,
        })),
        device: { deviceId: device.deviceId, publicKey: device.publicKeyPem, alias: 'Test Browser', platform: 'web' },
      },
    });
    assert.equal(regRes.statusCode, 201);
    mergeCookies(jar, regRes.headers['set-cookie']);
    const regBody = regRes.json();
    assert.equal(regBody.authenticated, true);
    assert.match(regBody.account.accountId, /^acct_ragent_[a-f0-9]{48}$/);
    assert.equal(regBody.account.email, 'alice@example.com');
    assert.equal(regBody.account.displayName, 'Alice');
    assert.equal(regBody.account.plan, 'free');

    // Duplicate email rejected (using a fresh login challenge)
    const chDupRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    mergeCookies(jar, chDupRes.headers['set-cookie']);
    const chDup = chDupRes.json();
    const dupRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': chDup.csrfToken },
      body: { challengeId: chDup.challengeId, email: 'alice@example.com' },
    });
    assert.equal(dupRes.statusCode, 409);
    assert.equal(dupRes.json().code, 'ragent_auth_email_taken');

    // Session /me reflects Alice
    const meRes = await invokeHandler(app.handler, {
      method: 'GET',
      url: '/accounts/v1/owner-auth/web/session/me',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar) },
    });
    assert.equal(meRes.statusCode, 200);
    assert.equal(meRes.json().account.accountId, regBody.account.accountId);

    // Password reset: unknown email does NOT send an email, returns 200
    const ch3Res = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    mergeCookies(jar, ch3Res.headers['set-cookie']);
    const ch3 = ch3Res.json();
    const beforeCount = sentEmails.length;
    const unknownResetRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/password/reset/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch3.csrfToken },
      body: { challengeId: ch3.challengeId, email: 'nobody@example.com' },
    });
    assert.equal(unknownResetRes.statusCode, 200);
    assert.equal(sentEmails.length, beforeCount);

    // Real password reset sends OTP, updates password, revokes old web session
    const resetSendRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/password/reset/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch3.csrfToken },
      body: { challengeId: ch3.challengeId, email: 'alice@example.com' },
    });
    assert.equal(resetSendRes.statusCode, 200);
    assert.equal(sentEmails.length, beforeCount + 1);
    const resetOtp = sentEmails.at(-1).code;

    const resetConfirmRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/password/reset/confirm',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch3.csrfToken },
      body: { challengeId: ch3.challengeId, email: 'alice@example.com', code: resetOtp, newPassword: 'NewStrongPassword456!' },
    });
    assert.equal(resetConfirmRes.statusCode, 200);
    assert.equal(resetConfirmRes.json().reset, true);

    // Old cookie session was revoked by password reset
    const meAfterReset = await invokeHandler(app.handler, {
      method: 'GET',
      url: '/accounts/v1/owner-auth/web/session/me',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar) },
    });
    assert.equal(meAfterReset.statusCode, 401);

    // Login with new password succeeds
    const ch4Res = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    mergeCookies(jar, ch4Res.headers['set-cookie']);
    const ch4 = ch4Res.json();
    const loginRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/password',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': ch4.csrfToken },
      body: {
        challengeId: ch4.challengeId,
        username: 'alice@example.com',
        password: 'NewStrongPassword456!',
        signature: device.sign(buildWebSessionBindMessage({
          challengeId: ch4.challengeId,
          deviceId: device.deviceId,
          publicKeyFingerprint: device.publicKeyFingerprint,
          nonce: ch4.nonce,
        })),
        device: { deviceId: device.deviceId, publicKey: device.publicKeyPem, alias: 'Test Browser', platform: 'web' },
      },
    });
    assert.equal(loginRes.statusCode, 200);
    assert.equal(loginRes.json().account.accountId, regBody.account.accountId);
    mergeCookies(jar, loginRes.headers['set-cookie']);
    await exerciseLoginFactors({
      invoke: options => invokeHandler(app.handler, options), jar, cookieHeader, mergeCookies, makeEcDevice, makeEdInstance,
      origin: WEB_ORIGIN, account: loginRes.json(), password: 'NewStrongPassword456!',
      lastEmail: () => sentEmails.at(-1), clock: () => now, advance: ms => { now += ms; },
      withPasskey: process.argv.includes('--with-passkey'),
    });
  }

  // 3. Native (Android) registration & login + demo namespace isolation
  {
    const caps = await invokeHandler(app.handler, { method: 'GET', url: '/accounts/v1/owner-auth/ragent/capabilities' });
    assert.equal(caps.statusCode, 200);
    assert.equal(caps.json().registrationEnabled, true);

    const sendNative = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/ragent/email/send-code',
      body: { email: 'bob@example.com', purpose: 'register' },
    });
    assert.equal(sendNative.statusCode, 200);
    const bobOtp = sentEmails.at(-1).code;

    const nativeDevice = makeEcDevice('adev_');
    const nativeReqId = 'req_native_reg_123456';
    const chRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/challenge',
      body: {
        requestId: nativeReqId,
        device: { deviceId: nativeDevice.deviceId, publicKey: nativeDevice.publicKeyPem, alias: 'Pixel', platform: 'android' },
      },
    });
    assert.equal(chRes.statusCode, 201);
    const ch = chRes.json();
    const sig = nativeDevice.sign(buildAccountSessionMessage({
      transactionId: ch.transactionId,
      requestId: nativeReqId,
      deviceId: nativeDevice.deviceId,
      publicKeyFingerprint: nativeDevice.publicKeyFingerprint,
      nonce: ch.nonce,
    }));

    const regRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/register',
      body: {
        transactionId: ch.transactionId,
        requestId: nativeReqId,
        signature: sig,
        email: 'bob@example.com',
        code: bobOtp,
        password: 'BobPassword999!',
        displayName: 'Bob',
      },
    });
    assert.equal(regRes.statusCode, 201);
    const reg = regRes.json();
    assert.match(reg.accountId, /^acct_ragent_[a-f0-9]{48}$/);
    assert.equal(reg.email, 'bob@example.com');
    assert.match(reg.credential.token, /^rac_/);
    assert.equal(reg.demoAccessMode, undefined);

    // Demo device namespace rejected for Ragent account
    const demoDevice = makeEcDevice('adev_demo_');
    const demoReqId = 'req_native_login_demo_ns_123';
    const demoChRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/challenge',
      body: {
        requestId: demoReqId,
        device: { deviceId: demoDevice.deviceId, publicKey: demoDevice.publicKeyPem, alias: 'Demo', platform: 'android' },
      },
    });
    const dch = demoChRes.json();
    const nsFail = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/password',
      body: {
        transactionId: dch.transactionId,
        requestId: demoReqId,
        signature: demoDevice.sign(buildAccountSessionMessage({
          transactionId: dch.transactionId,
          requestId: demoReqId,
          deviceId: demoDevice.deviceId,
          publicKeyFingerprint: demoDevice.publicKeyFingerprint,
          nonce: dch.nonce,
        })),
        email: 'bob@example.com',
        password: 'BobPassword999!',
      },
    });
    assert.equal(nsFail.statusCode, 409);
    assert.equal(nsFail.json().code, 'owner_auth_account_device_namespace_mismatch');
  }

  // 4. Desktop/Phone owner-auth transaction registration + assertion verification via verifyAccountAssertion
  {
    const inst = makeEdInstance();
    const issuedAt = new Date(now).toISOString();
    const txId = `otx_${randomBytes(12).toString('hex')}`;
    const startRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/transactions',
      body: {
        transactionId: txId,
        purpose: 'bind',
        deliveryMode: 'instance_poll',
        issuedAt,
        audience: 'ragent-owner-auth-poll',
        instance: { instanceId: inst.instanceId, algorithm: 'ed25519', publicKey: inst.publicKey, keyFingerprint: inst.keyFingerprint },
        signature: inst.sign(buildInstanceProofMessage({
          instanceId: inst.instanceId,
          transactionId: txId,
          purpose: 'bind',
          returnUrl: '',
          issuedAt,
          audience: 'ragent-owner-auth-poll',
        })),
      },
    });
    assert.equal(startRes.statusCode, 201);
    const started = startRes.json();
    const authUrl = new URL(started.authUrl);
    const tx = authUrl.searchParams.get('tx');
    const bootstrap = authUrl.searchParams.get('bootstrap');

    const jar = new Map();
    const desktopPage = await invokeHandler(app.handler, {
      method: 'GET',
      url: `/accounts/owner/google?tx=${encodeURIComponent(tx)}&bootstrap=${encodeURIComponent(bootstrap)}&flow=register`,
    });
    assert.equal(desktopPage.statusCode, 302);
    const phoneLoc = new URL(desktopPage.headers.location);
    assert.equal(phoneLoc.hash, '#ragent-register');

    const phonePage = await invokeHandler(app.handler, {
      method: 'GET',
      url: `/accounts${phoneLoc.pathname.replace(/^\/accounts/, '')}${phoneLoc.search}`,
    });
    assert.equal(phonePage.statusCode, 200);
    mergeCookies(jar, phonePage.headers['set-cookie']);
    const phoneCsrf = [...jar.entries()].find(([k]) => k.startsWith('ragent_owner_broker_phone_csrf_'))?.[1];
    assert.ok(phoneCsrf);

    const sendCode = await invokeHandler(app.handler, {
      method: 'POST',
      url: `/accounts/v1/owner-auth/transactions/${encodeURIComponent(tx)}/phone-ragent-send-code`,
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': phoneCsrf },
      body: { email: 'carol@example.com', purpose: 'register' },
    });
    assert.equal(sendCode.statusCode, 200);
    const carolOtp = extractOtp(sentEmails.at(-1).code);

    const regPhone = await invokeHandler(app.handler, {
      method: 'POST',
      url: `/accounts/v1/owner-auth/transactions/${encodeURIComponent(tx)}/phone-ragent-register`,
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(jar), 'x-ragent-csrf': phoneCsrf },
      body: { email: 'carol@example.com', code: carolOtp, password: 'CarolPassword789!', displayName: 'Carol' },
    });
    assert.equal(regPhone.statusCode, 200);
    assert.ok(regPhone.json().completeUrl);

    const pollRequestId = `poll_${randomBytes(12).toString('hex')}`;
    const pollIssuedAt = new Date(now).toISOString();
    const redeemRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: `/accounts/v1/owner-auth/transactions/${encodeURIComponent(tx)}/instance-redeem`,
      body: {
        requestId: pollRequestId,
        purpose: 'bind',
        deliveryMode: 'instance_poll',
        audience: 'ragent-owner-auth-poll',
        issuedAt: pollIssuedAt,
        instance: { instanceId: inst.instanceId, algorithm: 'ed25519', publicKey: inst.publicKey, keyFingerprint: inst.keyFingerprint },
        signature: inst.sign(buildOwnerAuthPollMessage({
          transactionId: tx,
          requestId: pollRequestId,
          instanceId: inst.instanceId,
          purpose: 'bind',
          deliveryMode: 'instance_poll',
          issuedAt: pollIssuedAt,
          audience: 'ragent-owner-auth-poll',
          requestPath: `/v1/owner-auth/transactions/${tx}/instance-redeem`,
        })),
      },
    });
    assert.equal(redeemRes.statusCode, 200);
    const { assertion } = redeemRes.json();
    assert.ok(assertion);

    const jwksRes = await invokeHandler(app.handler, { method: 'GET', url: '/accounts/.well-known/jwks.json' });
    const verified = verifyAccountAssertion(assertion, jwksRes.json(), {
      accountIssuer: WEB_ORIGIN,
      instanceId: inst.instanceId,
      purpose: 'bind',
      transactionId: tx,
      clock: () => now,
    });
    assert.equal(verified.provider, 'ragent');
    assert.match(verified.accountId, /^acct_ragent_[a-f0-9]{48}$/);
    assert.equal(verified.plan, 'free');
  }

  // 5. Two-phase Web & Native binding, created_pending_binding recovery, legacy migration & revoked non-bypass
  {
    const webJar = new Map();
    const dianaDev = makeEcDevice('dev_');
    const bob2Dev = makeEcDevice('dev_');

    // 5a. Web registration Phase 1 without device -> created_pending_binding (recoverable until device binds)
    const ch1Res = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    assert.equal(ch1Res.statusCode, 201);
    mergeCookies(webJar, ch1Res.headers['set-cookie']);
    const ch1 = ch1Res.json();

    const code1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': ch1.csrfToken },
      body: { challengeId: ch1.challengeId, email: 'diana@example.com' },
    });
    assert.equal(code1.statusCode, 200);
    const dianaOtp1 = sentEmails.at(-1).code;

    const regP1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/complete',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': ch1.csrfToken },
      body: {
        challengeId: ch1.challengeId,
        email: 'diana@example.com',
        code: dianaOtp1,
        password: 'DianaPassword123!',
        displayName: 'Diana',
      },
    });
    assert.equal(regP1.statusCode, 201, regP1.body);
    const p1Body = regP1.json();
    assert.equal(p1Body.status, 'binding_required');
    assert.equal(p1Body.registrationState, 'created_pending_binding');
    assert.match(p1Body.accountOpaqueId, /^aopq_[a-f0-9]{32}$/);
    assert.ok(p1Body.bindingToken);

    // 5b. Account has no bound device yet -> created_pending_binding recovers idempotently with a fresh OTP!
    now += 61_000;
    const chRetryRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    mergeCookies(webJar, chRetryRes.headers['set-cookie']);
    const chRetry = chRetryRes.json();

    const codeRetry = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': chRetry.csrfToken },
      body: { challengeId: chRetry.challengeId, email: 'diana@example.com' },
    });
    assert.equal(codeRetry.statusCode, 200);
    const dianaOtp2 = sentEmails.at(-1).code;

    const regRetryP1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/complete',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': chRetry.csrfToken },
      body: {
        challengeId: chRetry.challengeId,
        email: 'diana@example.com',
        code: dianaOtp2,
        password: 'DianaPassword123!',
        displayName: 'Diana Updated',
      },
    });
    assert.equal(regRetryP1.statusCode, 201, regRetryP1.body);
    const p1RetryBody = regRetryP1.json();
    assert.equal(p1RetryBody.status, 'binding_required');
    assert.equal(p1RetryBody.accountOpaqueId, p1Body.accountOpaqueId);
    assert.equal(p1RetryBody.registrationState, 'created_pending_binding');

    // 5c. Phase 2 Web device bind transitions Diana into session_established; subsequent register attempts return 409 sign_in!
    const dianaBindSig = dianaDev.sign(buildWebSessionBindMessage({
      challengeId: p1RetryBody.challengeId,
      deviceId: dianaDev.deviceId,
      publicKeyFingerprint: dianaDev.publicKeyFingerprint,
      nonce: p1RetryBody.nonce,
    }));
    const bindDianaRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/bind',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': chRetry.csrfToken },
      body: {
        challengeId: p1RetryBody.challengeId,
        bindingToken: p1RetryBody.bindingToken,
        signature: dianaBindSig,
        device: { deviceId: dianaDev.deviceId, publicKey: dianaDev.publicKeyPem, alias: 'Diana Browser', platform: 'web' },
      },
    });
    assert.equal(bindDianaRes.statusCode, 201, bindDianaRes.body);
    const boundDiana = bindDianaRes.json();
    assert.equal(boundDiana.authenticated, true);
    assert.equal(boundDiana.registrationState, 'session_established');
    assert.equal(boundDiana.accountOpaqueId, p1Body.accountOpaqueId);

    now += 61_000;
    const chPostBindRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    assert.equal(chPostBindRes.statusCode, 201);
    mergeCookies(webJar, chPostBindRes.headers['set-cookie']);
    const chPostBind = chPostBindRes.json();

    const postBindOtpRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/register/send-code',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(webJar), 'x-ragent-csrf': chPostBind.csrfToken },
      body: { challengeId: chPostBind.challengeId, email: 'diana@example.com' },
    });
    assert.equal(postBindOtpRes.statusCode, 409);
    assert.equal(postBindOtpRes.json().code, 'ragent_auth_email_taken');
    assert.equal(postBindOtpRes.json().recoveryAction, 'sign_in');

    // 5d. Web probe-legacy: owned for Diana, foreign for Bob, 403 owner_auth_binding_revoked once revoked
    const dianaJar = new Map();
    const bobJar = new Map();
    const chProbeDianaRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    assert.equal(chProbeDianaRes.statusCode, 201);
    mergeCookies(dianaJar, chProbeDianaRes.headers['set-cookie']);
    const chProbeDiana = chProbeDianaRes.json();
    const dianaLoginP1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/password',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(dianaJar), 'x-ragent-csrf': chProbeDiana.csrfToken },
      body: { challengeId: chProbeDiana.challengeId, email: 'diana@example.com', password: 'DianaPassword123!' },
    });
    assert.equal(dianaLoginP1.statusCode, 200);
    const dianaLoginBody = dianaLoginP1.json();
    assert.equal(dianaLoginBody.status, 'binding_required');

    const probeOwned = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/probe-legacy',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(dianaJar), 'x-ragent-csrf': chProbeDiana.csrfToken },
      body: {
        challengeId: dianaLoginBody.challengeId,
        bindingToken: dianaLoginBody.bindingToken,
        legacyDeviceId: dianaDev.deviceId,
        legacyPublicKeyFingerprint: dianaDev.publicKeyFingerprint,
      },
    });
    assert.equal(probeOwned.statusCode, 200);
    assert.equal(probeOwned.json().owned, true);
    assert.equal(probeOwned.json().migratable, true);

    const chBobRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/challenge',
      headers: { origin: WEB_ORIGIN },
      body: {},
    });
    assert.equal(chBobRes.statusCode, 201);
    mergeCookies(bobJar, chBobRes.headers['set-cookie']);
    const chBob = chBobRes.json();
    const bobLoginP1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/password',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(bobJar), 'x-ragent-csrf': chBob.csrfToken },
      body: { challengeId: chBob.challengeId, email: 'bob@example.com', password: 'BobPassword999!' },
    });
    assert.equal(bobLoginP1.statusCode, 200);
    const bobP1Body = bobLoginP1.json();
    assert.equal(bobP1Body.status, 'binding_required');
    assert.notEqual(bobP1Body.accountOpaqueId, dianaLoginBody.accountOpaqueId);

    const probeForeign = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/probe-legacy',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(bobJar), 'x-ragent-csrf': chBob.csrfToken },
      body: {
        challengeId: bobP1Body.challengeId,
        bindingToken: bobP1Body.bindingToken,
        legacyDeviceId: dianaDev.deviceId,
        legacyPublicKeyFingerprint: dianaDev.publicKeyFingerprint,
      },
    });
    assert.equal(probeForeign.statusCode, 200);
    assert.equal(probeForeign.json().owned, false);
    assert.equal(probeForeign.json().migratable, false);

    const bindBobRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/bind',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(bobJar), 'x-ragent-csrf': chBob.csrfToken },
      body: {
        challengeId: bobP1Body.challengeId,
        bindingToken: bobP1Body.bindingToken,
        signature: bob2Dev.sign(buildWebSessionBindMessage({
          challengeId: bobP1Body.challengeId,
          deviceId: bob2Dev.deviceId,
          publicKeyFingerprint: bob2Dev.publicKeyFingerprint,
          nonce: bobP1Body.nonce,
        })),
        device: { deviceId: bob2Dev.deviceId, publicKey: bob2Dev.publicKeyPem, alias: 'Bob Browser', platform: 'web' },
      },
    });
    assert.equal(bindBobRes.statusCode, 200);

    await app.store.mutate(async (draft) => {
      const target = (draft.accountDevices || []).find((d) => d.deviceId === dianaDev.deviceId);
      assert.ok(target);
      target.revokedAt = new Date(now).toISOString();
    });
    const probeRevoked = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/web/session/probe-legacy',
      headers: { origin: WEB_ORIGIN, cookie: cookieHeader(dianaJar), 'x-ragent-csrf': chProbeDiana.csrfToken },
      body: {
        challengeId: dianaLoginBody.challengeId,
        bindingToken: dianaLoginBody.bindingToken,
        legacyDeviceId: dianaDev.deviceId,
        legacyPublicKeyFingerprint: dianaDev.publicKeyFingerprint,
      },
    });
    assert.equal(probeRevoked.statusCode, 403);
    assert.equal(probeRevoked.json().code, 'owner_auth_binding_revoked');
    assert.equal(probeRevoked.json().recoveryAction, 'rebind_new_device');

    // 5e. Native two-phase registration (verifyOnly challenge -> created_pending_binding -> OTP retry -> probe-legacy -> bind)
    const erinSend1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/ragent/email/send-code',
      body: { email: 'erin@example.com', purpose: 'register' },
    });
    assert.equal(erinSend1.statusCode, 200);
    const erinOtp1 = sentEmails.at(-1).code;

    const nativeReq1 = 'req_native_verify_only_1';
    const nativeCh1Res = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/challenge',
      body: { requestId: nativeReq1, verifyOnly: true },
    });
    assert.equal(nativeCh1Res.statusCode, 201);
    const nativeCh1 = nativeCh1Res.json();
    assert.equal(nativeCh1.verifyOnly, true);
    assert.match(nativeCh1.transactionId, /^oasv_/);

    const nativeRegP1 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/register',
      body: {
        transactionId: nativeCh1.transactionId,
        requestId: nativeReq1,
        email: 'erin@example.com',
        code: erinOtp1,
        password: 'ErinPassword123!',
        displayName: 'Erin',
      },
    });
    assert.equal(nativeRegP1.statusCode, 201, nativeRegP1.body);
    const nativeP1Body = nativeRegP1.json();
    assert.equal(nativeP1Body.status, 'binding_required');
    assert.equal(nativeP1Body.registrationState, 'created_pending_binding');

    // Before bind, another send-code succeeds instead of deadlocking at email_taken
    now += 61_000;
    const erinSend2 = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/ragent/email/send-code',
      body: { email: 'erin@example.com', purpose: 'register' },
    });
    assert.equal(erinSend2.statusCode, 200);

    const erinDev = makeEcDevice('adev_');
    const erinBindReqId = 'req_native_bind_erin_1';
    const erinBindRes = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/bind',
      body: {
        bindingToken: nativeP1Body.bindingToken,
        requestId: erinBindReqId,
        device: { deviceId: erinDev.deviceId, publicKey: erinDev.publicKeyPem, alias: 'Erin Phone', platform: 'android' },
        signature: erinDev.sign(buildAccountSessionMessage({
          transactionId: nativeP1Body.bindingToken,
          requestId: erinBindReqId,
          deviceId: erinDev.deviceId,
          publicKeyFingerprint: erinDev.publicKeyFingerprint,
          nonce: nativeP1Body.nonce,
        })),
      },
    });
    assert.equal(erinBindRes.statusCode, 200, erinBindRes.body);
    const erinBound = erinBindRes.json();
    assert.equal(erinBound.registrationState, 'session_established');
    assert.equal(erinBound.accountOpaqueId, nativeP1Body.accountOpaqueId);
    assert.match(erinBound.credential.token, /^rac_/);

    now += 61_000;
    const erinPostBindOtp = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/ragent/email/send-code',
      body: { email: 'erin@example.com', purpose: 'register' },
    });
    assert.equal(erinPostBindOtp.statusCode, 409);
    assert.equal(erinPostBindOtp.json().code, 'ragent_auth_email_taken');
    assert.equal(erinPostBindOtp.json().recoveryAction, 'sign_in');

    // Native probe-legacy checks ownership, foreign rejection & revoked refusal
    const nativeReq2 = 'req_native_verify_only_2';
    const nativeCh2 = (await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/challenge',
      body: { requestId: nativeReq2, verifyOnly: true },
    })).json();
    const erinLoginP1 = (await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/password',
      body: { transactionId: nativeCh2.transactionId, requestId: nativeReq2, email: 'erin@example.com', password: 'ErinPassword123!' },
    })).json();
    assert.equal(erinLoginP1.status, 'binding_required');

    const nativeProbeOwned = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/probe-legacy',
      body: {
        bindingToken: erinLoginP1.bindingToken,
        legacyDeviceId: erinDev.deviceId,
        legacyPublicKeyFingerprint: erinDev.publicKeyFingerprint,
      },
    });
    assert.equal(nativeProbeOwned.statusCode, 200);
    assert.equal(nativeProbeOwned.json().owned, true);

    const nativeProbeForeign = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/probe-legacy',
      body: {
        bindingToken: erinLoginP1.bindingToken,
        legacyDeviceId: dianaDev.deviceId,
        legacyPublicKeyFingerprint: dianaDev.publicKeyFingerprint,
      },
    });
    assert.equal(nativeProbeForeign.statusCode, 200);
    assert.equal(nativeProbeForeign.json().owned, false);

    await app.store.mutate(async (draft) => {
      const target = (draft.accountDevices || []).find((d) => d.deviceId === erinDev.deviceId);
      assert.ok(target);
      target.revokedAt = new Date(now).toISOString();
    });
    const nativeProbeRevoked = await invokeHandler(app.handler, {
      method: 'POST',
      url: '/accounts/v1/owner-auth/native/session/probe-legacy',
      body: {
        bindingToken: erinLoginP1.bindingToken,
        legacyDeviceId: erinDev.deviceId,
        legacyPublicKeyFingerprint: erinDev.publicKeyFingerprint,
      },
    });
    assert.equal(nativeProbeRevoked.statusCode, 403);
    assert.equal(nativeProbeRevoked.json().code, 'owner_auth_binding_revoked');
  }

  console.log('PASS ragent account registration, OTP verification, password reset, Web/Native/Desktop flows');
} finally {
  await rm(TEMP_ROOT, { recursive: true, force: true });
}
