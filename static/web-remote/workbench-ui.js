import { createIconSvg as icon } from './icons.js';
import { getLocale, t } from './i18n.js';

// All user and server text stays in text nodes. The DOM structure mirrors the
// reusable group, work row, project and empty state components in the design.
export function view(tag, cls, ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children.filter(child => child != null));
  return node;
}

export function control(cls, action, ...children) {
  const node = view('button', cls, ...children);
  node.type = 'button';
  if (action) node.addEventListener('click', action);
  return node;
}

export function group(title, rows, navigate, selected) {
  const section = view('section', 'rg-group');
  if (title) section.append(view('div', 'rg-label', title));
  const box = view('div', 'rg-box');
  for (const item of rows.filter(Boolean)) {
    const run = item.onClick || (navigate && item.id ? () => navigate(item.id) : null);
    const text = view('span', 'rg-row-copy', view('span', '', item.title),
      item.subtitle ? view('small', '', item.subtitle) : null);
    const row = control('rg-row', run);
    if (item.customHero) {
      row.classList.add('rg-profile');
      row.append(view('span', 'rg-avatar', icon('user-round', 23)));
    } else if (item.icon) {
      row.append(view('span', 'rg-row-icon', icon(item.icon, 21)));
    }
    row.append(text);
    if (item.value) row.append(view('span', item.online ? 'rg-value online' : 'rg-value', item.value));
    if (item.checked != null) {
      row.setAttribute('aria-pressed', String(item.checked));
      if (item.checked) row.append(icon('check', 20));
    } else if (run) row.append(view('span', 'rg-caret', icon('chevron-right', 16)));
    if (item.id) row.dataset.page = item.id;
    if (selected && selected === item.id) row.setAttribute('aria-current', 'page');
    if (item.danger) row.classList.add('rg-destructive');
    if (item.disabled || !run) row.disabled = true;
    box.append(row);
  }
  section.append(box);
  return section;
}

export function sectionTitle(title, action, label, glyph) {
  return view('div', 'rg-heading', view('h2', '', title),
    action && control('rg-link', action, glyph ? icon(glyph, 19) : null, label));
}

export function empty(glyph, title, detail, actions = []) {
  return view('div', 'rg-empty', icon(glyph, 44), view('h2', '', title),
    detail && view('p', '', detail),
    ...actions.map(([label, action], index) => control(index ? 'rg-btn text' : 'rg-btn', action, label)));
}

export function projectHeader(project, host, create, files) {
  return view('div', 'rg-project',
    view('div', 'rg-project-title', icon('folder', 50), view('h1', '', project.name),
      view('p', '', [host, project.folder].filter(Boolean).join(' · '))),
    view('div', 'rg-pair',
      control('', create, icon('square-pen', 17), t('nav.new_chat')),
      control('', files, icon('files', 17), t('library.files'))));
}

function workCopy(title, detail) {
  return view('span', 'rg-work-copy', view('strong', '', title), detail ? view('small', '', detail) : null);
}

function catalogMark(cls, label, glyph) {
  const mark = view('span', cls, glyph);
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', label);
  mark.title = label;
  return mark;
}

function pinMark() {
  return catalogMark('rg-catalog-pin', t('sessions.pinned'), icon('pin', 14));
}

export function projectGroup(title, projects, open, add) {
  return view('section', 'rg-work', sectionTitle(title, add, t('library.add'), 'plus'),
    view('div', 'rg-work-list', ...projects.map(project =>
      control('rg-work-row', () => open(project), view('span', 'rg-emblem', icon('folder', 32)),
        workCopy(project.name, project.folder), project.pinned ? pinMark() : null,
        view('span', 'rg-caret', icon('chevron-right', 16))))));
}

function sessionTime(timestamp, today, dateFormat) {
  if (!timestamp) return '';
  const date = new Date(timestamp);
  if (date.toDateString() !== today) return dateFormat.format(date);
  return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
}

export function sessionGroup(title, sessions, { active, projects, open, more, all }) {
  const list = view('div', 'rg-work-list');
  const root = view('section', 'rg-work', title && sectionTitle(title, all, t('library.all')), list);
  const names = new Map(projects.map(p => [p.id, p.name]));
  const today = new Date().toDateString();
  const dateFormat = new Intl.DateTimeFormat(getLocale(), { month: 'short', day: 'numeric' });
  for (const session of sessions) {
    const waiting = session.status === 'waiting';
    const status = waiting ? session.question ? 'question' : 'approval'
      : session.status === 'running' ? 'working' : session.cancelled ? 'cancelled'
        : session.status === 'failed' ? 'failed' : 'done';
    const glyph = ({ question:'message-circle-question', approval:'shield-check', working:'loader-circle',
      failed:'info', cancelled:'info', done: session.members > 1 ? 'users' : 'chat' })[status];
    const error = status === 'failed' || status === 'cancelled';
    const mark = error
      ? catalogMark('rg-emblem ' + status, t(status === 'failed' ? 'chat.member_failed' : 'chat.stopped'), icon(glyph, 20))
      : view('span', 'rg-emblem ' + status, icon(glyph, 20));
    const detail = [names.get(session.projectId), session.members > 1 && t('library.members', {n:session.members}),
      waiting || status === 'working' ? t('library.' + status) : sessionTime(session.activityMs, today, dateFormat),
    ].filter(Boolean).join(' · ');
    const row = control('rg-work-row', null, mark, workCopy(session.title, detail),
      session.pinned ? pinMark() : null, session.unread ? catalogMark('rg-unread-dot', t('sessions.unread')) : null);
    if (active === session.id) row.setAttribute('aria-current', 'page');
    let timer, start, held = false;
    const cancel = () => { clearTimeout(timer); start = null; };
    const options = () => { cancel(); if (!held) more(session); held = true; };
    row.addEventListener('pointerdown', e => {
      held = false;
      if (e.button !== 0) return;
      start = [e.clientX, e.clientY];
      timer = setTimeout(options, 520);
    });
    row.addEventListener('pointermove', e => {
      if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 9) cancel();
    });
    for (const type of ['pointerup','pointercancel','pointerleave']) row.addEventListener(type, cancel);
    row.oncontextmenu = e => { e.preventDefault(); options(); };
    row.onclick = e => { if (!held || e.detail === 0) open(session); held = false; };
    list.append(row);
  }
  return root;
}
