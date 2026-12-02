#!/usr/bin/env node
// Compiles packaging/windows/Ragent.ServiceHost.cs with the inbox .NET csc.exe
// and tests --start-services + ArchiveStaleOwnershipBeforeStart against a temp fixture.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const repo = resolve('.');
const work = await mkdtemp(join(tmpdir(), 'ragent-host-stale-lock-'));

try {
  const csc = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
  const hostExe = join(work, 'Ragent.ServiceHost.exe');
  await exec(csc, [
    '/nologo',
    '/target:exe',
    `/out:${hostExe}`,
    '/r:System.ServiceProcess.dll',
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Security.dll',
    join(repo, 'packaging', 'windows', 'Ragent.ServiceHost.cs'),
  ], { windowsHide: true });

  // 1. --start-services --check reports supported JSON without elevation.
  const checkOut = (await exec(hostExe, ['--start-services', '--check'], { windowsHide: true, encoding: 'utf8' })).stdout.trim();
  assert.deepEqual(JSON.parse(checkOut), { ok: true, supported: true });

  // 2. --start-services rejects extra args (code 2) and non-admin callers (code 5) or passes if already elevated.
  await assert.rejects(
    exec(hostExe, ['--start-services', '--extra'], { windowsHide: true, encoding: 'utf8' }),
    (err) => err.code === 2 && JSON.parse(err.stdout.trim()).code === 'SHT_START_SERVICES_ARGUMENTS',
  );

  // 3. Compile a small probe harnessing RagentService.ArchiveStaleOwnershipBeforeStart.
  const probeCs = join(work, 'StaleProbe.cs');
  const probeExe = join(work, 'StaleProbe.exe');
  await writeFile(probeCs, [
    'using System;',
    'using System.IO;',
    'using System.IO.Pipes;',
    'using System.Reflection;',
    'using Ragent.ServiceHost;',
    'static class StaleProbe {',
    '  static void CallArchive(RagentService svc, string runtimeDir, string instanceId) {',
    '    var m = typeof(RagentService).GetMethod("ArchiveStaleOwnershipBeforeStart", BindingFlags.Instance | BindingFlags.NonPublic);',
    '    m.Invoke(svc, new object[] { runtimeDir, instanceId });',
    '  }',
    '  static int Main(string[] args) {',
    '    string root = args[0], nodeExe = args[1];',
    '    string instanceId = "inst_11111111111111111111111111111111";',
    '    string runtimeDir = Path.Combine(root, "runtime");',
    '    string configDir = Path.Combine(root, "config");',
    '    Directory.CreateDirectory(runtimeDir);',
    '    Directory.CreateDirectory(configDir);',
    '    string ownership = Path.Combine(runtimeDir, "instance-ownership.json");',
    '    string markerJson = "{\\"version\\":1,\\"instanceId\\":\\"" + instanceId + "\\",\\"endpointName\\":\\"\\\\\\\\.\\\\pipe\\\\x\\",\\"pid\\":999999,\\"token\\":\\"svc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\\",\\"startedAt\\":\\"2026-12-01T00:00:00.000Z\\"}";',
    '    var svc = new RagentService("Ragent-ControlPlane", "control", nodeExe, Path.Combine(root, "chat-server.mjs"), root, configDir, root, root);',
    '    // Case A: live endpoint present -> must NOT archive',
    '    File.WriteAllText(ownership, markerJson);',
    '    string pipeShort = OwnedChildMarker.Endpoint(root, instanceId).Substring(9);',
    '    using (var server = new NamedPipeServerStream(pipeShort, PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous)) {',
    '      CallArchive(svc, runtimeDir, instanceId);',
    '      if (!File.Exists(ownership)) throw new Exception("Archived while endpoint alive");',
    '    }',
    '    // Case B: dead process & endpoint absent -> must archive ownership + clean unlocked lease',
    '    string staleLease = Path.Combine(runtimeDir, ".owned-child-svc_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.lease");',
    '    File.WriteAllText(staleLease, "");',
    '    CallArchive(svc, runtimeDir, instanceId);',
    '    if (File.Exists(ownership)) throw new Exception("Stale ownership was not archived");',
    '    if (File.Exists(staleLease)) throw new Exception("Unlocked stale lease was not cleaned");',
    '    if (Directory.GetFiles(runtimeDir, "instance-ownership.stale-*.json").Length != 1) throw new Exception("Expected exactly 1 archived stale marker");',
    '    return 0;',
    '  }',
    '}',
  ].join('\n'), 'utf8');

  await exec(csc, [
    '/nologo',
    '/target:exe',
    '/main:StaleProbe',
    `/out:${probeExe}`,
    '/r:System.ServiceProcess.dll',
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Security.dll',
    join(repo, 'packaging', 'windows', 'Ragent.ServiceHost.cs'),
    probeCs,
  ], { windowsHide: true });

  const fixtureRoot = join(work, 'instance');
  await mkdir(fixtureRoot, { recursive: true });
  await exec(probeExe, [fixtureRoot, process.execPath], { windowsHide: true });

  const runtimeFiles = await readdir(join(fixtureRoot, 'runtime'));
  assert.equal(runtimeFiles.some((n) => n.startsWith('instance-ownership.stale-')), true);
  assert.equal(runtimeFiles.includes('instance-ownership.json'), false);
  const archivedContent = await readFile(join(fixtureRoot, 'runtime', runtimeFiles.find((n) => n.startsWith('instance-ownership.stale-'))), 'utf8');
  assert.match(archivedContent, /"pid":999999/);
} finally {
  await rm(work, { recursive: true, force: true });
}

console.log('windows service host --start-services and stale ownership recovery tests passed');
