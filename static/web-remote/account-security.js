import { createIconSvg as icon } from './icons.js';
import { view, control, group } from './workbench-ui.js';
import { t, getLocale } from './i18n.js';
import { authMethodIcon, securityText as label } from './account-security-text.js';

const methods = ['passkey', 'email', 'totp'];

export function expiredLogin(error) {
  return ['web_csrf_invalid', 'web_login_challenge_expired', 'web_login_state_invalid',
    'web_login_challenge_invalid', 'owner_auth_web_challenge_invalid', 'ragent_mfa_expired',
    'owner_auth_binding_expired'].includes(error?.code);
}

export function verificationError(error) {
  if (error?.code === 'owner_auth_account_device_mismatch') return t('login.device_mismatch');
  if (error?.code === 'owner_auth_binding_revoked') return t('login.binding_revoked');
  if (['owner_auth_binding_expired', 'owner_auth_binding_mismatch'].includes(error?.code)) return t('login.binding_expired');
  if (error?.code === 'ragent_auth_email_invalid') return label('emailInvalid');
  if (error?.code === 'ragent_auth_email_taken') return label('emailTaken');
  if (error?.code === 'ragent_auth_code_invalid') return label('codeInvalid');
  if (['ragent_auth_code_expired', 'ragent_auth_code_locked'].includes(error?.code)) return label('codeExpired');
  if (['NotAllowedError', 'AbortError', 'InvalidStateError'].includes(error?.name)) return label('canceled');
  if (['SecurityError', 'NotSupportedError'].includes(error?.name)) return label('unavailable');
  if (expiredLogin(error)) return label('expired');
  if (error?.code === 'ragent_mfa_unavailable') return label('unavailable');
  if (error?.status === 429 || error?.code === 'ragent_mfa_rate_limited') return label('limit');
  if (error?.code === 'ragent_auth_credentials_invalid') return t('login.password_failed');
  if (error instanceof TypeError || error?.status >= 500) return t('login.service_unavailable');
  return label('invalid');
}

export async function usePasskey(options, signal, create = false) {
  const api = globalThis.PublicKeyCredential;
  if (!api || !options || !navigator.credentials || !window.isSecureContext) {
    throw new DOMException('', 'NotSupportedError');
  }
  const parser = create ? api.parseCreationOptionsFromJSON : api.parseRequestOptionsFromJSON;
  // Keep the legacy WebAuthn codec off the critical path for the local shell
  // and browsers with built-in credential JSON support.
  if (!parser || !api.prototype.toJSON) await import('./chat/transport/webauthn.js');
  const publicKey = parser ? parser.call(api, options) : globalThis.RagentWebAuthnCore.hydrateWebAuthnPublicKey(options);
  const credential = create
    ? await navigator.credentials.create({ publicKey, signal })
    : await navigator.credentials.get({ publicKey, signal });
  if (!credential) throw new DOMException('', 'NotAllowedError');
  if (credential.toJSON) return credential.toJSON();
  return {
    ...globalThis.RagentWebAuthnCore.serializeWebAuthnCredential(credential),
    clientExtensionResults: credential.getClientExtensionResults(),
  };
}

export function verificationChoices(choose, allowed = methods) {
  return group('', methods.filter(method => allowed.includes(method)).map(method => ({
    title: label(method), icon: authMethodIcon(method), subtitle: label(method + 'Hint'),
    value: method === 'passkey' ? label('recommended') : '', onClick: () => choose(method),
  })));
}

function statusLine() {
  const line = view('p', 'rg-factor-status');
  line.setAttribute('role', 'status');
  return line;
}

function field(password = false) {
  const input = view('input', 'rg-factor-field');
  input.type = password ? 'password' : 'text';
  input.autocomplete = password ? 'current-password' : 'one-time-code';
  input.required = true;
  input.maxLength = password ? 256 : 6;
  input.placeholder = t(password ? 'login.password' : 'login.code_placeholder');
  input.setAttribute('aria-label', input.placeholder);
  if (!password) {
    input.inputMode = 'numeric';
    input.pattern = '[0-9]{6}';
  }
  return input;
}

// Only the open dialog owns the pending binding, verification codes and QR
// payload. Back, sign-out, tab switches and pagehide all dispose it.
let dismiss;
export function closeVerification() { dismiss?.(); }

function openVerificationDialog(client, onClose, loginCurrent) {
  closeVerification();
  const dialog = view('dialog', 'rg-factor-dialog');
  const abort = new AbortController();
  const { signal } = abort;
  let timer;
  let restartManagement;
  let busy = false;
  const title = view('h2', '');
  title.id = 'accountVerificationTitle';
  dialog.setAttribute('aria-labelledby', title.id);
  const body = view('div', 'rg-factor-body');
  const feedback = statusLine();
  function finish(reason, error = null) {
    if (signal.aborted) return;
    abort.abort();
    clearInterval(timer);
    dismiss = null;
    dialog.close();
    dialog.remove();
    onClose?.(reason, error);
  }
  dismiss = finish;
  window.addEventListener('pagehide', finish, { once: true, signal });
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
  const close = control('rg-factor-close', finish, icon('x', 18));
  close.setAttribute('aria-label', t('chat.cancel'));
  dialog.append(view('header', '', title, close), body, feedback);
  document.body.append(dialog);
  dialog.showModal();

  function swap(text, ...children) {
    clearInterval(timer);
    title.textContent = text;
    feedback.textContent = '';
    body.replaceChildren(...children.filter(child => child != null));
    dialog.scrollTop = 0;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      body.animate([{opacity: 0, transform: 'translateY(7px)'}, {opacity: 1, transform: 'none'}],
        {duration: 205, easing: 'cubic-bezier(.2,.76,.2,1)'});
    }
    (body.querySelector('input') || body.querySelector('button'))?.focus({preventScroll: true});
  }

  async function run(action) {
    if (busy || signal.aborted) return;
    if (loginCurrent && !loginCurrent()) return finish('expired');
    busy = true;
    body.setAttribute('aria-busy', 'true');
    feedback.textContent = '';
    try { await action(); }
    catch (error) {
      if (!signal.aborted && expiredLogin(error)) {
        if (onClose) return finish('expired', error);
        // An expired settings challenge can never accept another code. Restart
        // at password confirmation and discard the stale proof and QR payload.
        restartManagement?.();
      }
      if (!signal.aborted) {
        feedback.textContent = verificationError(error);
        feedback.scrollIntoView({ block: 'nearest' });
      }
    } finally {
      busy = false;
      body.removeAttribute('aria-busy');
    }
  }

  function submitForm(input, actionText, submit, extra, danger = false) {
    const button = view('button', 'rg-factor-main' + (danger ? ' danger' : ''), actionText);
    button.type = 'submit';
    const form = view('form', 'rg-factor-form', view('div', 'rg-factor-entry', input, extra), button);
    form.addEventListener('submit', event => {
      event.preventDefault();
      void run(async () => {
        const value = input.value;
        input.value = '';
        await submit(value);
      });
    });
    return form;
  }

  function selectFactor(challenge, verify) {
    const { id, publicKey } = challenge;
    const available = methods.filter(method => challenge.methods.includes(method));
    let resendAt = 0;
    let sent = false;
    function choose(method) {
      if (busy) return;
      if (method === 'passkey') {
        void run(async () => {
          const credential = await usePasskey(publicKey, signal);
          if (!signal.aborted) await verify({ id, method, credential }, signal);
        });
        return;
      }
      showCode(method, id, code => verify({ id, method, code }, signal), null, {
        back: available.length > 1 ? pick : null, resendAt, sent,
        onCooldown(time, delivered) { resendAt = time; sent ||= delivered; },
      });
    }
    function pick() {
      swap(label('title'), view('p', '', label('choose')), verificationChoices(choose, available));
    }
    if (available.length === 1 && available[0] !== 'passkey') {
      showCode(available[0], id, code => verify({ id, method: available[0], code }, signal));
    } else pick();
  }

  function showCode(method, id, submit, setup, { back, resendAt = 0, sent = false, onCooldown } = {}) {
    const input = field();
    const email = method === 'email';
    const setupNodes = [];
    let send = null;
    if (email) {
      if (setup) resendAt = Date.now() + (setup.cooldownSeconds || 60) * 1000;
      send = control('rg-factor-link', () => void run(async () => {
        let data;
        try {
          data = await client.sendVerificationCode(id, getLocale(), signal);
        } catch (error) {
          if (!signal.aborted && error.retryAfterSeconds) {
            resendAt = Date.now() + error.retryAfterSeconds * 1000;
            onCooldown?.(resendAt, false);
            countdown();
          }
          throw error;
        }
        if (signal.aborted) return;
        resendAt = Date.now() + (data.cooldownSeconds || 60) * 1000;
        onCooldown?.(resendAt, true);
        countdown();
        feedback.textContent = t('login.code_sent');
        input.focus();
        feedback.scrollIntoView({ block: 'nearest' });
      }));
    } else if (setup) {
      if (setup.qrDataUrl?.startsWith('data:image/png;base64,')) {
        const qr = view('img', 'rg-factor-qr');
        qr.alt = label('totp');
        qr.src = setup.qrDataUrl;
        setupNodes.push(qr);
      }
      const manual = view('details', 'rg-factor-manual', view('summary', '', label('manual')), view('code', '', setup.secret));
      if (!setupNodes.length) manual.open = true;
      setupNodes.push(manual);
    }
    function countdown() {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      send.disabled = seconds > 0;
      send.textContent = seconds ? seconds + 's' : t(resendAt ? 'login.resend_code' : 'login.send_code');
    }
    const hint = setup && !email ? label('scan') : email && (setup || sent) ? t('login.code_sent') : label(method + 'Hint');
    swap(label(method), view('p', '', hint), ...setupNodes, submitForm(input, label('verify'), submit, send),
      back && control('rg-factor-link', () => { if (!busy) back(); }, label('other')));
    if (send) { countdown(); timer = setInterval(countdown, 1000); }
  }

  function manage({ method, enabled, last, changed }) {
    const action = enabled ? 'disable' : 'enable';
    const done = result => {
      if (signal.aborted) return;
      if (!Array.isArray(result?.methods)) throw new Error('Account security change incomplete');
      finish();
      changed(result);
    };
    function setupFactor(setup) {
      const confirm = async proof => done(await client.accountSecurity({
        action: 'confirm', id: setup.id, method, ...proof,
      }, signal));
      if (method !== 'passkey') {
        showCode(method, setup.id, code => confirm({code}), setup);
        return;
      }
      swap(label('passkey'), view('p', '', label('passkeyHint')),
        control('rg-factor-main', () => void run(async () => {
          const credential = await usePasskey(setup.publicKey, signal, true);
          if (!signal.aborted) await confirm({credential});
        }), label('create')));
    }
    async function change(proof) {
      const result = await client.accountSecurity({ method, action, locale: getLocale(), ...proof }, signal);
      if (signal.aborted) return;
      if (result.status === 'verification_required') {
        selectFactor(result.verification, secondFactor => change({ secondFactor }));
      } else if (result.status === 'setup_required') {
        setupFactor(result.setup);
      } else done(result);
    }
    const notices = [
      last && label('last'), enabled && method === 'passkey' && label('removeKey'), label('confirmPassword'),
    ].filter(Boolean);
    restartManagement = () => swap(label(method), view('p', '', notices.join(' ')),
      submitForm(field(true), label(action), password => change({password}), null, enabled));
    restartManagement();
  }
  return { selectFactor, manage, finish };
}

export function verifyLogin(client, result, success, cancel) {
  let verified = false;
  const loginCurrent = () => client.isCurrentLoginChallenge(result.pending)
    && Date.parse(result.verification.expiresAt) > Date.now();
  const dialog = openVerificationDialog(client, (reason, err) => { if (!verified) cancel(reason, err); }, loginCurrent);
  dialog.selectFactor(result.verification, async (secondFactor, signal) => {
    if (!loginCurrent()) return dialog.finish('expired');
    let loginResult;
    try {
      loginResult = await client.verifyWebLogin(result.pending, secondFactor, signal);
    } catch (error) {
      // The broker only keeps the login binding for a retryable invalid code.
      // Delivery cooldowns are handled separately and don't consume a login.
      if (signal.aborted || error.code === 'ragent_mfa_invalid') throw error;
      return dialog.finish(error.status === 429 ? 'limited' : expiredLogin(error) ? 'expired' : 'error', error);
    }
    if (signal.aborted) return;
    verified = true;
    dialog.finish();
    await success(loginResult);
  });
}

export function renderSecuritySettings(mount, client) {
  const token = mount.dataset.detailToken;
  const current = () => mount.dataset.detailToken === token;
  function render(status, updated) {
    if (!current()) return;
    if (!status.available) {
      mount.replaceChildren(view('p', 'st-note', label('accountOnly')));
      return;
    }
    const rows = methods.map(method => {
      const enabled = status.methods.includes(method);
      const usable = enabled || status.supported.includes(method);
      return {
        icon: authMethodIcon(method), title: label(method), subtitle: label(method + 'Hint'),
        value: enabled ? label('enabled') : !usable ? label('unavailable') :
          method === 'passkey' ? label('recommended') : label('configure'),
        disabled: !usable,
        onClick() {
          openVerificationDialog(client).manage({
            method, enabled, last: enabled && status.methods.length === 1,
            changed(result) { render(result, true); },
          });
        },
      };
    });
    const note = statusLine();
    if (updated) note.textContent = label('lastChange');
    mount.replaceChildren(view('p', 'st-note', label('settings')), group('', rows), note);
  }
  async function load() {
    mount.replaceChildren(view('p', 'st-note', t('app.loading')));
    try { render(await client.accountSecurity()); }
    catch (error) {
      if (current()) mount.replaceChildren(view('p', 'st-note', verificationError(error)),
        control('rg-factor-link', load, t('devices.retry')));
    }
  }
  void load();
}
