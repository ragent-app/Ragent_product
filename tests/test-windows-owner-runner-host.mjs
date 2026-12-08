import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertOrdinaryWindowsExecutionIdentity } from '../lib/windows-execution-identity.mjs';
import { createWindowsOwnerRunnerHostServer } from '../chat/windows-owner-runner-host.mjs';
import {
  probeOwnerHostIdentity,
  resolveOwnerCommand,
  spawnOwnerChild,
} from '../chat/windows-owner-runner-client.mjs';

if (process.platform !== 'win32') {
  console.log('windows-owner-runner-host: skipped (requires Windows)');
  process.exit(0);
}

// 1. Route B: virtual service accounts (NT SERVICE\* / S-1-5-80-*) must be refused
// for ordinary Run execution unless explicitly delegated to an owner session.
await assert.rejects(
  assertOrdinaryWindowsExecutionIdentity({
    platform: 'win32',
    readIdentityImpl: async () => ({
      version: 1,
      sid: 'S-1-5-80-123456-789012-345678-901234-567890',
      isSystem: false,
      isService: true,
      isAdministrator: false,
      integrityRid: 8192,
    }),
  }),
  /WINDOWS_EXECUTION_IDENTITY_UNSAFE/,
);

const delegated = await assertOrdinaryWindowsExecutionIdentity({
  platform: 'win32',
  allowService: true,
  readIdentityImpl: async () => ({
    version: 1,
    sid: 'S-1-5-80-123456-789012-345678-901234-567890',
    isSystem: false,
    isService: true,
    isAdministrator: false,
    integrityRid: 8192,
  }),
});
assert.equal(delegated.isService, true);

// 2. Real Windows Named Pipe host <-> client execution flow (identity, resolve, spawn_child).
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'ragent-owner-host-test-'));
const pipeName = `ragent-owner-host-${randomBytes(16).toString('hex')}`;
const socketPath = `\\\\.\\pipe\\${pipeName}`;
const authToken = randomBytes(32).toString('hex');

const server = await createWindowsOwnerRunnerHostServer({
  socketPath,
  authToken,
  ownerHostScoped: false,
  baseDataRoot: tempRoot,
});

try {
  const endpoint = { pipeName, socketPath, authToken };

  // Unauthorized bearer token must fail closed.
  await assert.rejects(
    probeOwnerHostIdentity({ pipeName, socketPath, authToken: '0'.repeat(64) }),
    (err) => err?.code === 'OWNER_HOST_UNAUTHORIZED',
  );

  const idResp = await probeOwnerHostIdentity(endpoint);
  assert.equal(idResp.ok, true);
  assert.equal(idResp.identity.isService, false);
  assert.ok(/^S-1-5-21-/.test(idResp.identity.sid));

  const resolved = await resolveOwnerCommand(endpoint, {
    command: process.execPath,
    args: ['-e', 'process.exit(0)'],
    cwd: tempRoot,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.spec.file, process.execPath);

  // Bidirectional stdio + provider home staging through Named Pipe proxy.
  const child = spawnOwnerChild(endpoint, {
    command: process.execPath,
    args: [
      '-e',
      [
        'let buf = "";',
        'process.stdin.setEncoding("utf8");',
        'process.stdin.on("data", d => buf += d);',
        'process.stdin.on("end", () => {',
        '  console.log(JSON.stringify({ buf: buf.trim(), claudeDir: process.env.CLAUDE_CONFIG_DIR }));',
        '  console.error("stderr-ok");',
        '});',
      ].join('\n'),
    ],
    cwd: tempRoot,
    providerHomeSubdir: 'run-owner-test',
    providerHomeFiles: { 'settings.json': '{"ok":true}' },
    providerHomeEnvVars: ['CLAUDE_CONFIG_DIR'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

  const exited = new Promise((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('close', (code, signal) => resolveExit({ code, signal }));
  });

  child.stdin.write('hello-owner-host\n');
  child.stdin.end();

  const outcome = await exited;
  assert.equal(outcome.code, 0);
  const parsed = JSON.parse(stdout.trim());
  assert.equal(parsed.buf, 'hello-owner-host');
  assert.ok(parsed.claudeDir.includes('run-owner-test'));
  assert.match(stderr, /stderr-ok/);

  // Nested AgY home staging + --gemini-dir rewrite + trailing stdout drain before exit/close.
  const agyChild = spawnOwnerChild(endpoint, {
    command: process.execPath,
    args: [
      '-e',
      'process.stdout.write(JSON.stringify({ argv: process.argv.slice(1), home: process.env.RAGENT_AGY_HOME_DIR, gemini: process.env.RAGENT_AGY_GEMINI_DIR }) + "\\n"); process.exit(0);',
      '--',
      '--gemini-dir',
      'C:\\ProgramData\\Ragent\\instances\\owner\\provider-homes\\agy\\.gemini',
    ],
    cwd: tempRoot,
    providerHomeSubdir: 'agy-default',
    providerHomeFiles: {
      '.gemini/antigravity-cli/antigravity-oauth-token': { b64: Buffer.from('token-bytes').toString('base64') },
      '.gemini/settings.json': '{"ok":true}',
    },
    providerHomeEnvVars: ['HOME', 'USERPROFILE', 'RAGENT_AGY_HOME_DIR'],
  });
  let agyOut = '';
  agyChild.stdout.on('data', (chunk) => { agyOut += chunk.toString('utf8'); });
  const agyOutcome = await new Promise((resolveExit, rejectExit) => {
    agyChild.once('error', rejectExit);
    agyChild.once('close', (code, signal) => resolveExit({ code, signal }));
  });
  assert.equal(agyOutcome.code, 0);
  const agyParsed = JSON.parse(agyOut.trim());
  assert.ok(agyParsed.home.includes('agy-default'), 'RAGENT_AGY_HOME_DIR must be staged');
  assert.equal(agyParsed.gemini, path.join(agyParsed.home, '.gemini'));
  assert.equal(agyParsed.argv[1], agyParsed.gemini, '--gemini-dir arg must be rewritten to staged owner dir');

  console.log('windows-owner-runner-host: identity, command resolution, and pipe stdio checks passed');
} finally {
  await server.close();
  await rm(tempRoot, { recursive: true, force: true });
}

// 3. Service supervisor -> sidecar Route B env handoff & token stripping checks.
{
  const savedServiceMode = process.env.RAGENT_WINDOWS_SERVICE_MODE;
  const savedServiceRole = process.env.RAGENT_WINDOWS_SERVICE_ROLE;
  process.env.RAGENT_WINDOWS_SERVICE_MODE = '1';
  process.env.RAGENT_WINDOWS_SERVICE_ROLE = 'supervisor';
  try {
    const { spawnSupervisedRunner } = await import('../chat/runner-supervisor-daemon.mjs');
    const { stripRunnerControlEnv } = await import('../chat/runner-sidecar.mjs');
    const serviceIdentity = async () => ({
      version: 1,
      sid: 'S-1-5-80-123456-789012-345678-901234-567890',
      isSystem: false,
      isService: true,
      isAdministrator: false,
      integrityRid: 8192,
    });

    let capturedEnv = null;
    const result = await spawnSupervisedRunner('run_route_b_handoff_test', {
      ownerHostPipe: 'ragent-owner-host-' + 'a'.repeat(32),
      ownerHostToken: 'b'.repeat(64),
      assertExecutionIdentityImpl: ({ allowService }) => assertOrdinaryWindowsExecutionIdentity({
        platform: 'win32',
        allowService,
        readIdentityImpl: serviceIdentity,
      }),
      assertExecutionBoundaryImpl: async () => ({}),
      resolveRunnerProxyEnvironmentImpl: async () => ({}),
      spawnImpl: (_file, _args, options) => {
        capturedEnv = options.env;
        return { pid: 4242, unref() {} };
      },
    });
    assert.equal(result.pid, 4242);
    assert.equal(capturedEnv.RAGENT_WINDOWS_SERVICE_MODE, '1');
    assert.equal(capturedEnv.RAGENT_WINDOWS_OWNER_HOST_PIPE, 'ragent-owner-host-' + 'a'.repeat(32));
    assert.equal(capturedEnv.RAGENT_WINDOWS_OWNER_HOST_TOKEN, 'b'.repeat(64));

    let undelegatedSpawned = false;
    await assert.rejects(
      spawnSupervisedRunner('run_route_b_missing_host_test', {
        assertExecutionIdentityImpl: ({ allowService }) => assertOrdinaryWindowsExecutionIdentity({
          platform: 'win32',
          allowService,
          readIdentityImpl: serviceIdentity,
        }),
        assertExecutionBoundaryImpl: async () => ({}),
        spawnImpl: () => {
          undelegatedSpawned = true;
          return { pid: 9999, unref() {} };
        },
      }),
      { code: 'WINDOWS_EXECUTION_IDENTITY_UNSAFE' },
    );
    assert.equal(undelegatedSpawned, false);

    const stripped = stripRunnerControlEnv({
      ...capturedEnv,
      RAGENT_WINDOWS_SERVICE_ROLE: 'supervisor',
      KEEP_ME: 'ok',
    });
    assert.equal(stripped.RAGENT_WINDOWS_OWNER_HOST_PIPE, undefined);
    assert.equal(stripped.RAGENT_WINDOWS_OWNER_HOST_TOKEN, undefined);
    assert.equal(stripped.RAGENT_WINDOWS_SERVICE_MODE, undefined);
    assert.equal(stripped.RAGENT_WINDOWS_SERVICE_ROLE, undefined);
    assert.equal(stripped.KEEP_ME, 'ok');
    console.log('windows-owner-runner-host: supervisor Route B handoff and stripRunnerControlEnv checks passed');
  } finally {
    if (savedServiceMode === undefined) delete process.env.RAGENT_WINDOWS_SERVICE_MODE;
    else process.env.RAGENT_WINDOWS_SERVICE_MODE = savedServiceMode;
    if (savedServiceRole === undefined) delete process.env.RAGENT_WINDOWS_SERVICE_ROLE;
    else process.env.RAGENT_WINDOWS_SERVICE_ROLE = savedServiceRole;
  }
}
