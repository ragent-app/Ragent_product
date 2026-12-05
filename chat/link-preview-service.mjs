import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { isPrivateOrLoopbackHost, normalizeWebHost, resolveSiteIconKey } from './link-metadata.mjs';

const MAX_URLS_PER_REQUEST = 3;
const MAX_REDIRECTS = 3;
const HTML_TIMEOUT_MS = 3500;
const ICON_TIMEOUT_MS = 2000;
const MAX_HTML_BYTES = 128 * 1024;
const MAX_ICON_BYTES = 32 * 1024;
const CACHE_MAX_ENTRIES = 500;
const CACHE_OK_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_NEGATIVE_TTL_MS = 10 * 60 * 1000;

const RESERVED_TEST_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'auth', 'key', 'api_key', 'apikey',
  'secret', 'sig', 'signature', 'password', 'passwd', 'code', 'ticket', 'session',
]);
const ALLOWED_ICON_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

export function isBlockedIpAddress(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    return isBlockedIpAddress(ip.slice('::ffff:'.length));
  }
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // fe80::/10
    if (ip.startsWith('ff')) return true; // Multicast
    if (ip.startsWith('2001:db8:')) return true; // Documentation
    return false;
  }
  return true;
}

export function validatePreviewablePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'https_required' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'credentials_in_url' };
  }
  const host = normalizeWebHost(parsed.hostname);
  if (!host || !host.includes('.') || RESERVED_TEST_DOMAINS.has(host) || isPrivateOrLoopbackHost(host)) {
    return { ok: false, reason: 'private_or_reserved_host' };
  }
  if (net.isIP(host) && isBlockedIpAddress(host)) {
    return { ok: false, reason: 'private_ip' };
  }
  if ((parsed.pathname || '').startsWith('/api/assets/')) {
    return { ok: false, reason: 'internal_asset' };
  }
  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEYS.has(String(key || '').toLowerCase())) {
      return { ok: false, reason: 'sensitive_query_param' };
    }
  }
  return { ok: true, parsed, domain: host };
}

function decodeHtmlEntities(input) {
  return String(input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
}

function cleanSnippet(value, maxLen = 160) {
  const normalized = decodeHtmlEntities(value).replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen - 1)}…` : normalized;
}

function parseAttributes(tagText) {
  const attrs = {};
  const attrRe = /([a-zA-Z0-9:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m;
  while ((m = attrRe.exec(tagText)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

export function extractHtmlPreviewMetadata(html, baseUrl) {
  const headEnd = html.search(/<\/head\s*>/i);
  const slice = headEnd >= 0 ? html.slice(0, headEnd + 7) : html.slice(0, MAX_HTML_BYTES);

  let titleTag = '';
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(slice);
  if (titleMatch) titleTag = cleanSnippet(titleMatch[1]);

  let ogTitle = '';
  let twitterTitle = '';
  let ogSiteName = '';
  const metaRe = /<meta\b[^>]*>/gi;
  let metaMatch;
  while ((metaMatch = metaRe.exec(slice)) !== null) {
    const attrs = parseAttributes(metaMatch[0]);
    const key = (attrs.property || attrs.name || '').trim().toLowerCase();
    const content = cleanSnippet(attrs.content || '');
    if (!content) continue;
    if (key === 'og:title' && !ogTitle) ogTitle = content;
    else if (key === 'twitter:title' && !twitterTitle) twitterTitle = content;
    else if (key === 'og:site_name' && !ogSiteName) ogSiteName = content;
  }

  let iconUrl = '';
  const linkRe = /<link\b[^>]*>/gi;
  let linkMatch;
  while ((linkMatch = linkRe.exec(slice)) !== null) {
    const attrs = parseAttributes(linkMatch[0]);
    const rel = (attrs.rel || '').toLowerCase();
    const href = (attrs.href || '').trim();
    if (!href) continue;
    const isIcon = rel.split(/\s+/).some((tok) => tok === 'icon' || tok === 'shortcut' || tok === 'apple-touch-icon');
    if (isIcon) {
      try {
        const resolved = new URL(decodeHtmlEntities(href), baseUrl).toString();
        if (resolved.startsWith('https://')) {
          iconUrl = resolved;
          break;
        }
      } catch {}
    }
  }

  return {
    title: ogTitle || twitterTitle || titleTag,
    siteName: ogSiteName,
    iconUrl,
  };
}

async function resolvePublicIp(hostname, lookupFn = dnsLookup) {
  if (net.isIP(hostname)) {
    if (isBlockedIpAddress(hostname)) return null;
    return { address: hostname, family: net.isIP(hostname) };
  }
  const records = await lookupFn(hostname, { all: true });
  if (!Array.isArray(records) || records.length === 0) return null;
  for (const rec of records) {
    if (!rec?.address || isBlockedIpAddress(rec.address)) {
      return null;
    }
  }
  return records[0];
}

function requestWithPinnedIp(targetUrl, resolvedIp, { timeoutMs, maxBytes, accept, stopOnHeadEnd = false }) {
  return new Promise((resolve, reject) => {
    const transport = targetUrl.protocol === 'https:' ? https : http;
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };

    const req = transport.request({
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
      path: `${targetUrl.pathname || '/'}${targetUrl.search || ''}`,
      method: 'GET',
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') {
          opts(null, resolvedIp.address, resolvedIp.family);
        } else if (opts && opts.all) {
          cb(null, [{ address: resolvedIp.address, family: resolvedIp.family }]);
        } else {
          cb(null, resolvedIp.address, resolvedIp.family);
        }
      },
      headers: {
        'User-Agent': 'RagentLinkPreview/1.0 (+https://agentoncloud.com)',
        Accept: accept,
        'Accept-Encoding': 'identity',
      },
    }, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if (status >= 300 && status < 400 && location) {
        res.destroy();
        finish(resolve, { redirectLocation: location, statusCode: status, headers: res.headers, chunks: [] });
        return;
      }
      const chunks = [];
      let total = 0;
      let headBuffer = '';
      res.on('data', (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          res.destroy();
          finish(resolve, { statusCode: status, headers: res.headers, chunks });
          return;
        }
        const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
        chunks.push(slice);
        total += slice.length;
        if (stopOnHeadEnd) {
          headBuffer += slice.toString('utf8');
          if (/<\/head\s*>/i.test(headBuffer) || total >= maxBytes) {
            res.destroy();
            finish(resolve, { statusCode: status, headers: res.headers, chunks });
          }
        } else if (total >= maxBytes) {
          res.destroy();
          finish(resolve, { statusCode: status, headers: res.headers, chunks });
        }
      });
      res.on('end', () => finish(resolve, { statusCode: status, headers: res.headers, chunks }));
      res.on('close', () => finish(resolve, { statusCode: status, headers: res.headers, chunks }));
      res.on('error', (err) => finish(reject, err));
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Link preview timeout'));
    });
    req.on('error', (err) => finish(reject, err));
    req.end();
  });
}

async function fetchSafeWithRedirects(rawUrl, options, { lookupFn = dnsLookup, transportFn = requestWithPinnedIp } = {}) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const check = validatePreviewablePublicUrl(currentUrl);
    if (!check.ok) return { ok: false, reason: check.reason };
    let ip;
    try {
      ip = await resolvePublicIp(check.parsed.hostname, lookupFn);
    } catch {
      return { ok: false, reason: 'dns_failed' };
    }
    if (!ip) return { ok: false, reason: 'blocked_ip' };

    const resp = await transportFn(check.parsed, ip, options);
    if (resp.redirectLocation) {
      if (hop === MAX_REDIRECTS) return { ok: false, reason: 'too_many_redirects' };
      try {
        currentUrl = new URL(resp.redirectLocation, check.parsed).toString();
      } catch {
        return { ok: false, reason: 'invalid_redirect' };
      }
      continue;
    }
    return { ok: true, finalUrl: currentUrl, domain: check.domain, ...resp };
  }
  return { ok: false, reason: 'too_many_redirects' };
}

export function createLinkPreviewService({
  lookupFn = dnsLookup,
  transportFn = requestWithPinnedIp,
  clock = Date.now,
} = {}) {
  const cache = new Map();

  function getCached(url) {
    const entry = cache.get(url);
    if (!entry) return null;
    if (clock() >= entry.expiresAt) {
      cache.delete(url);
      return null;
    }
    cache.delete(url);
    cache.set(url, entry);
    return entry.value;
  }

  function setCached(url, value, ttlMs) {
    cache.set(url, { value, expiresAt: clock() + ttlMs });
    while (cache.size > CACHE_MAX_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
  }

  async function previewOne(rawUrl) {
    const check = validatePreviewablePublicUrl(rawUrl);
    if (!check.ok) {
      return {
        status: 'skipped',
        reason: check.reason,
        domain: normalizeWebHost(check.parsed?.hostname || ''),
        iconKey: resolveSiteIconKey(check.parsed?.hostname || ''),
      };
    }
    const canonicalUrl = check.parsed.toString();
    const cached = getCached(canonicalUrl);
    if (cached) return cached;

    try {
      const page = await fetchSafeWithRedirects(canonicalUrl, {
        timeoutMs: HTML_TIMEOUT_MS,
        maxBytes: MAX_HTML_BYTES,
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        stopOnHeadEnd: true,
      }, { lookupFn, transportFn });

      if (!page.ok) {
        const res = {
          status: page.reason === 'blocked_ip' || page.reason === 'private_or_reserved_host' ? 'skipped' : 'error',
          reason: page.reason,
          domain: check.domain,
          iconKey: resolveSiteIconKey(check.domain),
        };
        setCached(canonicalUrl, res, CACHE_NEGATIVE_TTL_MS);
        return res;
      }

      if (page.statusCode < 200 || page.statusCode >= 300) {
        const res = {
          status: 'error',
          reason: `http_${page.statusCode}`,
          domain: page.domain,
          iconKey: resolveSiteIconKey(page.domain),
        };
        setCached(canonicalUrl, res, CACHE_NEGATIVE_TTL_MS);
        return res;
      }

      const contentType = String(page.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
        const res = {
          status: 'skipped',
          reason: 'unsupported_content_type',
          domain: page.domain,
          iconKey: resolveSiteIconKey(page.domain),
        };
        setCached(canonicalUrl, res, CACHE_NEGATIVE_TTL_MS);
        return res;
      }

      const html = Buffer.concat(page.chunks || []).toString('utf8');
      const parsed = extractHtmlPreviewMetadata(html, page.finalUrl || canonicalUrl);
      const iconKey = resolveSiteIconKey(page.domain);
      let iconDataUrl = '';

      if (iconKey === 'globe') {
        const iconCandidate = parsed.iconUrl || new URL('/favicon.ico', page.finalUrl || canonicalUrl).toString();
        try {
          const iconResp = await fetchSafeWithRedirects(iconCandidate, {
            timeoutMs: ICON_TIMEOUT_MS,
            maxBytes: MAX_ICON_BYTES,
            accept: 'image/png,image/jpeg,image/webp,image/x-icon,*/*;q=0.1',
            stopOnHeadEnd: false,
          }, { lookupFn, transportFn });
          if (iconResp.ok && iconResp.statusCode >= 200 && iconResp.statusCode < 300) {
            const rawMime = String(iconResp.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
            if (ALLOWED_ICON_MIMES.has(rawMime)) {
              const iconBuf = Buffer.concat(iconResp.chunks || []);
              if (iconBuf.length > 0 && iconBuf.length <= MAX_ICON_BYTES) {
                iconDataUrl = `data:${rawMime};base64,${iconBuf.toString('base64')}`;
              }
            }
          }
        } catch {}
      }

      const okResult = {
        status: 'ok',
        url: canonicalUrl,
        ...(parsed.title ? { title: parsed.title } : {}),
        ...(parsed.siteName ? { siteName: parsed.siteName } : {}),
        domain: page.domain,
        iconKey,
        ...(iconDataUrl ? { iconDataUrl } : {}),
        origin: 'preview',
      };
      setCached(canonicalUrl, okResult, CACHE_OK_TTL_MS);
      return okResult;
    } catch {
      const res = {
        status: 'error',
        reason: 'fetch_failed',
        domain: check.domain,
        iconKey: resolveSiteIconKey(check.domain),
      };
      setCached(canonicalUrl, res, CACHE_NEGATIVE_TTL_MS);
      return res;
    }
  }

  async function previewUrls(rawUrls = []) {
    const list = [];
    const seen = new Set();
    for (const raw of Array.isArray(rawUrls) ? rawUrls : []) {
      const text = String(raw || '').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      list.push(text);
      if (list.length >= MAX_URLS_PER_REQUEST) break;
    }
    const items = {};
    await Promise.all(list.map(async (url) => {
      items[url] = await previewOne(url);
    }));
    return { items };
  }

  return { previewUrls, previewOne };
}

const defaultLinkPreviewService = createLinkPreviewService();

export async function handleLinkPreviewRoute({ req, res, pathname, readBody, writeJson, service = defaultLinkPreviewService }) {
  if (pathname !== '/api/link-preview' || req.method !== 'POST') return false;
  let body;
  try {
    const raw = await readBody(req, 8192);
    body = raw ? JSON.parse(raw) : {};
  } catch {
    writeJson(res, 400, { error: 'Invalid JSON request body' });
    return true;
  }
  const urls = Array.isArray(body?.urls) ? body.urls : [];
  const result = await service.previewUrls(urls);
  res.setHeader?.('Cache-Control', 'private, no-store');
  writeJson(res, 200, result);
  return true;
}
