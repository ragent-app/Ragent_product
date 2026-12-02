#!/usr/bin/env node
// Builds the standalone static web control-plane bundle for https://app.agentoncloud.com.
// Preserves static/chat/*.js as source of truth while generating a self-contained static
// directory (index.html, workbench.html, shell.*, static/chat/*, manifest, Caddy example).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const args = { outDir: resolve(rootDir, '../release-candidates/web-remote'), commit: '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out' && argv[i + 1]) {
      args.outDir = resolve(argv[++i]);
    } else if (argv[i] === '--commit' && argv[i + 1]) {
      args.commit = String(argv[++i]).trim();
    }
  }
  return args;
}

async function listFilesRecursive(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...await listFilesRecursive(full));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function buildStaticWorkbenchHtml(template, assetVersion) {
  // Inject parent-inherited RagentTransport bridge before any chat script executes.
  const bridgeTag = `<script src="web-remote-workbench-bridge.js?v=${assetVersion}"></script>`;
  const replacements = {
    BUILD_TITLE: `Ragent Cloud Web (${assetVersion})`,
    PAGE_HEAD_TAGS: '',
    PRODUCT_BASE_HREF: './',
    ASSET_VERSION: assetVersion,
    PAGE_TITLE: 'Ragent Workbench',
    BODY_CLASS: 'ragent-web-remote',
    INPUT_PLACEHOLDER_TEXT: 'Send a message…',
    INPUT_PLACEHOLDER_I18N_KEY: 'compose.placeholder',
    BOOTSTRAP_SCRIPT_TAGS: bridgeTag,
    EXTRA_BOOTSTRAP_SCRIPTS: '',
    BOOTSTRAP_JSON: '{}',
    NONCE: '',
  };
  let html = template;
  for (const [key, value] of Object.entries(replacements)) {
    html = html.replaceAll(`{{${key}}}`, value);
  }
  // Strip empty nonce="" attributes so CSP script-src 'self' allows static script tags cleanly.
  html = html.replace(/\s+nonce=""/g, '');
  return html;
}

const WORKBENCH_BRIDGE_JS = `"use strict";
(function attachRemoteWorkbenchBridge(win) {
  win.__RAGENT_REMOTE_MODE__ = true;
  try {
    if (win.parent && win.parent !== win && win.parent.RagentTransport) {
      win.RagentTransport = win.parent.RagentTransport;
    }
  } catch (err) {
    console.error("[ragent-web-remote] failed to inherit parent RagentTransport", err);
  }
})(window);
`;

const EXAMPLE_CADDYFILE = `# Caddy site block for https://app.agentoncloud.com
app.agentoncloud.com {
    handle_path /accounts* {
        reverse_proxy 127.0.0.1:7700 {
            flush_interval -1
            transport http {
                read_timeout 65s
                write_timeout 65s
            }
        }
    }

    handle /signal {
        reverse_proxy 127.0.0.1:7791
    }

    handle /workbench.html {
        root * /var/www/ragent-web-remote/current
        encode zstd gzip
        header Cache-Control "no-store, max-age=0"
        header X-Content-Type-Options "nosniff"
        header X-Frame-Options "SAMEORIGIN"
        header Referrer-Policy "no-referrer"
        header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
        file_server
    }

    handle {
        root * /var/www/ragent-web-remote/current
        encode zstd gzip
        try_files {path} /index.html
        header Cache-Control "no-store, max-age=0"
        header X-Content-Type-Options "nosniff"
        header X-Frame-Options "DENY"
        header Referrer-Policy "strict-origin-when-cross-origin"
        header Cross-Origin-Opener-Policy "same-origin-allow-popups"
        header Strict-Transport-Security "max-age=31536000; includeSubDomains"
        header Permissions-Policy "geolocation=(), camera=(), microphone=(self)"
        header Content-Security-Policy "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client https://accounts.google.com/gsi/; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' blob: data: https://*.googleusercontent.com; font-src 'self'; connect-src 'self' wss://app.agentoncloud.com wss://ragent.agentoncloud.com https://accounts.google.com https://accounts.google.com/gsi/; frame-src 'self' https://accounts.google.com https://accounts.google.com/gsi/; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        file_server
    }
}
`;

export async function buildWebRemoteBundle({ outDir, commit = '' }) {
  let sourceDir = rootDir;
  let tempExportDir = '';
  let resolvedCommit = '';
  if (commit) {
    resolvedCommit = execFileSync('git', ['rev-parse', '--verify', `${commit}^{commit}`], {
      cwd: rootDir,
      encoding: 'utf8',
    }).trim();
    tempExportDir = resolve(rootDir, '../_task-temp', `web-remote-src-${resolvedCommit.slice(0, 12)}-${process.pid}`);
    await rm(tempExportDir, { recursive: true, force: true });
    await mkdir(tempExportDir, { recursive: true });
    const archivePaths = [
      'package.json',
      'templates/chat.html',
      'static/web-remote',
      'static/chat',
      'static/p2p',
      'static/marked.min.js',
      'static/qr-creator.min.js',
      'static/favicon.ico',
      'static/icon.svg',
      'static/icon-192.png',
      'static/icon-512.png',
      'static/apple-touch-icon.png',
      'static/manifest.json',
    ];
    const tarPath = `${tempExportDir}.tar`;
    execFileSync('git', ['archive', '--format=tar', `-o`, tarPath, resolvedCommit, ...archivePaths], { cwd: rootDir });
    execFileSync('tar', ['-xf', tarPath, '-C', tempExportDir]);
    await rm(tarPath, { force: true });
    sourceDir = tempExportDir;
  }

  try {
    const pkg = JSON.parse(await readFile(join(sourceDir, 'package.json'), 'utf8'));
    const versionSuffix = resolvedCommit ? resolvedCommit.slice(0, 8) : Date.now().toString(36);
    const assetVersion = `${pkg.version || '0.0.1'}-${versionSuffix}`;

    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });

    // 1. Copy cloud shell entry files to output root
    await cp(join(sourceDir, 'static/web-remote'), outDir, { recursive: true });

    // 2. Copy shared static workbench assets (chat/, p2p/, icons, marked, qr-creator, manifest)
    await cp(join(sourceDir, 'static/chat'), join(outDir, 'chat'), { recursive: true });
    await cp(join(sourceDir, 'static/p2p'), join(outDir, 'p2p'), { recursive: true });
    const rootStaticFiles = [
      'marked.min.js',
      'qr-creator.min.js',
      'favicon.ico',
      'icon.svg',
      'icon-192.png',
      'icon-512.png',
      'apple-touch-icon.png',
      'manifest.json',
    ];
    for (const name of rootStaticFiles) {
      try {
        await cp(join(sourceDir, 'static', name), join(outDir, name));
      } catch {}
    }

    // 3. Emit static workbench.html + bridge script with zero template placeholders remaining
    const template = await readFile(join(sourceDir, 'templates/chat.html'), 'utf8');
    const workbenchHtml = buildStaticWorkbenchHtml(template, assetVersion);
    const leftover = workbenchHtml.match(/\{\{[A-Z0-9_]+\}\}/g);
    if (leftover && leftover.length > 0) {
      throw new Error(`Unresolved template placeholders in workbench.html: ${[...new Set(leftover)].join(', ')}`);
    }
    await writeFile(join(outDir, 'workbench.html'), workbenchHtml, 'utf8');
    await writeFile(join(outDir, 'web-remote-workbench-bridge.js'), WORKBENCH_BRIDGE_JS, 'utf8');
    await writeFile(join(outDir, 'deploy-caddy.example.caddyfile'), EXAMPLE_CADDYFILE, 'utf8');

    // 4. Write integrity manifest
    const allFiles = (await listFilesRecursive(outDir)).sort();
    const manifest = {};
    for (const fullPath of allFiles) {
      const rel = relative(outDir, fullPath).replace(/\\/g, '/');
      const bytes = await readFile(fullPath);
      manifest[rel] = {
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    }
    const buildInfo = {
      assetVersion,
      sourceRevision: resolvedCommit || 'working-tree',
      builtAt: new Date().toISOString(),
      fileCount: Object.keys(manifest).length,
      files: manifest,
    };
    await writeFile(join(outDir, 'BUILDINFO.json'), `${JSON.stringify(buildInfo, null, 2)}\n`, 'utf8');
    return buildInfo;
  } finally {
    if (tempExportDir) {
      await rm(tempExportDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outDir, commit } = parseArgs(process.argv.slice(2));
  const info = await buildWebRemoteBundle({ outDir, commit });
  console.log(`Built web-remote static bundle (${info.fileCount} files, version=${info.assetVersion}, rev=${info.sourceRevision}) -> ${outDir}`);
}
