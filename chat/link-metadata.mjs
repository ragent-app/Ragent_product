// Extracts and normalizes web link / citation metadata from tool results
// so clients (Android & Web Remote) can display page titles and site icons
// without issuing extra network requests.

const WEB_TOOL_NAME_RE = /^(?:web_search|websearch|web_fetch|webfetch|fetch_url|search_web|web_browser|browser_open|browser_navigate)$/i;
const PRIVATE_HOST_SUFFIXES = ['.local', '.internal', '.test', '.localhost', '.lan', '.home'];
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAX_LINK_METADATA_PER_MESSAGE = 12;
const MAX_TITLE_CHARS = 160;

function trimText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function normalizeWebHost(rawHost) {
  return trimText(rawHost).toLowerCase().replace(/^www\./, '');
}

function hostMatches(host, roots) {
  return roots.some((root) => host === root || host.endsWith(`.${root}`));
}

export function isPrivateOrLoopbackHost(rawHost) {
  const host = normalizeWebHost(rawHost);
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.startsWith('[::1]') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true;
  }
  if (PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const m = IPV4_RE.exec(host);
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

function parseHttpUrl(rawUrl) {
  try {
    const u = new URL(trimText(rawUrl));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname || (u.pathname || '').startsWith('/api/assets/')) return null;
    return u;
  } catch {
    return null;
  }
}

function clipTitle(rawTitle) {
  const clean = trimText(String(rawTitle || '').replace(/\s+/g, ' '));
  if (!clean) return '';
  return clean.length > MAX_TITLE_CHARS ? `${clean.slice(0, MAX_TITLE_CHARS - 1)}…` : clean;
}

export function normalizeLinkMetadataItem(raw, defaultOrigin = 'tool') {
  if (!raw || typeof raw !== 'object') return null;
  const rawUrl = trimText(raw.url || raw.href || raw.link);
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed) return null;
  const domain = normalizeWebHost(raw.domain || parsed.hostname);
  const title = clipTitle(raw.title || raw.name || raw.pageTitle || raw.ogTitle);
  const siteName = clipTitle(raw.siteName || raw.site || '');
  const iconKey = trimText(raw.iconKey) || resolveSiteIconKey(domain);
  const origin = trimText(raw.origin) || defaultOrigin;
  return {
    url: parsed.toString(),
    ...(title ? { title } : {}),
    ...(siteName ? { siteName } : {}),
    domain,
    iconKey,
    origin,
  };
}

export function mergeLinkMetadataLists(...lists) {
  const byUrl = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const normalized = normalizeLinkMetadataItem(raw, raw?.origin || 'tool');
      if (!normalized) continue;
      const existing = byUrl.get(normalized.url);
      if (!existing) {
        if (byUrl.size >= MAX_LINK_METADATA_PER_MESSAGE) break;
        byUrl.set(normalized.url, normalized);
      } else {
        byUrl.set(normalized.url, {
          ...existing,
          ...normalized,
          title: normalized.title || existing.title,
          siteName: normalized.siteName || existing.siteName,
        });
      }
    }
  }
  return [...byUrl.values()];
}

function collectFromStructuredValue(value, out, depth = 0) {
  if (!value || depth > 4 || out.length >= MAX_LINK_METADATA_PER_MESSAGE) return;
  if (Array.isArray(value)) {
    for (const item of value) collectFromStructuredValue(item, out, depth + 1);
    return;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if ((trimmed.startsWith('{') || trimmed.startsWith('[')) && trimmed.length <= 262144) {
      try {
        collectFromStructuredValue(JSON.parse(trimmed), out, depth + 1);
        return;
      } catch {}
    }
    // Extract Markdown links [Title](https://...) from web tool text summaries.
    const mdLinkRe = /\[([^\]\n]{1,160})\]\((https?:\/\/[^\s)]+)\)/g;
    let match;
    while ((match = mdLinkRe.exec(trimmed)) !== null && out.length < MAX_LINK_METADATA_PER_MESSAGE) {
      const item = normalizeLinkMetadataItem({ title: match[1], url: match[2], origin: 'tool' });
      if (item) out.push(item);
    }
    return;
  }
  if (typeof value !== 'object') return;
  const direct = normalizeLinkMetadataItem(value, 'tool');
  if (direct && (direct.title || value.url || value.href || value.link)) {
    out.push(direct);
  }
  for (const key of ['results', 'sources', 'citations', 'links', 'items', 'pages', 'data', 'output']) {
    if (value[key] !== undefined) collectFromStructuredValue(value[key], out, depth + 1);
  }
}

export function extractLinkMetadataFromEvent(event) {
  if (!event || typeof event !== 'object') return [];
  const collected = [];
  for (const key of ['linkMetadata', 'sources', 'citations']) {
    if (Array.isArray(event[key])) {
      for (const item of event[key]) {
        const normalized = normalizeLinkMetadataItem(item, 'tool');
        if (normalized) collected.push(normalized);
      }
    }
  }

  const toolName = trimText(event.toolName || event.sourceToolName || event.name);
  const opKind = trimText(event.kind || event.operationKind).toLowerCase();
  const isWebTool = WEB_TOOL_NAME_RE.test(toolName) || opKind === 'web' || opKind === 'fetch';
  if (isWebTool || event.type === 'tool_result' || event.type === 'operation') {
    if (isWebTool) {
      for (const candidate of [
        event.toolOutput,
        event.output,
        event.outputPreview,
        event.result,
        event.payload,
        event.content,
        event.toolInput,
      ]) {
        collectFromStructuredValue(candidate, collected, 0);
      }
    }
  }
  return mergeLinkMetadataLists(collected);
}

function turnScopeKey(event) {
  const runId = trimText(event?.runId);
  if (runId) return `run:${runId}`;
  const requestId = trimText(event?.requestId);
  if (requestId) return `req:${requestId}`;
  return '';
}

/**
 * Propagates tool-derived linkMetadata from source/operation events onto the
 * corresponding assistant messages in the projected timeline.
 */
export function annotateDisplayLinkMetadata(sourceEvents = [], projectedEvents = []) {
  const scoped = new Map();
  let currentFallback = [];

  for (const event of sourceEvents) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'message' && event.role === 'user') {
      currentFallback = [];
      continue;
    }
    const extracted = extractLinkMetadataFromEvent(event);
    if (extracted.length === 0) continue;
    const scope = turnScopeKey(event);
    if (scope) {
      scoped.set(scope, mergeLinkMetadataLists(scoped.get(scope), extracted));
    } else {
      currentFallback = mergeLinkMetadataLists(currentFallback, extracted);
    }
  }

  let rollingFallback = [];
  const operationByScope = new Map();
  for (const event of projectedEvents) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'message' && event.role === 'user') {
      rollingFallback = [];
      continue;
    }
    const extracted = extractLinkMetadataFromEvent(event);
    if (extracted.length > 0 && event.type !== 'message') {
      const scope = turnScopeKey(event);
      if (scope) {
        operationByScope.set(scope, mergeLinkMetadataLists(operationByScope.get(scope), extracted));
      } else {
        rollingFallback = mergeLinkMetadataLists(rollingFallback, extracted);
      }
    }
  }

  return projectedEvents.map((event) => {
    if (!(event && event.type === 'message' && event.role === 'assistant')) return event;
    const scope = turnScopeKey(event);
    const merged = mergeLinkMetadataLists(
      event.linkMetadata,
      scope ? scoped.get(scope) : null,
      scope ? operationByScope.get(scope) : null,
      !scope ? currentFallback : null,
      !scope ? rollingFallback : null,
    );
    if (merged.length === 0) return event;
    return {
      ...event,
      linkMetadata: merged,
    };
  });
}
