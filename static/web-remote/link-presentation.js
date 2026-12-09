// Shared Web Link Presentation & Metadata Helpers for Ragent Web Remote
// Mirrors android/core/agentui/.../WebLinkPresentation.kt (Layer 1, 2, 3).

import { createIconSvg } from './icons.js';
import { t } from './i18n.js';

const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.test', '.localhost', '.lan', '.home'];
const RESERVED_TEST_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'auth', 'key', 'api_key', 'apikey',
  'secret', 'sig', 'signature', 'password', 'passwd', 'code', 'ticket', 'session',
]);
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function normalizeWebHost(rawHost) {
  return String(rawHost || '').trim().toLowerCase().replace(/^www\./, '');
}

function hostMatches(host, roots) {
  return roots.some((root) => host === root || host.endsWith(`.${root}`));
}

export function isPrivateOrLoopbackHost(host) {
  const h = normalizeWebHost(host);
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h.startsWith('[::1]') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) {
    return true;
  }
  if (PRIVATE_HOST_SUFFIXES.some((suffix) => h.endsWith(suffix))) return true;
  const m = IPV4_RE.exec(h);
  if (!m) return false;
  const octets = m.slice(1, 5).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = octets;
  return (
    a === 10 || a === 127 || a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function resolveSiteIconKey(rawHost) {
  const host = normalizeWebHost(rawHost);
  if (!host) return 'globe';
  if (host === 'localhost' || isPrivateOrLoopbackHost(host)) return 'terminal';
  if (hostMatches(host, ['github.com', 'gist.github.com', 'github.io', 'gitlab.com', 'bitbucket.org'])) return 'site-github';
  if (hostMatches(host, ['npmjs.com', 'pypi.org', 'crates.io', 'hub.docker.com', 'pkg.go.dev', 'mvnrepository.com', 'pub.dev'])) return 'site-package';
  if (hostMatches(host, ['cloudflare.com', 'vercel.com', 'netlify.com', 'aws.amazon.com', 'cloud.google.com', 'azure.microsoft.com', 'agentoncloud.com'])) return 'site-cloud';
  if (hostMatches(host, ['youtube.com', 'youtu.be', 'bilibili.com', 'vimeo.com'])) return 'site-video';
  if (hostMatches(host, [
    'docs.google.com', 'drive.google.com', 'arxiv.org', 'wikipedia.org',
    'notion.so', 'notion.site', 'developer.mozilla.org', 'kotlinlang.org',
    'developer.android.com', 'react.dev', 'nodejs.org', 'readthedocs.io',
  ])) return 'site-doc';
  if (hostMatches(host, ['x.com', 'twitter.com', 'reddit.com', 'news.ycombinator.com', 'discord.com', 'slack.com'])) return 'site-social';
  return 'globe';
}

export function parseWebUri(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u;
  } catch {
    return null;
  }
}

export function formatBareWebUrlLabel(rawUrl) {
  const parsed = parseWebUri(rawUrl);
  if (!parsed) return String(rawUrl || '');
  const host = normalizeWebHost(parsed.hostname);
  const port = parsed.port ? `:${parsed.port}` : '';
  const hostLabel = `${host}${port}`;
  const path = (parsed.pathname || '').replace(/\/+$/, '');
  const tail = `${path}${parsed.search || ''}`;
  if (!tail || tail === '/') return hostLabel;
  if (tail.length <= 24) return `${hostLabel}${tail}`;
  const lastSeg = path.split('/').filter(Boolean).pop() || '';
  const compactTail = lastSeg && lastSeg.length <= 18 ? `/…/${lastSeg}` : `${tail.slice(0, 21)}…`;
  return `${hostLabel}${compactTail}`;
}

export function isPreviewablePublicWebUrl(rawUrl) {
  const parsed = parseWebUri(rawUrl);
  if (!parsed || parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  const host = normalizeWebHost(parsed.hostname);
  if (!host || RESERVED_TEST_DOMAINS.has(host) || isPrivateOrLoopbackHost(host)) return false;
  if (!host.includes('.')) return false;
  if ((parsed.pathname || '').startsWith('/api/assets/')) return false;
  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(String(key || '').toLowerCase())) return false;
  }
  return true;
}

export function extractPreviewCandidateUrlsFromContainer(container, maxCount = 3) {
  if (!container || maxCount <= 0) return [];
  const urls = [];
  const seen = new Set();
  for (const card of container.querySelectorAll('.md-link-card[data-url]')) {
    const url = card.dataset.url;
    if (!url || seen.has(url) || !isPreviewablePublicWebUrl(url)) continue;
    seen.add(url);
    urls.push(url);
    if (urls.length >= maxCount) break;
  }
  return urls;
}

function isBareUrlAnchor(anchor) {
  const href = String(anchor.getAttribute('href') || '').trim();
  const text = String(anchor.textContent || '').trim();
  if (!href || !text) return false;
  return text.replace(/\/+$/, '').toLowerCase() === href.replace(/\/+$/, '').toLowerCase();
}

function isStandaloneAnchorInParagraph(anchor) {
  const p = anchor.parentElement;
  if (!p || p.tagName !== 'P') return false;
  for (const node of p.childNodes) {
    if (node === anchor) continue;
    if (node.nodeType === 3 && !node.textContent.trim()) continue;
    return false;
  }
  return true;
}

function buildSiteBadgeElement(iconKey, iconDataUrl) {
  const badge = document.createElement('span');
  badge.className = 'md-link-card-icon';
  if (iconDataUrl && /^data:image\/(?:png|jpeg|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(iconDataUrl)) {
    const img = document.createElement('img');
    img.src = iconDataUrl;
    img.alt = '';
    img.width = 18;
    img.height = 18;
    img.className = 'md-link-card-favicon';
    badge.appendChild(img);
  } else {
    badge.appendChild(createIconSvg(iconKey || 'globe', 16));
  }
  return badge;
}

export function buildStandaloneLinkCardElement(url, meta = null, onToast = null) {
  const parsed = parseWebUri(url);
  const host = meta?.domain || normalizeWebHost(parsed?.hostname);
  const iconKey = meta?.iconKey || resolveSiteIconKey(host);
  const primaryTitle = (meta?.title || '').trim() || host || url;
  const secondarySubtitle = (meta?.title || '').trim()
    ? (meta?.siteName && meta.siteName.toLowerCase() !== host.toLowerCase() ? `${meta.siteName} · ${host}` : host)
    : (() => {
        const compact = formatBareWebUrlLabel(url);
        const tail = compact.startsWith(host) ? compact.slice(host.length) : '';
        return tail || url;
      })();

  const wrap = document.createElement('div');
  wrap.className = 'md-link-card-wrap';
  wrap.dataset.url = url;

  const card = document.createElement('a');
  card.className = 'md-link-card';
  card.href = url;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  card.dataset.url = url;
  card.title = url;

  const badge = buildSiteBadgeElement(iconKey, meta?.iconDataUrl || '');

  const textCol = document.createElement('span');
  textCol.className = 'md-link-card-text';
  const titleEl = document.createElement('span');
  titleEl.className = 'md-link-card-title';
  titleEl.textContent = primaryTitle;
  const subEl = document.createElement('span');
  subEl.className = 'md-link-card-sub';
  subEl.textContent = secondarySubtitle;
  textCol.append(titleEl, subEl);

  const ext = document.createElement('span');
  ext.className = 'md-link-card-ext';
  ext.appendChild(createIconSvg('external-link', 14));

  card.append(badge, textCol, ext);

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'md-link-card-copy';
  copyBtn.title = t('chat.copy_link');
  copyBtn.setAttribute('aria-label', t('chat.copy_link'));
  copyBtn.appendChild(createIconSvg('copy', 14));
  copyBtn.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(url);
      copyBtn.replaceChildren(createIconSvg('check', 14));
      copyBtn.classList.add('is-copied');
      onToast?.(t('chat.copied'));
      setTimeout(() => {
        copyBtn.classList.remove('is-copied');
        copyBtn.replaceChildren(createIconSvg('copy', 14));
      }, 1800);
    } catch {}
  });

  wrap.append(card, copyBtn);
  return wrap;
}

export function enhanceRenderedLinks(container, { linkMetadata = null, isStreaming = false, onToast = null } = {}) {
  if (!container || isStreaming) return;
  const metaMap = linkMetadata instanceof Map ? linkMetadata : new Map();
  const anchors = [...container.querySelectorAll('a[href]')];
  for (const a of anchors) {
    if (a.closest('pre, code')) continue;
    const href = String(a.getAttribute('href') || '').trim();
    const parsed = parseWebUri(href);
    if (!parsed || (parsed.pathname || '').startsWith('/api/assets/')) continue;
    if (!isBareUrlAnchor(a)) continue;

    const meta = metaMap.get(href) || null;
    const host = meta?.domain || normalizeWebHost(parsed.hostname);
    const iconKey = meta?.iconKey || resolveSiteIconKey(host);

    if (isStandaloneAnchorInParagraph(a)) {
      const card = buildStandaloneLinkCardElement(href, meta, onToast);
      a.parentElement.replaceWith(card);
      continue;
    }

    a.classList.add('md-link-pill');
    a.title = href;
    const iconEl = createIconSvg(iconKey, 13);
    iconEl.classList.add('md-link-pill-icon');
    const labelEl = document.createElement('span');
    labelEl.className = 'md-link-pill-label';
    if (meta?.title) {
      const clipped = meta.title.length > 36 ? `${meta.title.slice(0, 35)}…` : meta.title;
      labelEl.textContent = host ? `${clipped} · ${host}` : clipped;
    } else {
      labelEl.textContent = formatBareWebUrlLabel(href);
    }
    a.replaceChildren(iconEl, labelEl);
  }
}

export function applyLinkMetadataToRenderedDom(container, metadataMap, onToast = null) {
  if (!container || !(metadataMap instanceof Map) || metadataMap.size === 0) return;
  for (const card of container.querySelectorAll('.md-link-card-wrap[data-url], a.md-link-card[data-url]')) {
    if (card.matches('a.md-link-card') && card.parentElement?.classList.contains('md-link-card-wrap')) continue;
    const url = card.dataset.url;
    const meta = metadataMap.get(url);
    if (!meta) continue;
    const next = buildStandaloneLinkCardElement(url, meta, onToast);
    card.replaceWith(next);
  }
  for (const pill of container.querySelectorAll('a.md-link-pill[href]')) {
    const url = pill.getAttribute('href');
    const meta = metadataMap.get(url);
    if (!meta?.title) continue;
    const host = meta.domain || normalizeWebHost(parseWebUri(url)?.hostname);
    const labelEl = pill.querySelector('.md-link-pill-label');
    if (labelEl) {
      const clipped = meta.title.length > 36 ? `${meta.title.slice(0, 35)}…` : meta.title;
      labelEl.textContent = host ? `${clipped} · ${host}` : clipped;
    }
  }
}

export function buildSourcesStripElement(sources = []) {
  const list = Array.isArray(sources) ? sources.filter((s) => s && s.url && parseWebUri(s.url)) : [];
  if (list.length === 0) return null;

  const wrap = document.createElement('div');
  wrap.className = 'md-sources-wrap';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'md-sources-toggle';
  toggle.setAttribute('aria-expanded', 'false');

  const stack = document.createElement('span');
  stack.className = 'md-sources-stack';
  for (const src of list.slice(0, 3)) {
    const dot = document.createElement('span');
    dot.className = 'md-sources-stack-dot';
    const domain = src.domain || normalizeWebHost(parseWebUri(src.url)?.hostname);
    dot.appendChild(createIconSvg(src.iconKey || resolveSiteIconKey(domain), 11));
    stack.appendChild(dot);
  }

  const label = document.createElement('span');
  label.textContent = t('chat.sources_count', { n: list.length });
  const chevron = createIconSvg('chevron-down', 12);
  chevron.classList.add('md-sources-chevron');
  toggle.append(stack, label, chevron);

  const rail = document.createElement('div');
  rail.className = 'md-sources-rail';
  rail.hidden = true;

  for (const src of list) {
    const domain = src.domain || normalizeWebHost(parseWebUri(src.url)?.hostname);
    const title = (src.title || '').trim() || domain || src.url;
    const item = document.createElement('a');
    item.className = 'md-source-chip';
    item.href = src.url;
    item.target = '_blank';
    item.rel = 'noopener noreferrer';
    item.title = src.url;

    const badge = buildSiteBadgeElement(src.iconKey || resolveSiteIconKey(domain), src.iconDataUrl || '');
    badge.classList.add('is-compact');

    const col = document.createElement('span');
    col.className = 'md-source-chip-text';
    const tEl = document.createElement('span');
    tEl.className = 'md-source-chip-title';
    tEl.textContent = title;
    const dEl = document.createElement('span');
    dEl.className = 'md-source-chip-domain';
    dEl.textContent = domain;
    col.append(tEl, dEl);

    item.append(badge, col);
    rail.appendChild(item);
  }

  toggle.addEventListener('click', () => {
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
    rail.hidden = expanded;
  });

  wrap.append(toggle, rail);
  return wrap;
}
