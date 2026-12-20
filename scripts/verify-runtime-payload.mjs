#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function secretKinds(text) {
  const kinds = [];
  if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----[\s\S]{24,16384}?-----END (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/.test(text)) kinds.push('private-key');
  // A key must start at a token boundary. `\b` also treats a hyphen inside
  // a longer identifier as a boundary, producing false positives in vendor
  // binaries while a standalone key remains detectable.
  if (/(?<![A-Za-z0-9_-])sk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}/.test(text)) kinds.push('provider-secret');
  if (/"client_secret"\s*:\s*"[A-Za-z0-9_-]{24,}"/.test(text)) kinds.push('oauth-client-secret');
  return kinds;
}
function within(root, path) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
// The signed @openai/codex 0.179.0 Darwin ARM64 CLI joins four static strings
// in its constant pool (offset 242562945). The resulting identifier matches
// the provider token pattern. This is the digest of the unmodified executable
// from the npm archive, verified with Apple's codesign (Team ID 2DC432GLL2).
// Scan every byte, and report this exact reviewed artifact separately.
const reviewedDarwinCli = {
  path: 'Resources/app/vendor/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex',
  bytes: 298985840,
  sha256: 'dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf',
};

export async function scanRuntimePayload(root) {
  root = await realpath(resolve(root));
  const findings = [];
  const reviewed = [];
  let files = 0;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(root, path).replaceAll('\\', '/');
      const facts = await lstat(path);
      if (facts.isSymbolicLink()) {
        // npm .bin links are valid only inside this exact final payload.
        try { if (!within(root, await realpath(path))) findings.push({ path: name, kind: 'escaping-symlink' }); }
        catch { findings.push({ path: name, kind: 'broken-symlink' }); }
        continue;
      }
      if (entry.isDirectory()) { await walk(path); continue; }
      if (!facts.isFile()) { findings.push({ path: name, kind: 'non-regular-file' }); continue; }
      files += 1;
      if (/(^|\/)(?:\.env(?:\.(?!example$)[^/]*)?|auth\.json|auth-sessions\.json|trusted-devices\.json|turn-connection-leases\.json|[^/]*firebase-adminsdk[^/]*\.json|[^/]+\.(?:p12|pfx|jks|keystore))$/i.test(name)) {
        findings.push({ path: name, kind: 'credential-or-runtime-state-file' });
      }
      // Stream binaries as well: embedded text in an executable/archive is not
      // exempt. Nested compressed archives still require extracted-artifact QA.
      let overlap = '';
      let preceding = '';
      const found = new Set();
      const digest = name === reviewedDarwinCli.path && facts.size === reviewedDarwinCli.bytes
        ? createHash('sha256') : null;
      const decoder = new StringDecoder('utf8');
      for await (const chunk of createReadStream(path, { highWaterMark: 64 * 1024 })) {
        digest?.update(chunk);
        const text = preceding + overlap + decoder.write(chunk);
        for (const kind of secretKinds(text)) found.add(kind);
        const nextStart = Math.max(0, text.length - 32768);
        preceding = nextStart ? text[nextStart - 1] : '';
        overlap = text.slice(nextStart);
      }
      const tail = decoder.end();
      if (tail) for (const kind of secretKinds(preceding + overlap + tail)) found.add(kind);
      const verified = digest?.digest('hex') === reviewedDarwinCli.sha256;
      for (const kind of found) {
        if (verified && kind === 'provider-secret') {
          reviewed.push({ path: name, kind, sha256: reviewedDarwinCli.sha256, reason: 'codex-0.179.0-constant-pool' });
        } else findings.push({ path: name, kind });
      }
    }
  };
  await walk(root);
  return { ok: findings.length === 0, files, findings, ...(reviewed.length ? { reviewed } : {}) };
}
async function main() {
  const [root, ...extra] = process.argv.slice(2);
  if (!root || extra.length) throw new Error('Usage: verify-runtime-payload.mjs <extracted-payload-directory>');
  const result = await scanRuntimePayload(root);
  // Never print matching values or excerpts, including on failure.
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
