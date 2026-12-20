import { extractModelsFromApiResponse, normalizeEffortLevels } from './chat-view.js';
import { t } from './i18n.js';
import { formatAgentLabel, isHarnessInstalled, providerIdentity, renderModelProvidersPage } from './runtime-settings-view.js';
import { control, group, view } from './workbench-ui.js';

export const ASSISTANT_TOOLS = ['codex', 'claude'];

// One instance belongs to one home conversation. Nothing is stored in browser
// preferences. A successful turn persists the selection on its host.
export function createAssistantRuntime({ state, request, openSheet, closeSheet, showToast, changed }) {
  let revision = 0;
  let staged = false;
  let selection = null;
  let profiles = [];
  let tools = [];
  let catalog = null;
  let error = '';
  let loading = null;
  let redraw;

  function reset() {
    revision++;
    profiles = [];
    tools = [];
    catalog = selection = loading = redraw = null;
    staged = false;
    error = '';
  }
  function restore(runtime) {
    if (staged) return;
    if (runtime?.providerProfile && ASSISTANT_TOOLS.includes(runtime.tool)) {
      selection = { tool: runtime.tool, providerProfile: runtime.providerProfile,
        model: runtime.model || '', effort: runtime.effort || '' };
    } else selection = null;
  }
  function profile() {
    return profiles.find(p => p.id === selection?.providerProfile && p.agentType === selection?.tool);
  }
  function model() {
    return catalog?.models.find(item => item.id === selection?.model);
  }
  function efforts() {
    const current = model();
    // The assistant endpoint validates the selected model's levels, never
    // tool-wide defaults (a provider may include non-reasoning models).
    return current?.effortLevels?.length ? normalizeEffortLevels(current) : [];
  }
  function preferred(p) {
    return { tool: p.agentType, providerProfile: p.id, model: p.modelPolicy?.defaultModel || p.defaultModel || '', effort: '' };
  }
  function publish() {
    const p = profile();
    changed(p ? { ...providerIdentity(p), ...selection, providerLabel: p.displayName || p.name || p.id,
      modelLabel: model()?.label } : null, Boolean(error || profiles.length || staged));
    redraw?.();
  }
  function refresh(saved) {
    if (saved) {
      selection = { tool: saved.tool, providerProfile: saved.providerId, model: saved.model || '', effort: '' };
      staged = true;
    }
    const id = ++revision;
    error = '';
    catalog = null;
    loading = (async () => {
      try {
        const [providers, harnesses] = await Promise.all([request('/api/native-providers'), request('/api/harnesses')]);
        if (id !== revision) return;
        tools = harnesses.harnesses.filter(h => ASSISTANT_TOOLS.includes(h.id) && h.supportedOnPlatform !== false);
        profiles = providers.providers.filter(p => p.id && p.enabled !== false && p.credentialOk === true &&
          !p.migrationRequired && tools.some(tool => tool.id === p.agentType && isHarnessInstalled(tool)));
        // Do not silently route an existing conversation to another account.
        const p = profile();
        if (!p) return;
        const params = new URLSearchParams({ tool: p.agentType, provider: p.id });
        const data = await request('/api/models?' + params);
        if (id !== revision) return;
        catalog = extractModelsFromApiResponse(data, p.agentType);
        const suffix = '@' + p.id;
        catalog.models = catalog.models.filter(item =>
          (!item.providerProfileId || item.providerProfileId === p.id) && (!item.id.includes('@') || item.id.endsWith(suffix)));
        const requested = selection.model || catalog.defaultModel;
        const current = catalog.models.find(m => m.id === requested || m.id === requested + suffix);
        selection.model = current?.id || selection.model || catalog.models[0]?.id || '';
        if (!efforts().some(level => level.id === selection.effort)) selection.effort = '';
      } catch (err) {
        if (id === revision) error = err.message || t('providers.load_failed');
      } finally {
        if (id === revision) {
          loading = null;
          publish();
        }
      }
    })();
    redraw?.();
    return loading;
  }
  async function forTurn() {
    while (loading) await loading;
    if (!staged) return undefined;
    if (!selection) return null;
    if (error || !profile()) throw new Error(error || t('prefs.add_provider'));
    if (!model()) throw new Error(t('chat.no_models'));
    return { ...selection };
  }
  function accepted(sent, saved) {
    if (sent === undefined || Boolean(sent) !== Boolean(selection)
      || (sent && Object.keys(sent).some(key => sent[key] !== selection[key]))) return;
    staged = false;
    restore(saved);
    publish();
  }
  function settings(mount, { connect, voice, home, first, openTools }) {
    const token = mount.dataset.detailToken;
    const generation = state.connectGeneration;
    const active = () => generation === state.connectGeneration && mount.dataset.detailToken === token;
    const select = next => {
      if (!active()) return;
      closeSheet();
      staged = true;
      selection = next;
      void refresh();
    };
    const add = family => {
      if (!active()) return;
      renderModelProvidersPage({
        mount: document.createDocumentFragment(), actionsEl: document.createDocumentFragment(),
        transport: state.transport, connected: state.connStatus === 'ready', isCurrent: active,
        computerName: state.activeComputer?.alias || state.activeComputer?.instanceId,
        firstSetup: true, initialAgentType: family, allowedTools: ASSISTANT_TOOLS,
        openSheet, closeSheet, showToast, onOpenHarnesses: openTools,
        onProviderSaved(saved) { if (active()) void refresh(saved); },
      });
    };
    const options = (title, rows) => openSheet({ title: t(title), renderBody(body) {
      body.append(group('', rows));
    } });
    const chooseProvider = tool => options('chat.provider', [
      ...profiles.filter(item => item.agentType === tool).map(item => ({
        title: item.displayName || item.name || item.id, checked: profile() === item,
        onClick: () => item === profile() ? closeSheet() : select(preferred(item)),
      })),
      { title: t('prefs.add_provider'), icon: 'plus', onClick: () => add(tool) },
    ]);
    function draw() {
      if (!active()) { if (redraw === draw) redraw = null; return; }
      const p = profile();
      const tool = selection?.tool;
      const chooseTool = () => options('chat.choose_tool', [...tools.map(h => ({
        title: formatAgentLabel(h.id), icon: 'mark-' + h.id, checked: h.id === tool,
        subtitle: isHarnessInstalled(h) ? '' : t('harnesses.status.not_installed'),
        onClick() {
          const matches = profiles.filter(item => item.agentType === h.id);
          if (!matches.length) return add(h.id);
          if (tool === h.id && p) return closeSheet();
          if (matches.length > 1) return chooseProvider(h.id);
          select(preferred(matches[0]));
        },
      })), { title: t('harnesses.source.bundled'), subtitle: t('assistant.builtin'), checked: !tool,
        onClick: () => select(null) }]);
      const rows = [{ title: t('chat.tool'), value: tool ? formatAgentLabel(tool) :
          t(first && !staged ? 'chat.choose_tool' : 'harnesses.source.bundled'), onClick: chooseTool }];
      if (tool) rows.push({ title: t('chat.provider'), value: p?.displayName || p?.name || p?.id || t('prefs.add_provider'),
        onClick: () => chooseProvider(tool) });
      if (p) rows.push({ title: t('chat.model'), value: loading ? t('ws.loading') : model()?.label || t('chat.no_models'),
        disabled: Boolean(loading),
        onClick: () => options('chat.model', catalog?.models.length ? catalog.models.map(item => ({
          title: item.label, checked: item.id === selection.model, onClick: () => {
            if (!active()) return;
            closeSheet();
            staged = true;
            selection.model = item.id;
            if (!efforts().some(level => level.id === selection.effort)) selection.effort = '';
            publish();
          },
        })) : [{ title: t('chat.no_models'), subtitle: t('nav.refresh'), onClick() { closeSheet(); void refresh(); } }]) });
      const levels = efforts();
      if (levels.length) {
        const defaults = { id: '', label: t('chat.default_model') };
        rows.push({ title: t('chat.thinking_effort'),
          value: (levels.find(item => item.id === selection.effort) || defaults).label,
          onClick: () => options('chat.thinking_effort', [defaults, ...levels].map(level => ({
            title: level.label, checked: level.id === selection.effort, onClick() {
              if (!active()) return;
              closeSheet();
              staged = true;
              selection.effort = level.id;
              publish();
            },
          }))) });
      }
      mount.replaceChildren(group('', [{ title: t('assistant.device'), icon: 'laptop',
        value: state.activeComputer?.alias || state.activeComputer?.instanceId, onClick: connect }]),
      group(t('assistant.inference'), rows), view('p', 'rg-field-note', error || t(p ? 'assistant.provider_note' : 'assistant.next_turn')),
      group('', [{ title: t('assistant.voice_settings'), icon: 'audio-lines', onClick: voice }]));
      if (error) mount.append(control('rg-btn', () => void refresh(), t('nav.refresh')));
      else if (!loading && !p && (tool || (first && !staged))) mount.append(control('rg-btn',
        () => tool ? add(tool) : chooseTool(), t(tool ? 'prefs.add_provider' : 'chat.choose_tool')));
      else if (!loading && first) mount.append(control('rg-btn', home, t('assistant.begin')));
    }
    redraw = draw;
    draw();
  }
  return { reset, restore, refresh, forTurn, accepted, settings };
}
