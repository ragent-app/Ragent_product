import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildBwrapArgs,
  buildMacSandboxProfile,
  buildMacSandboxedSpawn,
  buildWindowsConservativeSandboxSpec,
  resolveConservativeSandboxBackend,
  TRUSTED_SANDBOX_EXEC_PATH,
} from '../lib/runner-sandbox.mjs';

const tempRoot = mkdtempSync(join(tmpdir(), 'ragent-conservative-sandbox-'));
try {
  const emptyDir = join(tempRoot, 'empty');

  // 1. Linux bwrap: conservative-auto allows network (no --unshare-net) and binds cwd RW.
  const bwrapConservative = buildBwrapArgs({
    command: '/usr/bin/node',
    args: ['--version'],
    cwd: '/srv/project',
    runnerHome: '/home/owner',
    hidePaths: ['/var/lib/ragent/config'],
    emptyDir,
    readOnly: false,
    networkAccess: true,
  });
  assert.equal(bwrapConservative.includes('--unshare-net'), false, 'conservative-auto bwrap must allow network access');
  assert.ok(bwrapConservative.includes('--bind'), 'conservative-auto bwrap must bind workspace read-write');

  // Linux bwrap: read-only disables network (--unshare-net) and mounts cwd read-only.
  const bwrapReadOnly = buildBwrapArgs({
    command: '/usr/bin/node',
    args: ['--version'],
    cwd: '/srv/project',
    hidePaths: ['/var/lib/ragent/config'],
    emptyDir,
    readOnly: true,
    networkAccess: false,
  });
  assert.equal(bwrapReadOnly.includes('--unshare-net'), true, 'read-only bwrap must block network access');

  // 2. macOS Seatbelt profile: conservative-auto allows network + workspace-write, hides control config.
  const macProfile = buildMacSandboxProfile({
    cwd: '/Users/dev/project',
    runnerHome: '/Users/dev/.claude',
    hidePaths: ['/etc/ragent', '/var/lib/ragent/config'],
    readOnly: false,
    networkAccess: true,
    tempRoot: '/tmp/run-tmp',
  });
  assert.match(macProfile, /\(allow network\*\)/);
  assert.match(macProfile, /\(allow file-write\* \(subpath "\/Users\/dev\/project"\)\)/);
  assert.match(macProfile, /\(deny file-read\* file-write\* \(subpath "\/etc\/ragent"\)\)/);

  const macReadOnlyProfile = buildMacSandboxProfile({
    cwd: '/Users/dev/project',
    hidePaths: ['/etc/ragent'],
    readOnly: true,
    networkAccess: false,
  });
  assert.doesNotMatch(macReadOnlyProfile, /\(allow network\*\)/);
  assert.doesNotMatch(macReadOnlyProfile, /subpath "\/Users\/dev\/project"/);

  assert.throws(
    () => buildMacSandboxProfile({ cwd: '/bad\npath', readOnly: false }),
    /Invalid Seatbelt path/,
  );

  const macSpawn = buildMacSandboxedSpawn({
    command: '/usr/local/bin/claude',
    args: ['--print'],
    cwd: '/Users/dev/project',
    hidePaths: ['/etc/ragent'],
    readOnly: false,
    networkAccess: true,
    tempRoot,
  });
  try {
    assert.equal(macSpawn.command, TRUSTED_SANDBOX_EXEC_PATH);
    assert.equal(macSpawn.args[0], '-f');
    assert.match(readFileSync(macSpawn.profilePath, 'utf8'), /\(allow network\*\)/);
  } finally {
    rmSync(macSpawn.emptyDir, { recursive: true, force: true });
  }

  // 3. Windows conservative-auto sandbox spec: strips control-plane secrets, isolates temp, keeps network=1.
  const winSandbox = await buildWindowsConservativeSandboxSpec({
    command: 'C:\\Program Files\\nodejs\\node.exe',
    args: ['-v'],
    cwd: 'G:\\AgentoC\\Ragent_product',
    workspaceRoot: 'G:\\AgentoC\\Ragent_product',
    readOnly: false,
    networkAccess: true,
    tempRoot: join(tempRoot, 'win-run-tmp'),
    env: {
      PATH: 'C:\\Windows\\System32',
      RAGENT_CONFIG_DIR: 'C:\\ProgramData\\Ragent\\instances\\owner\\config',
      RAGENT_SERVICE_OWNERSHIP_TOKEN: 'secret-nonce',
      RAGENT_OWNER_HOST_TOKEN: 'host-secret',
      RAGENT_NATIVE_OAUTH_LOCK_TOKEN: 'lock-secret',
    },
  });
  assert.equal(winSandbox.sandboxed, true);
  assert.equal(winSandbox.env.RAGENT_CONFIG_DIR, undefined);
  assert.equal(winSandbox.env.RAGENT_SERVICE_OWNERSHIP_TOKEN, undefined);
  assert.equal(winSandbox.env.RAGENT_OWNER_HOST_TOKEN, undefined);
  assert.equal(winSandbox.env.RAGENT_NATIVE_OAUTH_LOCK_TOKEN, undefined);
  assert.equal(winSandbox.env.RAGENT_SANDBOX_MODE, 'workspace-write');
  assert.equal(winSandbox.env.RAGENT_SANDBOX_NETWORK_ACCESS, '1');
  assert.equal(winSandbox.env.TEMP, join(tempRoot, 'win-run-tmp'));

  // 4. Mode matrix: ONLY conservative-auto/safe (non-Codex) or readOnlyWorkspace activates workspace OS sandbox.
  for (const fullMode of ['full-auto', 'recommended', 'bypass']) {
    assert.equal(
      resolveConservativeSandboxBackend({ riskMode: fullMode, platform: 'linux', bwrapPresent: () => true }),
      'none',
      `${fullMode} must never lock writes to workspace-write`,
    );
  }
  assert.equal(
    resolveConservativeSandboxBackend({ riskMode: 'conservative-auto', platform: 'linux', isCodexAppServerFamily: true, bwrapPresent: () => true }),
    'none',
    'Codex conservative-auto uses native workspaceWrite sandbox instead of double-wrapping',
  );
  assert.equal(
    resolveConservativeSandboxBackend({ riskMode: 'conservative-auto', platform: 'linux', bwrapPresent: () => true }),
    'linux-bwrap-workspace',
  );
  assert.equal(
    resolveConservativeSandboxBackend({ riskMode: 'conservative-auto', platform: 'darwin', sandboxExecPresent: () => true }),
    'macos-seatbelt-workspace',
  );
  assert.equal(
    resolveConservativeSandboxBackend({ riskMode: 'conservative-auto', platform: 'win32' }),
    'windows-workspace',
  );

  console.log('conservative-auto-sandbox: Linux bwrap, macOS seatbelt, Windows sandbox spec, and tier routing checks passed');
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
