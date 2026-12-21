import { createIconSvg as icon } from './icons.js';
import { t } from './i18n.js';
import { control, empty, group, view } from './workbench-ui.js';

const encode = encodeURIComponent;
const list = values => Array.isArray(values) ? values.filter(Boolean) : [];
const compact = values => values.filter(Boolean).join(' · ');
const note = text => view('p', 'ws-note', text);
const toolIcon = id => ({ claude: 'mark-claude', 'claude-bidi': 'mark-claude', codex: 'mark-codex' })[id] || 'terminal';
const toolName = (id, fallback) => ({ claude: 'Claude Code', 'claude-bidi': 'Claude Code', codex: 'Codex' })[id] || fallback || id;
const addRow = (key, action) => ({ icon: 'plus', title: t(key), onClick: action });

function field(label, type, value = '', placeholder = '') {
  const input = view(type === 'textarea' || type === 'select' ? type : 'input', 'ws-input');
  if (input.tagName === 'INPUT') input.type = type;
  if (type === 'textarea') input.rows = 4;
  if (type === 'select') {
    for (const [id, text] of value) input.append(new Option(text, id));
  } else {
    input.value = value;
    input.placeholder = placeholder;
  }
  return { input, node: view('label', 'ws-field', view('span', '', t(label)), input) };
}

// A sheet and its requests belong to a specific computer and page incarnation.
// Late responses must not replace a reopened editor or another computer's list.
function workspace(options) {
  const { mount, actionsEl, transport, connected, onConnectComputer, openSheet, closeSheet, showToast } = options;
  const root = view('div', 'ws-page');
  const token = mount.dataset.detailToken;
  const current = () => mount.dataset.detailToken === token && root.parentNode === mount;
  let generation = 0;
  let load;
  let button;
  let body;
  mount.replaceChildren(root);
  actionsEl.replaceChildren();
  if (!connected || !transport?.isRealtimeConnected?.()) {
    root.append(empty('wifi-off', t('sessions.connect_prompt'), '', [[t('sessions.select_computer'), onConnectComputer]]));
    return null;
  }
  async function request(path, method = 'GET', payload) {
    if (!current()) throw new Error(t('connect.status.disconnected'));
    const response = await transport.fetch(path, payload == null ? { method } : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || 'HTTP ' + response.status);
    if (data == null && method === 'GET') throw new Error(t('ws.load_failed'));
    return data;
  }
  async function refresh() {
    if (!current()) return;
    const sequence = ++generation;
    button.disabled = true;
    const spinner = view('div', 'ws-loading', icon('loader-circle', 19), t('ws.loading'));
    spinner.setAttribute('role', 'status');
    root.replaceChildren(spinner);
    try {
      const content = await load();
      if (current() && sequence === generation) root.replaceChildren(...content.filter(Boolean));
    } catch (error) {
      if (current() && sequence === generation) {
        root.replaceChildren(empty('shield-alert', t('ws.load_failed'), error.message, [[t('nav.refresh'), refresh]]));
      }
    } finally {
      if (current() && sequence === generation) button.disabled = false;
    }
  }
  function sheet(title, render, subtitle = '') {
    if (!current()) return;
    const panel = view('div', 'ws-sheet');
    openSheet({ title, subtitle, onClose: () => { if (body === panel) body = null; }, renderBody(container) {
      body = panel;
      container.append(panel);
      render(panel);
    } });
  }
  function active(panel) {
    return current() && body === panel && panel.isConnected;
  }
  // Disable all sibling actions during a mutation, including the delete button.
  async function perform(panel, run) {
    if (!active(panel) || panel.hasAttribute('aria-busy')) return;
    const controls = [...panel.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled')];
    panel.setAttribute('aria-busy', 'true');
    controls.forEach(node => { node.disabled = true; });
    try {
      await run();
    } catch (error) {
      if (active(panel)) showToast(error.message || t('providers.action_failed'));
    } finally {
      controls.forEach(node => { node.disabled = false; });
      panel.removeAttribute('aria-busy');
    }
  }
  function action(panel, label, run, kind = '') {
    return control('rg-btn ws-button ' + kind, () => perform(panel, run), t(label));
  }
  async function save(panel, path, method, payload, toast) {
    await request(path, method, payload);
    if (!current()) return;
    if (active(panel)) closeSheet();
    if (toast) showToast(t(toast));
    await refresh();
  }
  function remove(panel, title, path, toast) {
    return action(panel, 'providers.delete', () => sheet(title, confirm => {
      confirm.append(note(t('ws.confirm_remove')),
        action(confirm, 'providers.delete', () => save(confirm, path, 'DELETE', null, toast), 'danger'),
        action(confirm, 'chat.cancel', closeSheet, 'soft'));
    }), 'danger');
  }
  function form(panel, fields, label, submit) {
    const submitButton = view('button', 'rg-btn ws-button', t(label));
    if (label === 'providers.save' || label === 'ws.connectors.connect') submitButton.classList.add('rg-compact-action');
    submitButton.type = 'submit';
    const editor = view('form', 'ws-form', ...fields.filter(Boolean).map(item => item.node), submitButton);
    editor.onsubmit = event => {
      event.preventDefault();
      void perform(panel, submit);
    };
    panel.append(editor);
  }
  function start(loader, createKey, create) {
    load = loader;
    button = control('icon-circle-btn ws-toolbar', create || refresh, icon(create ? 'plus' : 'refresh', 20));
    button.setAttribute('aria-label', t(createKey || 'nav.refresh'));
    actionsEl.append(button);
    void refresh();
  }
  return { ...options, start, request, sheet, active, perform, action, save, remove, form, refresh, current };
}

function navigate(ui, page) {
  ui.closeSheet?.();
  ui.onNavigate?.(page);
}

export function renderAgentsPage(options) {
  const ui = workspace(options);
  if (!ui) return;
  const { request, sheet, action, form, save, remove, onStartChat, onNavigate } = ui;

  function edit(agent, tools) {
    sheet(t(agent ? 'ws.agents.edit' : 'ws.agents.create'), panel => {
      const name = field('ws.agents.name', 'text', agent?.name, t('ws.agents.name_placeholder'));
      name.input.maxLength = 80;
      name.input.required = true;
      const available = new Map(tools.map(tool => [tool.id, tool.label]));
      if (agent?.tool && !available.has(agent.tool)) available.set(agent.tool, toolName(agent.tool));
      if (!available.size) {
        panel.append(empty('terminal', t('chat.choose_tool'), '', [[t('nav.manage'), () => navigate(ui, 'harnesses')]]));
        return;
      }
      const tool = field('chat.tool', 'select', available);
      if (agent?.tool) tool.input.value = agent.tool;
      const prompt = field('ws.agents.prompt', 'textarea', agent?.systemPrompt, t('ws.agents.prompt_placeholder'));
      const welcome = field('ws.agents.welcome', 'text', agent?.welcomeMessage, t('ws.agents.welcome_placeholder'));
      form(panel, [name, prompt, welcome, tool], 'providers.save', () => {
        if (!name.input.value.trim()) throw new Error(t('ws.agents.name_placeholder'));
        return save(panel, agent ? '/api/agents/' + encode(agent.id) : '/api/agents', agent ? 'PATCH' : 'POST', {
          name: name.input.value.trim(), tool: tool.input.value, systemPrompt: prompt.input.value.trim(),
          welcomeMessage: welcome.input.value.trim(),
        }, agent ? 'ws.agents.updated' : 'ws.agents.created');
      });
    });
  }
  function startChat(tool, agent) {
    ui.closeSheet();
    onStartChat({ tool, ...(agent?.id ? { templateId: agent.id, templateName: agent.name || '' } : {}) });
  }
  let choices = [];
  ui.start(async () => {
    const [catalog, data] = await Promise.all([request('/api/tools'), request('/api/agents')]);
    const tools = list(catalog.tools).map(item => {
      const id = typeof item === 'string' ? item : item.id || item.name;
      return { id, label: item.label || toolName(id, item.name) };
    }).filter(item => item.id);
    choices = tools;
    const templates = list(data.agents).filter(a => a.id && a.templateSelectable !== false);
    const create = () => edit(null, tools);
    const rows = templates.map(agent => {
      const title = agent.name || agent.id;
      const description = tools.find(tool => tool.id === agent.tool)?.label || toolName(agent.tool);
      return {
        title, icon: 'bot', subtitle: description, builtin: agent.builtin,
        onClick: () => sheet(title, panel => {
          panel.append(note(agent.systemPrompt || agent.welcomeMessage || description));
          if (agent.skills?.length) panel.append(note(list(agent.skills).join(' · ')));
          if (onStartChat) panel.append(action(panel, 'ws.agents.start', () => startChat(agent.tool, agent)));
          if (!agent.builtin) panel.append(
            action(panel, 'providers.edit', () => edit(agent, tools), 'soft'),
            remove(panel, title, '/api/agents/' + encode(agent.id), 'ws.agents.deleted'));
        }),
      };
    });
    const builtins = tools.map(tool => ({
      icon: toolIcon(tool.id), title: tool.label, value: onStartChat && t('ws.agents.start'),
      onClick: onStartChat && (() => startChat(tool.id)),
    }));
    builtins.push(...rows.filter(row => row.builtin));
    return [
      builtins.length && group(t('ws.agents.builtin'), builtins),
      group(t('ws.agents.mine'), [...rows.filter(row => !row.builtin), addRow('ws.agents.create', create)]),
      group(t('ws.apps.heading'), [
        { icon: 'blocks', title: t('ws.apps.title'), onClick: () => capabilities(ui) },
        onNavigate && { icon: 'plug', title: t('ws.connectors.title'), onClick: () => onNavigate('connectors') },
      ]),
    ];
  }, 'ws.agents.create', () => edit(null, choices));
}

const providerPath = id => '/api/providers/' + encode(id) + '/codex/';
const sessionPath = id => '/api/sessions/' + encode(id) + '/harness-capabilities';
async function catalogFor(ui, refresh = false) {
  return ui.activeSessionId ? ui.request(sessionPath(ui.activeSessionId) + (refresh ? '?refresh=true' : '')) : null;
}

function switches(label, rows) {
  const section = group(label, rows);
  for (const row of section.querySelectorAll('.rg-row[aria-pressed]')) {
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', row.getAttribute('aria-pressed'));
    row.removeAttribute('aria-pressed');
    row.querySelector(':scope > svg')?.remove();
    row.append(view('span', 'ws-switch'));
  }
  return section;
}

function capabilities(ui, selected) {
  const { request, action, active, sheet } = ui;
  sheet(t('ws.apps.title'), panel => {
    panel.append(note(t('ws.loading')));
    async function load(refresh = false) {
      const [catalog, data] = await Promise.all([catalogFor(ui, refresh).catch(() => null), request('/api/native-providers')]);
      if (!active(panel)) return;
      const profiles = list(data.providers).filter(p => p.agentType === 'codex' && p.id);
      const profile = profiles.find(p => p.id === (selected || catalog?.providerProfileId)) || profiles[0];
      if (!profile) {
        panel.replaceChildren(empty('blocks', t('providers.empty'), '', [[t('settings.models_row'), () => navigate(ui, 'providers')]]));
        return;
      }
      const prefix = providerPath(profile.id);
      const [preference, sync] = await Promise.all([
        request(prefix + 'plugin-preference').catch(() => null),
        request(prefix + 'capability-sync').catch(() => null),
      ]);
      if (!active(panel)) return;
      function change(path, payload) {
        return async () => {
          await request(path, 'POST', payload);
          if (active(panel)) await load(true);
        };
      }
      const account = field('chat.provider', 'select', profiles.map(p => [p.id, p.displayName || p.id]));
      account.input.value = profile.id;
      account.input.onchange = () => capabilities(ui, account.input.value);
      panel.replaceChildren(account.node);
      function chooseSyncMode() {
        sheet(t('ws.apps.sync'), picker => {
          picker.append(group('', ['approved-auto', 'manual', 'disabled'].map(mode => ({
            title: t('ws.apps.' + mode), checked: sync.mode === mode,
            onClick: () => ui.perform(picker, async () => {
              if (sync.mode !== mode) await request(prefix + 'capability-sync-policy', 'POST', { mode });
              if (active(picker)) capabilities(ui, profile.id);
            }),
          }))));
          if (sync.mode !== 'disabled') picker.append(action(picker, 'ws.apps.sync_now', async () => {
            await request(prefix + 'capability-sync', 'POST', {});
            if (active(picker)) capabilities(ui, profile.id);
          }));
        }, profile.displayName || profile.id);
      }
      if (preference || sync) panel.append(switches('Codex', [
        sync && { icon: 'refresh', title: t('ws.apps.sync'), value: t('ws.apps.' + sync.mode), onClick: chooseSyncMode },
        preference && { icon: 'puzzle', title: t('ws.apps.plugins'), checked: Boolean(preference.desiredEnabled),
          onClick: () => ui.perform(panel, change(prefix + 'plugin-preference', { enabled: !preference.desiredEnabled })) },
      ]));
      const items = catalog?.providerProfileId === profile.id ? list(catalog.items).filter(item => item.source === 'codex') : [];
      for (const kind of ['app', 'skill']) {
        const rows = items.filter(item => item.kind === kind && item.id && item.title).map(item => {
          if (kind === 'app') return { title: item.title, icon: 'folder', value: item.state?.runtime,
            onClick: () => navigate(ui, 'connectors') };
          const enabled = item.state?.desiredConfiguration ? item.state.desiredConfiguration === 'enabled' : item.enabled;
          return { title: item.title, icon: 'file', checked: !!enabled,
            onClick: item.state?.manageable && (() => ui.perform(panel, change(sessionPath(ui.activeSessionId) + '/skills',
              { id: item.id, providerProfileId: profile.id, enabled: !enabled }))) };
        });
        if (rows.length) panel.append(switches(t(kind === 'app' ? 'ws.apps.heading' : 'ws.apps.skills'), rows));
      }
      if (!items.some(item => ['app','skill'].includes(item.kind))) panel.append(note(t('ws.apps.no_session')));
      panel.append(action(panel, 'nav.refresh', () => load(true), 'soft'));
    }
    void load().catch(error => { if (active(panel)) panel.replaceChildren(note(error.message)); });
  });
}

function authorization(ui, panel, data, path) {
  const link = view('a', 'rg-btn ws-button', t('ws.auth.open'), icon('external-link', 17));
  const url = new URL(data.authUrl || data.authorizationUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error(t('providers.action_failed'));
  link.href = url.href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const status = note(url.hostname);
  const job = data.id && path ? path + '/' + encode(data.id) : null;
  const check = ui.action(panel, 'nav.refresh', async () => {
    if (job) {
      const result = await ui.request(job);
      if (!ui.active(panel)) return;
      if (result.state !== 'connected') {
        status.textContent = result.state || t('ws.connectors.disconnected');
        return;
      }
    }
    ui.closeSheet();
    await ui.refresh();
  }, 'soft');
  panel.replaceChildren(status, link, check);
  if (job && data.mobileCallbackSupported) {
    const callback = field('ws.auth.callback', 'url');
    callback.input.required = true;
    callback.input.autocomplete = 'off';
    callback.input.spellcheck = false;
    ui.form(panel, [callback], 'ws.connectors.connect', async () => {
      await ui.request(job, 'POST', { callbackUrl: callback.input.value });
      callback.input.value = '';
      if (ui.active(panel)) callback.node.closest('form')?.remove();
    });
  }
  if (job) panel.append(ui.action(panel, 'chat.cancel', () => ui.save(panel, job, 'DELETE'), 'soft'));
}

const services = [
  ['github', 'GitHub', 'globe'],
  ['drive', 'Google Drive', 'folder'],
  ['calendar/google', 'Google Calendar', 'calendar-days'],
  ['gmail', 'Gmail', 'mail'],
  ['mail', 'Mail', 'inbox'],
];

function serviceRow(ui, [id, title, glyph], data) {
  const state = data.capabilityState || data.binding?.capabilityState || data.status;
  const ready = state === 'ready' || !!(data.connected || data.authenticated || data.initialized || data.login);
  const configured = data.configured !== false && data.credentialsPresent !== false;
  const value = t('ws.connectors.' + (ready ? 'connected' : configured ? 'disconnected' : 'not_configured'));
  const account = data.binding?.accountHint || data.accountHint || data.login || data.email || data.address || data.identity?.address;
  return {
    icon: glyph, title, value, online: ready,
    onClick: () => ui.sheet(title, panel => {
      panel.append(note(compact([value, account])));
      if (ready && id === 'github') {
        panel.append(ui.action(panel, 'ws.connectors.disconnect',
          () => ui.save(panel, '/api/connectors/github/disconnect', 'POST', {}), 'danger'));
      } else if (!ready && configured && id !== 'mail') {
        panel.append(ui.action(panel, 'ws.connectors.connect', async () => {
          const result = await ui.request(id === 'github' ? '/api/connectors/github/authorize'
            : '/api/connectors/calendar/google/authorize', 'POST', {});
          if (ui.active(panel)) authorization(ui, panel, result);
        }));
      }
      panel.append(ui.action(panel, 'nav.refresh', () => { ui.closeSheet(); return ui.refresh(); }, 'soft'));
    }, ui.computer?.alias),
  };
}

function serverRow(ui, server, scope, catalog) {
  const type = typeof server.transport === 'string' ? server.transport : server.transport?.type;
  const title = server.name;
  const path = scope.path + '/' + encode(title);
  const subtitle = compact([scope.label, type || (server.url ? 'HTTP' : 'stdio')]);
  const canAuthorize = scope.oauth && /http|sse/i.test(type || '');
  const auth = scope.id && scope.id === catalog?.providerProfileId
    ? list(catalog.items).find(item => item.kind === 'mcp' && item.title === title)?.state?.authorization
    : null;
  const online = auth === 'connected' || auth === 'credential_configured';
  const value = online ? t('ws.connectors.connected') : auth === 'authorization_required' ? t('ws.connectors.disconnected') : '';
  return {
    title, icon: 'server', subtitle, online, value,
    onClick: () => ui.sheet(title, panel => {
      panel.append(group(t('ws.mcp.servers'), [
        { icon: 'cpu', title: t('chat.tool'), value: scope.label },
        value && { icon: 'shield', title: t('ws.auth.status'), online, value },
      ]));
      if (canAuthorize) panel.append(ui.action(panel, 'ws.connectors.connect', async () => {
        const job = await ui.request(path + '/oauth', 'POST', {});
        if (ui.active(panel)) authorization(ui, panel, job, path + '/oauth');
      }));
      panel.append(ui.remove(panel, title, path, 'ws.mcp.removed'));
    }),
  };
}

export function renderConnectorsMcpPage(options) {
  const ui = workspace(options);
  if (!ui) return;
  let scopes = [];
  let selected;
  function add() {
    ui.sheet(t('ws.mcp.add'), panel => {
      if (!scopes.length) {
        panel.append(note(t('ws.load_failed')));
        return;
      }
      const target = field('ws.mcp.target', 'select', scopes.map(s => [s.path, s.label]));
      const name = field('ws.mcp.server_name', 'text');
      const endpoint = field('ws.mcp.endpoint', 'text');
      const args = field('ws.mcp.args', 'text');
      name.input.required = endpoint.input.required = true;
      name.input.pattern = '[a-zA-Z0-9][a-zA-Z0-9_\\-]{0,127}';
      endpoint.input.autocapitalize = args.input.autocapitalize = 'none';
      endpoint.input.spellcheck = args.input.spellcheck = false;
      ui.form(panel, [name, endpoint, args, target], 'ws.mcp.add', () => {
        const input = endpoint.input.value.trim();
        const isUrl = /^https?:\/\//i.test(input);
        const params = args.input.value.trim();
        if (!name.input.value.trim() || !input || (isUrl && params)) throw new Error(t('ws.mcp.required'));
        return ui.save(panel, target.input.value, 'POST', {
          name: name.input.value.trim(),
          ...(isUrl ? { url: input } : { command: input, args: params ? params.split(/\s+/) : [] }),
        }, 'ws.mcp.added');
      });
    }, ui.computer?.alias);
  }
  ui.start(async () => {
    const read = path => ui.request(path).catch(() => null);
    const [statuses, providers, catalog, runtime] = await Promise.all([
      Promise.all(services.map(([id]) => read('/api/connectors/' + id + '/status'))),
      read('/api/native-providers'), catalogFor(ui).catch(() => null), read('/api/harnesses'),
    ]);
    const profiles = list(providers?.providers).filter(p => p.agentType === 'codex' && p.id);
    const profile = profiles.find(p => p.id === (selected || catalog?.providerProfileId)) || profiles[0];
    function choose() {
      if (!profiles.length) return navigate(ui, 'providers');
      ui.sheet(t('ws.mcp.account'), panel => {
        panel.append(group('', profiles.map(p => ({
          title: p.displayName || p.id, checked: p.id === profile?.id,
          onClick: () => { selected = p.id; ui.closeSheet(); void ui.refresh(); },
        }))));
      });
    }
    // Both Codex discovery endpoints invoke the CLI. A clean computer
    // should present setup without attempting to run a missing binary.
    const codex = list(runtime?.harnesses).find(h => h.id === 'codex');
    const codexMissing = codex && !(codex.installed ?? codex.available);
    const targets = [
      !codexMissing && profile && { path: providerPath(profile.id) + 'mcp-servers', id: profile.id,
        label: compact(['Codex', profile.displayName || profile.id]), oauth: profile.authType === 'oauth' },
      !codexMissing && { path: '/api/codex/mcp-servers', label: 'Codex' },
      { path: '/api/claude/mcp-servers', label: 'Claude Code' },
    ].filter(Boolean);
    const results = await Promise.all(targets.map(scope => read(scope.path)));
    scopes = targets.filter((scope, i) => results[i]);
    const connectors = services.map((service, i) => statuses[i] && serviceRow(ui, service, statuses[i])).filter(Boolean);
    if (!connectors.length && !scopes.length) throw new Error(t('ws.connectors.empty'));
    const servers = results.flatMap((result, i) => list(result?.servers)
      .filter(server => server.name).map(server => serverRow(ui, server, targets[i], catalog)));
    return [
      group('', [{ icon: 'monitor', title: ui.computer?.alias || ui.computer?.instanceId || t('sessions.select_computer'),
        value: t('connect.connected'), online: true, onClick: ui.onConnectComputer }]),
      connectors.length && group(t('ws.connectors.section'), connectors),
      group(t('ws.mcp.servers'), [...servers, scopes.length ? addRow('ws.mcp.add', add)
        : { icon: 'refresh', title: t('ws.load_failed'), onClick: ui.refresh }]),
      group('Codex', [
        codexMissing && { icon: 'mark-codex', title: t('settings.harnesses_row'), value: t('harnesses.install'), onClick: () => navigate(ui, 'harnesses') },
        { icon: 'user-round', title: t('ws.mcp.account'), value: profile?.displayName || profile?.id, onClick: choose },
        { icon: 'blocks', title: t('ws.apps.title'), onClick: () => capabilities(ui, profile?.id) },
        { icon: 'shield', title: t('ws.mcp.rules'), onClick: () => navigate(ui, 'permission') },
      ]),
    ];
  }, 'ws.mcp.add', add);
}

function fileSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return bytes + ' B';
  return bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
}

export function renderWorkspaceFilesPage(options) {
  const ui = workspace(options);
  if (!ui) return;
  const projects = list(ui.projects).filter(project => project.folder);
  const locations = new Map([['~', t('ws.files.home_dir')], ...projects.map(p => [p.folder, p.name || p.folder])]);
  let root = ui.initialWorkspace || projects[0]?.folder || '~';
  if (!locations.has(root)) locations.set(root, root);
  let directory = options.initialDirectory || '';
  const enter = path => {
    directory = path;
    options.onNavigate?.(root, path);
    void ui.refresh();
  };

  function preview(entry) {
    const url = '/api/workspace-files/content?workspace=' + encode(root) + '&path=' + encode(entry.path);
    const download = () => ui.transport.downloadFile(url + '&download=1', entry.name);
    const pdf = entry.kind === 'pdf' || /\.pdf$/i.test(entry.name);
    ui.sheet(entry.name, panel => {
      const content = view('pre', 'ws-preview', t('ws.loading'));
      const actions = view('div', 'ws-file-actions');
      const project = projects.find(p => p.folder === root);
      function openChat() {
        const path = project ? entry.path : root.replace(/[\\/]+$/, '') + '/' + entry.path;
        ui.closeSheet();
        ui.onOpenFileInChat(project?.id || '', t('ws.files.ask') + '\n' + JSON.stringify(path));
      }
      function renderActions(file) {
        const shareData = file && { files: [file], title: entry.name };
        const canShare = shareData && navigator.share && navigator.canShare?.(shareData);
        const share = () => ui.perform(panel, async () => {
          try { await navigator.share(shareData); }
          catch (error) { if (error.name !== 'AbortError') throw error; }
        });
        actions.replaceChildren(group('', [
          ui.onOpenFileInChat && { icon: 'message-square', title: t('ws.files.chat'), onClick: openChat },
          canShare && { icon: 'share-2', title: t('ws.files.share'), onClick: share },
          { icon: 'download', title: t('ws.files.download'), onClick: () => ui.perform(panel, download) },
        ]));
      }
      panel.append(pdf ? note(compact(['PDF', fileSize(entry.sizeBytes)])) : content, actions);
      renderActions();
      // Keep PDFs on the download path so opening a sheet never prefetches an unbounded file.
      if (pdf) return;
      async function load() {
        const response = await ui.transport.fetch(url, { method: 'GET', lane: 'bulk' });
        if (!response.ok) throw new Error(t('ws.load_failed'));
        const blob = await response.blob();
        const text = await blob.text();
        if (!ui.active(panel)) return;
        content.textContent = text;
        if (navigator.share && navigator.canShare) renderActions(new File([blob], entry.name, { type: entry.mimeType || blob.type }));
      }
      void load().catch(error => { if (ui.active(panel)) content.textContent = error.message; });
    }, entry.path);
  }

  ui.start(async () => {
    const search = view('input');
    search.type = 'search';
    search.placeholder = t('ws.files.search');
    search.setAttribute('aria-label', search.placeholder);
    const input = view('label', 'ws-search', icon('search', 18), search);
    const path = view('div', 'ws-path');
    const selectLocation = () => ui.sheet(t('ws.files.title'), panel => {
      panel.append(group('', Array.from(locations, ([folder, title]) => ({
        title, subtitle: folder, icon: 'folder', checked: folder === root,
        onClick: () => { root = folder; ui.closeSheet(); enter(''); },
      }))));
    });
    const scope = control('ws-location', directory ? () => enter('') : selectLocation,
      locations.get(root), directory ? null : icon('chevron-down', 14));
    path.append(scope);
    if (directory) {
      const parts = directory.split('/');
      parts.forEach((name, index) => {
        path.append(' / ', index === parts.length - 1 ? name
          : control('ws-location', () => enter(parts.slice(0, index + 1).join('/')), name));
      });
    }
    const container = view('div', 'ws-files');
    const folder = directory;
    let data;
    try {
      data = await ui.request('/api/workspace-files?workspace=' + encode(root) + '&path=' + encode(folder));
    } catch (error) {
      return [path, empty('folder', t('ws.load_failed'), error.message,
        [[t('nav.refresh'), ui.refresh], ...(folder ? [[t('ws.files.parent'), () => enter(folder.split('/').slice(0, -1).join('/'))]] : [])])];
    }
    const children = [...list(data.directories), ...list(data.files)].filter(item => {
      if (!item.path || !item.name) return false;
      return item.path.split('/').slice(0, -1).join('/') === folder;
    });
    function render() {
      const query = search.value.trim().toLocaleLowerCase();
      const rows = children.filter(item => item.name.toLocaleLowerCase().includes(query)).map(item => ({
        icon: item.kind === 'directory' ? 'folder' : item.kind === 'pdf' ? 'file-down' : 'file-text',
        title: item.name, value: fileSize(item.sizeBytes),
        onClick: () => item.kind === 'directory' ? enter(item.path) : preview(item),
      }));
      container.replaceChildren(rows.length ? group('', rows) :
        empty(query ? 'search' : 'folder', t(query ? 'chat.no_results' : 'ws.files.empty')));
    }
    search.oninput = render;
    render();
    return [input, path, container, data.truncated && note(t('ws.files.truncated'))];
  });
}

function dateLabel(value) {
  const date = Date.parse(value);
  return Number.isFinite(date) ? new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function triggerState(item) {
  switch (item.status) {
    case 'delivered': return t('ws.triggers.sent');
    case 'delivering': return t('library.working');
    case 'failed': return t('sessions.status.failed');
    case 'cancelled': return t('ws.triggers.paused');
    default: return t(item.enabled === false ? 'ws.triggers.paused' : 'ws.triggers.waiting');
  }
}

export function renderTriggersPage(options) {
  const ui = workspace(options);
  if (!ui) return;
  const sessions = list(ui.sessions).filter(item => item.id);
  const names = new Map(sessions.map(s => [s.id, s.title || s.id]));
  const path = id => '/api/triggers/' + encode(id);

  function edit(existing) {
    const selected = existing?.sessionId || ui.activeSessionId;
    const targets = new Map(names);
    if (selected && !targets.has(selected)) targets.set(selected, selected);
    if (!targets.size) {
      ui.onStartChat?.({});
      return;
    }
    ui.sheet(t(existing ? 'ws.triggers.edit' : 'ws.triggers.create'), panel => {
      const title = field('ws.triggers.title_label', 'text', existing?.title, t('ws.triggers.title_placeholder'));
      const session = field('ws.triggers.session', 'select', targets);
      if (selected) session.input.value = selected;
      const time = Date.parse(existing?.scheduledAt);
      const minutes = Number.isFinite(time) ? Math.max(1, Math.ceil((time - Date.now()) / 60000)) : 30;
      const delay = field('ws.triggers.delay_minutes', 'number', minutes);
      delay.input.min = '1';
      delay.input.max = String(Math.max(43200, minutes));
      const message = field('ws.triggers.prompt', 'textarea', existing?.text, t('ws.triggers.prompt_placeholder'));
      title.input.required = delay.input.required = message.input.required = true;
      ui.form(panel, [title, session, (!existing || existing.scheduledAt) && delay, message], 'providers.save', () => {
        const sessionId = session.input.value;
        const payload = { title: title.input.value.trim(), text: message.input.value.trim(), sessionId };
        if (!sessionId || !payload.title || !payload.text) throw new Error(t('ws.triggers.session_required'));
        if (!existing || (existing.scheduledAt && delay.input.valueAsNumber !== minutes)) {
          payload.scheduledAt = new Date(Date.now() + delay.input.valueAsNumber * 60000).toISOString();
        }
        if (!existing || existing.sessionId !== sessionId) {
          const tool = sessions.find(item => item.id === sessionId)?.tool;
          if (tool) payload.tool = tool;
        }
        if (!existing) payload.enabled = true;
        return ui.save(panel, existing ? path(existing.id) : '/api/triggers', existing ? 'PATCH' : 'POST',
          payload, existing ? 'ws.triggers.updated' : 'ws.triggers.created');
      });
    });
  }
  const create = () => edit(null);
  function row(item) {
    const title = item.title || t('ws.triggers.untitled');
    const enabled = item.enabled !== false;
    const editable = item.actionType !== 'responsibility_wake' && !['delivered', 'delivering'].includes(item.status);
    const subtitle = dateLabel(item.scheduledAt) || item.eventType;
    return { title, subtitle, icon: 'clock', value: triggerState(item),
      onClick: () => ui.sheet(title, panel => {
        panel.append(note(item.text || triggerState(item)));
        if (item.lastError) panel.append(note(item.lastError));
        if (editable) panel.append(
          ui.action(panel, enabled ? 'ws.triggers.pause' : 'ws.triggers.enable',
            () => ui.save(panel, path(item.id), 'PATCH', { enabled: !enabled }, 'ws.triggers.updated')),
          ui.action(panel, 'providers.edit', () => edit(item), 'soft'));
        if (item.actionType !== 'responsibility_wake' && item.status !== 'delivering') {
          panel.append(ui.remove(panel, title, path(item.id), 'ws.triggers.deleted'));
        }
      }, compact([names.get(item.sessionId), subtitle, triggerState(item)])),
    };
  }

  const action = names.size || ui.activeSessionId ? 'ws.triggers.later' : 'nav.new_chat';
  ui.start(async () => {
    const data = await ui.request('/api/triggers');
    const groups = new Map();
    for (const item of list(data.triggers)) {
      if (!item.id) continue;
      if (!groups.has(item.sessionId)) groups.set(item.sessionId, []);
      groups.get(item.sessionId).push(row(item));
    }
    if (!groups.size) return [empty('calendar-clock', t('ws.triggers.empty'), t('ws.triggers.hint'), [[t(action), create]])];
    const sections = [];
    if (groups.has(ui.activeSessionId)) {
      sections.push(group(t('ws.triggers.current'), groups.get(ui.activeSessionId)));
      groups.delete(ui.activeSessionId);
    }
    for (const [id, rows] of groups) sections.push(group(names.get(id) || id, rows));
    return [...sections, control('rg-btn ws-button soft', create, t(action))];
  }, 'ws.triggers.create', create);
}
