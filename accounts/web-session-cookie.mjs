// Web control-plane session cookie & CSRF helpers for Accounts.
// The HttpOnly session cookie carries the opaque `rac_` credential so frontend
// JS never reads or stores long-lived account credentials in Web Storage.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const WEB_SESSION_COOKIE_NAME = 'ragent_web_session';
export const WEB_CSRF_COOKIE_NAME = 'ragent_web_csrf';
export const WEB_LOGIN_STATE_COOKIE_NAME = 'ragent_web_login_state';
export const WEB_LOGIN_CSRF_COOKIE_NAME = 'ragent_web_login_csrf';

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function sha256Hex(value) {
  return createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function safeEqualText(left, right) {
  const a = Buffer.from(trimString(left), 'utf8');
  const b = Buffer.from(trimString(right), 'utf8');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function deriveWebCsrfSecret(keyRing) {
  const primary = keyRing?.keys?.[keyRing?.primaryKid];
  const material = trimString(primary?.privateKey || keyRing?.primaryKid || '');
  if (!material) throw new Error('Signing key ring is required to derive web CSRF secret');
  return createHash('sha256').update(`ragent-web-csrf-v1\n${material}`, 'utf8').digest();
}

export function deriveAccountOpaqueSecret(keyRing) {
  const primary = keyRing?.keys?.[keyRing?.primaryKid];
  const material = trimString(primary?.privateKey || keyRing?.primaryKid || '');
  if (!material) throw new Error('Signing key ring is required to derive account opaque secret');
  return createHash('sha256').update(`ragent-account-opaque-v1\n${material}`, 'utf8').digest();
}

export function computeWebCsrfToken(csrfSecret, rawCredential) {
  const token = trimString(rawCredential);
  if (!csrfSecret || !token) return '';
  return createHmac('sha256', csrfSecret)
    .update(`ragent-web-session-csrf-v1\n${sha256Hex(token)}`, 'utf8')
    .digest('base64url');
}

export function parseCookies(req) {
  const result = new Map();
  for (const part of trimString(req?.headers?.cookie).split(';')) {
    const index = part.indexOf('=');
    if (index > 0) result.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return result;
}

export function bearerCredential(req) {
  const authorization = trimString(req?.headers?.authorization);
  const matched = /^Bearer[ \t]+([^ \t]+)$/i.exec(authorization);
  return matched ? trimString(matched[1]) : '';
}

function cookieSecurityAttributes(secure) {
  return `${secure ? 'Secure; ' : ''}SameSite=Lax; Path=/`;
}

export function buildWebSessionCookies({ rawCredential, csrfToken, secure = true, maxAgeSeconds = 24 * 60 * 60 }) {
  const maxAge = Math.max(60, Math.floor(Number(maxAgeSeconds) || 24 * 60 * 60));
  const attrs = cookieSecurityAttributes(secure);
  return [
    `${WEB_SESSION_COOKIE_NAME}=${encodeURIComponent(rawCredential)}; HttpOnly; ${attrs}; Max-Age=${maxAge}`,
    `${WEB_CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; ${attrs}; Max-Age=${maxAge}`,
  ];
}

export function buildClearWebSessionCookies({ secure = true } = {}) {
  const attrs = cookieSecurityAttributes(secure);
  return [
    `${WEB_SESSION_COOKIE_NAME}=; HttpOnly; ${attrs}; Max-Age=0`,
    `${WEB_CSRF_COOKIE_NAME}=; ${attrs}; Max-Age=0`,
  ];
}

export function buildWebLoginCookies({ challengeId, browserState, csrfToken, secure = true, maxAgeSeconds = 10 * 60 }) {
  const maxAge = Math.max(60, Math.floor(Number(maxAgeSeconds) || 10 * 60));
  const attrs = cookieSecurityAttributes(secure);
  return [
    `${WEB_LOGIN_STATE_COOKIE_NAME}=${encodeURIComponent(challengeId)}.${encodeURIComponent(browserState)}; HttpOnly; ${attrs}; Max-Age=${maxAge}`,
    `${WEB_LOGIN_CSRF_COOKIE_NAME}=${encodeURIComponent(csrfToken)}; ${attrs}; Max-Age=${maxAge}`,
  ];
}

export function buildClearWebLoginCookies({ secure = true } = {}) {
  const attrs = cookieSecurityAttributes(secure);
  return [
    `${WEB_LOGIN_STATE_COOKIE_NAME}=; HttpOnly; ${attrs}; Max-Age=0`,
    `${WEB_LOGIN_CSRF_COOKIE_NAME}=; ${attrs}; Max-Age=0`,
  ];
}

export function readWebLoginStateCookie(req, expectedChallengeId) {
  const raw = parseCookies(req).get(WEB_LOGIN_STATE_COOKIE_NAME) || '';
  const dot = raw.indexOf('.');
  if (dot < 1) return '';
  try {
    const challengeId = decodeURIComponent(raw.slice(0, dot));
    const state = decodeURIComponent(raw.slice(dot + 1));
    return challengeId === trimString(expectedChallengeId) ? state : '';
  } catch {
    return '';
  }
}

export function readWebSessionCookie(req) {
  const raw = parseCookies(req).get(WEB_SESSION_COOKIE_NAME) || '';
  if (!raw) return '';
  try {
    const decoded = decodeURIComponent(raw);
    return /^rac_[A-Za-z0-9_-]{32,}$/.test(decoded) ? decoded : '';
  } catch {
    return '';
  }
}

export function normalizeAllowedWebOrigins(publicBaseUrl, extraOrigins = []) {
  const allowed = new Set();
  const add = (value) => {
    const raw = trimString(value);
    if (!raw) return;
    try {
      const parsed = new URL(raw);
      if (['https:', 'http:'].includes(parsed.protocol)) allowed.add(parsed.origin);
    } catch {}
  };
  add(publicBaseUrl);
  const list = Array.isArray(extraOrigins)
    ? extraOrigins
    : String(extraOrigins || '').split(',');
  for (const item of list) add(item);
  return allowed;
}

export function assertSameOriginWebRequest(req, publicBaseUrl, { requireOriginHeader = false, allowedWebOrigins = [] } = {}) {
  const allowed = normalizeAllowedWebOrigins(publicBaseUrl, allowedWebOrigins);
  if (allowed.size === 0) {
    throw Object.assign(new Error('Invalid public base URL.'), { code: 'web_origin_invalid', statusCode: 403 });
  }
  const secFetchSite = trimString(req?.headers?.['sec-fetch-site']).toLowerCase();
  if (secFetchSite === 'cross-site') {
    throw Object.assign(new Error('Cross-site request is not allowed.'), { code: 'web_origin_invalid', statusCode: 403 });
  }
  const origin = trimString(req?.headers?.origin);
  if (origin) {
    if (!allowed.has(origin)) {
      throw Object.assign(new Error('Request origin does not match allowed Accounts web origin.'), { code: 'web_origin_invalid', statusCode: 403 });
    }
    return;
  }
  if (requireOriginHeader) {
    throw Object.assign(new Error('Origin header is required.'), { code: 'web_origin_invalid', statusCode: 403 });
  }
}

export function assertWebLoginCsrf(req, publicBaseUrl, expectedCsrfToken, { allowedWebOrigins = [] } = {}) {
  assertSameOriginWebRequest(req, publicBaseUrl, { requireOriginHeader: true, allowedWebOrigins });
  const cookies = parseCookies(req);
  let cookieCsrf = '';
  try {
    cookieCsrf = decodeURIComponent(cookies.get(WEB_LOGIN_CSRF_COOKIE_NAME) || '');
  } catch {
    cookieCsrf = '';
  }
  const headerCsrf = trimString(req?.headers?.['x-ragent-csrf']);
  if (!safeEqualText(cookieCsrf, expectedCsrfToken) || !safeEqualText(headerCsrf, expectedCsrfToken)) {
    throw Object.assign(new Error('Invalid web login CSRF token.'), { code: 'web_csrf_invalid', statusCode: 403 });
  }
}

export function resolveWebSessionCredential(
  req,
  {
    publicBaseUrl,
    allowedWebOrigins = [],
    csrfSecret,
    webRemoteEnabled = true,
    requireCsrf = false,
    allowBodyCsrf = false,
    bodyCsrfToken = '',
  } = {},
) {
  const bearer = bearerCredential(req);
  if (bearer) return { credential: bearer, source: 'bearer' };
  if (!webRemoteEnabled || !csrfSecret) return { credential: '', source: 'none' };
  const cookieCredential = readWebSessionCookie(req);
  if (!cookieCredential) return { credential: '', source: 'none' };

  const method = trimString(req?.method || 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  assertSameOriginWebRequest(req, publicBaseUrl, { requireOriginHeader: isMutation, allowedWebOrigins });

  if (requireCsrf || isMutation) {
    const expectedCsrf = computeWebCsrfToken(csrfSecret, cookieCredential);
    const cookies = parseCookies(req);
    let cookieCsrf = '';
    try {
      cookieCsrf = decodeURIComponent(cookies.get(WEB_CSRF_COOKIE_NAME) || '');
    } catch {
      cookieCsrf = '';
    }
    const providedCsrf = trimString(req?.headers?.['x-ragent-csrf'])
      || (allowBodyCsrf ? trimString(bodyCsrfToken) : '');
    if (!safeEqualText(cookieCsrf, expectedCsrf) || !safeEqualText(providedCsrf, expectedCsrf)) {
      throw Object.assign(new Error('Invalid web session CSRF token.'), { code: 'web_csrf_invalid', statusCode: 403 });
    }
  }
  return { credential: cookieCredential, source: 'web_cookie' };
}
