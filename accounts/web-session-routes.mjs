// Accounts HTTP routes for the same-origin Web remote control plane
// (e.g. https://app.agentoncloud.com/accounts/v1/owner-auth/web/*).
import { randomBytes } from 'node:crypto';
import {
  assertSameOriginWebRequest,
  assertWebLoginCsrf,
  buildClearWebLoginCookies,
  buildClearWebSessionCookies,
  buildWebLoginCookies,
  buildWebSessionCookies,
  computeWebCsrfToken,
  readWebLoginStateCookie,
  resolveWebSessionCredential,
} from './web-session-cookie.mjs';

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function jsonResponse(res, statusCode, value, headers = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    ...headers,
  });
  res.end(JSON.stringify(value));
}

async function readJsonBody(req, limit = 64 * 1024) {
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw Object.assign(new Error('Request body is too large'), { statusCode: 413 });
    chunks.push(Buffer.from(chunk));
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

export async function handleWebSessionRoutes({
  req,
  res,
  pathname,
  broker,
  publicBaseUrl,
  allowedWebOrigins = [],
  googleWebClientId = '',
  webCsrfSecret,
  webRemoteEnabled = true,
  allowInsecurePublicBaseUrl = false,
  audit = () => {},
}) {
  if (!webRemoteEnabled || !broker || !webCsrfSecret) return false;
  let baseUrl;
  try {
    baseUrl = new URL(trimString(publicBaseUrl).replace(/\/$/, ''));
    if ((baseUrl.protocol !== 'https:' && !allowInsecurePublicBaseUrl)
      || baseUrl.username || baseUrl.password || baseUrl.hash || baseUrl.search) {
      return false;
    }
  } catch {
    return false;
  }
  const qIndex = pathname.indexOf('?');
  const requestPath = qIndex >= 0 ? pathname.slice(0, qIndex) : pathname;
  const basePath = baseUrl.pathname.replace(/\/+$/, '');
  const path = basePath && basePath !== '/' && requestPath.startsWith(`${basePath}/`)
    ? requestPath.slice(basePath.length)
    : requestPath;
  if (!path.startsWith('/v1/owner-auth/web/')) return false;

  const secureCookie = baseUrl.protocol === 'https:';

  try {
    if (path === '/v1/owner-auth/web/session/challenge' && req.method === 'POST') {
      assertSameOriginWebRequest(req, publicBaseUrl, { requireOriginHeader: true, allowedWebOrigins });
      await readJsonBody(req);
      const browserState = randomBytes(24).toString('base64url');
      const csrfToken = randomBytes(24).toString('base64url');
      const challenge = await broker.createWebSessionChallenge({ browserState, csrfToken });
      jsonResponse(
        res,
        201,
        {
          challengeId: challenge.challengeId,
          nonce: challenge.nonce,
          expiresAt: challenge.expiresAt,
          csrfToken,
          googleClientId: trimString(googleWebClientId) || null,
          googleEnabled: Boolean(trimString(googleWebClientId)),
          passwordEnabled: broker.canSignInPasswordAccounts === true,
          ragentPasswordEnabled: broker.canSignInRagentAccounts === true,
          passkeyEnabled: broker.canUsePasskey === true,
          registrationEnabled: broker.canRegisterRagentAccounts === true,
        },
        {
          'Set-Cookie': buildWebLoginCookies({
            challengeId: challenge.challengeId,
            browserState,
            csrfToken,
            secure: secureCookie,
          }),
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/session/google' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const completed = await broker.completeWebGoogleSession({
        challengeId,
        browserState,
        idToken: body?.idToken,
        device: body?.device,
        signature: body?.signature,
      });
      if (completed.status === 'binding_required') {
        jsonResponse(res, 200, completed);
        return true;
      }
      const csrfToken = computeWebCsrfToken(webCsrfSecret, completed.rawCredential);
      const maxAgeSeconds = Math.max(60, Math.floor((Date.parse(completed.expiresAt) - Date.now()) / 1000));
      jsonResponse(
        res,
        200,
        {
          authenticated: true,
          registrationState: 'session_established',
          csrfToken,
          accountOpaqueId: completed.accountOpaqueId,
          account: {
            accountId: completed.accountId,
            accountOpaqueId: completed.accountOpaqueId,
            email: completed.email,
            displayName: completed.displayName,
            plan: completed.plan,
          },
          device: {
            deviceId: completed.deviceId,
            keyFingerprint: completed.keyFingerprint,
            alias: completed.alias,
            platform: 'web',
          },
          credential: {
            credentialId: completed.credentialId,
            expiresAt: completed.expiresAt,
          },
        },
        {
          'Set-Cookie': [
            ...buildClearWebLoginCookies({ secure: secureCookie }),
            ...buildWebSessionCookies({
              rawCredential: completed.rawCredential,
              csrfToken,
              secure: secureCookie,
              maxAgeSeconds,
            }),
          ],
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/session/password' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const completed = await broker.completeWebPasswordSession({
        challengeId,
        browserState,
        username: body?.username,
        email: body?.email,
        password: body?.password,
        secondFactor: body?.secondFactor,
        passkey: body?.passkey,
        device: body?.device,
        signature: body?.signature,
      });
      if (completed.status === 'verification_required' || completed.status === 'binding_required') {
        jsonResponse(res, 200, completed);
        return true;
      }
      const csrfToken = computeWebCsrfToken(webCsrfSecret, completed.rawCredential);
      const maxAgeSeconds = Math.max(60, Math.floor((Date.parse(completed.expiresAt) - Date.now()) / 1000));
      jsonResponse(
        res,
        200,
        {
          authenticated: true,
          registrationState: 'session_established',
          csrfToken,
          accountOpaqueId: completed.accountOpaqueId,
          account: {
            accountId: completed.accountId,
            accountOpaqueId: completed.accountOpaqueId,
            email: completed.email,
            displayName: completed.displayName,
            plan: completed.plan,
          },
          device: {
            deviceId: completed.deviceId,
            keyFingerprint: completed.keyFingerprint,
            alias: completed.alias,
            platform: 'web',
          },
          credential: {
            credentialId: completed.credentialId,
            expiresAt: completed.expiresAt,
          },
        },
        {
          'Set-Cookie': [
            ...buildClearWebLoginCookies({ secure: secureCookie }),
            ...buildWebSessionCookies({
              rawCredential: completed.rawCredential,
              csrfToken,
              secure: secureCookie,
              maxAgeSeconds,
            }),
          ],
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/register/send-code' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const result = await broker.sendRagentEmailCode({
        email: body?.email,
        purpose: 'register',
        locale: trimString(body?.locale || req?.headers?.['accept-language']),
        requestIp: trimString(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/web/register/complete' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const completed = await broker.registerRagentWebSession({
        challengeId,
        browserState,
        email: body?.email,
        code: body?.code,
        password: body?.password,
        displayName: body?.displayName,
        device: body?.device,
        signature: body?.signature,
      });
      if (completed.status === 'binding_required') {
        jsonResponse(res, 201, completed);
        return true;
      }
      const csrfToken = computeWebCsrfToken(webCsrfSecret, completed.rawCredential);
      const maxAgeSeconds = Math.max(60, Math.floor((Date.parse(completed.expiresAt) - Date.now()) / 1000));
      jsonResponse(
        res,
        201,
        {
          authenticated: true,
          registrationState: 'session_established',
          csrfToken,
          accountOpaqueId: completed.accountOpaqueId,
          account: {
            accountId: completed.accountId,
            accountOpaqueId: completed.accountOpaqueId,
            email: completed.email,
            displayName: completed.displayName,
            plan: completed.plan,
          },
          device: {
            deviceId: completed.deviceId,
            keyFingerprint: completed.keyFingerprint,
            alias: completed.alias,
            platform: 'web',
          },
          credential: {
            credentialId: completed.credentialId,
            expiresAt: completed.expiresAt,
          },
        },
        {
          'Set-Cookie': [
            ...buildClearWebLoginCookies({ secure: secureCookie }),
            ...buildWebSessionCookies({
              rawCredential: completed.rawCredential,
              csrfToken,
              secure: secureCookie,
              maxAgeSeconds,
            }),
          ],
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/session/probe-legacy' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const result = await broker.probeWebLegacyDevice({
        challengeId,
        browserState,
        bindingToken: body?.bindingToken,
        legacyDeviceId: body?.legacyDeviceId,
        legacyPublicKeyFingerprint: body?.legacyPublicKeyFingerprint,
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/web/session/bind' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const completed = await broker.bindWebDeviceSession({
        challengeId,
        browserState,
        bindingToken: body?.bindingToken,
        device: body?.device,
        signature: body?.signature,
      });
      const csrfToken = computeWebCsrfToken(webCsrfSecret, completed.rawCredential);
      const maxAgeSeconds = Math.max(60, Math.floor((Date.parse(completed.expiresAt) - Date.now()) / 1000));
      jsonResponse(
        res,
        completed.registrationState === 'created_pending_binding' ? 201 : 200,
        {
          authenticated: true,
          registrationState: 'session_established',
          csrfToken,
          accountOpaqueId: completed.accountOpaqueId,
          account: {
            accountId: completed.accountId,
            accountOpaqueId: completed.accountOpaqueId,
            email: completed.email,
            displayName: completed.displayName,
            plan: completed.plan,
          },
          device: {
            deviceId: completed.deviceId,
            keyFingerprint: completed.keyFingerprint,
            alias: completed.alias,
            platform: 'web',
          },
          credential: {
            credentialId: completed.credentialId,
            expiresAt: completed.expiresAt,
          },
        },
        {
          'Set-Cookie': [
            ...buildClearWebLoginCookies({ secure: secureCookie }),
            ...buildWebSessionCookies({
              rawCredential: completed.rawCredential,
              csrfToken,
              secure: secureCookie,
              maxAgeSeconds,
            }),
          ],
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/password/reset/send-code' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const result = await broker.sendRagentEmailCode({
        email: body?.email,
        purpose: 'reset_password',
        locale: trimString(body?.locale || req?.headers?.['accept-language']),
        requestIp: trimString(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/web/password/reset/confirm' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const challengeId = trimString(body?.challengeId);
      const browserState = readWebLoginStateCookie(req, challengeId);
      const expectedCsrf = broker.peekWebLoginCsrfToken(challengeId, browserState);
      assertWebLoginCsrf(req, publicBaseUrl, expectedCsrf, { allowedWebOrigins });
      const result = await broker.resetRagentPassword({
        email: body?.email,
        code: body?.code,
        newPassword: body?.newPassword,
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/web/session/me' && req.method === 'GET') {
      assertSameOriginWebRequest(req, publicBaseUrl, { requireOriginHeader: false, allowedWebOrigins });
      const resolved = resolveWebSessionCredential(req, {
        publicBaseUrl,
        allowedWebOrigins,
        csrfSecret: webCsrfSecret,
        webRemoteEnabled,
        requireCsrf: false,
      });
      if (!resolved.credential) {
        jsonResponse(res, 401, {
          authenticated: false,
          code: 'web_session_unauthenticated',
          error: 'Web session is not authenticated.',
        });
        return true;
      }
      const info = await broker.getWebSessionInfo({ credential: resolved.credential });
      const csrfToken = resolved.source === 'web_cookie'
        ? computeWebCsrfToken(webCsrfSecret, resolved.credential)
        : '';
      jsonResponse(res, 200, {
        authenticated: true,
        ...(csrfToken ? { csrfToken } : {}),
        accountOpaqueId: info.account?.accountOpaqueId || '',
        account: info.account,
        device: info.device,
        credential: info.credential,
      });
      return true;
    }

    if (path === '/v1/owner-auth/web/session/refresh' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const resolved = resolveWebSessionCredential(req, {
        publicBaseUrl,
        allowedWebOrigins,
        csrfSecret: webCsrfSecret,
        webRemoteEnabled,
        requireCsrf: true,
      });
      if (!resolved.credential) {
        jsonResponse(res, 401, { code: 'web_session_unauthenticated', error: 'Web session is not authenticated.' });
        return true;
      }
      const info = await broker.getWebSessionInfo({ credential: resolved.credential });
      const refreshed = await broker.refreshAccountSession({
        credentialId: info.credential.credentialId,
        deviceId: info.device.deviceId,
        requestId: body?.requestId,
        issuedAt: body?.issuedAt,
        nonce: body?.nonce,
        signature: body?.signature,
      });
      const newRawCredential = refreshed.credential.token;
      const csrfToken = computeWebCsrfToken(webCsrfSecret, newRawCredential);
      const maxAgeSeconds = Math.max(60, Math.floor((Date.parse(refreshed.credential.expiresAt) - Date.now()) / 1000));
      jsonResponse(
        res,
        200,
        {
          authenticated: true,
          csrfToken,
          accountOpaqueId: refreshed.accountOpaqueId || '',
          device: {
            deviceId: refreshed.deviceId,
            keyFingerprint: refreshed.keyFingerprint,
          },
          credential: {
            credentialId: refreshed.credential.credentialId,
            expiresAt: refreshed.credential.expiresAt,
          },
        },
        {
          'Set-Cookie': buildWebSessionCookies({
            rawCredential: newRawCredential,
            csrfToken,
            secure: secureCookie,
            maxAgeSeconds,
          }),
        },
      );
      return true;
    }

    if (path === '/v1/owner-auth/web/session/logout' && req.method === 'POST') {
      await readJsonBody(req);
      const resolved = resolveWebSessionCredential(req, {
        publicBaseUrl,
        allowedWebOrigins,
        csrfSecret: webCsrfSecret,
        webRemoteEnabled,
        requireCsrf: true,
      });
      if (resolved.credential) {
        try {
          await broker.logoutAccountSession({ credential: resolved.credential });
        } catch (error) {
          if (error?.statusCode !== 401 && error?.statusCode !== 403) throw error;
        }
      }
      jsonResponse(
        res,
        200,
        { ok: true, authenticated: false },
        {
          'Set-Cookie': [
            ...buildClearWebLoginCookies({ secure: secureCookie }),
            ...buildClearWebSessionCookies({ secure: secureCookie }),
          ],
        },
      );
      return true;
    }

    return false;
  } catch (error) {
    const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
    const code = typeof error?.code === 'string' ? error.code : 'web_session_error';
    audit({ event: 'web_session.error', path, statusCode, code });
    const clearCookies = statusCode === 401 && path === '/v1/owner-auth/web/session/me'
      ? { 'Set-Cookie': buildClearWebSessionCookies({ secure: secureCookie }) }
      : {};
    const recoveryAction = trimString(error?.recoveryAction);
    const retryAfterSeconds = Number.isSafeInteger(error?.retryAfterSeconds) && error.retryAfterSeconds > 0
      ? error.retryAfterSeconds : null;
    if (retryAfterSeconds) {
      clearCookies['Retry-After'] = String(retryAfterSeconds);
    }
    jsonResponse(
      res,
      statusCode,
      {
        error: statusCode >= 500 ? 'Web session service failure.' : (error?.message || 'Request rejected.'),
        code,
        ...(recoveryAction ? { recoveryAction } : {}),
        ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
      },
      clearCookies,
    );
    return true;
  }
}
