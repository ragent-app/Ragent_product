// Native Workspace & Tools Subpages matching Android WebParitySurface.kt & WebParityViewModel.kt:
// 1. Agents & Apps (/api/agents CRUD)
// 2. Connectors & MCP Servers (/api/connectors/*, /api/claude/mcp-servers, /api/codex/mcp-servers)
// 3. Workspace Files (/api/workspace-files + /api/workspace-files/content)
// 4. Scheduled Work / Triggers (/api/triggers CRUD)

import { createIconSvg } from './icons.js';
import { t } from './i18n.js';

async function apiJson(transport, path, options = {}) {
  const res = await transport.fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function buildDisconnectedCard(onConnectComputer) {
  const card = document.createElement('div');
  card.className = 'grouped-card quiet-card-body';
  const p = document.createElement('p');
  p.className = 'muted-copy';
  p.textContent = t('sessions.connect_prompt');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  btn.textContent = t('sessions.select_computer');
  btn.addEventListener('click', () => onConnectComputer?.());
  card.append(p, btn);
  return card;
}

function buildSkeletonCard() {
  const card = document.createElement('div');
  card.className = 'grouped-card quiet-card-body';
  const p = document.createElement('p');
  p.className = 'muted-copy';
  p.textContent = t('ws.loading');
  card.appendChild(p);
  return card;
}

function buildErrorCard(message, onRetry) {
  const card = document.createElement('div');
  card.className = 'grouped-card quiet-card-body';
  const p = document.createElement('p');
  p.className = 'muted-copy';
  p.textContent = message || t('ws.load_failed');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  btn.textContent = t('nav.refresh');
  btn.addEventListener('click', onRetry);
  card.append(p, btn);
  return card;
}

function formatIsoShort(value) {
  if (!value) return '—';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return String(value);
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(value);
  }
}

// =========================================================================
// 1. Agents & Apps Page (/api/agents)
// =========================================================================
export function renderAgentsPage({
  mount,
  actionsEl,
  transport,
  connected,
  onConnectComputer,
  openSheet,
  closeSheet,
  showToast,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let agents = [];
  let tools = ['codex', 'claude', 'agy'];
  let renderSeq = 0;

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  addBtn.textContent = t('ws.agents.create');
  addBtn.addEventListener('click', () => openAgentEditor(null));

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadAndRender(); });

  actionsEl.append(addBtn, refBtn);

  function openAgentEditor(existing = null) {
    const isEdit = Boolean(existing?.id);
    openSheet({
      title: isEdit ? t('ws.agents.edit') : t('ws.agents.create'),
      subtitle: isEdit ? (existing.name || existing.id) : t('ws.agents.subtitle'),
      renderBody(body) {
        const form = document.createElement('form');
        form.className = 'login-form';

        const nameField = document.createElement('label');
        nameField.className = 'field-group';
        const nameLbl = document.createElement('span');
        nameLbl.textContent = t('ws.agents.name');
        const nameInput = document.createElement('input');
        nameInput.className = 'text-input';
        nameInput.value = existing?.name || '';
        nameInput.placeholder = t('ws.agents.name_placeholder');
        nameInput.maxLength = 80;
        nameInput.required = true;
        nameField.append(nameLbl, nameInput);

        const toolField = document.createElement('label');
        toolField.className = 'field-group';
        const toolLbl = document.createElement('span');
        toolLbl.textContent = t('ws.agents.tool');
        const toolSelect = document.createElement('select');
        toolSelect.className = 'text-input';
        const toolOptions = [...new Set([existing?.tool, ...tools].filter(Boolean))];
        for (const tl of toolOptions) {
          const opt = document.createElement('option');
          opt.value = tl;
          opt.textContent = tl;
          if ((existing?.tool || 'codex') === tl) opt.selected = true;
          toolSelect.appendChild(opt);
        }
        toolField.append(toolLbl, toolSelect);

        const promptField = document.createElement('label');
        promptField.className = 'field-group';
        const promptLbl = document.createElement('span');
        promptLbl.textContent = t('ws.agents.prompt');
        const promptArea = document.createElement('textarea');
        promptArea.className = 'text-input runtime-textarea';
        promptArea.rows = 4;
        promptArea.value = existing?.systemPrompt || '';
        promptArea.placeholder = t('ws.agents.prompt_placeholder');
        promptField.append(promptLbl, promptArea);

        const welcomeField = document.createElement('label');
        welcomeField.className = 'field-group';
        const welcomeLbl = document.createElement('span');
        welcomeLbl.textContent = t('ws.agents.welcome');
        const welcomeInput = document.createElement('input');
        welcomeInput.className = 'text-input';
        welcomeInput.value = existing?.welcomeMessage || '';
        welcomeInput.placeholder = t('ws.agents.welcome_placeholder');
        welcomeField.append(welcomeLbl, welcomeInput);

        const submitBtn = document.createElement('button');
        submitBtn.type = 'submit';
        submitBtn.className = 'pill-btn pill-btn-primary full-width';
        submitBtn.textContent = isEdit ? t('providers.save') : t('ws.agents.create');

        form.append(nameField, toolField, promptField, welcomeField, submitBtn);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = nameInput.value.trim();
          if (!name) return;
          submitBtn.disabled = true;
          try {
            const payload = {
              name,
              tool: toolSelect.value || 'codex',
              systemPrompt: promptArea.value.trim(),
              welcomeMessage: welcomeInput.value.trim(),
            };
            if (isEdit) {
              await apiJson(transport, `/api/agents/${encodeURIComponent(existing.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              showToast(t('ws.agents.updated'));
            } else {
              await apiJson(transport, '/api/agents', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              showToast(t('ws.agents.created'));
            }
            closeSheet();
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            submitBtn.disabled = false;
          }
        });
        body.appendChild(form);
      },
    });
  }

  function renderList() {
    mount.replaceChildren();
    if (!agents.length) {
      const empty = document.createElement('div');
      empty.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('ws.agents.empty');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      btn.textContent = t('ws.agents.create');
      btn.addEventListener('click', () => openAgentEditor(null));
      empty.append(p, btn);
      mount.appendChild(empty);
      return;
    }

    const card = document.createElement('div');
    card.className = 'grouped-card';
    agents.forEach((agent, idx) => {
      const row = document.createElement('div');
      row.className = 'list-row-static runtime-card-row';

      const copy = document.createElement('div');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = agent.name || agent.id;

      const metaParts = [agent.tool || 'codex'];
      if (agent.builtin) metaParts.push(t('ws.agents.builtin'));
      if (Array.isArray(agent.skills) && agent.skills.length) {
        metaParts.push(`${agent.skills.length} skills`);
      }
      const subEl = document.createElement('span');
      subEl.className = 'row-subtitle';
      subEl.textContent = metaParts.join(' · ');

      copy.append(titleEl, subEl);
      if (agent.systemPrompt) {
        const desc = document.createElement('span');
        desc.className = 'row-subtitle';
        desc.style.whiteSpace = 'normal';
        desc.textContent = String(agent.systemPrompt).slice(0, 140);
        copy.appendChild(desc);
      }

      const btnWrap = document.createElement('div');
      btnWrap.className = 'runtime-card-actions';
      if (!agent.builtin) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
        editBtn.textContent = t('providers.edit');
        editBtn.addEventListener('click', () => openAgentEditor(agent));

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
        delBtn.textContent = t('providers.delete');
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            await apiJson(transport, `/api/agents/${encodeURIComponent(agent.id)}`, { method: 'DELETE' });
            showToast(t('ws.agents.deleted'));
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            delBtn.disabled = false;
          }
        });
        btnWrap.append(editBtn, delBtn);
      }

      row.append(copy, btnWrap);
      card.appendChild(row);
      if (idx < agents.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider full';
        card.appendChild(div);
      }
    });
    mount.appendChild(card);
  }

  const capturedMountToken = mount?.dataset?.detailToken || '';
  const isMountStale = () => Boolean(capturedMountToken && mount?.dataset?.detailToken !== capturedMountToken);

  async function loadAndRender() {
    if (isMountStale()) return;
    const seq = ++renderSeq;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const [agentsRes, toolsRes] = await Promise.all([
        apiJson(transport, '/api/agents', { method: 'GET' }),
        apiJson(transport, '/api/tools', { method: 'GET' }).catch(() => ({ tools: [] })),
      ]);
      if (seq !== renderSeq || isMountStale()) return;
      agents = Array.isArray(agentsRes?.agents) ? agentsRes.agents : [];
      const rawTools = Array.isArray(toolsRes?.tools) ? toolsRes.tools : [];
      const ids = rawTools.map((x) => (typeof x === 'string' ? x : String(x?.id || x?.name || ''))).filter(Boolean);
      if (ids.length) tools = ids;
      renderList();
    } catch (err) {
      if (seq !== renderSeq || isMountStale()) return;
      mount.replaceChildren(buildErrorCard(err?.message, () => { void loadAndRender(); }));
    }
  }

  void loadAndRender();
}

// =========================================================================
// 2. Connectors & MCP Servers Page (/api/connectors/* + Claude/Codex MCP)
// =========================================================================
export function renderConnectorsMcpPage({
  mount,
  actionsEl,
  transport,
  connected,
  onConnectComputer,
  openSheet,
  closeSheet,
  showToast,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let connectors = [];
  let claudeServers = [];
  let codexServers = [];
  let renderSeq = 0;

  const addMcpBtn = document.createElement('button');
  addMcpBtn.type = 'button';
  addMcpBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  addMcpBtn.textContent = t('ws.mcp.add');
  addMcpBtn.addEventListener('click', () => openAddMcpSheet());

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadAndRender(); });

  actionsEl.append(addMcpBtn, refBtn);

  function openAddMcpSheet() {
    openSheet({
      title: t('ws.mcp.add'),
      subtitle: t('ws.mcp.add_sub'),
      renderBody(body) {
        const form = document.createElement('form');
        form.className = 'login-form';

        const targetField = document.createElement('label');
        targetField.className = 'field-group';
        const targetLbl = document.createElement('span');
        targetLbl.textContent = t('ws.mcp.target');
        const targetSel = document.createElement('select');
        targetSel.className = 'text-input';
        for (const [id, lbl] of [['codex', 'Codex MCP'], ['claude', 'Claude Code MCP']]) {
          const opt = document.createElement('option');
          opt.value = id;
          opt.textContent = lbl;
          targetSel.appendChild(opt);
        }
        targetField.append(targetLbl, targetSel);

        const nameField = document.createElement('label');
        nameField.className = 'field-group';
        const nameLbl = document.createElement('span');
        nameLbl.textContent = t('ws.mcp.server_name');
        const nameInput = document.createElement('input');
        nameInput.className = 'text-input';
        nameInput.placeholder = 'filesystem';
        nameInput.required = true;
        nameField.append(nameLbl, nameInput);

        const urlField = document.createElement('label');
        urlField.className = 'field-group';
        const urlLbl = document.createElement('span');
        urlLbl.textContent = t('ws.mcp.url');
        const urlInput = document.createElement('input');
        urlInput.className = 'text-input';
        urlInput.placeholder = 'https://mcp.example.com/sse';
        urlField.append(urlLbl, urlInput);

        const cmdField = document.createElement('label');
        cmdField.className = 'field-group';
        const cmdLbl = document.createElement('span');
        cmdLbl.textContent = t('ws.mcp.command');
        const cmdInput = document.createElement('input');
        cmdInput.className = 'text-input';
        cmdInput.placeholder = 'npx';
        cmdField.append(cmdLbl, cmdInput);

        const argsField = document.createElement('label');
        argsField.className = 'field-group';
        const argsLbl = document.createElement('span');
        argsLbl.textContent = t('ws.mcp.args');
        const argsInput = document.createElement('input');
        argsInput.className = 'text-input';
        argsInput.placeholder = '-y @modelcontextprotocol/server-filesystem /path';
        argsField.append(argsLbl, argsInput);

        const submitBtn = document.createElement('button');
        submitBtn.type = 'submit';
        submitBtn.className = 'pill-btn pill-btn-primary full-width';
        submitBtn.textContent = t('ws.mcp.add');

        form.append(targetField, nameField, urlField, cmdField, argsField, submitBtn);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const name = nameInput.value.trim();
          const url = urlInput.value.trim();
          const command = cmdInput.value.trim();
          const args = argsInput.value.trim() ? argsInput.value.trim().split(/\s+/) : [];
          if (!name || (!url && !command)) {
            showToast(t('ws.mcp.required'));
            return;
          }
          submitBtn.disabled = true;
          try {
            const endpoint = targetSel.value === 'claude' ? '/api/claude/mcp-servers' : '/api/codex/mcp-servers';
            await apiJson(transport, endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name, ...(url ? { url } : {}), ...(command ? { command, args } : {}) }),
            });
            closeSheet();
            showToast(t('ws.mcp.added'));
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            submitBtn.disabled = false;
          }
        });
        body.appendChild(form);
      },
    });
  }

  function buildMcpSection(title, servers, deleteBasePath) {
    const sec = document.createElement('section');
    sec.className = 'settings-group';
    const h = document.createElement('h3');
    h.className = 'section-overline';
    h.textContent = title;
    const card = document.createElement('div');
    card.className = 'grouped-card';
    if (!servers.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body muted-copy';
      empty.textContent = t('ws.mcp.empty');
      card.appendChild(empty);
    } else {
      servers.forEach((srv, idx) => {
        const name = String(srv?.name || srv?.id || '').trim();
        const row = document.createElement('div');
        row.className = 'list-row-static runtime-card-row';
        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = name || 'MCP';
        const subEl = document.createElement('span');
        subEl.className = 'row-subtitle';
        const detail = srv?.url
          ? String(srv.url)
          : [srv?.command, ...(Array.isArray(srv?.args) ? srv.args : [])].filter(Boolean).join(' ');
        subEl.textContent = detail || (srv?.transport || 'stdio');
        copy.append(titleEl, subEl);

        const btnWrap = document.createElement('div');
        btnWrap.className = 'runtime-card-actions';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
        delBtn.textContent = t('providers.delete');
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            await apiJson(transport, `${deleteBasePath}/${encodeURIComponent(name)}`, { method: 'DELETE' });
            showToast(t('ws.mcp.removed'));
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            delBtn.disabled = false;
          }
        });
        btnWrap.appendChild(delBtn);

        row.append(copy, btnWrap);
        card.appendChild(row);
        if (idx < servers.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider full';
          card.appendChild(div);
        }
      });
    }
    sec.append(h, card);
    return sec;
  }

  function renderList() {
    mount.replaceChildren();

    const connSec = document.createElement('section');
    connSec.className = 'settings-group';
    const connHead = document.createElement('h3');
    connHead.className = 'section-overline';
    connHead.textContent = t('ws.connectors.section');
    const connCard = document.createElement('div');
    connCard.className = 'grouped-card';
    if (!connectors.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body muted-copy';
      empty.textContent = t('ws.connectors.empty');
      connCard.appendChild(empty);
    } else {
      connectors.forEach((c, idx) => {
        const row = document.createElement('div');
        row.className = 'list-row-static runtime-card-row';
        const copy = document.createElement('div');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = c.name;
        const subEl = document.createElement('span');
        subEl.className = 'row-subtitle';
        subEl.textContent = c.detail || (c.ready ? t('ws.connectors.connected') : t('ws.connectors.disconnected'));
        const pill = document.createElement('span');
        pill.className = `runtime-status-pill ${c.ready ? 'is-ready' : 'is-muted'}`;
        pill.textContent = c.ready ? t('ws.connectors.connected') : t('ws.connectors.disconnected');
        copy.append(titleEl, subEl, pill);

        const btnWrap = document.createElement('div');
        btnWrap.className = 'runtime-card-actions';
        if (c.canAuthorize && !c.ready) {
          const authBtn = document.createElement('button');
          authBtn.type = 'button';
          authBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
          authBtn.textContent = t('ws.connectors.connect');
          authBtn.addEventListener('click', async () => {
            authBtn.disabled = true;
            try {
              const res = await apiJson(transport, c.authorizePath, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{}',
              });
              const authUrl = res?.authUrl || res?.url || '';
              if (authUrl) {
                window.open(authUrl, '_blank', 'noopener,noreferrer');
                showToast(t('ws.connectors.auth_opened'));
              } else {
                showToast(res?.message || t('providers.action_failed'));
              }
            } catch (err) {
              showToast(err?.message || t('providers.action_failed'));
            } finally {
              authBtn.disabled = false;
            }
          });
          btnWrap.appendChild(authBtn);
        }
        if (c.canDisconnect && c.ready) {
          const discBtn = document.createElement('button');
          discBtn.type = 'button';
          discBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
          discBtn.textContent = t('ws.connectors.disconnect');
          discBtn.addEventListener('click', async () => {
            discBtn.disabled = true;
            try {
              await apiJson(transport, c.disconnectPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
              showToast(t('ws.connectors.disconnected'));
              await loadAndRender();
            } catch (err) {
              showToast(err?.message || t('providers.action_failed'));
              discBtn.disabled = false;
            }
          });
          btnWrap.appendChild(discBtn);
        }
        row.append(copy, btnWrap);
        connCard.appendChild(row);
        if (idx < connectors.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider full';
          connCard.appendChild(div);
        }
      });
    }
    connSec.append(connHead, connCard);

    mount.append(
      connSec,
      buildMcpSection('Codex MCP', codexServers, '/api/codex/mcp-servers'),
      buildMcpSection('Claude Code MCP', claudeServers, '/api/claude/mcp-servers'),
    );
  }

  const capturedConnMountToken = mount?.dataset?.detailToken || '';
  const isConnMountStale = () => Boolean(capturedConnMountToken && mount?.dataset?.detailToken !== capturedConnMountToken);

  async function loadAndRender() {
    if (isConnMountStale()) return;
    const seq = ++renderSeq;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const [ghRes, calRes, mailRes, claudeRes, codexRes] = await Promise.all([
        apiJson(transport, '/api/connectors/github/status', { method: 'GET' }).catch(() => null),
        apiJson(transport, '/api/connectors/calendar/google/status', { method: 'GET' }).catch(() => null),
        apiJson(transport, '/api/connectors/mail/status', { method: 'GET' }).catch(() => null),
        apiJson(transport, '/api/claude/mcp-servers', { method: 'GET' }).catch(() => ({ servers: [] })),
        apiJson(transport, '/api/codex/mcp-servers', { method: 'GET' }).catch(() => ({ servers: [] })),
      ]);
      if (seq !== renderSeq || isConnMountStale()) return;
      const list = [];
      if (ghRes) {
        const ready = Boolean(ghRes.connected || ghRes.authenticated || ghRes.login);
        list.push({
          id: 'github',
          name: 'GitHub',
          ready,
          detail: ghRes.login ? `@${ghRes.login}` : (ghRes.configured === false ? t('ws.connectors.not_configured') : ''),
          canAuthorize: ghRes.configured !== false,
          authorizePath: '/api/connectors/github/authorize',
          canDisconnect: true,
          disconnectPath: '/api/connectors/github/disconnect',
        });
      }
      if (calRes) {
        const ready = Boolean(calRes.connected || calRes.authenticated || calRes.email);
        list.push({
          id: 'google-calendar',
          name: 'Google Calendar',
          ready,
          detail: calRes.email || (calRes.configured === false ? t('ws.connectors.not_configured') : ''),
          canAuthorize: calRes.configured !== false,
          authorizePath: '/api/connectors/calendar/google/authorize',
          canDisconnect: false,
          disconnectPath: '',
        });
      }
      if (mailRes) {
        const ready = Boolean(mailRes.initialized || mailRes.connected);
        list.push({
          id: 'mail',
          name: 'Mail',
          ready,
          detail: mailRes.address || mailRes.provider || '',
          canAuthorize: false,
          authorizePath: '',
          canDisconnect: false,
          disconnectPath: '',
        });
      }
      connectors = list;
      claudeServers = Array.isArray(claudeRes?.servers) ? claudeRes.servers : [];
      codexServers = Array.isArray(codexRes?.servers) ? codexRes.servers : [];
      renderList();
    } catch (err) {
      if (seq !== renderSeq || isConnMountStale()) return;
      mount.replaceChildren(buildErrorCard(err?.message, () => { void loadAndRender(); }));
    }
  }

  void loadAndRender();
}

// =========================================================================
// 3. Workspace Files Page (/api/workspace-files + /api/workspace-files/content)
// =========================================================================
export function renderWorkspaceFilesPage({
  mount,
  actionsEl,
  transport,
  connected,
  projects = [],
  initialWorkspace = '',
  onConnectComputer,
  openSheet,
  showToast,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let selectedWorkspace = initialWorkspace || projects[0]?.folder || '~';
  let currentRelDir = '';
  let directories = [];
  let files = [];
  let resolvedRoot = '';
  let renderSeq = 0;

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadDirectory(currentRelDir); });
  actionsEl.appendChild(refBtn);

  function buildScopeQs() {
    return `workspace=${encodeURIComponent(selectedWorkspace || '~')}`;
  }

  async function openFilePreview(filePath) {
    const rel = String(filePath || '');
    const name = rel.split(/[\\/]/).pop() || rel;
    const isPdf = name.toLowerCase().endsWith('.pdf');
    const url = `/api/workspace-files/content?${buildScopeQs()}&path=${encodeURIComponent(rel)}`;
    if (isPdf) {
      try {
        await transport.downloadFile(url, name);
      } catch (err) {
        showToast(err?.message || t('chat.download_failed'));
      }
      return;
    }
    openSheet({
      title: name,
      subtitle: rel,
      renderBody(body) {
        const loading = document.createElement('p');
        loading.className = 'muted-copy';
        loading.textContent = t('ws.loading');
        body.appendChild(loading);
        void transport.fetch(url, { method: 'GET', lane: 'bulk' }).then(async (res) => {
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err?.error || `HTTP ${res.status}`);
          }
          const text = await res.text();
          body.replaceChildren();
          const dlBtn = document.createElement('button');
          dlBtn.type = 'button';
          dlBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
          dlBtn.style.marginBottom = '10px';
          dlBtn.textContent = t('ws.files.download');
          dlBtn.addEventListener('click', () => {
            void transport.downloadFile(`${url}&download=1`, name).catch((err) => showToast(err?.message || t('chat.download_failed')));
          });
          const pre = document.createElement('pre');
          pre.className = 'workspace-file-preview';
          pre.textContent = text;
          body.append(dlBtn, pre);
        }).catch((err) => {
          body.replaceChildren();
          const p = document.createElement('p');
          p.className = 'muted-copy';
          p.textContent = err?.message || t('ws.load_failed');
          body.appendChild(p);
        });
      },
    });
  }

  function renderView() {
    mount.replaceChildren();

    if (projects.length > 0) {
      const pickerWrap = document.createElement('div');
      pickerWrap.className = 'workspace-scope-bar';
      const sel = document.createElement('select');
      sel.className = 'text-input';
      const homeOpt = document.createElement('option');
      homeOpt.value = '~';
      homeOpt.textContent = t('ws.files.home_dir');
      if (selectedWorkspace === '~') homeOpt.selected = true;
      sel.appendChild(homeOpt);
      let matchedOption = selectedWorkspace === '~';
      for (const proj of projects) {
        if (!proj.folder) continue;
        const opt = document.createElement('option');
        opt.value = proj.folder;
        opt.textContent = `${proj.name} (${proj.folder})`;
        if (selectedWorkspace === proj.folder) {
          opt.selected = true;
          matchedOption = true;
        }
        sel.appendChild(opt);
      }
      if (!matchedOption && selectedWorkspace) {
        const extraOpt = document.createElement('option');
        extraOpt.value = selectedWorkspace;
        extraOpt.textContent = selectedWorkspace;
        extraOpt.selected = true;
        sel.appendChild(extraOpt);
      }
      sel.addEventListener('change', () => {
        selectedWorkspace = sel.value;
        currentRelDir = '';
        void loadDirectory('');
      });
      pickerWrap.appendChild(sel);
      mount.appendChild(pickerWrap);
    }

    const pathBar = document.createElement('div');
    pathBar.className = 'workspace-path-bar';
    const pathText = document.createElement('span');
    pathText.className = 'row-subtitle';
    pathText.textContent = currentRelDir ? `${resolvedRoot || selectedWorkspace}/${currentRelDir}` : (resolvedRoot || selectedWorkspace);
    pathBar.appendChild(pathText);
    mount.appendChild(pathBar);

    const card = document.createElement('div');
    card.className = 'grouped-card';

    const rows = [];
    if (currentRelDir) {
      const parentParts = currentRelDir.split('/').filter(Boolean);
      parentParts.pop();
      rows.push({
        kind: 'up',
        label: t('ws.files.parent'),
        onClick: () => { void loadDirectory(parentParts.join('/')); },
      });
    }
    for (const d of directories) {
      const p = String(d?.path || d?.name || '').trim();
      if (!p) continue;
      rows.push({
        kind: 'dir',
        label: p.split('/').pop() || p,
        sub: p,
        onClick: () => { void loadDirectory(p); },
      });
    }
    for (const f of files) {
      const p = String(f?.path || f?.name || '').trim();
      if (!p) continue;
      rows.push({
        kind: 'file',
        label: p.split('/').pop() || p,
        sub: f?.size ? `${p} · ${f.size}` : p,
        onClick: () => { void openFilePreview(p); },
      });
    }

    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body muted-copy';
      empty.textContent = t('ws.files.empty');
      card.appendChild(empty);
    } else {
      rows.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'list-row-btn';
        const badge = document.createElement('span');
        badge.className = `row-icon-badge${item.kind === 'dir' ? ' brand' : ''}`;
        badge.appendChild(createIconSvg(item.kind === 'up' ? 'chevron-left' : item.kind === 'dir' ? 'folder' : 'file', 17));
        const copy = document.createElement('span');
        copy.className = 'row-copy';
        const titleEl = document.createElement('span');
        titleEl.className = 'row-title';
        titleEl.textContent = item.label;
        copy.appendChild(titleEl);
        if (item.sub) {
          const subEl = document.createElement('span');
          subEl.className = 'row-subtitle';
          subEl.textContent = item.sub;
          copy.appendChild(subEl);
        }
        const trail = document.createElement('span');
        trail.className = 'row-trailing';
        trail.appendChild(createIconSvg('chevron-right', 16));
        btn.append(badge, copy, trail);
        btn.addEventListener('click', item.onClick);
        card.appendChild(btn);
        if (idx < rows.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider';
          card.appendChild(div);
        }
      });
    }

    mount.appendChild(card);
  }

  const capturedFilesMountToken = mount?.dataset?.detailToken || '';
  const isFilesMountStale = () => Boolean(capturedFilesMountToken && mount?.dataset?.detailToken !== capturedFilesMountToken);

  async function loadDirectory(relPath = '') {
    if (isFilesMountStale()) return;
    const seq = ++renderSeq;
    currentRelDir = relPath;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const qs = relPath ? `${buildScopeQs()}&path=${encodeURIComponent(relPath)}` : buildScopeQs();
      const data = await apiJson(transport, `/api/workspace-files?${qs}`, { method: 'GET' });
      if (seq !== renderSeq || isFilesMountStale()) return;
      resolvedRoot = String(data?.root || data?.workspace || selectedWorkspace || '');
      directories = Array.isArray(data?.directories) ? data.directories : [];
      files = Array.isArray(data?.files) ? data.files : [];
      renderView();
    } catch (err) {
      if (seq !== renderSeq || isFilesMountStale()) return;
      mount.replaceChildren(buildErrorCard(err?.message, () => { void loadDirectory(relPath); }));
    }
  }

  void loadDirectory('');
}

// =========================================================================
// 4. Scheduled Work / Triggers Page (/api/triggers)
// =========================================================================
export function renderTriggersPage({
  mount,
  actionsEl,
  transport,
  connected,
  sessions = [],
  activeSessionId = '',
  onConnectComputer,
  openSheet,
  closeSheet,
  showToast,
}) {
  mount.replaceChildren();
  actionsEl.replaceChildren();

  if (!connected || !transport?.isRealtimeConnected?.()) {
    mount.appendChild(buildDisconnectedCard(onConnectComputer));
    return;
  }

  let triggers = [];
  let renderSeq = 0;

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'pill-btn pill-btn-primary pill-btn-sm';
  addBtn.textContent = t('ws.triggers.create');
  addBtn.addEventListener('click', () => openTriggerEditor(null));

  const refBtn = document.createElement('button');
  refBtn.type = 'button';
  refBtn.className = 'icon-circle-btn';
  refBtn.title = t('nav.refresh');
  refBtn.setAttribute('aria-label', t('nav.refresh'));
  refBtn.appendChild(createIconSvg('refresh', 17));
  refBtn.addEventListener('click', () => { void loadAndRender(); });

  actionsEl.append(addBtn, refBtn);

  function openTriggerEditor(existing = null) {
    const isEdit = Boolean(existing?.id);
    const defaultSessionId = existing?.sessionId || activeSessionId || sessions[0]?.id || '';
    openSheet({
      title: isEdit ? t('ws.triggers.edit') : t('ws.triggers.create'),
      subtitle: t('ws.triggers.subtitle'),
      renderBody(body) {
        const form = document.createElement('form');
        form.className = 'login-form';

        const titleField = document.createElement('label');
        titleField.className = 'field-group';
        const titleLbl = document.createElement('span');
        titleLbl.textContent = t('ws.triggers.title_label');
        const titleInput = document.createElement('input');
        titleInput.className = 'text-input';
        titleInput.value = existing?.title || '';
        titleInput.placeholder = t('ws.triggers.title_placeholder');
        titleInput.required = true;
        titleField.append(titleLbl, titleInput);

        const sessField = document.createElement('label');
        sessField.className = 'field-group';
        const sessLbl = document.createElement('span');
        sessLbl.textContent = t('ws.triggers.session');
        const sessSel = document.createElement('select');
        sessSel.className = 'text-input';
        for (const s of sessions.slice(0, 40)) {
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = s.title || s.id;
          if (s.id === defaultSessionId) opt.selected = true;
          sessSel.appendChild(opt);
        }
        if (defaultSessionId && !sessions.some((s) => s.id === defaultSessionId)) {
          const opt = document.createElement('option');
          opt.value = defaultSessionId;
          opt.textContent = defaultSessionId;
          opt.selected = true;
          sessSel.appendChild(opt);
        }
        sessField.append(sessLbl, sessSel);

        const delayField = document.createElement('label');
        delayField.className = 'field-group';
        const delayLbl = document.createElement('span');
        delayLbl.textContent = t('ws.triggers.delay_minutes');
        const delayInput = document.createElement('input');
        delayInput.type = 'number';
        delayInput.min = '1';
        delayInput.max = '43200';
        delayInput.className = 'text-input';
        delayInput.value = '30';
        delayField.append(delayLbl, delayInput);

        const promptField = document.createElement('label');
        promptField.className = 'field-group';
        const promptLbl = document.createElement('span');
        promptLbl.textContent = t('ws.triggers.prompt');
        const promptArea = document.createElement('textarea');
        promptArea.className = 'text-input runtime-textarea';
        promptArea.rows = 4;
        promptArea.value = existing?.text || '';
        promptArea.placeholder = t('ws.triggers.prompt_placeholder');
        promptArea.required = true;
        promptField.append(promptLbl, promptArea);

        const submitBtn = document.createElement('button');
        submitBtn.type = 'submit';
        submitBtn.className = 'pill-btn pill-btn-primary full-width';
        submitBtn.textContent = isEdit ? t('providers.save') : t('ws.triggers.create');

        form.append(titleField, sessField, ...(isEdit ? [] : [delayField]), promptField, submitBtn);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const title = titleInput.value.trim();
          const text = promptArea.value.trim();
          const sessionId = sessSel.value.trim();
          if (!title || !text || !sessionId) {
            showToast(t('ws.triggers.session_required'));
            return;
          }
          submitBtn.disabled = true;
          try {
            if (isEdit) {
              await apiJson(transport, `/api/triggers/${encodeURIComponent(existing.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title, text, sessionId }),
              });
              showToast(t('ws.triggers.updated'));
            } else {
              const minutes = Math.max(1, Number.parseInt(delayInput.value, 10) || 30);
              const scheduledAt = new Date(Date.now() + minutes * 60_000).toISOString();
              await apiJson(transport, '/api/triggers', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  title,
                  text,
                  scheduledAt,
                  sessionId,
                  tool: 'codex',
                  enabled: true,
                }),
              });
              showToast(t('ws.triggers.created'));
            }
            closeSheet();
            await loadAndRender();
          } catch (err) {
            showToast(err?.message || t('providers.action_failed'));
            submitBtn.disabled = false;
          }
        });
        body.appendChild(form);
      },
    });
  }

  function renderList() {
    mount.replaceChildren();
    if (!triggers.length) {
      const empty = document.createElement('div');
      empty.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('ws.triggers.empty');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill-btn pill-btn-primary pill-btn-sm';
      btn.textContent = t('ws.triggers.create');
      btn.addEventListener('click', () => openTriggerEditor(null));
      empty.append(p, btn);
      mount.appendChild(empty);
      return;
    }

    const card = document.createElement('div');
    card.className = 'grouped-card';
    triggers.forEach((tr, idx) => {
      const row = document.createElement('div');
      row.className = 'list-row-static runtime-card-row';

      const copy = document.createElement('div');
      copy.className = 'row-copy';
      const titleEl = document.createElement('span');
      titleEl.className = 'row-title';
      titleEl.textContent = tr.title || t('ws.triggers.untitled');
      const subEl = document.createElement('span');
      subEl.className = 'row-subtitle';
      subEl.textContent = `${formatIsoShort(tr.scheduledAt)} · ${tr.status || 'pending'}`;
      const pill = document.createElement('span');
      pill.className = `runtime-status-pill ${tr.enabled ? 'is-ready' : 'is-muted'}`;
      pill.textContent = tr.enabled ? t('ws.triggers.enabled') : t('ws.triggers.paused');
      copy.append(titleEl, subEl, pill);
      if (tr.text) {
        const desc = document.createElement('span');
        desc.className = 'row-subtitle';
        desc.style.whiteSpace = 'normal';
        desc.textContent = String(tr.text).slice(0, 140);
        copy.appendChild(desc);
      }

      const btnWrap = document.createElement('div');
      btnWrap.className = 'runtime-card-actions';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      toggleBtn.textContent = tr.enabled ? t('ws.triggers.pause') : t('ws.triggers.enable');
      toggleBtn.addEventListener('click', async () => {
        toggleBtn.disabled = true;
        try {
          await apiJson(transport, `/api/triggers/${encodeURIComponent(tr.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !tr.enabled }),
          });
          await loadAndRender();
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          toggleBtn.disabled = false;
        }
      });

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
      editBtn.textContent = t('providers.edit');
      editBtn.addEventListener('click', () => openTriggerEditor(tr));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pill-btn pill-btn-danger pill-btn-sm';
      delBtn.textContent = t('providers.delete');
      delBtn.addEventListener('click', async () => {
        delBtn.disabled = true;
        try {
          await apiJson(transport, `/api/triggers/${encodeURIComponent(tr.id)}`, { method: 'DELETE' });
          showToast(t('ws.triggers.deleted'));
          await loadAndRender();
        } catch (err) {
          showToast(err?.message || t('providers.action_failed'));
          delBtn.disabled = false;
        }
      });

      btnWrap.append(toggleBtn, editBtn, delBtn);
      row.append(copy, btnWrap);
      card.appendChild(row);
      if (idx < triggers.length - 1) {
        const div = document.createElement('div');
        div.className = 'row-divider full';
        card.appendChild(div);
      }
    });
    mount.appendChild(card);
  }

  const capturedTrigMountToken = mount?.dataset?.detailToken || '';
  const isTrigMountStale = () => Boolean(capturedTrigMountToken && mount?.dataset?.detailToken !== capturedTrigMountToken);

  async function loadAndRender() {
    if (isTrigMountStale()) return;
    const seq = ++renderSeq;
    mount.replaceChildren(buildSkeletonCard());
    try {
      const res = await apiJson(transport, '/api/triggers', { method: 'GET' });
      if (seq !== renderSeq || isTrigMountStale()) return;
      triggers = Array.isArray(res?.triggers) ? res.triggers : [];
      renderList();
    } catch (err) {
      if (seq !== renderSeq || isTrigMountStale()) return;
      mount.replaceChildren(buildErrorCard(err?.message, () => { void loadAndRender(); }));
    }
  }

  void loadAndRender();
}
