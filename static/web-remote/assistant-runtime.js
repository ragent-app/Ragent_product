import { readPickerCatalog, catalogMessage, effortChoices, extractModelsFromApiResponse } from './chat-view.js';
import { getLocale, t } from './i18n.js';
import { formatAgentLabel, isHarnessInstalled, providerIdentity, renderModelProvidersPage } from './runtime-settings-view.js';
import { control, group, view } from './workbench-ui.js';

export const ASSISTANT_TOOLS = ['codex', 'claude'];

export function assistantRuntimeErrorCopy(details) {
  if (!details) return '';
  const reason = details.reasonCode || details.code || '';
  if (reason === 'PROVIDER_MISSING' || reason === 'PROVIDER_DISABLED' || reason === 'PROVIDER_HARNESS_MISMATCH') return t('assistant.err_provider');
  if (reason === 'AUTH_MISSING' || reason === 'AUTH_EXPIRED') return t('assistant.err_auth');
  if (reason === 'MODEL_CATALOG_FETCH_FAILED') return t('assistant.err_catalog');
  if (reason === 'MODEL_MISSING') return t('assistant.err_model');
  if (reason === 'EFFORT_UNSUPPORTED') return t('assistant.err_effort');
  if (reason === 'CODEX_CONTROL_BROKER_REQUIRED') return t('assistant.err_broker');
  if (reason === 'CODEX_CONTROL_ACCOUNT_UNVERIFIED') return t('assistant.err_codex_account');
  if (reason === 'ISOLATED_THREAD_UNSUPPORTED' || reason === 'HARNESS_NOT_INSTALLED') return t('assistant.err_isolated');
  if (reason === 'ASSISTANT_CONFIG_CONFLICT') return t('assistant.err_conflict');
  if (reason === 'ASSISTANT_INFERENCE_FAILED' || reason === 'INFERENCE_EMPTY' || reason === 'INFERENCE_FAILED') return t('assistant.err_inference');
  if (reason === 'ASSISTANT_RUNTIME_INVALID') return t('assistant.err_effort');
  if (reason === 'ASSISTANT_RUNTIME_UNAVAILABLE') return t('assistant.err_provider');
  return details.message || '';
}

// One instance belongs to one home conversation. Nothing is stored in browser
// preferences. Older hosts accept a selection with the next successful turn.
export function createAssistantRuntime({ state, request, openSheet, closeSheet, showToast, changed }) {
  let revision = 0;
  let staged = false;
  let selection = null;
  let profiles = [];
  let tools = [];
  let catalog = null;
  let error = '';
  let configVersion = null;
  let loading = null;
  let saving = null;
  let redraw;

  function reset() {
    revision++;
    profiles = [];
    tools = [];
    catalog = selection = loading = saving = redraw = configVersion = null;
    staged = false;
    error = '';
  }
  function restore(runtime) {
    if (staged || saving) return;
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
  function efforts(current = model()) {
    // The assistant endpoint validates the selected model's levels, never
    // tool-wide defaults (a provider may include non-reasoning models).
    if (current?.effortLevels?.length) return effortChoices(current);
    return current?.reasoning?.levels?.length ? effortChoices(current, current.reasoning.levels) : [];
  }
  async function modelsFor(p, force = false) {
    const params = new URLSearchParams({ tool: p.agentType, provider: p.id });
    if (force) params.set('refresh', '1');
    const generation = revision;
    const data = await readPickerCatalog(params, request, () => generation === revision);
    if (generation !== revision) throw new Error(t('runtime.failed'));
    if (data.catalog?.status === 'unavailable') throw new Error(catalogMessage(data.catalog, t));
    const result = extractModelsFromApiResponse(data, p.agentType);
    result.notice = catalogMessage(data.catalog, t);
    result.models = result.models.filter(item =>
      (!item.providerProfileId || item.providerProfileId === p.id) && item.id.endsWith('@' + p.id));
    return result;
  }
  function publish() {
    const p = profile();
    changed(p ? { ...providerIdentity(p), ...selection, providerLabel: p.displayName || p.name || p.id,
      modelLabel: model()?.label } : null, Boolean(error || profiles.length || staged));
    redraw?.();
  }
  function refresh(saved, homeSummary) {
    if (saving) return saving;
    if (saved) {
      selection = { tool: saved.tool, providerProfile: saved.providerId, model: saved.model || '', effort: '' };
      staged = true;
    }
    const id = ++revision;
    error = '';
    catalog = null;
    loading = (async () => {
      try {
        const [providers, harnesses, home] = await Promise.all([
          request('/api/native-providers'), request('/api/harnesses'), homeSummary?.catch(() => undefined),
        ]);
        if (id !== revision) return;
        if (home !== undefined) {
          if (Number.isSafeInteger(home?.rowVersion)) configVersion = home.rowVersion;
          restore(home?.contextSummary?.runtime);
        }
        tools = harnesses.harnesses.filter(h => ASSISTANT_TOOLS.includes(h.id)
          && (h.supportedOnPlatform !== false || isHarnessInstalled(h)));
        profiles = providers.providers.filter(p => p.id && p.enabled !== false && p.credentialOk === true &&
          !p.migrationRequired && tools.some(tool => tool.id === p.agentType && isHarnessInstalled(tool)));
        const p = profile();
        if (!p) return;
        const data = await modelsFor(p);
        if (id !== revision) return;
        catalog = data;
        const requested = selection.model || catalog.defaultModel;
        const current = catalog.models.find(m => m.id === requested || m.id === requested + '@' + p.id);
        selection.model = current?.id || selection.model || catalog.models[0]?.id || '';
        if (!efforts().some(level => level.id === selection.effort)) selection.effort = '';
      } catch (err) {
        if (id === revision) error = assistantRuntimeErrorCopy(err) || err.message || t('providers.load_failed');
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
    while (loading || saving) await (loading || saving);
    if (!staged) return undefined;
    if (!selection) return null;
    if (error || !profile()) throw new Error(error || t('prefs.add_provider'));
    if (!model()) throw new Error(t('chat.no_models'));
    return { ...selection };
  }
  function accepted(sent, saved) {
    if (sent === undefined || Boolean(sent) !== Boolean(selection) || Boolean(sent) !== Boolean(saved)
      || (sent && Object.keys(sent).some(key => sent[key] !== selection[key] || sent[key] !== saved[key]))) return;
    staged = false;
    restore(saved);
    publish();
  }
  // Both the settings page and a question awaiting configuration use the
  // same picker, validation and save path. Inline selection stays on Home.
  function settings(mount, { connect, voice, home, first, openTools, onSelected, initialStep, onConfigSaved }) {
    const token = mount?.dataset.detailToken;
    const generation = state.connectGeneration;
    const active = () => generation === state.connectGeneration &&
      (mount ? mount.dataset.detailToken === token : state.tab === 'home');
    function select(next, models = null) {
      if (!active() || saving) return;
      closeSheet();
      const id = ++revision;
      loading = null;
      error = '';
      if (!state.capabilities?.assistantRuntimeSettings) {
        selection = next;
        staged = true;
        catalog = models;
        publish();
        onSelected?.();
        return;
      }
      // Do not replace the last working selection until the host confirms it.
      saving = (async () => {
        try {
          const result = await request('/api/responsibilities/voice/sessions', {
            assistantHome: true, language: getLocale(), deviceType: 'web', runtime: next,
            ...(Number.isSafeInteger(configVersion) ? { expectedConfigVersion: configVersion } : {}),
          });
          if (id !== revision || generation !== state.connectGeneration) return;
          if (Number.isSafeInteger(result.session?.rowVersion)) configVersion = result.session.rowVersion;
          const summary = result.session?.contextSummary;
          const saved = summary?.runtime;
          if (!summary?.assistantHome || Boolean(next) !== Boolean(saved) ||
              (next && Object.keys(next).some(key => saved[key] !== next[key]))) throw new Error(t('assistant.save_failed'));
          selection = next;
          catalog = models;
          staged = false;
          onConfigSaved?.(result);
          if (active()) onSelected?.();
        } catch (err) {
          if (id === revision && generation === state.connectGeneration) {
            if (err?.code === 'ASSISTANT_CONFIG_CONFLICT') {
              showToast(t('assistant.err_conflict'));
              void refresh();
            } else {
              showToast(assistantRuntimeErrorCopy(err) || t('assistant.save_failed'));
            }
          }
        } finally {
          if (id === revision) {
            saving = null;
            publish();
          }
        }
      })();
      draw();
    }
    const add = family => {
      if (!active()) return;
      renderModelProvidersPage({
        mount: document.createDocumentFragment(), actionsEl: document.createDocumentFragment(),
        transport: state.transport, connected: state.connStatus === 'ready', isCurrent: active,
        computerName: state.activeComputer?.alias || state.activeComputer?.instanceId,
        firstSetup: true, initialAgentType: family, allowedTools: ASSISTANT_TOOLS,
        openSheet, closeSheet, showToast, onOpenHarnesses: openTools,
        async onProviderSaved(saved) {
          if (!active()) return;
          await refresh();
          if (!active()) return;
          const added = profiles.find(p => p.id === saved.providerId && p.agentType === saved.tool);
          if (added) chooseModel(added);
          else showToast(error || t('providers.load_failed'));
        },
      });
    };
    const options = (title, rows) => openSheet({ title: t(title), renderBody(body) {
      body.append(group('', rows));
    } });
    function chooseEffort(p, entry, data) {
      const levels = efforts(entry);
      const next = effort => select({ tool: p.agentType, providerProfile: p.id, model: entry.id, effort }, data);
      if (!levels.length) return next('');
      const current = selection?.model === entry.id ? selection.effort : entry.defaultEffort || '';
      options('chat.thinking_effort', [{ id: '', label: t('assistant.default_effort') }, ...levels].map(level => ({
        title: level.label, checked: level.id === current, onClick: () => next(level.id),
      })));
    }
    function chooseModel(p, force = false) {
      if (!active()) return;
      let dismissed = false;
      openSheet({ title: t('chat.model'), onClose() { dismissed = true; }, async renderBody(body) {
        body.append(view('p', 'rg-field-note', t('ws.loading')));
        const data = await modelsFor(p, force).catch(err => ({ notice: err.message }));
        if (!active() || dismissed) return;
        const rows = data?.models.length ? data.models.map(item => ({
          title: item.label, checked: item.id === selection?.model, onClick: () => chooseEffort(p, item, data),
        })) : [{ title: data?.notice || t('chat.no_models'), subtitle: t('nav.refresh'), onClick: () => chooseModel(p, true) }];
        body.replaceChildren(group('', rows));
      } });
    }
    const chooseProvider = tool => options('chat.provider', [
      ...profiles.filter(item => !tool || item.agentType === tool).map(item => ({
        title: item.displayName || item.name || item.id, subtitle: tool ? '' : formatAgentLabel(item.agentType),
        checked: item === profile(), onClick: () => chooseModel(item),
      })),
      { title: t('prefs.add_provider'), icon: 'plus', onClick: () => tool ? add(tool) : chooseTool() },
    ]);
    function chooseTool() {
      if (!tools.length && !selection) {
        closeSheet();
        openTools();
        return;
      }
      const rows = tools.map(h => ({
        title: formatAgentLabel(h.id), icon: 'mark-' + h.id, checked: h.id === selection?.tool,
        subtitle: isHarnessInstalled(h) ? '' : t('harnesses.status.not_installed'),
        onClick: () => profiles.some(item => item.agentType === h.id) ? chooseProvider(h.id) : add(h.id),
      }));
      if (mount) rows.push({ title: t('harnesses.source.bundled'), subtitle: t('assistant.builtin'),
        checked: !selection, onClick: () => select(null) });
      options('chat.choose_tool', rows);
    }
    function draw() {
      if (!mount) return;
      if (!active()) { if (redraw === draw) redraw = null; return; }
      const p = profile(), tool = selection?.tool;
      const pickProvider = () => chooseProvider(p?.agentType);
      const pickModel = () => p ? chooseModel(p) : pickProvider();
      const levels = efforts();
      const rows = [
        { title: t('chat.tool'), value: loading && !tool ? t('ws.loading') :
          tool ? formatAgentLabel(tool) : t('harnesses.source.bundled'), onClick: chooseTool },
        { title: t('chat.provider'), value: p?.displayName || p?.name || p?.id || selection?.providerProfile || '—',
          onClick: pickProvider },
        { title: t('chat.model'), value: loading ? t('ws.loading') : model()?.label || (tool ? t('chat.no_models') : t('chat.choose_provider_first')),
          onClick: pickModel },
        { title: t('chat.thinking_effort'), value: levels.length
            ? levels.find(l => l.id === selection.effort)?.label || t('assistant.default_effort') : !p ? t('chat.choose_provider_first') : '—',
          onClick() {
            if (!model()) return pickModel();
            if (levels.length) return chooseEffort(p, model(), catalog);
            showToast(t('assistant.fixed_effort'));
          } },
      ];
      mount.replaceChildren(group('', [{ title: t('assistant.device'), icon: 'laptop',
        value: state.activeComputer?.alias || state.activeComputer?.instanceId, onClick: connect }]),
      group(t('assistant.inference'), rows.map(row => ({ ...row, disabled: Boolean(loading || saving) }))),
      view('p', 'rg-field-note', error || catalog?.notice || t(p ? 'assistant.provider_note' : 'assistant.builtin')),
      group('', [{ title: t('assistant.voice_settings'), icon: 'audio-lines', onClick: voice }]));
      if (error) mount.append(control('rg-btn', () => void refresh(), t('nav.refresh')));
      else if (!loading && !saving && first) mount.append(control('rg-btn', home, t('assistant.begin')));
    }
    if (!mount) {
      if (initialStep === 'provider') return chooseProvider(selection?.tool);
      if (initialStep === 'model') return profile() ? chooseModel(profile()) : chooseProvider(selection?.tool);
      if (initialStep === 'effort') {
        const p = profile();
        const m = model();
        if (p && m) return chooseEffort(p, m, catalog);
        return p ? chooseModel(p) : chooseProvider(selection?.tool);
      }
      return chooseTool();
    }
    redraw = draw;
    draw();
  }
  async function openAtFailure(details, options = {}) {
    await refresh();
    const action = details?.nextAction || '';
    const step = action === 'configure_provider' || action === 'reauthorize_provider' ? 'provider'
      : action === 'select_model' || action === 'retry_catalog' ? 'model'
      : action === 'select_effort' ? 'effort'
      : null;
    if (action === 'retry_catalog') {
      const p = profile();
      if (p) {
        try {
          catalog = await modelsFor(p);
          showToast(t('assistant.model_ready'));
          options.onSelected?.();
          return;
        } catch {
          showToast(t('assistant.err_catalog'));
        }
      }
    }
    if (action === 'install_harness' && options.openTools) return options.openTools();
    return settings(null, { ...options, initialStep: step });
  }
  return { reset, refresh, forTurn, accepted, settings, openAtFailure,
    choose: options => settings(null, options) };
}
