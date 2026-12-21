import { createIconSvg } from './icons.js';
import { getLocale, t } from './i18n.js';
import { guideText as label } from './onboarding-i18n.js';
import { authMethodIcon, securityText } from './account-security-text.js';
import { pearl } from './assistant-art.js';

// The two vector illustrations come from the approved Ragent Mobile artwork.
// Each mount gets distinct gradient, clip path and filter IDs.
const vector=(v,body,cl='')=>'<svg class="'+cl+'" xmlns="http://www.w3.org/2000/svg" viewBox="'+v+'" fill="none" aria-hidden="true">'+body+'</svg>';
// Center the standalone mark on the main body at (20, 29). The wordmark keeps its own spacing.
const mark=(viewBox='-5 4 50 50')=>vector(viewBox,'<path fill="currentColor" d="M6.9327 12.6602H33.0673V25.7504H26.568V19.2053H13.4778V45.3398H6.9327Z"/><path fill="#7998ff" d="M34.3565 4.7956h6.5754v6.5754h-6.5754z"/>');
let seed=0;
const artwork=(viewBox,str,cls='objectArt')=>{
 let n='aa'+(++seed)+'-';
 return vector(viewBox,str.replaceAll('id="@','id="'+n).replaceAll('url(#@','url(#'+n).replaceAll('href="#@','href="#'+n),cls)
};
const gradient=(id,colors,dir='x1="0" y1="0" x2="1" y2="1"')=>'<linearGradient id="@'+id+'" '+dir+'>'+colors.map((v,i)=>'<stop offset="'+(i/(colors.length-1))+'" stop-color="'+v+'"/>').join('')+'</linearGradient>';
const vx='x1="0" x2="0" y1="0" y2="1"',hx='x1="0" x2="1" y1="0" y2="0"';
const blurs='<filter id="@b" x="-100%" y="-200%" width="300%" height="500%"><feGaussianBlur stdDeviation="7"/></filter><filter id="@fine" x="-40%" y="-60%" width="180%" height="220%"><feGaussianBlur stdDeviation="1.4"/></filter>';
function devices(){
 const defs=blurs+gradient('silver',['#8491a7','#f9fbfd','#b0b7cb','#f6fdff','#98a4b6','#fff','#a6b1cc'],hx)+gradient('edge',['#f2f6ff','#aab5c9','#77809a','#465475'],vx)+gradient('sky',['#e6f6ff','#addaff','#94a0fa','#bbbbff','#604ee4'])+gradient('silk',['#f8feff','#9ed8ff','#3f91ff','#3046d5','#1a147c'])+gradient('iris',['#879fff','#decfff','#a197ff','#515de2','#231ba4'])+gradient('aqua',['#e7ffff','#a4f6ff','#519cff','#2147d2','#030752'])+gradient('highlight',['#fffffe','#dfdeff','#658fff','#293fbb'])+gradient('deep',['#435de8','#8bc4ff','#fafbff'])+gradient('check',['#3464e8','#4f3ad9'])+
 '<clipPath id="@display"><rect x="39" y="29" width="277" height="175" rx="10"/></clipPath><clipPath id="@phone"><rect x="259" y="85" width="84" height="169" rx="14"/></clipPath>';
 return artwork('0 0 390 284','<defs>'+defs+'</defs>'+
 '<ellipse cx="192" cy="231" rx="161" ry="8.5" fill="#122253" opacity=".32" filter="url(#@b)"/><ellipse cx="180" cy="229" rx="152" ry="2.7" fill="#222d43" opacity=".41" filter="url(#@fine)"/>'+
 '<rect x="31" y="21" width="293" height="198" rx="16" fill="url(#@silver)" stroke="#8491a5" stroke-width=".9"/><rect x="32.3" y="22.4" width="290.4" height="196" rx="14.9" fill="#101219"/>'+
 '<g clip-path="url(#@display)"><rect x="39" y="29" width="277" height="175" fill="url(#@sky)"/>'+
 '<path d="M23 45C85 109 146 42 201 56S290 139 337 58V223H28Z" fill="url(#@aqua)"/>'+
 '<path d="M31 66C106 98 146 3 304 83C146 42 106 176 31 122Z" fill="url(#@highlight)" opacity=".97"/>'+
 '<path d="M24 69C122 118 152 21 225 49C135 46 114 166 25 129Z" fill="url(#@silk)"/>'+
 '<path d="M18 131C100 169 179 41 334 73L336 230H20Z" fill="url(#@iris)"/>'+
 '<path d="M26 164C93 188 187 11 336 99C242 68 196 247 40 227Z" fill="url(#@deep)" opacity=".86"/>'+
 '<path d="M26 171C114 213 229 19 336 106C227 82 201 227 80 231Z" fill="url(#@silk)"/>'+
 '<path d="M115 216C209 196 277 64 335 121L330 218Z" fill="url(#@iris)"/>'+
 '<path d="M25 170C129 208 204 45 331 105" stroke="#fff" opacity=".7"/><rect x="39" y="29" width="277" height="175" rx="10" stroke="#fff" opacity=".19"/></g>'+
 '<circle cx="178" cy="25.5" r="1.4" fill="#304462"/><path d="M5 216h345v4q-3 10-22 10H26Q7 230 5 220Z" fill="url(#@edge)"/><path d="M5 216h345v5H5Z" fill="url(#@silver)"/><path d="M5 216.3h345" stroke="#fff" stroke-width=".7"/><path d="M145 216h65q-2 5-7 5h-51q-6 0-7-5Z" fill="#778297" opacity=".75"/>'+
 '<ellipse cx="300" cy="262.5" rx="48" ry="5" filter="url(#@b)" fill="#20203e" opacity=".3"/><rect x="244" y="82" width="100" height="156" rx="22" fill="#131630" opacity=".27" filter="url(#@b)"/>'+
 '<g transform="rotate(6 301 170)"><rect x="253" y="79" width="96" height="181" rx="20" fill="url(#@silver)" stroke="#748299"/><rect x="254.5" y="80.4" width="93" height="178.2" rx="18.9" fill="#080a10"/>'+
 '<path d="M252.5 118v18m0 7v10m97-32v21" stroke="#929cad" stroke-width="1.35" stroke-linecap="round"/>'+
 '<g clip-path="url(#@phone)"><rect x="259" y="85" width="84" height="169" fill="url(#@sky)"/><path d="M250 90C380 163 250 178 370 223V260H250Z" fill="url(#@deep)"/><path d="M244 117C297 118 291 215 360 170V250H246Z" fill="url(#@silk)"/><path d="M251 219C273 166 351 189 367 132V265H241Z" fill="url(#@iris)"/><path d="M247 233Q293 177 369 213V266H251Z" fill="url(#@aqua)"/></g>'+
 '<circle cx="301" cy="91" r="2.35" fill="#101117"/><rect x="288" y="248" width="26" height="1.6" rx=".8" fill="white" opacity=".9"/>'+
 '<circle cx="301" cy="169" r="23" fill="#182c8e" opacity=".17" filter="url(#@b)"/><circle cx="301" cy="167" r="22" fill="#fff" fill-opacity=".94" stroke="#fff"/><path d="m291.5 167 6.8 6.8 12.8-14.1" stroke="url(#@check)" stroke-linecap="round" stroke-linejoin="round" stroke-width="4"/></g>');
}
function installArt(){
 return artwork('0 0 290 218','<defs>'+blurs+gradient('face',['#fbfcff','#eff3ff','#c3d2f7'])+gradient('side',['#cddcff','#97ade0','#a2b9f3'])+gradient('box',['#789aff','#4564df','#4354be'])+gradient('lit',['#ecf8ff','#b6dcff','#6e8af2'])+gradient('flap',['#f7fbff','#d4e4ff','#abc1fc'])+'</defs>'+
 '<path d="M65 172 146 139 226 170 151 203Z" transform="translate(4 4)" fill="#253b71" opacity=".17" filter="url(#@b)"/><path d="M65 172 146 139 226 170 151 203Z" transform="translate(.6 1.6)" fill="#192850" opacity=".19" filter="url(#@fine)"/><path d="M65 81 145 56 226 81 151 114Z" fill="url(#@box)"/><path d="M145 56V113L64 81Z" fill="#3a50bf"/>'+
 '<path d="M65 81 145 56 111 31 32 54Z" fill="url(#@lit)" stroke="#b8c8ef" stroke-width=".7"/><path d="M226 81 145 56 179 31 255 55Z" fill="url(#@flap)" stroke="#c6d6ff"/>'+
 '<path d="M65 81 151 107 151 203 65 172Z" fill="url(#@face)" stroke="#becdef" stroke-width=".75"/><path d="M151 107 226 81 226 170 151 203Z" fill="url(#@side)" stroke="#a0b6eb" stroke-width=".75"/>'+
 '<path d="M151 107 65 81 39 111 126 141Z" fill="url(#@flap)" stroke="#bfd2fe" stroke-width=".8"/><path d="M151 107 226 81 253 109 177 139Z" fill="url(#@face)" stroke="#d3ddf7"/>'+
 '<path d="M151 107 65 81M151 107 226 81M151 107v95" stroke="white" stroke-width="1.2"/>'+
 '<g transform="matrix(.68 .225 0 .68 87 132)"><path fill="#304786" d="M6.93 12.66H33.07V25.75H26.57V19.2H13.48V45.34H6.93Z"/><path fill="#7998ff" d="M34.36 4.8h6.58v6.58h-6.58z"/></g>'+
 '<path d="M143 15v62m-22-21 22 22 22-22" stroke="#2238a4" stroke-width="15.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M143 13v62m-22-21 22 22 22-22" stroke="url(#@box)" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>')
}

const DOWNLOADS = 'https://www.agentoncloud.com/download.html';
const icon = (name, size) => createIconSvg(name, size).outerHTML;
const button = (action, body, cls = '') => '<button type="button" class="' + cls +
  '" data-ob="' + action + '">' + body + '</button>';
const back = () => button('back', icon('chevron-left', 21), 'ob-circle');
const close = () => button('close', icon('x', 19), 'ob-circle');
const dock = body => '<footer class="ob-dock">' + body + '</footer>';
const copyBlock = (title, text) => '<div class="ob-copy"><h2>' + title + '</h2><p>' + text + '</p></div>';
function shortcuts(signedIn) {
  return '<div class="ob-shortcuts">' +
    button('scan', icon('scan-line', 18) + label('scanLink'), 'ob-link') +
    (signedIn ? button('find', icon('monitor', 18) + label('computersLink'), 'ob-link') :
      button('account', icon('circle-user-round', 18) + label('loginLink'), 'ob-link')) + '</div>';
}

function welcome(guide, signedIn) {
  return (guide ? close() : '') + '<div class="ob-wordmark">' + mark('0 0 46 50') + 'Ragent</div>' +
    '<div class="ob-hero"><div class="ob-art">' + devices() + '</div>' +
    '<div>' + copyBlock(label('introTitle'), label('introText')) +
    button('sample', label('example') + icon('chevron-right', 14), 'ob-link ob-example') + '</div></div>' +
    dock(button('install', label('connect'), 'ob-main') + shortcuts(signedIn));
}

function connectionGuide(page, signedIn) {
  const pair = page !== 'install';
  const nav = '<div class="ob-nav">' + back() + '<strong>' + t('assistant.connect') + '</strong>' +
    (pair ? button('sample', label('example'), 'ob-link') :
      button('temporary', label('temporaryLink'), 'ob-link')) + '</div><div class="ob-steps"><i></i><i></i></div>';
  // Browser pairing accepts an account binding URL. Desktop Phone pairing
  // tickets can only be redeemed in the app, never by the browser scanner.
  if (page === 'accountStep') {
    return nav + '<div class="ob-hero"><div class="ob-art">' + devices() + '</div>' +
      copyBlock(label('sameAccount'), label(signedIn ? 'signedInHint' : 'sameAccountHint')) + '</div>' +
      dock(button(signedIn ? 'find' : 'account', label(signedIn ? 'find' : 'loginChoice'), 'ob-main') +
        button('pair', label('phoneGuide'), 'ob-link'));
  }
  if (pair) {
    return nav + copyBlock(label('step2'), label('step2Hint')) +
      '<div class="ob-preview" aria-hidden="true"><div class="ob-window"><i></i><b>' + label('pair') +
      '</b><div><span>' + label('regular') + '</span><span>' + label('temp') + '</span></div>' +
      '<strong>' + label('create') + '<svg viewBox="0 0 26 30"><path d="M3 2L23 16 14 17 10 26Z" fill="#101214" stroke="white" stroke-width="2" stroke-linejoin="round"/></svg>' +
      '</strong></div></div><p>' + label('step2Note') + '</p>' +
      dock(androidDownload() +
        button('pairHelp', label('no_code'), 'ob-link'));
  }
  return nav + '<div class="ob-box">' + installArt() + '</div>' +
    copyBlock(label('step1'), label('step1Hint')) +
    '<div class="ob-url"><a href="' + DOWNLOADS + '" target="_blank" rel="noopener noreferrer">agentoncloud.com/download.html</a>' +
    '<div>' + button('share', icon('share', 18) + label('send'), 'ob-link') +
    button('copy', icon('copy', 18) + label('copy'), 'ob-link') + '</div><small role="status"></small></div>' +
    dock(button('accountStep', label('next'), 'ob-main') + shortcuts(signedIn));
}

function sample() {
  return '<div class="ob-nav">' + back() + '<strong>Ragent</strong></div><div class="ob-sample">' +
    '<div class="ob-ring">' + pearl() + '</div>' + copyBlock(t('assistant.title'), label('preview_note')) +
    '<div class="ob-examples">' + ['decisions', 'progress', 'files'].map((key, index) =>
      '<details name="ob-example"><summary>' + t('assistant.prompt' + (index + 1)) +
      icon('corner-down-left', 16) + '</summary><p>' + label('demo_' + key) + '</p></details>').join('') +
    '</div></div>' + dock(button('install', label('connect'), 'ob-main'));
}

function androidDownload() {
  return '<a class="ob-main" href="' + DOWNLOADS + '" target="_blank" rel="noopener noreferrer">' +
    label('androidDownload') + '</a>';
}

function temporary() {
  return '<div class="ob-nav">' + back() + '</div><div class="ob-sample">' +
    icon('timer', 74) + copyBlock(label('temporary'), label('tempInfo')) + '</div>' +
    dock('<a class="ob-main" href="' + DOWNLOADS + '" target="_blank" rel="noopener noreferrer">' +
      label('download') + '</a>');
}

let callbacks;
let walkthrough;
const authPages = ['account', 'login', 'register', 'reset'];
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function createFlow(host, guide) {
  const flow = host.querySelector('.ob-content');
  const auth = host.querySelector('.ob-auth');
  const panel = auth?.querySelector('#ragentAuthPanel');
  const choice = auth?.querySelector('.ob-auth-choices');
  const feedback = auth?.querySelector('.ob-feedback');
  const stack = [];
  let page = 'welcome';
  let retrying = false;
  const signedIn = () => Boolean(callbacks.signedIn());
  const get = id => host.querySelector('#' + id);

  // Authentication availability, CAPTCHA/Google UI, code cooldowns, CSRF and
  // submission are owned by shell.js. Observe its real controls, never credentials.
  function syncAuth() {
    if (!auth || !authPages.includes(page)) return;
    const canRegister = !get('registerModeTab').hidden;
    const canReset = !get('resetModeTab').hidden;
    const password = !get('passwordLoginForm').hidden || !get('togglePasswordLoginBtn').hidden ||
      !get('registerForm').hidden || !get('resetPasswordForm').hidden;
    const google = get('googleButtonWrap').childElementCount > 0;
    const passkey = get('passkeyLoginBtn');
    if (passkey && !passkey.hidden) passkey.replaceChildren(createIconSvg(authMethodIcon('passkey'), 21), securityText('login'));
    const notice = get('loginError');
    const error = notice.textContent.trim().length > 0;
    if (page === 'reset' && !get('passwordLoginForm').hidden && get('resetPasswordForm').hidden) {
      page = 'login';
      host.dataset.page = page;
    }
    const chooser = page === 'account';
    choice.hidden = !chooser;
    auth.querySelector('.ob-forms').hidden = chooser;
    auth.querySelector('.ob-auth-heading h1').textContent = page === 'register' ? label('register') :
      page === 'reset' ? t('login.tab_reset') : label('signTitle');
    auth.querySelector('.ob-auth-copy').textContent = chooser ? label('login_detail') :
      page === 'login' ? label('signHint') : '';
    auth.querySelector('.ob-privacy').textContent = label('privacy');
    const sign = choice.querySelector('[data-ob="login"]');
    sign.hidden = !password;
    sign.innerHTML = mark() + label('login_ragent');
    choice.querySelector('.ob-register').innerHTML = canRegister
      ? label('no_account') + button('register', label('register'), 'ob-link') : '';
    choice.querySelector('.ob-wait').textContent = !error && !password && !google && (!passkey || passkey.hidden) ? t('app.loading') : '';
    const retrySource = notice.dataset.source || '';
    auth.querySelector('[data-ob="retry"]').hidden = !error || !chooser
      || !['google_load', 'challenge_load', 'passkey'].includes(retrySource);
    // Keep field feedback with the active control, including when the software
    // keyboard reduces the viewport to a few rows. Preserve the live region.
    const field = notice.dataset.source === 'mail' && !chooser && panel.querySelector('form:not([hidden]) > .field-group');
    const anchor = field || (chooser ? choice.querySelector('.ob-login-methods') : auth.querySelector('.ob-forms'));
    if (feedback.previousElementSibling !== anchor) anchor.after(feedback);
    auth.querySelector('.ob-form-links').innerHTML = page === 'login'
      ? (canReset ? button('reset', getLocale().startsWith('zh') ? label('forgot') : t('login.tab_reset'), 'ob-link') : '') +
        (canRegister ? button('register', t('login.tab_register'), 'ob-link') : '')
      : button('login', label('signTitle'), 'ob-link');
  }

  function show(next, push = true) {
    if (!guide && next !== page) {
      callbacks.cancelPasskey();
      if (authPages.includes(page)) callbacks.clearLoginFeedback();
    }
    if (auth && page !== next && ['login','register','reset'].includes(page)) {
      auth.querySelectorAll('input[type=password], input[autocomplete=one-time-code]').forEach(input => {
        input.value = '';
      });
    }
    if (push && page !== next) {
      stack.push(page);
      if (!guide) callbacks.pushHistoryLayer('welcome:' + next);
    }
    page = next;
    host.dataset.page = next;
    const showAuth = authPages.includes(next);
    flow.hidden = showAuth;
    if (auth) auth.hidden = !showAuth;
    if (showAuth && auth) {
      auth.querySelector('.ob-nav').innerHTML = back();
      auth.querySelector('.ob-brand').innerHTML = mark();
      if (next !== 'account') {
        panel.hidden = false;
        get('ragentAuthTabs').querySelector('[data-auth-tab="' + next + '"]').click();
      }
      syncAuth();
    } else {
      flow.innerHTML = next === 'pairHelp' ? '<div class="ob-nav">' + back() + '</div>' +
        '<div class="ob-sample">' + icon('scan-line', 64) + copyBlock(label('no_code'), label('pair_help')) +
        '</div>' + dock(androidDownload()) :
        next === 'sample' ? sample() : next === 'temporary' ? temporary() :
        ['install','accountStep','pair'].includes(next) ? connectionGuide(next, signedIn()) : welcome(guide, signedIn());
    }
    host.scrollTop = 0;
    const screen = showAuth ? auth : flow;
    if (screen && !reduced()) screen.animate(
      [{ opacity: .12, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }],
      { duration: 300, easing: 'cubic-bezier(.2,.78,.2,1)' });
    const backBtn = screen?.querySelector('[data-ob="back"]');
    if (backBtn) backBtn.setAttribute('aria-label', t('nav.back'));
    screen?.querySelector('[data-ob="close"]')?.setAttribute('aria-label', t('nav.close'));
    if (showAuth && auth) get('welcomeTitle')?.focus({ preventScroll: true });
  }

  function closeGuide() {
    host.close();
    host.remove();
    walkthrough = null;
  }

  function goBack(fromHistory = false) {
    if (stack.length) {
      if (!guide && !fromHistory && history.state?.ragentLayer === 'welcome:' + page) {
        history.back();
      } else show(stack.pop(), false);
      return true;
    }
    if (guide) closeGuide();
    return guide;
  }

  host.addEventListener('click', async event => {
    const action = event.target.closest('[data-ob]')?.dataset.ob;
    if (!action) return;
    if (action === 'back' || action === 'close') { goBack(); return; }
    if (action === 'scan' || action === 'find') {
      if (guide) closeGuide();
      if (action === 'scan') callbacks.scan();
      else callbacks.connect();
    } else if (action === 'install' && page === 'sample' && ['accountStep','pair'].includes(stack.at(-1))) {
      goBack();
    } else if (action === 'retry') {
      if (retrying) return;
      retrying = true;
      try {
        if (get('loginError').dataset.source === 'passkey' && !get('passkeyLoginBtn').hidden) {
          get('passkeyLoginBtn').click();
        } else await callbacks.retry();
      } finally { retrying = false; }
    } else if (action === 'share' || action === 'copy') {
      const note = flow.querySelector('.ob-url small');
      try {
        if (action === 'share' && navigator.share) await navigator.share({title:'Ragent', url:DOWNLOADS});
        else {
          await navigator.clipboard.writeText(DOWNLOADS);
          note.textContent = label('copied');
        }
      } catch (error) {
        if (error.name !== 'AbortError') note.textContent = label('copyHelp');
      }
    } else show(action);
  });
  host.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (guide || stack.length)) {
      event.preventDefault();
      event.stopPropagation();
      goBack();
    }
  });
  if (guide) host.addEventListener('cancel', event => { event.preventDefault(); goBack(); });
  else {
    const authObserver = new MutationObserver(syncAuth);
    new MutationObserver(() => {
      requestAnimationFrame(() => {
        if (feedback.getClientRects().length && !host.hidden) {
          feedback.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    }).observe(get('loginError'), { childList:true, characterData:true, subtree:true });
    for (const id of ['googleButtonWrap','loginError']) {
      authObserver.observe(get(id), { childList:true, characterData:true, subtree:true });
    }
    for (const id of ['passkeyLoginBtn','togglePasswordLoginBtn','registerModeTab','resetModeTab','passwordLoginForm',
      'registerForm','resetPasswordForm']) {
      const field = get(id);
      if (field) authObserver.observe(field, { attributes:true, attributeFilter:['hidden'] });
    }
    new MutationObserver(() => {
      if (retrying && !host.hidden) return;
      stack.length = 0;
      if (host.hidden) {
        auth.querySelectorAll('form').forEach(form => form.reset());
      } else {
        if (walkthrough && !signedIn()) walkthrough.close();
        const authError = get('loginError').textContent.trim();
        const enterAccount = authError || callbacks.accountIntent();
        if (enterAccount) stack.push('welcome');
        show(enterAccount ? 'account' : 'welcome', false);
      }
    }).observe(host, { attributes:true, attributeFilter:['hidden'] });
  }
  show('welcome', false);
  return { back:goBack, close:closeGuide };
}

export function configureWelcome(handlers) {
  if (callbacks) return;
  callbacks = handlers;
  return createFlow(document.getElementById('loginView'), false);
}

export function openWelcomeGuide() {
  if (!callbacks || walkthrough) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'ob-host ob-guide';
  dialog.setAttribute('aria-label', label('connect'));
  dialog.innerHTML = '<section class="ob-content"></section>';
  document.body.append(dialog);
  walkthrough = createFlow(dialog, true);
  dialog.showModal();
}
