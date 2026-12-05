import assert from 'node:assert/strict';
import {
  extractLinkMetadataFromEvent,
  annotateDisplayLinkMetadata,
  resolveSiteIconKey,
} from '../chat/link-metadata.mjs';
import {
  buildSessionDisplayEvents,
  filterSessionDisplayPushEvents,
} from '../chat/session-display-events.mjs';
import {
  createLinkPreviewService,
  extractHtmlPreviewMetadata,
  handleLinkPreviewRoute,
  isBlockedIpAddress,
  validatePreviewablePublicUrl,
} from '../chat/link-preview-service.mjs';
import { classifyTargetRuntimeRequest } from '../lib/target-runtime-policy.mjs';

// 1. Layer 2: tool metadata extraction and timeline propagation
{
  const toolEvent = {
    type: 'tool_result',
    seq: 2,
    runId: 'run-web-1',
    toolName: 'web_search',
    toolOutput: JSON.stringify({
      results: [
        { title: 'Ragent Repo', url: 'https://github.com/ragent-app/Ragent_product', siteName: 'GitHub' },
        { title: 'Cloudflare Docs', url: 'https://developers.cloudflare.com/workers/' },
        { title: 'Ignored Asset', url: 'https://host.test/api/assets/fasset_0123456789abcdef01234567/download' },
      ],
    }),
  };
  const extracted = extractLinkMetadataFromEvent(toolEvent);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].iconKey, 'site-github');
  assert.equal(extracted[0].title, 'Ragent Repo');
  assert.equal(extracted[1].iconKey, 'site-cloud');

  const projected = buildSessionDisplayEvents([
    { type: 'message', role: 'user', seq: 1, content: 'Search docs' },
    { type: 'tool_use', seq: 2, runId: 'run-web-1', toolName: 'web_search', toolInput: { query: 'ragent' } },
    { ...toolEvent, seq: 3 },
    { type: 'message', role: 'assistant', seq: 4, runId: 'run-web-1', content: 'See https://github.com/ragent-app/Ragent_product' },
  ]);
  const assistantMsg = projected.find((e) => e.type === 'message' && e.role === 'assistant');
  assert.ok(assistantMsg);
  assert.equal(assistantMsg.linkMetadata.length, 2);
  assert.equal(assistantMsg.linkMetadata[0].title, 'Ragent Repo');

  const livePushed = filterSessionDisplayPushEvents([
    { type: 'tool_result', runId: 'run-live-9', toolName: 'web_fetch', toolOutput: '[MDN Guide](https://developer.mozilla.org/en-US/docs/Web/CSS)' },
    { type: 'message', role: 'assistant', runId: 'run-live-9', content: 'Check MDN.' },
  ]);
  const liveMsg = livePushed.find((e) => e.type === 'message' && e.role === 'assistant');
  assert.equal(liveMsg.linkMetadata.length, 1);
  assert.equal(liveMsg.linkMetadata[0].iconKey, 'site-doc');
  assert.equal(liveMsg.linkMetadata[0].title, 'MDN Guide');
}

// 2. Layer 3: SSRF, IP blocking, sensitive URL filtering
{
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.20.30.40'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('172.16.0.1'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('fc00::1'), true);
  assert.equal(isBlockedIpAddress('fe80::1'), true);
  assert.equal(isBlockedIpAddress('93.184.216.34'), false);

  assert.equal(validatePreviewablePublicUrl('http://github.com').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://localhost:3000').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://192.168.1.5/admin').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://intranet.local/docs').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://user:pass@github.com').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://service.example/callback?token=secret123').ok, false);
  assert.equal(validatePreviewablePublicUrl('https://github.com/ragent-app/Ragent_product').ok, true);
}

// 3. Layer 3: HTML parsing + service mocking (DNS SSRF, redirect SSRF, raster icon vs SVG rejection)
{
  const parsed = extractHtmlPreviewMetadata(
    '<html><head><title>Ignored</title><meta property="og:title" content="Ragent &amp; Docs"><meta property="og:site_name" content="Ragent"><link rel="icon" href="/favicon.png"></head></html>',
    'https://docs.ragent.dev/guide',
  );
  assert.equal(parsed.title, 'Ragent & Docs');
  assert.equal(parsed.siteName, 'Ragent');
  assert.equal(parsed.iconUrl, 'https://docs.ragent.dev/favicon.png');

  const service = createLinkPreviewService({
    lookupFn: async (hostname) => {
      if (hostname === 'evil-rebind.dev') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    },
    transportFn: async (url) => {
      if (url.hostname === 'redirect-ssrf.dev') {
        return { redirectLocation: 'https://evil-rebind.dev/secret', statusCode: 302, headers: {}, chunks: [] };
      }
      if (url.pathname === '/favicon.png') {
        return {
          statusCode: 200,
          headers: { 'content-type': 'image/png' },
          chunks: [Buffer.from([137, 80, 78, 71])],
        };
      }
      if (url.pathname === '/svg-icon.svg') {
        return {
          statusCode: 200,
          headers: { 'content-type': 'image/svg+xml' },
          chunks: [Buffer.from('<svg><script>alert(1)</script></svg>')],
        };
      }
      if (url.hostname === 'svg-site.dev') {
        return {
          statusCode: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          chunks: [Buffer.from('<html><head><title>SVG Site</title><link rel="icon" href="/svg-icon.svg"></head></html>')],
        };
      }
      return {
        statusCode: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        chunks: [Buffer.from('<html><head><title>Example Portal</title><link rel="icon" href="/favicon.png"></head></html>')],
      };
    },
  });

  const batch = await service.previewUrls([
    'https://evil-rebind.dev/a',
    'https://redirect-ssrf.dev/a',
    'https://portal.dev/page',
  ]);
  assert.equal(batch.items['https://evil-rebind.dev/a'].status, 'skipped');
  assert.equal(batch.items['https://redirect-ssrf.dev/a'].status, 'skipped');
  assert.equal(batch.items['https://portal.dev/page'].status, 'ok');
  assert.equal(batch.items['https://portal.dev/page'].title, 'Example Portal');
  assert.ok(batch.items['https://portal.dev/page'].iconDataUrl.startsWith('data:image/png;base64,'));

  const svgCheck = await service.previewOne('https://svg-site.dev/home');
  assert.equal(svgCheck.status, 'ok');
  assert.equal(svgCheck.iconDataUrl, undefined);

  // Route + target-runtime policy check
  const op = classifyTargetRuntimeRequest('POST', '/api/link-preview');
  assert.equal(op.operation, 'home.read');

  let status = 0;
  let payload = null;
  const handled = await handleLinkPreviewRoute({
    req: { method: 'POST' },
    res: { setHeader() {} },
    pathname: '/api/link-preview',
    readBody: async () => JSON.stringify({ urls: ['https://portal.dev/page'] }),
    writeJson: (_res, s, body) => { status = s; payload = body; },
    service,
  });
  assert.equal(handled, true);
  assert.equal(status, 200);
  assert.equal(payload.items['https://portal.dev/page'].title, 'Example Portal');
}

assert.equal(resolveSiteIconKey('www.github.com'), 'site-github');
assert.equal(resolveSiteIconKey('localhost'), 'terminal');
console.log('Link metadata & preview tests passed.');
