// Native Usage Statistics Subpage matching Android UsageStatsPage.kt.
// Fetches GET /api/usage/summary over E2E RagentTransport and renders:
// - Totals KPI grid (total tokens, new input, cache hit + share, output/runs)
// - Interactive 180-day contribution heatmap (click day -> loads 24-hour distribution)
// - 24-hour vertical bar chart
// - Breakdown by Project / Tool / Model with proportional bars

import { t } from './i18n.js';
import { renderQuotaBox } from './runtime-settings-view.js';

function formatCompactNumber(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

function formatPercent(share) {
  if (typeof share !== 'number' || !Number.isFinite(share)) return '—';
  return `${Math.round(share * 100)}%`;
}

function parseUsageModel(raw, fallbackDate = '') {
  if (!raw || typeof raw !== 'object') return null;
  const totalsObj = raw.totals || {};
  const grossInput = Math.max(0, Number(totalsObj.inputTokens) || 0);
  const cacheHit = Math.max(0, Number(totalsObj.cachedInputTokens) || 0);
  const newInput = Math.max(0, grossInput - cacheHit);
  const output = Math.max(0, Number(totalsObj.outputTokens) || 0);
  const total = Math.max(0, Number(totalsObj.totalTokens) || (grossInput + output));
  const runs = Math.max(0, Number(totalsObj.runCount ?? raw.runCount) || 0);
  const cacheShare = typeof totalsObj.cachedInputShare === 'number'
    ? totalsObj.cachedInputShare
    : (grossInput > 0 ? cacheHit / grossInput : null);

  const heatmapRaw = raw.heatmap?.daily || raw.byDay || [];
  const heatmapDays = Array.isArray(heatmapRaw)
    ? heatmapRaw
        .filter((d) => d && typeof d.day === 'string')
        .map((d) => ({
          day: d.day,
          totalTokens: Math.max(0, Number(d.totalTokens) || 0),
          runCount: Math.max(0, Number(d.runCount) || 0),
        }))
    : [];

  const hourlyObj = raw.hourly || {};
  const hourlyDate = hourlyObj.date || fallbackDate || heatmapDays[heatmapDays.length - 1]?.day || '';
  const hourlyMap = new Map();
  for (const b of (Array.isArray(hourlyObj.buckets) ? hourlyObj.buckets : [])) {
    const h = Number(b?.hour);
    if (Number.isInteger(h) && h >= 0 && h <= 23) {
      hourlyMap.set(h, {
        hour: h,
        totalTokens: Math.max(0, Number(b.totalTokens) || 0),
        runCount: Math.max(0, Number(b.runCount) || 0),
      });
    }
  }
  const hourlyBuckets = Array.from({ length: 24 }, (_, hour) => (
    hourlyMap.get(hour) || { hour, totalTokens: 0, runCount: 0 }
  ));

  const parseBreakdown = (list) => (Array.isArray(list) ? list : []).map((item) => ({
    key: String(item.key || item.id || item.name || item.label || 'other'),
    label: String(item.label || item.name || item.key || t('usage.other')),
    totalTokens: Math.max(0, Number(item.totalTokens) || 0),
    runCount: Math.max(0, Number(item.runCount) || 0),
    cachedInputShare: typeof item.cachedInputShare === 'number' ? item.cachedInputShare : null,
  }));

  return {
    windowDays: Number(raw.window?.days) || 180,
    totals: { total, grossInput, newInput, cacheHit, cacheShare, output, runs },
    heatmapDays,
    hourlyDate,
    hourlyBuckets,
    byProject: parseBreakdown(raw.byProject),
    byTool: parseBreakdown(raw.byTool),
    byModel: parseBreakdown(raw.byModel),
  };
}

function heatmapLevel(tokens, maxTokens) {
  if (!tokens || maxTokens <= 0) return 0;
  const ratio = tokens / maxTokens;
  if (ratio > 0.72) return 4;
  if (ratio > 0.44) return 3;
  if (ratio > 0.20) return 2;
  return 1;
}

export async function renderUsageStatsPage({ mountEl, transport, computerName }) {
  mountEl.replaceChildren();
  if (!transport?.isRealtimeConnected?.()) {
    const empty = document.createElement('div');
    empty.className = 'frosted-card quiet-card-body';
    empty.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'muted-copy';
    p.textContent = t('usage.need_conn');
    empty.appendChild(p);
    mountEl.appendChild(empty);
    return;
  }

  const capturedMountToken = mountEl?.dataset?.detailToken || '';
  const isMountStale = () => Boolean(capturedMountToken && mountEl?.dataset?.detailToken !== capturedMountToken);

  let selectedDate = '';
  let activeTab = 'project';
  let loading = true;
  let errorText = '';
  let model = null;
  let requestSeq = 0;
  let savedHeatmapScrollLeft = null;
  let quotaProviders = [];
  let quotasById = {};
  let quotasLoading = true;
  let quotasRefreshing = false;

  const tzOffsetMinutes = -new Date().getTimezoneOffset();

  let quotaGeneration = 0;
  async function fetchQuotas({ refresh = false } = {}) {
    if (isMountStale()) return;
    const generation = ++quotaGeneration;
    if (refresh) quotasRefreshing = true;
    else quotasLoading = true;
    draw();
    try {
      const [provRes, quotaRes] = await Promise.all([
        transport.fetch('/api/native-providers', { method: 'GET', lane: 'bg' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        transport.fetch(refresh ? '/api/native-providers/quotas/refresh' : '/api/native-providers/quotas?auto=1', {
          method: refresh ? 'POST' : 'GET',
          lane: 'bg',
        }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (generation !== quotaGeneration || isMountStale()) return;
      quotaProviders = Array.isArray(provRes?.providers) ? provRes.providers : [];
      quotasById = quotaRes?.quotas || {};
      quotasLoading = false;
      for (let i = 1; i <= 8 && Object.values(quotasById).some(q => q?.refreshing); i++) {
        draw();
        await new Promise(resolve => setTimeout(resolve, Math.min(i * 1000, 5000)));
        if (generation !== quotaGeneration || isMountStale()) return;
        const next = await transport.fetch('/api/native-providers/quotas', { method: 'GET', lane: 'bg' })
          .then(r => r.ok ? r.json() : null).catch(() => null);
        if (generation !== quotaGeneration || isMountStale() || !next?.quotas) return;
        quotasById = next.quotas;
      }
    } finally {
      if (generation !== quotaGeneration || isMountStale()) return;
      quotasLoading = false;
      quotasRefreshing = false;
      draw();
    }
  }

  function renderQuotasSection() {
    const section = document.createElement('div');
    section.className = 'section-block';
    const head = document.createElement('div');
    head.className = 'section-header-row';
    const title = document.createElement('h3');
    title.className = 'section-overline';
    title.textContent = t('usage.quotas_title');
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'pill-btn pill-btn-ghost pill-btn-sm';
    refreshBtn.disabled = quotasRefreshing;
    refreshBtn.textContent = t(quotasRefreshing ? 'providers.quota.refreshing' : 'usage.quotas_refresh');
    refreshBtn.addEventListener('click', () => { void fetchQuotas({ refresh: true }); });
    head.append(title, refreshBtn);
    section.appendChild(head);

    const visible = quotaProviders.filter((p) => p?.id && quotasById[p.id]);
    if (quotasLoading && !visible.length) {
      const card = document.createElement('div');
      card.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('usage.quotas_loading');
      card.appendChild(p);
      section.appendChild(card);
      return section;
    }
    if (!visible.length) {
      const card = document.createElement('div');
      card.className = 'grouped-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('usage.quotas_empty');
      card.appendChild(p);
      section.appendChild(card);
      return section;
    }

    const grid = document.createElement('div');
    grid.className = 'usage-quotas-grid';
    for (const provider of visible) {
      const q = quotasById[provider.id];
      const card = document.createElement('div');
      card.className = 'grouped-card usage-quota-card';
      const rowHead = document.createElement('div');
      rowHead.className = 'usage-quota-head';
      const name = document.createElement('strong');
      name.className = 'row-title';
      name.textContent = provider.displayName || provider.id;
      const metaTag = document.createElement('span');
      metaTag.className = 'provider-quota-plan';
      metaTag.textContent = provider.agentType;
      rowHead.append(name, metaTag);
      card.appendChild(rowHead);

      const quotaBox = renderQuotaBox(q);
      if (quotaBox) card.appendChild(quotaBox);
      grid.appendChild(card);
    }
    section.appendChild(grid);
    return section;
  }

  async function fetchUsage(dateOverride = '') {
    if (isMountStale()) return;
    const seq = ++requestSeq;
    loading = true;
    errorText = '';
    draw();
    try {
      const qs = new URLSearchParams({ heatmapDays: '180', tzOffsetMinutes: String(tzOffsetMinutes) });
      if (dateOverride) qs.set('hourlyDate', dateOverride);
      const res = await transport.fetch(`/api/usage/summary?${qs.toString()}`, { method: 'GET', lane: 'bg' });
      if (seq !== requestSeq || isMountStale()) return;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (seq !== requestSeq || isMountStale()) return;
      model = parseUsageModel(data, dateOverride);
      selectedDate = model?.hourlyDate || dateOverride;
    } catch (err) {
      if (seq !== requestSeq || isMountStale()) return;
      errorText = err?.message || 'Error';
    } finally {
      if (seq !== requestSeq || isMountStale()) return;
      loading = false;
      draw();
    }
  }

  function draw() {
    if (isMountStale()) return;
    const prevScroll = mountEl.querySelector('.heatmap-scroll');
    if (prevScroll) savedHeatmapScrollLeft = prevScroll.scrollLeft;
    mountEl.replaceChildren();
    mountEl.appendChild(renderQuotasSection());

    if (loading && !model) {
      const card = document.createElement('div');
      card.className = 'frosted-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('usage.loading');
      card.appendChild(p);
      mountEl.appendChild(card);
      return;
    }

    if (errorText && !model) {
      const card = document.createElement('div');
      card.className = 'frosted-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = errorText;
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'pill-btn pill-btn-tinted pill-btn-sm';
      retry.textContent = t('devices.retry');
      retry.addEventListener('click', () => { void fetchUsage(selectedDate); });
      card.append(p, retry);
      mountEl.appendChild(card);
      return;
    }

    if (!model) return;
    if (errorText) {
      const errBanner = document.createElement('div');
      errBanner.className = 'frosted-card quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = errorText;
      errBanner.appendChild(p);
      mountEl.appendChild(errBanner);
    }

    // 1. KPI Grid
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'usage-kpi-grid';
    const kpis = [
      { label: `${t('usage.total_tokens')} (${model.windowDays}d)`, value: formatCompactNumber(model.totals.total), sub: t('usage.runs_count', { n: model.totals.runs }) },
      { label: t('usage.input_tokens'), value: formatCompactNumber(model.totals.newInput), sub: `${formatCompactNumber(model.totals.grossInput)}` },
      { label: t('usage.cache_hit'), value: formatCompactNumber(model.totals.cacheHit), sub: `${formatPercent(model.totals.cacheShare)}` },
      { label: t('usage.output_tokens'), value: formatCompactNumber(model.totals.output), sub: computerName || '' },
    ];
    for (const item of kpis) {
      const card = document.createElement('div');
      card.className = 'kpi-card';
      const l = document.createElement('span');
      l.className = 'kpi-label';
      l.textContent = item.label;
      const v = document.createElement('strong');
      v.className = 'kpi-value';
      v.textContent = item.value;
      const s = document.createElement('span');
      s.className = 'kpi-sub';
      s.textContent = item.sub;
      card.append(l, v, s);
      kpiGrid.appendChild(card);
    }
    mountEl.appendChild(kpiGrid);

    // 2. 180-Day Heatmap
    if (model.heatmapDays.length > 0) {
      const hmSection = document.createElement('div');
      hmSection.className = 'section-block';
      const hmHead = document.createElement('div');
      hmHead.className = 'section-header-row';
      const hmTitle = document.createElement('h3');
      hmTitle.className = 'section-overline';
      hmTitle.textContent = t('usage.heatmap_title');
      hmHead.appendChild(hmTitle);

      const hmCard = document.createElement('div');
      hmCard.className = 'grouped-card';
      const hmScroll = document.createElement('div');
      hmScroll.className = 'heatmap-scroll';
      const hmGrid = document.createElement('div');
      hmGrid.className = 'heatmap-grid';

      const maxDayTokens = model.heatmapDays.reduce((m, d) => Math.max(m, d.totalTokens), 0);
      for (const day of model.heatmapDays) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `heatmap-cell${day.day === selectedDate ? ' selected' : ''}`;
        cell.dataset.level = String(heatmapLevel(day.totalTokens, maxDayTokens));
        cell.title = `${day.day} · ${formatCompactNumber(day.totalTokens)} tokens · ${t('usage.runs_count', { n: day.runCount })}`;
        cell.setAttribute('aria-label', cell.title);
        cell.addEventListener('click', () => {
          selectedDate = day.day;
          void fetchUsage(day.day);
        });
        hmGrid.appendChild(cell);
      }

      hmScroll.appendChild(hmGrid);
      hmCard.appendChild(hmScroll);
      hmSection.append(hmHead, hmCard);
      mountEl.appendChild(hmSection);

      // Restore heatmap scroll offset after interactions, or default to rightmost on initial render
      requestAnimationFrame(() => {
        hmScroll.scrollLeft = savedHeatmapScrollLeft !== null ? savedHeatmapScrollLeft : hmScroll.scrollWidth;
      });
    }

    // 3. 24-Hour Distribution Chart
    const hourlySection = document.createElement('div');
    hourlySection.className = 'section-block';
    const hourlyHead = document.createElement('div');
    hourlyHead.className = 'section-header-row';
    const hourlyTitle = document.createElement('h3');
    hourlyTitle.className = 'section-overline';
    hourlyTitle.textContent = t('usage.hourly_title', { date: selectedDate || '' });
    hourlyHead.appendChild(hourlyTitle);

    const hourlyCard = document.createElement('div');
    hourlyCard.className = 'grouped-card';
    const chart = document.createElement('div');
    chart.className = 'hourly-chart';
    const maxHour = model.hourlyBuckets.reduce((m, b) => Math.max(m, b.totalTokens), 0);
    for (const bucket of model.hourlyBuckets) {
      const col = document.createElement('div');
      col.className = 'hourly-bar-col';
      const bar = document.createElement('div');
      const pct = maxHour > 0 && bucket.totalTokens > 0
        ? Math.max(8, Math.round((bucket.totalTokens / maxHour) * 84))
        : 3;
      bar.className = `hourly-bar${bucket.totalTokens === 0 ? ' empty' : ''}`;
      bar.style.height = `${pct}px`;
      bar.title = `${String(bucket.hour).padStart(2, '0')}:00 · ${formatCompactNumber(bucket.totalTokens)} tokens (${t('usage.runs_count', { n: bucket.runCount })})`;
      const tick = document.createElement('span');
      tick.className = 'hourly-tick';
      tick.textContent = bucket.hour % 6 === 0 ? String(bucket.hour).padStart(2, '0') : '';
      col.append(bar, tick);
      chart.appendChild(col);
    }
    hourlyCard.appendChild(chart);
    hourlySection.append(hourlyHead, hourlyCard);
    mountEl.appendChild(hourlySection);

    // 4. Breakdown by Project / Tool / Model
    const bdSection = document.createElement('div');
    bdSection.className = 'section-block';
    const tabsRow = document.createElement('div');
    tabsRow.className = 'quiet-card-actions';
    tabsRow.style.justifyContent = 'flex-start';
    const bdTabs = [
      { id: 'project', label: t('usage.by_project'), list: model.byProject },
      { id: 'tool', label: t('usage.by_tool'), list: model.byTool },
      { id: 'model', label: t('usage.by_model'), list: model.byModel },
    ];
    for (const tab of bdTabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pill-btn pill-btn-sm ${activeTab === tab.id ? 'pill-btn-tinted' : 'pill-btn-ghost'}`;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => {
        activeTab = tab.id;
        draw();
      });
      tabsRow.appendChild(btn);
    }

    const activeList = (bdTabs.find((t) => t.id === activeTab)?.list || []).slice(0, 12);
    const bdCard = document.createElement('div');
    bdCard.className = 'grouped-card';
    if (!activeList.length) {
      const empty = document.createElement('div');
      empty.className = 'quiet-card-body';
      const p = document.createElement('p');
      p.className = 'muted-copy';
      p.textContent = t('usage.empty_breakdown');
      empty.appendChild(p);
      bdCard.appendChild(empty);
    } else {
      const maxItem = activeList.reduce((m, item) => Math.max(m, item.totalTokens), 1);
      activeList.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'breakdown-row';
        const head = document.createElement('div');
        head.className = 'breakdown-head';
        const name = document.createElement('span');
        name.className = 'row-title';
        name.textContent = item.label;
        const val = document.createElement('span');
        val.className = 'row-subtitle';
        const cachePart = item.cachedInputShare != null ? ` · ${t('usage.cache_pct', { pct: formatPercent(item.cachedInputShare) })}` : '';
        val.textContent = `${formatCompactNumber(item.totalTokens)}${cachePart}`;
        head.append(name, val);

        const track = document.createElement('div');
        track.className = 'breakdown-bar-track';
        const fill = document.createElement('div');
        fill.className = 'breakdown-bar-fill';
        fill.style.width = `${Math.max(4, Math.round((item.totalTokens / maxItem) * 100))}%`;
        track.appendChild(fill);

        row.append(head, track);
        bdCard.appendChild(row);
        if (idx < activeList.length - 1) {
          const div = document.createElement('div');
          div.className = 'row-divider full';
          bdCard.appendChild(div);
        }
      });
    }

    bdSection.append(tabsRow, bdCard);
    mountEl.appendChild(bdSection);
  }

  void fetchQuotas({ refresh: false });
  await fetchUsage('');
}
