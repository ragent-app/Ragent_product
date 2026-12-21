import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { TOTP } from 'otpauth';
import { buildAccountSessionMessage, buildWebSessionBindMessage } from '../lib/device-auth-protocol.mjs';
import { buildInstanceProofMessage } from '../lib/instance-proof-protocol.mjs';

// Run the optional discoverable passkey flow with a real Chromium WebAuthn
// implementation and an isolated virtual authenticator. No network or user profile.
async function browserPasskey(origin, run) {
  const { chromium } = await import('@playwright/test');
  const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch(existsSync(chrome) ? { executablePath: chrome } : {});
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.request().url() === origin + '/'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }) : route.abort());
    await page.goto(origin);
    const session = await page.context().newCDPSession(page);
    await session.send('WebAuthn.enable');
    await session.send('WebAuthn.addVirtualAuthenticator', { options: {
      protocol: 'ctap2', transport: 'internal', hasResidentKey: true,
      hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
    } });
    await run({
      create: options => page.evaluate(async data => (await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(data),
      })).toJSON(), options),
      get: options => page.evaluate(async data => (await navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(data),
      })).toJSON(), options),
    });
  } finally { await browser.close(); }
}

export async function exerciseLoginFactors({
  invoke, jar, cookieHeader, mergeCookies, makeEcDevice, makeEdInstance, origin, account, password,
  lastEmail, clock, advance, withPasskey,
}) {
  const base = '/accounts/v1/owner-auth/';
  const post = (path, body, headers) => invoke({ url: base + path, method: 'POST', body, headers });
  const email = account.account.email;
  const headers = () => ({ cookie: cookieHeader(jar), origin, 'x-ragent-csrf': account.csrfToken });
  const manage = body => post('account/mfa', body, headers());
  const codeInput = (id, code, method = 'email') => ({ id, code, method });
  const enable = method => ({ action: 'enable', method, password });
  const wrongCode = code => code === '100000' ? '200000' : '100000';
  const send = id => post('ragent/mfa/email', { id });
  const mfaState = () => invoke({ url: base + 'account/mfa', headers: headers() });
  const signedWebLogin = async () => {
    const device = makeEcDevice();
    const res = await post('web/session/challenge', {}, { origin });
    assert.equal(res.statusCode, 201);
    const challenge = res.json();
    const cookies = new Map();
    mergeCookies(cookies, res.headers['set-cookie']);
    const signature = device.sign(buildWebSessionBindMessage({
      challengeId: challenge.challengeId, deviceId: device.deviceId,
      publicKeyFingerprint: device.publicKeyFingerprint, nonce: challenge.nonce,
    }));
    return {
      transactionId: challenge.challengeId,
      finish: body => post('web/session/password', {
        ...body, challengeId: challenge.challengeId, signature,
        device: { deviceId: device.deviceId, publicKey: device.publicKeyPem, alias: 'Test Browser', platform: 'web' },
      }, { origin, cookie: cookieHeader(cookies), 'x-ragent-csrf': challenge.csrfToken }),
    };
  };
  assert.deepEqual((await mfaState()).json().methods, []);
  assert.equal((await post('account/mfa', enable('email'), { origin, cookie: cookieHeader(jar) })).statusCode, 403);
  const enrollment = (await manage(enable('email'))).json();
  assert.equal(enrollment.status, 'setup_required');
  assert.equal(lastEmail().purpose, 'enroll_factor');
  const enroll = code => manage({ action: 'confirm', ...codeInput(enrollment.setup.id, code) });
  assert.equal((await enroll(wrongCode(lastEmail().code))).json().code, 'ragent_mfa_invalid');
  assert.deepEqual((await mfaState()).json().methods, []);
  assert.deepEqual((await enroll(lastEmail().code)).json().methods, ['email']);
  assert.equal((await enroll(lastEmail().code)).statusCode, 410);

  // A registered Web account cannot get a native credential with the password alone.
  const device = makeEcDevice('adev_');
  const requestId = randomBytes(16).toString('hex');
  const challenge = (await post('native/session/challenge', {
    requestId, device: { deviceId: device.deviceId, publicKey: device.publicKeyPem, alias: 'Pixel', platform: 'android' },
  })).json();
  const { transactionId, nonce } = challenge;
  const signature = device.sign(buildAccountSessionMessage({
    transactionId, requestId, deviceId: device.deviceId, publicKeyFingerprint: device.publicKeyFingerprint, nonce,
  }));
  const native = data => post('native/session/password', { transactionId, requestId, signature, ...data });
  const pending = (await native({ email, password })).json();
  assert.equal(pending.status, 'verification_required');
  assert.equal(pending.credential, undefined);
  advance(61000);
  assert.equal((await send(pending.verification.id)).statusCode, 200);
  assert.equal(lastEmail().purpose, 'login_factor');
  const secondFactor = codeInput(pending.verification.id, lastEmail().code);
  assert.equal((await send(pending.verification.id)).statusCode, 429);
  assert.equal((await (await signedWebLogin()).finish({ secondFactor })).statusCode, 410);
  const result = (await native({ secondFactor })).json();
  assert.equal(result.accountId, account.account.accountId);
  assert.ok(result.credential.token.startsWith('rac_'));
  assert.notEqual((await native({ secondFactor })).statusCode, 200);
  assert.deepEqual((await invoke({ url: base + 'account/mfa',
    headers: { authorization: 'Bearer ' + result.credential.token } })).json().methods, ['email']);

  // The first factor must also be confirmed before changing any other factor.
  advance(61000);
  const step = (await manage(enable('totp'))).json();
  assert.equal(step.status, 'verification_required');
  await send(step.verification.id);
  const setup = (await manage({ action: 'enable', method: 'totp',
    secondFactor: codeInput(step.verification.id, lastEmail().code) })).json().setup;
  assert.ok(setup.qrDataUrl.startsWith('data:image/png;base64,'));
  const authenticator = new TOTP({ secret: setup.secret });
  const otp = () => authenticator.generate({ timestamp: clock() });
  const confirm = await manage({ action: 'confirm', ...codeInput(setup.id, otp(), 'totp') });
  assert.deepEqual(confirm.json().methods, ['email','totp']);
  const web = await signedWebLogin();
  const waiting = await web.finish({ username: email, password });
  assert.equal(waiting.headers['set-cookie'], undefined);
  const verification = waiting.json().verification;
  const answer = () => web.finish({ secondFactor: codeInput(verification.id, otp(), 'totp') });
  assert.equal((await answer()).json().code, 'ragent_mfa_invalid');
  advance(30000);
  const loggedIn = await answer();
  assert.equal(loggedIn.json().account.accountId, account.account.accountId);
  assert.notEqual((await answer()).statusCode, 200);

  const instance = makeEdInstance();
  const tx = 'otx_' + randomBytes(12).toString('hex');
  const issuedAt = new Date(clock()).toISOString();
  const audience = 'ragent-owner-auth-poll';
  const txStart = await post('transactions', {
    transactionId: tx, purpose: 'bind', deliveryMode: 'instance_poll', issuedAt, audience,
    instance: { instanceId: instance.instanceId, algorithm: 'ed25519', publicKey: instance.publicKey, keyFingerprint: instance.keyFingerprint },
    signature: instance.sign(buildInstanceProofMessage({
      instanceId: instance.instanceId, transactionId: tx, purpose: 'bind', returnUrl: '', issuedAt, audience,
    })),
  });
  const bootstrap = new URL(txStart.json().authUrl);
  bootstrap.searchParams.set('flow', 'ragent');
  const redirect = await invoke({ url: bootstrap.pathname + bootstrap.search });
  assert.equal(redirect.statusCode, 302);
  const phone = new URL(redirect.headers.location);
  const phonePage = await invoke({ url: phone.pathname + phone.search });
  const phoneJar = new Map();
  mergeCookies(phoneJar, phonePage.headers['set-cookie']);
  const csrf = [...phoneJar].find(([key]) => key.startsWith('ragent_owner_broker_phone_csrf_'))[1];
  const finishPhone = input => post('transactions/' + tx + '/phone-ragent-password', input,
    { origin, cookie: cookieHeader(phoneJar), 'x-ragent-csrf': csrf });
  const phonePending = (await finishPhone({ email, password })).json();
  assert.equal(phonePending.completeUrl, undefined);
  advance(30000);
  const phoneResult = await finishPhone({ secondFactor: codeInput(phonePending.verification.id, otp(), 'totp') });
  assert.ok(phoneResult.json().completeUrl);

  const authorize = async (action, method) => {
    advance(30000);
    const step = (await manage({ action, method, password })).json();
    assert.equal(step.status, 'verification_required');
    return (await manage({ action, method, secondFactor: codeInput(step.verification.id, otp(), 'totp') })).json();
  };
  if (withPasskey) await browserPasskey(origin, async browser => {
    const { setup: registration } = await authorize('enable','passkey');
    const credential = await browser.create(registration.publicKey);
    const receipt = await manage({ action: 'confirm', method: 'passkey', id: registration.id, credential });
    assert.deepEqual(receipt.json().methods, ['passkey','email','totp']);
    const access = await signedWebLogin();
    const options = (await post('ragent/passkey/options', {
      channel: 'web', transactionId: access.transactionId,
    })).json();
    const passkey = { id: options.id, credential: await browser.get(options.publicKey) };
    assert.equal((await (await signedWebLogin()).finish({ passkey })).statusCode, 410);
    const direct = await access.finish({ passkey });
    assert.equal(direct.json().account.accountId, account.account.accountId);
    assert.notEqual((await access.finish({ passkey })).statusCode, 200);
    const challenge = await signedWebLogin();
    const {verification} = (await challenge.finish({ email, password })).json();
    const assertion = await browser.get(verification.publicKey);
    const complete = await challenge.finish({ secondFactor: { id: verification.id, method: 'passkey', credential: assertion } });
    assert.equal(complete.json().account.accountId, account.account.accountId);
    assert.deepEqual((await authorize('disable', 'passkey')).methods, ['email','totp']);
  });
  const expired = await signedWebLogin();
  const ticket = (await expired.finish({ email, password })).json().verification;
  advance(301000);
  assert.equal((await expired.finish({ secondFactor: codeInput(ticket.id, otp(), 'totp') })).statusCode, 410);
  assert.deepEqual((await authorize('disable', 'email')).methods, ['totp']);
  assert.deepEqual((await authorize('disable', 'totp')).methods, []);
  console.log('PASS login factor management, email, TOTP, expiry, replay, Web/Android/QR' +
    (withPasskey ? ', discoverable WebAuthn and passkey second factor' : ''));
}
