// Accounts 服务的 owner-auth HTTP/UI adapter。
// 接入 accounts/server.mjs 时调用 handleOwnerAuthRoutes()；它不保存 OAuth secret，
// Google Identity Services 只在受控 Accounts origin 上运行。
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { deriveDesktopReplayValues, OWNER_AUTH_TRANSACTION_TTL_MS } from './owner-auth-broker.mjs';
import { resolveWebSessionCredential } from './web-session-cookie.mjs';

const OWNER_AUTH_COOKIE_MAX_AGE_SECONDS = Math.ceil(OWNER_AUTH_TRANSACTION_TTL_MS / 1000);

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function bearerCredential(req) {
  const authorization = trimString(req?.headers?.authorization);
  const matched = /^Bearer[ \t]+([^ \t]+)$/i.exec(authorization);
  return matched ? trimString(matched[1]) : '';
}

function parseCookies(req) {
  const result = new Map();
  for (const part of trimString(req?.headers?.cookie).split(';')) {
    const index = part.indexOf('=');
    if (index > 0) result.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return result;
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

function stateCookieName(kind, transactionId) {
  const suffix = createHash('sha256').update(trimString(transactionId)).digest('hex').slice(0, 24);
  return `ragent_owner_broker_${kind}_${suffix}`;
}

function clearPhoneCookies(transactionId) {
  return [
    `${stateCookieName('phone_state', transactionId)}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`,
    `${stateCookieName('phone_csrf', transactionId)}=; Secure; SameSite=Lax; Path=/; Max-Age=0`,
  ];
}

function browserCookie(transactionId, browserState) {
  return `${stateCookieName('state', transactionId)}=${encodeURIComponent(transactionId)}.${browserState}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${OWNER_AUTH_COOKIE_MAX_AGE_SECONDS}`;
}

function csrfCookie(transactionId, browserState) {
  return `${stateCookieName('csrf', transactionId)}=${browserState}; Secure; SameSite=Lax; Path=/; Max-Age=${OWNER_AUTH_COOKIE_MAX_AGE_SECONDS}`;
}

function phoneCookie(transactionId, phoneState) {
  return `${stateCookieName('phone_state', transactionId)}=${encodeURIComponent(transactionId)}.${phoneState}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${OWNER_AUTH_COOKIE_MAX_AGE_SECONDS}`;
}

function phoneCsrfCookie(transactionId, phoneState) {
  return `${stateCookieName('phone_csrf', transactionId)}=${phoneState}; Secure; SameSite=Lax; Path=/; Max-Age=${OWNER_AUTH_COOKIE_MAX_AGE_SECONDS}`;
}

function browserStateFromCookie(req, transactionId) {
  const cookies = parseCookies(req);
  const raw = cookies.get(stateCookieName('state', transactionId)) || cookies.get('ragent_owner_broker_state') || '';
  const index = raw.indexOf('.');
  if (index < 1) return '';
  try {
    return decodeURIComponent(raw.slice(0, index)) === transactionId ? raw.slice(index + 1) : '';
  } catch {
    return '';
  }
}

function phoneStateFromCookie(req, transactionId) {
  const cookies = parseCookies(req);
  const raw = cookies.get(stateCookieName('phone_state', transactionId)) || cookies.get('ragent_owner_broker_phone_state') || '';
  const index = raw.indexOf('.');
  if (index < 1) return '';
  try {
    return decodeURIComponent(raw.slice(0, index)) === transactionId ? raw.slice(index + 1) : '';
  } catch {
    return '';
  }
}

// The QR/link is already a one-time bearer. Deriving the browser state from
// that exact ticket lets a browser retry the initial GET before its cookie jar
// has committed Set-Cookie (prefetch, restore, or local HTTP) without creating
// a second phone session. The state is still sent as an HttpOnly cookie and a
// CSRF header; a different ticket cannot reproduce it.
function derivePhoneReplayState(transactionId, phoneTicket) {
  const txId = trimString(transactionId);
  const ticket = trimString(phoneTicket);
  if (!txId || !ticket) return '';
  return createHash('sha256')
    .update(`ragent-owner-auth-phone-v1\n${txId}\n${ticket}`)
    .digest('base64url');
}

// Native account-session browser handoff: same cookie/CSRF machinery as the
// transaction phone page, with the state derived from the one-time ticket the
// app received alongside its challenge.
function deriveNativePhoneReplayState(transactionId, browserTicket) {
  const txId = trimString(transactionId);
  const ticket = trimString(browserTicket);
  if (!txId || !ticket) return '';
  return createHash('sha256')
    .update(`ragent-owner-auth-native-phone-v1\n${txId}\n${ticket}`)
    .digest('base64url');
}

function hasValidPhoneCsrf(req, phoneState, publicBaseUrl, transactionId) {
  const cookies = parseCookies(req);
  const csrfCookieValue = trimString(cookies.has(stateCookieName('phone_state', transactionId))
    ? cookies.get(stateCookieName('phone_csrf', transactionId)) : cookies.get('ragent_owner_broker_phone_csrf'));
  const csrfHeader = trimString(req?.headers?.['x-ragent-csrf']);
  const origin = trimString(req?.headers?.origin);
  try {
    return (
      Boolean(phoneState) &&
      csrfCookieValue === phoneState &&
      csrfHeader === phoneState &&
      origin === new URL(publicBaseUrl).origin
    );
  } catch {
    return false;
  }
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

function scriptValue(value) {
  return JSON.stringify(String(value || '')).replace(/</g, '\\u003c');
}

function inlineScript(value) {
  return String(value || '').replace(/<\/script/gi, '<\\/script');
}

let accountPageAssets;
async function loadAccountPageAssets() {
  if (!accountPageAssets) {
    accountPageAssets = Promise.all([
      readFile(new URL('../static/m3-pages.css', import.meta.url), 'utf8'),
      readFile(new URL('../static/qr-pages.css', import.meta.url), 'utf8'),
      readFile(new URL('../static/qr-creator.min.js', import.meta.url), 'utf8'),
    ]).then(([pageStyles, qrStyles, qrCreator]) => ({ pageStyles, qrStyles, qrCreator }));
  }
  return accountPageAssets;
}

function authPageHeaders(page, cookies = []) {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${page.cspNonce}' https://accounts.google.com/gsi/client; connect-src 'self'; frame-src https://accounts.google.com; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'`,
    ...(cookies.length ? { 'Set-Cookie': cookies } : {}),
  };
}

function renderGoogleIdentityPage({
  transactionId,
  nonce,
  phoneState,
  googleWebClientId,
  credentialEndpoint,
  completionUrl,
  styles,
  demoEnabled = false,
  ragentLoginEnabled = false,
  passkeyEnabled = false,
  ragentRegistrationEnabled = false,
}) {
  const cspNonce = randomBytes(18).toString('base64');
  const safeNonce = scriptValue(nonce);
  const safePhoneState = scriptValue(phoneState);
  const safeClientId = scriptValue(googleWebClientId);
  const safeEndpoint = scriptValue(credentialEndpoint);
  const safeCompletionUrl = scriptValue(completionUrl);
  const showRagentAuth = Boolean(demoEnabled || ragentLoginEnabled || ragentRegistrationEnabled);
  const canUseEmailReset = Boolean(ragentLoginEnabled && ragentRegistrationEnabled);
  return {
    cspNonce,
    body: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf8ff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)"><title>登录 Ragent</title><style>${styles.pageStyles}\n${styles.qrStyles}\n.ragent-login-choice{display:inline-flex;align-items:center;justify-content:center;gap:10px;width:280px;max-width:100%;min-height:40px;margin-top:12px;border:1px solid #747775;border-radius:4px;background:#fff;color:#1f1f1f;font:500 14px Arial,sans-serif;cursor:pointer}.ragent-login-choice svg{width:22px;height:22px;flex:none}#ragent-auth-panel{margin-top:18px;text-align:left}#ragent-auth-panel[hidden],#demo-login[hidden],#ragent-register[hidden],#ragent-reset[hidden]{display:none}.ragent-auth-tabs{display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap}.ragent-auth-tab{flex:1;min-width:84px;padding:8px 10px;border-radius:8px;border:1px solid rgba(120,120,140,.35);background:transparent;color:inherit;cursor:pointer;font-size:13px;font-weight:600}.ragent-auth-tab[aria-selected="true"]{background:#4f6df5;border-color:#4f6df5;color:#fff}.ragent-code-row{display:flex;gap:8px;align-items:flex-end}.ragent-code-row label{flex:1}.ragent-code-btn{min-height:40px;padding:0 12px;white-space:nowrap}.ragent-auth-hint{font-size:12px;opacity:.78;margin:6px 0 0}</style></head>
<body class="qr-login-page"><main class="qr-login-shell card"><header class="qr-login-header"><h1>登录 Ragent</h1><p>选择账号登录或注册。Google 登录不会请求 Calendar、Drive 或 Gmail 权限。</p></header><section class="qr-login-body"><div id="google-button"></div>${showRagentAuth ? `<button type="button" id="ragent-login-choice" class="ragent-login-choice" aria-expanded="false" aria-controls="ragent-auth-panel"><svg viewBox="34 25 46 50" aria-hidden="true"><rect x="34" y="25" width="46" height="50" fill="#fff"/><path d="M40.9327 37.6602H67.0673V50.7504H60.568V44.2053H47.4778V70.3398H40.9327Z" fill="#0b0f17"/><path d="M68.3565 29.7956h6.5754v6.5754h-6.5754z" fill="#8ea8ff"/></svg><span>Ragent登录 / 注册</span></button><div id="ragent-auth-panel" hidden><div class="ragent-auth-tabs" role="tablist"><button type="button" class="ragent-auth-tab" data-ragent-tab="login" role="tab" aria-selected="true">登录</button>${ragentRegistrationEnabled ? '<button type="button" class="ragent-auth-tab" data-ragent-tab="register" role="tab" aria-selected="false">注册账号</button>' : ''}${canUseEmailReset ? '<button type="button" class="ragent-auth-tab" data-ragent-tab="reset" role="tab" aria-selected="false">忘记密码</button>' : ''}</div><form id="demo-login" hidden><h2>Ragent登录</h2><label>${ragentLoginEnabled ? '邮箱或账号' : '账号'} <input id="demo-username" name="username" autocomplete="username" required maxlength="254"></label><label>密码 <input id="demo-password" name="password" type="password" autocomplete="current-password" required maxlength="256"></label><button type="submit">登录</button></form>${ragentRegistrationEnabled ? '<form id="ragent-register" hidden><h2>注册 Ragent 账号</h2><label>邮箱 <input id="ragent-reg-email" name="email" type="email" autocomplete="email" required maxlength="254"></label><div class="ragent-code-row"><label>邮箱验证码 <input id="ragent-reg-code" name="code" inputmode="numeric" pattern="[0-9]{6}" required maxlength="6" placeholder="6位验证码"></label><button type="button" id="ragent-reg-send" class="ragent-code-btn">发送验证码</button></div><label>设置密码（10位以上） <input id="ragent-reg-password" name="password" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label><label>昵称（可选） <input id="ragent-reg-name" name="displayName" maxlength="80"></label><button type="submit">注册并登录</button><p class="ragent-auth-hint">新账号需通过邮箱验证码验证。</p></form>' : ''}${canUseEmailReset ? '<form id="ragent-reset" hidden><h2>重置密码</h2><label>注册邮箱 <input id="ragent-reset-email" name="email" type="email" autocomplete="email" required maxlength="254"></label><div class="ragent-code-row"><label>邮箱验证码 <input id="ragent-reset-code" name="code" inputmode="numeric" pattern="[0-9]{6}" required maxlength="6" placeholder="6位验证码"></label><button type="button" id="ragent-reset-send" class="ragent-code-btn">发送验证码</button></div><label>新密码（10位以上） <input id="ragent-reset-password" name="newPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label><button type="submit">确认重置密码</button></form>' : ''}</div>` : ''}<p id="error" class="qr-login-status" role="status" aria-live="polite"></p></section></main>
<style>
  .qr-login-body [hidden]{display:none!important}
  #phone-passkey,.phone-method,#phone-verify button{display:flex;align-items:center;justify-content:center;gap:8px;min-height:46px;border-radius:24px;padding:9px 18px;font:inherit;cursor:pointer}
  #phone-passkey{width:min(280px,100%);margin:0 auto 12px;background:#345fcf;color:white;border:0}
  #phone-verify{max-width:380px;margin:0 auto;padding:0 4px}
  #phone-verify button{margin:5px auto;border:none}
  #phone-verify .phone-method{width:100%;justify-content:space-between;border-radius:16px;padding:12px 16px;background:rgba(125,129,145,.1);color:inherit}
  .phone-method small{color:#416cd8;font-size:13px}
  #phone-verify form{margin:12px 0}#phone-verify input{width:100%;box-sizing:border-box;font-size:18px;text-align:center;padding:12px}
  #phone-verify .phone-link{background:transparent;color:inherit;font-size:15px}
  #phone-verify button:disabled,#phone-passkey:disabled{opacity:.5}
</style>
<section id="phone-verify" hidden>
  <h2>二次验证</h2>
  <p id="phone-prompt">请选择一种方式验证身份。</p>
  <div id="phone-methods">
    <button class="phone-method" data-method="passkey" type="button">通行密钥 <small>推荐</small></button>
    <button class="phone-method" data-method="email" type="button">邮箱验证码</button>
    <button class="phone-method" data-method="totp" type="button">身份验证器</button>
  </div>
  <form id="phone-code" hidden>
    <input aria-label="6 位验证码" placeholder="6 位验证码" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" required maxlength="6">
    <button class="phone-link" id="phone-send" type="button">发送验证码</button>
    <button type="submit">验证</button>
    <button class="phone-link" id="phone-other" type="button">换一种方式</button>
  </form>
  <button type="button" id="phone-cancel" class="phone-link">取消</button>
</section>
<script id="google-gsi-client" src="https://accounts.google.com/gsi/client" async></script>
<script nonce="${cspNonce}">
(function () {
  const endpoint = ${safeEndpoint};
  const csrf = ${safePhoneState};
  const completionUrl = ${safeCompletionUrl};
  const demoEnabled = ${demoEnabled ? 'true' : 'false'};
  const ragentLoginEnabled = ${ragentLoginEnabled ? 'true' : 'false'};
  const transactionId = ${scriptValue(transactionId)};
  const error = document.getElementById('error');
  function credentialErrorMessage(data) {
    const code = data && typeof data.code === 'string' ? data.code.trim() : '';
    const messages = {
      owner_auth_account_invalid: 'Google 身份校验失败，请确认账号后重试。',
      owner_auth_csrf_invalid: '授权页面已过期，请重新打开安全链接。',
      owner_auth_phone_state_invalid: '手机授权状态已过期，请重新打开安全链接。',
      owner_auth_phone_replayed: '这次授权已经使用过，请重新开始。',
      owner_auth_transaction_invalid: '授权事务已过期，请重新开始。',
      ragent_auth_email_taken: '该邮箱已注册，请直接登录或找回密码。',
      ragent_auth_email_invalid: '请输入有效的邮箱地址。',
      ragent_auth_password_invalid: '密码长度需在 10 到 256 个字符之间。',
      ragent_auth_code_invalid: '邮箱验证码不正确，请重新检查。',
      ragent_auth_code_expired: '验证码已过期，请重新发送。',
      ragent_auth_code_cooldown: '发送过于频繁，请 60 秒后再试。',
      ragent_auth_code_locked: '验证码错误次数过多，请重新发送验证码。',
      ragent_auth_credentials_invalid: '邮箱或密码错误。',
      ragent_auth_account_locked: '连续输错密码次数过多，请稍后再试或重置密码。',
      ragent_mfa_invalid: '验证未通过，请重新输入或换一种方式。',
      ragent_mfa_expired: '验证已过期，请取消后重新登录。',
      ragent_mfa_rate_limited: '操作过于频繁，请稍后重试。',
      ragent_mfa_unavailable: '此验证方式暂不可用，请换一种方式。',
    };
    if (code && messages[code]) return messages[code] + ' [' + code + ']';
    if (data && typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    if (code) return '认证未完成，请重试。 [' + code + ']';
    return '认证未完成，请重试。';
  }
  async function credential(response) {
    try {
      const result = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: {'Content-Type':'application/json','X-Ragent-CSRF': csrf}, body: JSON.stringify({idToken: response.credential}) });
      const data = await result.json();
      if (!result.ok || !data.completeUrl) throw new Error(credentialErrorMessage(data));
      location.assign(completionUrl || data.completeUrl);
    } catch (err) { error.textContent = err.message || '认证未完成，请重试。'; }
  }
  const authPanel = document.getElementById('ragent-auth-panel');
  const demoForm = document.getElementById('demo-login');
  const regForm = document.getElementById('ragent-register');
  const resetForm = document.getElementById('ragent-reset');
  const ragentChoice = document.getElementById('ragent-login-choice');
  const verification = document.getElementById('phone-verify');
  const methods = document.getElementById('phone-methods');
  const codeForm = document.getElementById('phone-code');
  const codeField = codeForm.querySelector('input');
  const sendCode = document.getElementById('phone-send');
  const prompt = document.getElementById('phone-prompt');
  const googleButton = document.getElementById('google-button');
  const heading = document.querySelector('.qr-login-header');
  const passkeyBtn = document.createElement('button');
  passkeyBtn.id = 'phone-passkey';
  passkeyBtn.type = 'button';
  passkeyBtn.textContent = '使用通行密钥登录';
  const canUsePasskey = !!(${passkeyEnabled ? 'true' : 'false'} && ragentLoginEnabled && window.PublicKeyCredential && window.isSecureContext);
  passkeyBtn.hidden = !canUsePasskey;
  googleButton.before(passkeyBtn);
  error.before(verification);
  let pending, method, sending, resendAt = 0, cooldown;
  const accountEndpoint = endpoint.slice(0, endpoint.indexOf('/transactions/')) + '/ragent/';
  async function send(target, body, signal) {
    const result = await fetch(target, {
      method: 'POST', credentials: 'same-origin', signal,
      headers: {'Content-Type':'application/json','X-Ragent-CSRF':csrf}, body:JSON.stringify(body)
    });
    const data = await result.json();
    if (!result.ok) throw new Error(credentialErrorMessage(data));
    return data;
  }
  async function assertion(publicKey, signal) {
    if (!canUsePasskey) throw new Error('请在支持通行密钥的浏览器中打开。');
    const decode = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    const encode = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer))).replaceAll('+','-').replaceAll('/','_').split('=')[0];
    const options = PublicKeyCredential.parseRequestOptionsFromJSON
      ? PublicKeyCredential.parseRequestOptionsFromJSON(publicKey) : {
        ...publicKey, challenge:decode(publicKey.challenge),
        allowCredentials:(publicKey.allowCredentials || []).map(item => ({...item,id:decode(item.id)}))
      };
    const key = await navigator.credentials.get({publicKey:options,signal});
    if (key.toJSON) return key.toJSON();
    const res = key.response;
    return {
      type:key.type,id:key.id,rawId:encode(key.rawId),clientExtensionResults:key.getClientExtensionResults(),
      response:{clientDataJSON:encode(res.clientDataJSON),authenticatorData:encode(res.authenticatorData),
        signature:encode(res.signature),userHandle:res.userHandle ? encode(res.userHandle) : null},
    };
  }
  async function requestOnce(fn) {
    if (sending) return;
    sending = new AbortController();
    const { signal } = sending;
    passkeyBtn.disabled = true;
    error.textContent = '';
    try { await fn(signal); }
    catch (err) {
      if (!signal.aborted) error.textContent = err instanceof DOMException
        ? '通行密钥操作已取消或不可用，请重试或换一种方式。' : err.message || '验证失败，请重试。';
    } finally {
      if (sending?.signal === signal) { sending = null; passkeyBtn.disabled = false; }
    }
  }
  function pickMethod() {
    clearInterval(cooldown);
    error.textContent = '';
    methods.hidden = false;
    codeForm.hidden = true;
    codeField.value = '';
    prompt.textContent = '请选择一种方式验证身份。';
    for (const item of methods.querySelectorAll('button')) item.hidden = !pending.challenge.methods.includes(item.dataset.method);
    methods.querySelector('button:not([hidden])')?.focus();
  }
  function beginVerification(challenge, email) {
    pending = {challenge,email};
    googleButton.hidden = passkeyBtn.hidden = ragentChoice.hidden = authPanel.hidden = heading.hidden = true;
    verification.hidden = false;
    pickMethod();
  }
  function cancelVerification() {
    sending?.abort();
    sending = null;
    clearInterval(cooldown);
    pending = null;
    resendAt = 0;
    verification.hidden = true;
    googleButton.hidden = ragentChoice.hidden = authPanel.hidden = heading.hidden = false;
    passkeyBtn.hidden = !canUsePasskey;
    passkeyBtn.disabled = false;
    codeField.value = '';
    selectTab('login');
  }
  document.getElementById('phone-cancel').addEventListener('click', cancelVerification);
  window.addEventListener('pagehide', () => { if (pending) cancelVerification(); else sending?.abort(); });
  document.getElementById('phone-other').addEventListener('click', () => { if (!sending) pickMethod(); });
  async function finishLogin(body, signal) {
    const data = await send(endpoint.replace('/phone-google-credential','/phone-ragent-password'),body,signal);
    if (signal.aborted) return;
    if (!data.completeUrl) throw new Error(credentialErrorMessage(data));
    location.assign(completionUrl || data.completeUrl);
  }
  passkeyBtn.addEventListener('click', () => requestOnce(async signal => {
    const options = await send(accountEndpoint+'passkey/options',{transactionId,channel:'phone'},signal);
    const credential = await assertion(options.publicKey,signal);
    await finishLogin({passkey:{id:options.id,credential}},signal);
  }));
  function tick() {
    const seconds = Math.max(0,Math.ceil((resendAt-Date.now())/1000));
    sendCode.disabled = seconds > 0;
    sendCode.textContent = seconds ? seconds+' 秒后重发' : resendAt ? '重新发送' : '发送验证码';
  }
  methods.addEventListener('click', event => {
    const button = event.target.closest('button[data-method]');
    if (!button || sending || !pending) return;
    method = button.dataset.method;
    error.textContent = '';
    if (method === 'passkey') {
      requestOnce(async signal => {
        const {email,challenge:{id,publicKey}} = pending;
        const credential = await assertion(publicKey,signal);
        await finishLogin({email,secondFactor:{id,method,credential}},signal);
      });
      return;
    }
    methods.hidden = true;
    codeForm.hidden = false;
    prompt.textContent = method === 'email' ? '请使用账号邮箱接收验证码。' : '输入身份验证器中的 6 位动态码。';
    sendCode.hidden = method !== 'email';
    if (!sendCode.hidden) { tick(); cooldown = setInterval(tick, 1000); }
    codeField.focus();
  });
  sendCode.addEventListener('click', () => requestOnce(async signal => {
    const data = await send(accountEndpoint+'mfa/email',{id:pending.challenge.id,locale:'zh-CN'},signal);
    if (signal.aborted) return;
    resendAt = Date.now() + (data.cooldownSeconds || 60) * 1000;
    tick();
    prompt.textContent = '验证码已发送，请查看邮箱。';
    codeField.focus();
  }));
  codeForm.addEventListener('submit', event => {
    event.preventDefault();
    requestOnce(async signal => {
      const { email, challenge:{id} } = pending;
      const code = codeField.value;
      codeField.value = '';
      await finishLogin({email,secondFactor:{id,method,code}},signal);
    });
  });
  const tabs = Array.from(document.querySelectorAll('[data-ragent-tab]'));
  function selectTab(tabName) {
    error.textContent = '';
    tabs.forEach((btn) => btn.setAttribute('aria-selected', btn.dataset.ragentTab === tabName ? 'true' : 'false'));
    if (demoForm) demoForm.hidden = tabName !== 'login';
    if (regForm) regForm.hidden = tabName !== 'register';
    if (resetForm) resetForm.hidden = tabName !== 'reset';
  }
  tabs.forEach((btn) => btn.addEventListener('click', () => selectTab(btn.dataset.ragentTab)));
  if (ragentChoice && authPanel) {
    const showPanel = (tabName) => {
      authPanel.hidden = false;
      ragentChoice.setAttribute('aria-expanded', 'true');
      if (tabName) selectTab(tabName);
    };
    ragentChoice.addEventListener('click', () => showPanel('login'));
    if (location.hash === '#demo-login' || location.hash === '#ragent-login') showPanel('login');
    if (location.hash === '#ragent-register' && regForm) showPanel('register');
  }
  if (demoForm) demoForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = demoForm.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    const identifier = document.getElementById('demo-username').value.trim();
    const passwordEl = document.getElementById('demo-password');
    const password = passwordEl.value;
    passwordEl.value = '';
    const useEmailRagent = ragentLoginEnabled && (identifier.includes('@') || !demoEnabled);
    const target = endpoint.replace('/phone-google-credential', useEmailRagent ? '/phone-ragent-password' : '/phone-demo-credential');
    const body = JSON.stringify(useEmailRagent ? { email: identifier, password } : { username: identifier, password });
    try {
      const result = await fetch(target, {
        method: 'POST', credentials: 'same-origin', headers: {'Content-Type':'application/json','X-Ragent-CSRF': csrf}, body });
      const data = await result.json();
      if (result.ok && data.status === 'verification_required' && useEmailRagent) {
        beginVerification(data.verification, identifier);
        return;
      }
      if (!result.ok || !data.completeUrl) throw new Error(credentialErrorMessage(data));
      location.assign(completionUrl || data.completeUrl);
    } catch (err) { error.textContent = err.message || 'Sign-in failed. Retry.'; }
    finally { button.disabled = false; }
  });
  function wireCodeSender(buttonId, emailInputId, purpose) {
    const btn = document.getElementById(buttonId);
    const input = document.getElementById(emailInputId);
    if (!btn || !input) return;
    btn.addEventListener('click', async function () {
      if (btn.disabled) return;
      error.textContent = '';
      const email = input.value.trim();
      if (!email) { error.textContent = '请先输入邮箱地址。'; return; }
      btn.disabled = true;
      try {
        const result = await fetch(endpoint.replace('/phone-google-credential', '/phone-ragent-send-code'), {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Ragent-CSRF': csrf },
          body: JSON.stringify({ email, purpose }),
        });
        const data = await result.json();
        if (!result.ok) throw new Error(credentialErrorMessage(data));
        let left = Number(data.cooldownSeconds || 60);
        btn.textContent = left + 's';
        const timer = setInterval(() => {
          left -= 1;
          if (left <= 0) { clearInterval(timer); btn.disabled = false; btn.textContent = '重新发送'; }
          else { btn.textContent = left + 's'; }
        }, 1000);
        error.textContent = '验证码已发送到您的邮箱，请查收。';
      } catch (err) {
        btn.disabled = false;
        error.textContent = err.message || '发送失败，请重试。';
      }
    });
  }
  wireCodeSender('ragent-reg-send', 'ragent-reg-email', 'register');
  wireCodeSender('ragent-reset-send', 'ragent-reset-email', 'reset_password');
  if (regForm) regForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = regForm.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    const passwordEl = document.getElementById('ragent-reg-password');
    const body = JSON.stringify({
      email: document.getElementById('ragent-reg-email').value.trim(),
      code: document.getElementById('ragent-reg-code').value.trim(),
      password: passwordEl.value,
      displayName: document.getElementById('ragent-reg-name').value.trim(),
    });
    passwordEl.value = '';
    try {
      const result = await fetch(endpoint.replace('/phone-google-credential', '/phone-ragent-register'), {
        method: 'POST', credentials: 'same-origin', headers: {'Content-Type':'application/json','X-Ragent-CSRF': csrf}, body });
      const data = await result.json();
      if (!result.ok || !data.completeUrl) throw new Error(credentialErrorMessage(data));
      location.assign(completionUrl || data.completeUrl);
    } catch (err) { error.textContent = err.message || '注册未完成，请重试。'; }
    finally { button.disabled = false; }
  });
  if (resetForm) resetForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = resetForm.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    const passwordEl = document.getElementById('ragent-reset-password');
    const resetEmail = document.getElementById('ragent-reset-email').value.trim();
    const body = JSON.stringify({
      email: resetEmail,
      code: document.getElementById('ragent-reset-code').value.trim(),
      newPassword: passwordEl.value,
    });
    passwordEl.value = '';
    try {
      const result = await fetch(endpoint.replace('/phone-google-credential', '/phone-ragent-reset'), {
        method: 'POST', credentials: 'same-origin', headers: {'Content-Type':'application/json','X-Ragent-CSRF': csrf}, body });
      const data = await result.json();
      if (!result.ok || !data.reset) throw new Error(credentialErrorMessage(data));
      selectTab('login');
      document.getElementById('demo-username').value = resetEmail;
      error.textContent = '密码已重置，请使用新密码登录。';
    } catch (err) { error.textContent = err.message || '重置密码失败，请重试。'; }
    finally { button.disabled = false; }
  });
  let initialized = false;
  function initialize() {
    if (!window.google || !google.accounts || !google.accounts.id) return;
    if (initialized) return;
    initialized = true;
    if (!${safeClientId}) return;
    google.accounts.id.initialize({ client_id: ${safeClientId}, nonce: ${safeNonce}, callback: credential, auto_select: false });
    google.accounts.id.renderButton(document.getElementById('google-button'), { theme: 'outline', size: 'large', text: 'continue_with', width: 280 });
  }
  window.ragentGoogleIdentityReady = initialize;
  const googleScript = document.getElementById('google-gsi-client');
  if (googleScript) googleScript.addEventListener('load', initialize, { once: true });
  initialize();
}());
</script>
</body></html>`,
  };
}

// Browser sign-in handoff for native account sessions (non-GMS Android):
// same GIS button, but a success marks the challenge browser-verified and
// the page tells the user to return to the app instead of redirecting.
function renderNativeIdentityPage({ transactionId, nonce, nativeState, googleWebClientId, credentialEndpoint, styles }) {
  const cspNonce = randomBytes(18).toString('base64');
  const safeNonce = scriptValue(nonce);
  const safeNativeState = scriptValue(nativeState);
  const safeTransactionId = scriptValue(transactionId);
  const safeClientId = scriptValue(googleWebClientId);
  const safeEndpoint = scriptValue(credentialEndpoint);
  return {
    cspNonce,
    body: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf8ff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)"><title>继续 Google 登录</title><style>${styles.pageStyles}\n${styles.qrStyles}</style></head>
<body class="qr-login-page"><main class="qr-login-shell card"><header class="qr-login-header"><h1>继续 Google 登录</h1><p>此操作仅确认 Ragent 账号身份。完成后请回到 Ragent 应用继续。</p></header><section class="qr-login-body"><div id="google-button"></div><p id="error" class="qr-login-status" role="status" aria-live="polite"></p></section></main>
<script id="google-gsi-client" src="https://accounts.google.com/gsi/client" async></script>
<script nonce="${cspNonce}">
(function () {
  const endpoint = ${safeEndpoint};
  const csrf = ${safeNativeState};
  const transactionId = ${safeTransactionId};
  const error = document.getElementById('error');
  const buttonHost = document.getElementById('google-button');
  function credentialErrorMessage(data) {
    const code = data && typeof data.code === 'string' ? data.code.trim() : '';
    const messages = {
      owner_auth_account_invalid: 'Google 身份校验失败，请确认账号后重试。',
      owner_auth_csrf_invalid: '授权页面已过期，请重新打开安全链接。',
      owner_auth_account_session_browser_ticket_invalid: '登录链接已失效，请在应用中重新发起登录。',
      owner_auth_account_session_expired: '登录会话已过期，请在应用中重新发起登录。',
      owner_auth_account_session_consumed: '这次登录已经完成，请直接返回 Ragent 应用。',
    };
    if (code && messages[code]) return messages[code] + ' [' + code + ']';
    if (code) return '认证未完成，请重试。 [' + code + ']';
    return '认证未完成，请重试。';
  }
  async function credential(response) {
    try {
      const result = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: {'Content-Type':'application/json','X-Ragent-CSRF': csrf}, body: JSON.stringify({transactionId, idToken: response.credential}) });
      const data = await result.json();
      if (!result.ok || !data.ok) throw new Error(credentialErrorMessage(data));
      if (buttonHost) buttonHost.textContent = '';
      error.textContent = '登录完成，请返回 Ragent 应用继续。';
    } catch (err) { error.textContent = err.message || '认证未完成，请重试。'; }
  }
  let initialized = false;
  function initialize() {
    if (!window.google || !google.accounts || !google.accounts.id) return;
    if (initialized) return;
    initialized = true;
    google.accounts.id.initialize({ client_id: ${safeClientId}, nonce: ${safeNonce}, callback: credential, auto_select: false });
    google.accounts.id.renderButton(buttonHost, { theme: 'outline', size: 'large', text: 'continue_with' });
  }
  window.ragentGoogleIdentityReady = initialize;
  const googleScript = document.getElementById('google-gsi-client');
  if (googleScript) googleScript.addEventListener('load', initialize, { once: true });
  initialize();
}());
</script>
</body></html>`,
  };
}

function renderDesktopQrPage({ transactionId, phoneUrl, statusEndpoint, deliveryGrant, styles }) {
  const cspNonce = randomBytes(18).toString('base64');
  const safeTx = scriptValue(transactionId);
  const safePhoneUrl = scriptValue(phoneUrl);
  const safeStatusEndpoint = scriptValue(statusEndpoint);
  const safeDeliveryGrant = scriptValue(deliveryGrant);
  return {
    cspNonce,
    body: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf8ff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)"><title>使用手机登录</title><style>${styles.pageStyles}\n${styles.qrStyles}</style></head>
<body class="qr-login-page"><main class="qr-login-shell card"><header class="qr-login-header"><h1>使用手机继续登录</h1><p>在手机完成 Google 登录后，这台设备会自动继续。电脑不需要访问 Google。</p></header><section class="qr-login-body"><div class="qr-login-frame" id="ownerAuthQr" role="img" aria-label="使用手机扫描此二维码继续登录"></div><div class="qr-login-status" id="ownerAuthStatus" role="status" aria-live="polite">正在准备安全链接…</div><div class="qr-login-actions"><a class="btn primary" id="ownerAuthContinue" href="${phoneUrl}">手机就在此页？直接继续登录</a><button class="btn secondary" id="ownerAuthCopy" type="button">复制手机授权链接</button></div><details class="qr-login-details" id="ownerAuthDetails"><summary>无法扫码？打开安全链接</summary><code id="ownerAuthUrl"></code></details></section></main>
<script nonce="${cspNonce}">${inlineScript(styles.qrCreator)}</script>
<script nonce="${cspNonce}">
(function () {
  const tx = ${safeTx};
  const phoneUrl = ${safePhoneUrl};
  const statusEndpoint = ${safeStatusEndpoint};
  const deliveryGrant = ${safeDeliveryGrant};
  const qr = document.getElementById('ownerAuthQr');
  const status = document.getElementById('ownerAuthStatus');
  const copy = document.getElementById('ownerAuthCopy');
  const details = document.getElementById('ownerAuthDetails');
  const url = document.getElementById('ownerAuthUrl');
  const storageKey = 'ragent_owner_auth_delivery_' + tx;
  try { sessionStorage.setItem(storageKey, deliveryGrant); } catch {}
  if (url) url.textContent = phoneUrl;
  if (qr && window.QrCreator && window.QrCreator.render) {
    window.QrCreator.render({ text: phoneUrl, size: 260, ecLevel: 'M', radius: 0, quiet: 2 }, qr);
  } else if (qr) {
    qr.textContent = '二维码不可用，请使用下方安全链接。';
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(phoneUrl);
      copy.textContent = '链接已复制';
      window.setTimeout(function () { copy.textContent = '复制手机授权链接'; }, 1600);
    } catch {
      if (details) details.open = true;
      if (status) status.textContent = '无法自动复制，请打开下方安全链接。';
    }
  }
  async function poll() {
    try {
      const response = await fetch(statusEndpoint, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data && data.error ? data.error : '登录链接已失效，请返回 Ragent 后重试。');
      if (data.status === 'completed' && data.returnUrl) {
        const target = new URL(data.returnUrl);
        target.searchParams.set('grant', deliveryGrant);
        location.replace(target.toString());
        return;
      }
      if (status) status.textContent = '等待手机完成 Google 登录…';
      window.setTimeout(poll, 1800);
    } catch (error) {
      if (status) status.textContent = error && error.message ? error.message : '登录状态暂不可用，请稍后重试。';
    }
  }
  copy && copy.addEventListener('click', function () { void copyLink(); });
  poll();
}());
</script></body></html>`,
  };
}

function renderDesktopPollPage({ transactionId, phoneUrl, statusEndpoint, styles }) {
  const cspNonce = randomBytes(18).toString('base64');
  const safeTx = scriptValue(transactionId);
  const safePhoneUrl = scriptValue(phoneUrl);
  const safeStatusEndpoint = scriptValue(statusEndpoint);
  return {
    cspNonce,
    body: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf8ff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)"><title>使用手机登录</title><style>${styles.pageStyles}\n${styles.qrStyles}</style></head>
<body class="qr-login-page"><main class="qr-login-shell card"><header class="qr-login-header"><h1>使用手机继续登录</h1><p>在手机完成 Google 登录后，这台电脑会自动完成登录。电脑不需要访问 Google，也不需要公网地址。</p></header><section class="qr-login-body"><div class="qr-login-frame" id="ownerAuthQr" role="img" aria-label="使用手机扫描此二维码继续登录"></div><div class="qr-login-status" id="ownerAuthStatus" role="status" aria-live="polite">正在准备安全链接…</div><div class="qr-login-actions"><a class="btn primary" id="ownerAuthContinue" href="${phoneUrl}">手机就在此页？直接继续登录</a><button class="btn secondary" id="ownerAuthCopy" type="button">复制手机授权链接</button></div><details class="qr-login-details" id="ownerAuthDetails"><summary>无法扫码？打开安全链接</summary><code id="ownerAuthUrl"></code></details></section></main>
<script nonce="${cspNonce}">${inlineScript(styles.qrCreator)}</script>
<script nonce="${cspNonce}">
(function () {
  const phoneUrl = ${safePhoneUrl};
  const statusEndpoint = ${safeStatusEndpoint};
  const qr = document.getElementById('ownerAuthQr');
  const status = document.getElementById('ownerAuthStatus');
  const copy = document.getElementById('ownerAuthCopy');
  const details = document.getElementById('ownerAuthDetails');
  const url = document.getElementById('ownerAuthUrl');
  if (url) url.textContent = phoneUrl;
  if (qr && window.QrCreator && window.QrCreator.render) {
    window.QrCreator.render({ text: phoneUrl, size: 260, ecLevel: 'M', radius: 0, quiet: 2 }, qr);
  } else if (qr) {
    qr.textContent = '二维码不可用，请使用下方安全链接。';
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(phoneUrl);
      copy.textContent = '链接已复制';
      window.setTimeout(function () { copy.textContent = '复制手机授权链接'; }, 1600);
    } catch {
      if (details) details.open = true;
      if (status) status.textContent = '无法自动复制，请打开下方安全链接。';
    }
  }
  async function poll() {
    try {
      const response = await fetch(statusEndpoint, { credentials: 'same-origin', cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data && data.error ? data.error : '登录链接已失效，请返回 Ragent 后重试。');
      if (data.status === 'completed') {
        if (status) status.textContent = '电脑正在自动完成登录，请稍候…';
        window.setTimeout(poll, 5000);
        return;
      }
      if (status) status.textContent = '等待手机完成 Google 登录…';
      window.setTimeout(poll, 1800);
    } catch (error) {
      if (status) status.textContent = error && error.message ? error.message : '登录状态暂不可用，请稍后重试。';
      window.setTimeout(poll, 3000);
    }
  }
  copy && copy.addEventListener('click', function () { void copyLink(); });
  poll();
}());
</script></body></html>`,
  };
}

function renderPhoneCompletionPage({ transactionId, statusEndpoint, styles }) {
  const cspNonce = randomBytes(18).toString('base64');
  const safeTx = scriptValue(transactionId);
  const safeStatusEndpoint = scriptValue(statusEndpoint);
  return {
    cspNonce,
    body: `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#faf8ff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121318" media="(prefers-color-scheme: dark)"><title>登录已确认</title><style>${styles.pageStyles}\n${styles.qrStyles}</style></head>
<body class="qr-complete-page"><main class="qr-complete-shell card"><header class="qr-complete-header"><div class="qr-complete-icon" aria-hidden="true">✓</div><h1>手机登录已确认</h1><p id="ownerAuthCompleteStatus">请返回显示二维码的设备；它会自动继续登录。</p></header></main>
<script nonce="${cspNonce}">
(function () {
  const tx = ${safeTx};
  const endpoint = ${safeStatusEndpoint};
  const status = document.getElementById('ownerAuthCompleteStatus');
  const grant = (function () { try { return sessionStorage.getItem('ragent_owner_auth_delivery_' + tx) || ''; } catch { return ''; } }());
  if (!grant) return;
  fetch(endpoint, { credentials: 'same-origin', cache: 'no-store' }).then(function (response) {
    return response.json().then(function (data) { return { response: response, data: data }; });
  }).then(function (result) {
    if (!result.response.ok || result.data.status !== 'completed' || !result.data.returnUrl) return;
    const target = new URL(result.data.returnUrl);
    target.searchParams.set('grant', grant);
    if (status) status.textContent = '正在完成此设备的登录…';
    location.replace(target.toString());
  }).catch(function () {});
}());
</script></body></html>`,
  };
}

// broker = createOwnerAuthBroker(...), publicBaseUrl = Accounts 的固定 HTTPS origin/path。
// verifyGoogleCredential 由 broker 注入，故本层永远看不到 Google OAuth client secret。
export async function handleOwnerAuthRoutes({
  req,
  res,
  pathname,
  broker,
  publicBaseUrl,
  allowedWebOrigins = [],
  googleWebClientId,
  webCsrfSecret = null,
  webRemoteEnabled = true,
  allowInsecurePublicBaseUrl = false,
  audit = () => {},
}) {
  const resolveAccountCredential = (options = {}) => resolveWebSessionCredential(req, {
    publicBaseUrl,
    allowedWebOrigins,
    csrfSecret: webCsrfSecret,
    webRemoteEnabled,
    ...options,
  }).credential;
  const base = trimString(publicBaseUrl).replace(/\/$/, '');
  let baseUrl;
  try {
    baseUrl = new URL(base);
    if (
      (baseUrl.protocol !== 'https:' && !allowInsecurePublicBaseUrl) ||
      baseUrl.username ||
      baseUrl.password ||
      baseUrl.hash ||
      baseUrl.search
    )
      throw new Error('invalid base');
  } catch {
    return false;
  }
  if (!broker) return false;
  const qIndex = pathname.indexOf('?');
  const requestPath = qIndex >= 0 ? pathname.slice(0, qIndex) : pathname;
  const basePath = baseUrl.pathname.replace(/\/+$/, '');
  // 反代可能保留或剥掉 PUBLIC_BASE_URL 的路径前缀：两种形式都接受。
  const path =
    basePath && basePath !== '/' && requestPath.startsWith(`${basePath}/`)
      ? requestPath.slice(basePath.length)
      : requestPath;
  const query = new URLSearchParams(qIndex >= 0 ? pathname.slice(qIndex + 1) : '');
  if (!path) return false;
  const isNativeApi = path.startsWith('/v1/owner-auth/native/');
  const isRagentAuthApi = ['/v1/owner-auth/ragent/capabilities', '/v1/owner-auth/ragent/email/send-code',
    '/v1/owner-auth/ragent/password/reset', '/v1/owner-auth/ragent/passkey/options', '/v1/owner-auth/ragent/mfa/email',
    '/v1/owner-auth/account/mfa'].includes(path);
  const isDemoStatusApi = path === '/v1/owner-auth/demo-status';
  const isDiscoveryApi = path === '/v1/owner-auth/discovery';
  const isBindingAuthorityApi = path === '/v1/owner-auth/instances/authority';
  const isWorkspaceAuthorityApi = path === '/v1/owner-auth/instances/workspace-authority';
  const isInstanceAccessGrantApi = path === '/v1/owner-auth/instances/access-grants';
  const isTurnConnectionApi = ['/v1/owner-auth/turn/connections/reserve', '/v1/owner-auth/turn/connections/release', '/v1/owner-auth/turn/connections/handoff/commit'].includes(path);
  const isProviderSyncApi = path === '/v1/owner-auth/provider-sync/authorize';
  const isAccountSyncCatalogApi = /^\/v1\/owner-auth\/sync\/catalog\/[^/]+$/.test(path);
  const isAccountJoinApi = path === '/v1/owner-auth/account-intents'
    || /^\/v1\/owner-auth\/account-intents\/[^/]+\/(complete|authorize)$/.test(path);
  const isAccountRendezvousApi = path === '/v1/owner-auth/rendezvous'
    || path === '/v1/owner-auth/rendezvous/inbox'
    || /^\/v1\/owner-auth\/rendezvous\/[^/]+\/(poll|grant|complete|result)$/.test(path);
  const isAccountDirectoryApi = ['/v1/owner-auth/account/devices', '/v1/owner-auth/account/usage',
    '/v1/owner-auth/account/session/logout', '/v1/owner-auth/account/turn/connections',
    '/v1/owner-auth/account/turn/connections/release'].includes(path)
    || /^\/v1\/owner-auth\/account\/devices\/[^/]+\/(rename|revoke)$/.test(path);
  const isAccountFileUploadQuotaApi = /^\/v1\/owner-auth\/instances\/uploads\/(policy|reserve|complete|release)$/.test(path);
  const isRagentAuthFlow = (path.startsWith('/owner/google') || path.startsWith('/v1/owner-auth/transactions'))
    && (broker.canSignInPasswordAccounts === true || broker.canRegisterRagentAccounts === true);
  if (!trimString(googleWebClientId) && !isNativeApi && !isRagentAuthApi && !isRagentAuthFlow && !isDemoStatusApi && !isDiscoveryApi && !isBindingAuthorityApi && !isWorkspaceAuthorityApi && !isInstanceAccessGrantApi && !isTurnConnectionApi && !isAccountJoinApi && !isAccountRendezvousApi && !isProviderSyncApi && !isAccountSyncCatalogApi && !isAccountDirectoryApi && !isAccountFileUploadQuotaApi) return false;

  try {
    if (isDemoStatusApi && req.method === 'GET') {
      jsonResponse(res, 200, {
        status: broker.demoSignInStatus || 'unavailable',
        ragentPasswordEnabled: broker.canSignInRagentAccounts === true,
        registrationEnabled: broker.canRegisterRagentAccounts === true,
      });
      return true;
    }
    if (path === '/v1/owner-auth/ragent/capabilities' && req.method === 'GET') {
      jsonResponse(res, 200, {
        passwordLoginEnabled: broker.canSignInRagentAccounts === true,
        passkeyEnabled: broker.canUsePasskey === true,
        registrationEnabled: broker.canRegisterRagentAccounts === true,
        demoEnabled: broker.canSignInDemoInstances === true,
        googleEnabled: Boolean(trimString(googleWebClientId)),
      });
      return true;
    }
    if (path === '/v1/owner-auth/ragent/passkey/options' && req.method === 'POST') {
      jsonResponse(res, 200, await broker.createPasskeyOptions(await readJsonBody(req)));
      return true;
    }
    if (path === '/v1/owner-auth/ragent/mfa/email' && req.method === 'POST') {
      jsonResponse(res, 200, await broker.sendLoginFactorEmail(await readJsonBody(req)));
      return true;
    }
    if (path === '/v1/owner-auth/account/mfa' && ['GET','POST'].includes(req.method)) {
      const mutation = req.method === 'POST';
      const credential = resolveAccountCredential({ requireCsrf: mutation });
      const input = mutation ? await readJsonBody(req) : null;
      jsonResponse(res, 200, await broker.manageLoginFactors({ credential, input }));
      return true;
    }
    if (path === '/v1/owner-auth/ragent/email/send-code' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.sendRagentEmailCode({
        email: body?.email,
        purpose: body?.purpose,
        locale: trimString(body?.locale || req?.headers?.['accept-language']),
        requestIp: trimString(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress),
      });
      jsonResponse(res, 200, result);
      return true;
    }
    if (path === '/v1/owner-auth/ragent/password/reset' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.resetRagentPassword({
        email: body?.email,
        code: body?.code,
        newPassword: body?.newPassword,
      });
      jsonResponse(res, 200, result);
      return true;
    }
    if (isBindingAuthorityApi && req.method === 'POST') {
      const result = await broker.readBindingAuthority(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }
    if (isWorkspaceAuthorityApi && req.method === 'POST') {
      const result = await broker.readWorkspaceAuthority(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }
    if (isAccountFileUploadQuotaApi && req.method === 'POST') {
      const method = path.endsWith('/policy') ? broker.getAccountFileUploadPolicy
        : path.endsWith('/reserve') ? broker.reserveAccountFileUpload
        : path.endsWith('/complete') ? broker.completeAccountFileUpload : broker.releaseAccountFileUpload;
      const result = await method(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }
    if (path === '/v1/owner-auth/transactions' && req.method === 'POST') {
      const started = await broker.start(await readJsonBody(req));
      const authPage = new URL(`${base}/owner/google`);
      authPage.searchParams.set('tx', started.transactionId);
      authPage.searchParams.set('bootstrap', started.bootstrap);
      jsonResponse(res, 201, {
        transactionId: started.transactionId,
        authUrl: authPage.toString(),
        expiresAt: started.expiresAt,
        deliveryMode: started.deliveryMode,
      });
      return true;
    }

    if (path === '/owner/google' && req.method === 'GET') {
      const transactionId = trimString(query.get('tx'));
      const bootstrap = trimString(query.get('bootstrap'));
      const desktopState = deriveDesktopReplayValues({
        transactionId,
        bootstrap,
      }).desktopState;
      const desktop = await broker.beginDesktop({
        transactionId,
        bootstrap,
        desktopState,
      });
      const phoneUrl = new URL(`${base}/owner/google/phone`);
      phoneUrl.searchParams.set('tx', transactionId);
      phoneUrl.searchParams.set('ticket', desktop.phoneTicket);
      // Browser-callback mode needs its waiting page to retain the delivery
      // grant; only instance-poll mode can safely skip directly to the form.
      const requestedFlow = query.get('flow');
      const allowDirectFlow = (requestedFlow === 'demo' && broker.canSignInDemoInstances === true)
        || (['ragent', 'register'].includes(requestedFlow) && (broker.canSignInRagentAccounts === true || broker.canRegisterRagentAccounts === true));
      if (allowDirectFlow && !desktop.deliveryGrant) {
        phoneUrl.hash = requestedFlow === 'register' ? 'ragent-register' : 'demo-login';
        res.writeHead(302, {
          Location: phoneUrl.toString(),
          'Cache-Control': 'no-store',
          'Set-Cookie': [browserCookie(transactionId, desktopState), csrfCookie(transactionId, desktopState)],
        });
        res.end();
        return true;
      }
      const statusEndpoint = `${base}/v1/owner-auth/transactions/${encodeURIComponent(transactionId)}/desktop-status`;
      const styles = await loadAccountPageAssets();
      // instance_poll：页面只是等待端，不携带 delivery grant，也不回跳实例。
      const page = desktop.deliveryGrant
        ? renderDesktopQrPage({
          transactionId,
          phoneUrl: phoneUrl.toString(),
          statusEndpoint,
          deliveryGrant: desktop.deliveryGrant,
          styles,
        })
        : renderDesktopPollPage({
          transactionId,
          phoneUrl: phoneUrl.toString(),
          statusEndpoint,
          styles,
        });
      res.writeHead(200, authPageHeaders(page, [browserCookie(transactionId, desktopState), csrfCookie(transactionId, desktopState)]));
      res.end(page.body);
      return true;
    }

    if (path === '/owner/google/phone' && req.method === 'GET') {
      const transactionId = trimString(query.get('tx'));
      // A browser may restore or retry the phone page before its first
      // Set-Cookie has committed. Reuse the cookie when available; otherwise
      // derive the same state from the exact one-time ticket.
      const phoneTicket = trimString(query.get('ticket'));
      const phoneState = phoneStateFromCookie(req, transactionId)
        || derivePhoneReplayState(transactionId, phoneTicket);
      const phone = await broker.beginPhone({
        transactionId,
        phoneTicket,
        phoneState,
      });
      const completionUrl = new URL(`${base}/owner/google/phone-complete`);
      completionUrl.searchParams.set('tx', transactionId);
      const page = renderGoogleIdentityPage({
        transactionId,
        nonce: phone.nonce,
        phoneState,
        googleWebClientId,
        demoEnabled: broker.canSignInDemoInstances === true,
        ragentLoginEnabled: broker.canSignInRagentAccounts === true,
        passkeyEnabled: broker.canUsePasskey === true,
        ragentRegistrationEnabled: broker.canRegisterRagentAccounts === true,
        credentialEndpoint: `${base}/v1/owner-auth/transactions/${encodeURIComponent(transactionId)}/phone-google-credential`,
        completionUrl: completionUrl.toString(),
        styles: await loadAccountPageAssets(),
      });
      res.writeHead(200, authPageHeaders(page, [phoneCookie(transactionId, phoneState), phoneCsrfCookie(transactionId, phoneState)]));
      res.end(page.body);
      return true;
    }

    if (path === '/owner/google/phone-complete' && req.method === 'GET') {
      const transactionId = trimString(query.get('tx'));
      const page = renderPhoneCompletionPage({
        transactionId,
        statusEndpoint: `${base}/v1/owner-auth/transactions/${encodeURIComponent(transactionId)}/desktop-status`,
        styles: await loadAccountPageAssets(),
      });
      res.writeHead(200, authPageHeaders(page));
      res.end(page.body);
      return true;
    }

    const phoneRagentAction = /^\/v1\/owner-auth\/transactions\/([^/]+)\/phone-ragent-(send-code|register|password|reset)$/.exec(path);
    if (phoneRagentAction && req.method === 'POST') {
      const transactionId = decodeURIComponent(phoneRagentAction[1]);
      const phoneState = phoneStateFromCookie(req, transactionId);
      if (!hasValidPhoneCsrf(req, phoneState, base, transactionId)) {
        const error = new Error('Invalid browser CSRF state');
        error.code = 'owner_auth_csrf_invalid';
        error.statusCode = 403;
        throw error;
      }
      const body = await readJsonBody(req);
      const action = phoneRagentAction[2];
      if (action === 'send-code') {
        const result = await broker.sendRagentEmailCode({
          email: body.email,
          purpose: body.purpose,
          locale: trimString(body.locale || req?.headers?.['accept-language']),
          requestIp: trimString(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress),
        });
        jsonResponse(res, 200, result);
        return true;
      }
      if (action === 'reset') {
        const result = await broker.resetRagentPassword({
          email: body.email,
          code: body.code,
          newPassword: body.newPassword,
        });
        jsonResponse(res, 200, result);
        return true;
      }
      if (action === 'register') {
        await broker.registerPhoneRagentCredential({
          transactionId,
          phoneState,
          email: body.email,
          code: body.code,
          password: body.password,
          displayName: body.displayName,
        });
      } else {
        const completed = await broker.completePhoneRagentCredential({
          transactionId,
          phoneState,
          email: body.email,
          password: body.password,
          secondFactor: body.secondFactor,
          passkey: body.passkey,
        });
        if (completed.status === 'verification_required') {
          jsonResponse(res, 200, completed);
          return true;
        }
      }
      const completeUrl = new URL(`${base}/owner/google/phone-complete`);
      completeUrl.searchParams.set('tx', transactionId);
      jsonResponse(res, 200, { completeUrl: completeUrl.toString() }, { 'Set-Cookie': clearPhoneCookies(transactionId) });
      return true;
    }

    const phoneCredential = /^\/v1\/owner-auth\/transactions\/([^/]+)\/phone-(google|demo)-credential$/.exec(path);
    if (phoneCredential && req.method === 'POST') {
      const transactionId = decodeURIComponent(phoneCredential[1]);
      const phoneState = phoneStateFromCookie(req, transactionId);
      if (!hasValidPhoneCsrf(req, phoneState, base, transactionId)) {
        const error = new Error('Invalid browser CSRF state');
        error.code = 'owner_auth_csrf_invalid';
        error.statusCode = 403;
        throw error;
      }
      const body = await readJsonBody(req);
      if (phoneCredential[2] === 'demo') {
        await broker.completePhoneDemoCredential({ transactionId, phoneState,
          username: body.username, password: body.password, idToken: body.idToken });
      } else {
        await broker.completePhoneGoogleCredential({ transactionId, phoneState, idToken: trimString(body.idToken) });
      }
      const completeUrl = new URL(`${base}/owner/google/phone-complete`);
      completeUrl.searchParams.set('tx', transactionId);
      jsonResponse(res, 200, { completeUrl: completeUrl.toString() }, { 'Set-Cookie': clearPhoneCookies(transactionId) });
      return true;
    }

    const desktopStatus = /^\/v1\/owner-auth\/transactions\/([^/]+)\/desktop-status$/.exec(path);
    if (desktopStatus && req.method === 'GET') {
      const transactionId = decodeURIComponent(desktopStatus[1]);
      const desktopState = browserStateFromCookie(req, transactionId);
      const result = await broker.getDesktopStatus({ transactionId, desktopState });
      jsonResponse(res, 200, result);
      return true;
    }

    const redeem = /^\/v1\/owner-auth\/transactions\/([^/]+)\/redeem$/.exec(path);
    if (redeem && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.redeem({ ...body, transactionId: decodeURIComponent(redeem[1]) });
      jsonResponse(res, 200, result);
      return true;
    }

    // instance_poll 领取端点：只接受创建事务的原实例 proof（独立 audience 与
    // canonical message）。断言只出现在本端点的 completed 响应中。
    const instanceRedeem = /^\/v1\/owner-auth\/transactions\/([^/]+)\/instance-redeem$/.exec(path);
    if (instanceRedeem && req.method === 'POST') {
      const body = await readJsonBody(req);
      const transactionId = decodeURIComponent(instanceRedeem[1]);
      const result = await broker.instanceRedeem({
        ...body,
        transactionId,
      }, { requestPath: `/v1/owner-auth/transactions/${transactionId}/instance-redeem` });
      jsonResponse(res, 200, result);
      return true;
    }

    // 设备管理：实例用签名 proof（purpose=devices/history/unbind）按账号查询/解绑。
    // 统一 POST 承载 proof（GET 无 body 且 query 会把签名泄进访问日志）。
    if (path === '/owner/google/native-phone' && req.method === 'GET') {
      const transactionId = trimString(query.get('tx'));
      const browserTicket = trimString(query.get('ticket'));
      const nativeState = phoneStateFromCookie(req, transactionId)
        || deriveNativePhoneReplayState(transactionId, browserTicket);
      const phone = await broker.beginAccountSessionBrowserVerify({
        transactionId,
        ticket: browserTicket,
      });
      const page = renderNativeIdentityPage({
        transactionId,
        nonce: phone.nonce,
        nativeState,
        googleWebClientId,
        credentialEndpoint: `${base}/v1/owner-auth/native/session/browser-verified`,
        styles: await loadAccountPageAssets(),
      });
      res.writeHead(200, authPageHeaders(page, [phoneCookie(transactionId, nativeState), phoneCsrfCookie(transactionId, nativeState)]));
      res.end(page.body);
      return true;
    }

    if (path === '/v1/owner-auth/native/session/browser-verified' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const transactionId = trimString(body.transactionId);
      const nativeState = phoneStateFromCookie(req, transactionId);
      if (!hasValidPhoneCsrf(req, nativeState, base, transactionId)) {
        const error = new Error('Invalid browser CSRF state');
        error.code = 'owner_auth_csrf_invalid';
        error.statusCode = 403;
        throw error;
      }
      await broker.markAccountSessionBrowserVerified({
        transactionId,
        idToken: trimString(body.idToken),
      });
      jsonResponse(res, 200, { ok: true }, { 'Set-Cookie': clearPhoneCookies(transactionId) });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/challenge' && req.method === 'POST') {
      const result = await broker.createAccountSessionChallenge(await readJsonBody(req));
      jsonResponse(res, 201, result);
      return true;
    }

    if (path === '/v1/owner-auth/native/session/probe-legacy' && req.method === 'POST') {
      const result = await broker.probeNativeLegacyDevice(await readJsonBody(req));
      jsonResponse(res, 200, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/bind' && req.method === 'POST') {
      const result = await broker.bindNativeDeviceSession(await readJsonBody(req));
      jsonResponse(res, 200, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/demo' && req.method === 'POST') {
      const result = await broker.completeDemoAccountSession(await readJsonBody(req));
      jsonResponse(res, 200, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/register' && req.method === 'POST') {
      const result = await broker.registerNativeRagentAccountSession(await readJsonBody(req));
      jsonResponse(res, 201, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/password' && req.method === 'POST') {
      const result = await broker.completeNativeRagentAccountSession(await readJsonBody(req));
      jsonResponse(res, 200, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    if (path === '/v1/owner-auth/native/session/complete' && req.method === 'POST') {
      const result = await broker.completeAccountSession(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/native/session/refresh' && req.method === 'POST') {
      const result = await broker.refreshAccountSession(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/native/complete' && req.method === 'POST') {
      const result = await broker.completeNativeCredential(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/native/rollback' && req.method === 'POST') {
      const result = await broker.rollbackNativeCredential(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/discovery' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.discoverInstances(body, { credential: resolveAccountCredential({ requireCsrf: true }) });
      jsonResponse(res, 200, result);
      return true;
    }

    // Android and other Account-session clients read the central directory
    // directly with their `rac_` bearer (or same-origin HttpOnly web cookie).
    // Unlike the instance-proof endpoint below, this route never accepts an accountId from the caller.
    if (path === '/v1/owner-auth/account/devices' && req.method === 'GET') {
      const result = await broker.listAccountDirectoryDevices({ credential: resolveAccountCredential() });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/account/usage' && req.method === 'GET') {
      const result = await broker.getAccountUsage({ credential: resolveAccountCredential() });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/account/turn/connections' && req.method === 'GET') {
      const result = await broker.listOwnTurnConnections({ credential: resolveAccountCredential(),
        afterConnectionId: query.get('after') || '', limit: query.get('limit') ?? 100 });
      jsonResponse(res, 200, result);
      return true;
    }
    if (path === '/v1/owner-auth/account/turn/connections/release' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.releaseOwnTurnConnections({
        credential: resolveAccountCredential({
          requireCsrf: true,
          allowBodyCsrf: true,
          bodyCsrfToken: body?.csrfToken,
        }),
        connectionIds: body.connectionIds, reason: body.reason ?? 'client-release' });
      jsonResponse(res, 200, result);
      return true;
    }

    const accountDeviceRename = /^\/v1\/owner-auth\/account\/devices\/([^/]+)\/rename$/.exec(path);
    if (accountDeviceRename && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.renameAccountDirectoryDevice({
        deviceId: decodeURIComponent(accountDeviceRename[1]), alias: body.alias,
        credential: resolveAccountCredential({ requireCsrf: true }),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/account/session/logout' && req.method === 'POST') {
      await readJsonBody(req);
      const result = await broker.logoutAccountSession({ credential: resolveAccountCredential({ requireCsrf: true }) });
      jsonResponse(res, 200, result);
      return true;
    }

    const accountDeviceRevoke = /^\/v1\/owner-auth\/account\/devices\/([^/]+)\/revoke$/.exec(path);
    if (accountDeviceRevoke && req.method === 'POST') {
      const result = await broker.revokeAccountDirectoryDevice({
        deviceId: decodeURIComponent(accountDeviceRevoke[1]),
        credential: resolveAccountCredential({ requireCsrf: true }),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/provider-sync/authorize' && req.method === 'POST') {
      const result = await broker.authorizeProviderSync(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/target-runtime/authorize' && req.method === 'POST') {
      const result = await broker.authorizeTargetRuntime(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    const accountSyncCatalog = /^\/v1\/owner-auth\/sync\/catalog\/([^/]+)$/.exec(path);
    if (accountSyncCatalog && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.publishAccountSyncCatalog({
        ...body,
        accountId: decodeURIComponent(accountSyncCatalog[1]),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/account-intents' && req.method === 'POST') {
      const result = await broker.createAccountJoinIntent(await readJsonBody(req));
      jsonResponse(res, 201, result);
      return true;
    }

    if (path === '/v1/owner-auth/rendezvous' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.createAccountRendezvous(body, { credential: resolveAccountCredential({ requireCsrf: true }) });
      jsonResponse(res, 201, result);
      return true;
    }

    if (path === '/v1/owner-auth/rendezvous/inbox' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const controller = new AbortController();
      const disconnect = () => controller.abort(Object.assign(new Error('Inbox requester disconnected'), { name: 'AbortError' }));
      const close = () => { if (!res.writableEnded) disconnect(); };
      req.once?.('aborted', disconnect);
      res.once?.('close', close);
      if (req.aborted || res.destroyed) disconnect();
      try {
        const result = await broker.pollAccountRendezvousInbox(body, { signal: controller.signal });
        if (!controller.signal.aborted && !res.destroyed) jsonResponse(res, 200, result);
      } catch (error) {
        if (!controller.signal.aborted) throw error;
      } finally {
        req.off?.('aborted', disconnect);
        res.off?.('close', close);
      }
      return true;
    }

    const rendezvousRoute = /^\/v1\/owner-auth\/rendezvous\/([^/]+)\/(poll|grant|complete|result)$/.exec(path);
    if (rendezvousRoute && req.method === 'POST') {
      const requestId = decodeURIComponent(rendezvousRoute[1]);
      const action = rendezvousRoute[2];
      const body = await readJsonBody(req);
      if (action === 'result' && body.waitMs !== undefined && body.waitMs !== 0) {
        const controller = new AbortController();
        const disconnect = () => controller.abort(Object.assign(new Error('Rendezvous requester disconnected'), { name: 'AbortError' }));
        const close = () => { if (!res.writableEnded) disconnect(); };
        req.once?.('aborted', disconnect);
        res.once?.('close', close);
        if (req.aborted || res.destroyed) disconnect();
        try {
          const result = await broker.getAccountRendezvousResult({ ...body, requestId },
            { credential: resolveAccountCredential({ requireCsrf: true }), signal: controller.signal });
          if (!controller.signal.aborted && !res.destroyed) jsonResponse(res, 200, result);
        } catch (error) {
          if (!controller.signal.aborted) throw error;
        } finally {
          req.off?.('aborted', disconnect);
          res.off?.('close', close);
        }
        return true;
      }
      const result = action === 'poll'
        ? await broker.pollAccountRendezvous({ ...body, requestId })
        : action === 'grant'
          ? await broker.submitAccountRendezvousGrant({ ...body, requestId }, { credential: resolveAccountCredential({ requireCsrf: true }) })
        : action === 'complete'
          ? await broker.completeAccountRendezvous({ ...body, requestId })
          : await broker.getAccountRendezvousResult({ ...body, requestId }, { credential: resolveAccountCredential({ requireCsrf: true }) });
      jsonResponse(res, 200, result);
      return true;
    }

    const accountIntentComplete = /^\/v1\/owner-auth\/account-intents\/([^/]+)\/complete$/.exec(path);
    if (accountIntentComplete && req.method === 'POST') {
      const body = await readJsonBody(req);
      const requestId = trimString(req.headers?.['idempotency-key']);
      const result = await broker.completeAccountJoinIntent({
        ...body,
        intentId: decodeURIComponent(accountIntentComplete[1]),
        requestId,
      });
      jsonResponse(res, 200, result);
      return true;
    }

    const accountIntentAuthorize = /^\/v1\/owner-auth\/account-intents\/([^/]+)\/authorize$/.exec(path);
    if (accountIntentAuthorize && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.authorizeAccountJoinIntent({
        ...body,
        intentId: decodeURIComponent(accountIntentAuthorize[1]),
      }, { credential: resolveAccountCredential({ requireCsrf: true }) });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/instances/access-grants' && req.method === 'POST') {
      const result = await broker.manageInstanceAccessGrant(await readJsonBody(req));
      jsonResponse(res, 200, result, { 'Cache-Control': 'no-store' });
      return true;
    }

    const deviceList = /^\/v1\/owner-auth\/devices\/([^/]+)$/.exec(path);
    if (deviceList && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.listDevices({ ...body, accountId: decodeURIComponent(deviceList[1]) });
      jsonResponse(res, 200, result);
      return true;
    }

    const deviceHistory = /^\/v1\/owner-auth\/devices\/([^/]+)\/history$/.exec(path);
    if (deviceHistory && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.listBindingHistory({ ...body, accountId: decodeURIComponent(deviceHistory[1]) });
      jsonResponse(res, 200, result);
      return true;
    }

    const deviceUnbind = /^\/v1\/owner-auth\/devices\/([^/]+)\/unbind$/.exec(path);
    if (deviceUnbind && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.unbindInstance({ ...body, accountId: decodeURIComponent(deviceUnbind[1]) });
      jsonResponse(res, 200, result);
      return true;
    }

    const deviceEndpoint = /^\/v1\/owner-auth\/devices\/([^/]+)\/endpoint$/.exec(path);
    if (deviceEndpoint && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.publishInstanceEndpoint({
        ...body,
        accountId: decodeURIComponent(deviceEndpoint[1]),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    const deviceIdentity = /^\/v1\/owner-auth\/devices\/([^/]+)\/identity$/.exec(path);
    if (deviceIdentity && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = await broker.publishInstanceIdentity({
        ...body,
        accountId: decodeURIComponent(deviceIdentity[1]),
      });
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/turn/connections/reserve' && req.method === 'POST') {
      const result = await broker.reserveTurnConnection(await readJsonBody(req));
      jsonResponse(res, 201, result);
      return true;
    }

    if (path === '/v1/owner-auth/turn/connections/release' && req.method === 'POST') {
      const result = await broker.releaseTurnConnection(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }

    if (path === '/v1/owner-auth/turn/connections/handoff/commit' && req.method === 'POST') {
      const result = await broker.commitTurnConnectionHandoff(await readJsonBody(req));
      jsonResponse(res, 200, result);
      return true;
    }
  } catch (error) {
    audit({ event: 'security.rejected', code: error?.code || 'owner_auth_failed', path });
    const retryAfter = error?.code === 'owner_auth_rendezvous_wait_busy' ? 1 : error?.retryAfterSeconds;
    const recoveryAction = trimString(error?.recoveryAction);
    jsonResponse(res, error?.statusCode || 500, {
      code: error?.code || 'owner_auth_failed',
      error: 'Owner authentication could not be completed.',
      ...(recoveryAction ? { recoveryAction } : {}),
      ...(Number.isSafeInteger(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
      ...(error?.code === 'owner_auth_rendezvous_wait_busy' ? { retryAfterMs: 1000 } : {}),
      ...(error?.details && typeof error.details === 'object' ? { details: error.details } : {}),
    }, Number.isSafeInteger(retryAfter) && retryAfter > 0 ? { 'Retry-After': String(retryAfter) } : {});
    return true;
  }
  return false;
}
